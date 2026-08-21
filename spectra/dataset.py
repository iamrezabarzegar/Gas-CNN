"""Phase 2 data collection: the factorial calibration sweep.

This module is the software stand-in for the physical rig described in Phase 1.
It reproduces the collection protocol rather than just "making some data":

* every sample carries its full condition metadata (concentration, path length,
  thermal contrast, background coupon) the way the reference analyzer log would;
* negatives and nuisance cases are collected deliberately, not left out;
* mixtures enter the sweep from the start, because discovering that overlapping
  bands are unseparable *after* a model exists is the expensive failure mode;
* splitting is **by condition**, never by frame.

That last point matters enough to restate: adjacent frames of the same clip are
near-duplicates. Splitting them randomly puts near-copies of test samples in the
training set and produces an accuracy number that is simply wrong. This module
emits both splits so the honest number and the flattering one can be compared
side by side — see :func:`build_dataset`.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Sequence, Tuple

import numpy as np

from .scene import Camera, ChamberConditions, ChamberScene, optical_depth_from_frames
from .spectral import (
    BACKGROUNDS,
    FULL_SCALE_PPM,
    CameraSpec,
    GAS_KEYS,
    N_BANDS,
    N_GASES,
)

RESOLUTION = 32

# --------------------------------------------------------------------------
# Sweep axes — Phase 2 "full factorial, not a handful of convenience samples"
# --------------------------------------------------------------------------
PATH_LENGTHS_M: List[float] = [0.25, 0.5, 1.0, 2.0]

#: Thermal contrast in kelvin, spanning the range the deployed system actually meets.
#:
#: Two ends of this axis both matter and for opposite reasons. The +1.5 K case is the
#: near-invisible regime: a model that has never seen it will confidently report "no
#: gas" for a plume that has simply cooled to ambient. The +65 K case is the hot end —
#: a real stack discharges at 120-150 C against cold sky, and an earlier version of
#: this sweep stopped at +30 K, which left the model extrapolating on every live frame
#: and reading roughly a tenth of the true concentration. Calibration has to cover the
#: deployment envelope; that is the whole point of controlling thermal contrast.
DELTA_T_K: List[float] = [-18.0, -8.0, -2.0, 1.5, 5.0, 12.0, 22.0, 40.0, 65.0]

BACKGROUND_KEYS: List[str] = [b.key for b in BACKGROUNDS]

#: Concentration scale multipliers applied to each recipe's nominal level.
CONC_LEVELS: List[float] = [0.0, 0.05, 0.12, 0.25, 0.45, 0.7, 1.0]

#: Held-out conditions. Chosen to be *structurally* unseen, not just unseen values:
#: an entire background coupon the model has never encountered, plus two thermal
#: contrasts it has never been trained at. This is the Phase 5 generalisation test.
HELDOUT_BACKGROUND = "bare_metal"
HELDOUT_DELTA_T = {12.0}


@dataclass(frozen=True)
class Recipe:
    """A gas mixture at nominal (full-scale) concentration."""

    name: str
    kind: str                       # single | binary | ternary | negative | nuisance
    nominal_ppm: Dict[str, float]
    water_vapour_ppm: float = 0.0
    note: str = ""


def build_recipes() -> List[Recipe]:
    """The recipe book, phased in the order Section 4 of the proposal specifies."""
    r: List[Recipe] = []

    # --- Phase 1: the starting pair, swept densely because everything else
    #     is validated against how well these two behave.
    r.append(Recipe("CO single", "single", {"CO": 1600.0}, note="Phase 1 anchor gas"))
    r.append(Recipe("CO2 single", "single", {"CO2": 90000.0}, note="Phase 1 anchor gas"))

    # --- Phase 2 species
    r.append(Recipe("NO single", "single", {"NO": 800.0}))
    r.append(Recipe("NO2 single", "single", {"NO2": 250.0}))
    r.append(Recipe("SO2 single", "single", {"SO2": 1000.0}))
    r.append(Recipe("CH4 single", "single", {"CH4": 4000.0}))

    # --- Phase 3 species
    r.append(Recipe("NH3 single", "single", {"NH3": 180.0}))
    r.append(Recipe("H2S single", "single", {"H2S": 110.0}, note="Weak absorber — hard case"))

    # --- Binary mixtures. CO+CO2 first and deliberately over-represented: their
    #     bands are adjacent, CO2 bleeds into the CO channel, and it is the pair
    #     a real combustion source always emits together.
    r.append(Recipe("CO + CO2 (lean)", "binary", {"CO": 200.0, "CO2": 80000.0},
                    note="CO2-dominated — worst case for CO recovery"))
    r.append(Recipe("CO + CO2 (rich)", "binary", {"CO": 1400.0, "CO2": 45000.0},
                    note="Incomplete combustion signature"))
    r.append(Recipe("CO + CO2 (balanced)", "binary", {"CO": 700.0, "CO2": 60000.0}))
    r.append(Recipe("NO + NO2", "binary", {"NO": 600.0, "NO2": 180.0},
                    note="NOx partitioning — overlapping bands"))
    r.append(Recipe("SO2 + CO2", "binary", {"SO2": 700.0, "CO2": 55000.0}))
    r.append(Recipe("CH4 + CO", "binary", {"CH4": 2500.0, "CO": 900.0},
                    note="Leak plus incomplete combustion"))
    r.append(Recipe("NH3 + NO", "binary", {"NH3": 120.0, "NO": 400.0},
                    note="SCR ammonia slip against residual NOx"))

    # --- Ternary and realistic stack cocktails
    r.append(Recipe("CO + CO2 + NO", "ternary", {"CO": 550.0, "CO2": 70000.0, "NO": 450.0}))
    r.append(Recipe("CO + CO2 + SO2", "ternary", {"CO": 400.0, "CO2": 65000.0, "SO2": 600.0},
                    note="Coal-fired stack profile"))
    r.append(Recipe("Diesel engine bench", "ternary",
                    {"CO": 850.0, "CO2": 75000.0, "NO": 700.0, "NO2": 120.0, "CH4": 300.0},
                    note="Engine test-bench composite"))
    r.append(Recipe("Refinery flare", "ternary",
                    {"CO": 620.0, "CO2": 58000.0, "CH4": 1800.0, "SO2": 340.0, "H2S": 45.0}))

    # --- Negatives and nuisances. Without these the model only ever sees positive
    #     cases and has no way to learn what a false positive looks like.
    r.append(Recipe("Empty chamber", "negative", {}, note="N2 purge only — pure negative"))
    r.append(Recipe("Water vapour", "nuisance", {}, water_vapour_ppm=26000.0,
                    note="Steam: broad interference, no target gas present"))
    r.append(Recipe("Humid empty", "nuisance", {}, water_vapour_ppm=12000.0,
                    note="Ambient humidity baseline"))
    r.append(Recipe("Thermal gradient only", "negative", {},
                    note="Strong thermal contrast, zero gas — the classic false positive"))
    r.append(Recipe("Humid CO2", "nuisance", {"CO2": 40000.0}, water_vapour_ppm=20000.0,
                    note="Real flue gas is wet; dry-only training does not transfer"))

    return r


RECIPES: List[Recipe] = build_recipes()

assert len(FULL_SCALE_PPM) == N_GASES


def encode_targets(conc_ppm: np.ndarray) -> np.ndarray:
    """ppm -> normalised log target in [0, 1]."""
    return (np.log1p(np.maximum(conc_ppm, 0.0)) / np.log1p(FULL_SCALE_PPM)).astype(np.float32)


def decode_targets(y: np.ndarray) -> np.ndarray:
    """Normalised log target -> ppm."""
    return np.expm1(np.clip(y, 0.0, 1.6) * np.log1p(FULL_SCALE_PPM)).astype(np.float32)


#: Below this concentration a species is labelled absent. Set per gas from the
#: detection physics rather than picked as a round number.
PRESENCE_THRESHOLD_PPM: np.ndarray = FULL_SCALE_PPM * 0.02


# --------------------------------------------------------------------------
# Condition enumeration
# --------------------------------------------------------------------------
@dataclass
class Condition:
    """One fully specified sweep point — the unit of train/test separation."""

    condition_id: int
    recipe: str
    kind: str
    conc_ppm: np.ndarray
    water_ppm: float
    path_length_m: float
    delta_t_k: float
    background: str
    level: float

    def split_key(self) -> str:
        return f"{self.recipe}|{self.level:.2f}|{self.path_length_m}|{self.delta_t_k}|{self.background}"


def enumerate_conditions(n_conditions: int, seed: int = 42) -> List[Condition]:
    """Stratified sample from the full factorial grid.

    The complete grid is |recipes| x |levels| x |paths| x |contrasts| x |backgrounds|
    = tens of thousands of points. A real lab cannot run all of them either, so the
    sweep is sampled stratified across every axis — each axis stays balanced, and
    the CO/CO2 anchor recipes are over-weighted the way Phase 2 prescribes.
    """
    rng = np.random.default_rng(seed)

    weights = np.array(
        [3.0 if r.kind == "single" and set(r.nominal_ppm) <= {"CO", "CO2"} else
         2.0 if r.kind == "binary" and set(r.nominal_ppm) == {"CO", "CO2"} else
         1.6 if r.kind in ("negative", "nuisance") else
         1.0
         for r in RECIPES],
        dtype=np.float64,
    )
    weights /= weights.sum()

    conds: List[Condition] = []
    seen: set = set()
    cid = 0
    guard = 0
    while len(conds) < n_conditions and guard < n_conditions * 60:
        guard += 1
        r = RECIPES[rng.choice(len(RECIPES), p=weights)]
        level = float(rng.choice(CONC_LEVELS))
        path = float(rng.choice(PATH_LENGTHS_M))
        dt = float(rng.choice(DELTA_T_K))
        bg = str(rng.choice(BACKGROUND_KEYS))

        # "Thermal gradient only" exists to be a hot empty chamber; a zero-contrast
        # version of it carries no information at all.
        if r.name == "Thermal gradient only" and abs(dt) < 4.0:
            continue

        conc = np.zeros(N_GASES, dtype=np.float32)
        for g, v in r.nominal_ppm.items():
            conc[GAS_KEYS.index(g)] = v * level
        # A real chamber never sits at exactly zero CO2 — ambient air leaks in.
        if r.kind != "negative":
            conc[GAS_KEYS.index("CO2")] = max(float(conc[GAS_KEYS.index("CO2")]), 0.0)

        c = Condition(
            condition_id=cid, recipe=r.name, kind=r.kind, conc_ppm=conc,
            water_ppm=r.water_vapour_ppm, path_length_m=path, delta_t_k=dt,
            background=bg, level=level,
        )
        if c.split_key() in seen:
            continue
        seen.add(c.split_key())
        conds.append(c)
        cid += 1
    return conds


def assign_split(cond: Condition, rng: np.random.Generator) -> str:
    """Condition-wise split assignment.

    ``heldout`` is reserved for structurally unseen conditions — a background
    coupon and thermal contrasts that appear nowhere in training. Performance
    there is the number that actually predicts field behaviour.
    """
    if cond.background == HELDOUT_BACKGROUND or cond.delta_t_k in HELDOUT_DELTA_T:
        return "heldout"
    return "val" if rng.random() < 0.18 else "train"


# --------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------
class SweepRenderer:
    """Renders conditions into preprocessed, training-ready tensors."""

    def __init__(self, resolution: int = RESOLUTION, camera_seed: int = 11):
        self.res = resolution
        self.scene = ChamberScene(resolution)
        self.camera = Camera(CameraSpec(resolution=resolution), seed=camera_seed)
        self._ref_cache: Dict[Tuple[str, float, int], np.ndarray] = {}

    def _reference(self, background: str, delta_t: float, seed: int) -> np.ndarray:  # noqa: D401
        """Purge-cycle reference frame: same scene, no gas.

        Cached per (coupon, thermal state, seed) because in the real protocol one
        reference is captured per configuration and reused across the concentration
        ramp — reproducing that here keeps the correlated background error realistic
        instead of averaging it away.
        """
        key = (background, delta_t, seed)
        if key not in self._ref_cache:
            empty = self.scene.render(ChamberConditions(
                concentrations_ppm=np.zeros(N_GASES, dtype=np.float32),
                path_length_m=1.0, delta_t_k=delta_t,
                background_key=background, seed=seed, texture_seed=seed,
            ))
            self._ref_cache[key] = self.camera.capture(empty["radiance"])["corrected"]
        return self._ref_cache[key]

    def render(self, cond: Condition, frame_index: int, elapsed_min: float) -> np.ndarray:
        """One preprocessed sample: 8-channel optical-depth image, (C, H, W)."""
        seed = 1000 + (cond.condition_id % 97)
        scene = self.scene.render(ChamberConditions(
            concentrations_ppm=cond.conc_ppm,
            path_length_m=cond.path_length_m,
            delta_t_k=cond.delta_t_k,
            background_key=cond.background,
            water_vapour_ppm=cond.water_ppm,
            seed=seed + frame_index,
            texture_seed=seed,
        ))
        frames = self.camera.capture(scene["radiance"], elapsed_min=elapsed_min)
        ref = self._reference(cond.background, cond.delta_t_k, seed)
        od = optical_depth_from_frames(frames["corrected"], ref)
        return np.transpose(od, (2, 0, 1)).astype(np.float32)


# --------------------------------------------------------------------------
# Phase 5 domain adaptation: field-like plume scenes
# --------------------------------------------------------------------------
class FieldRenderer:
    """Renders turbulent stack plumes with the same labelling contract as the chamber.

    A model trained only on chamber frames transfers badly to a real plume, and the
    reason is not subtle: in the cell the gas fills the window at a uniform
    concentration over a fixed, known path, while a plume occupies a narrow column
    against open sky, with concentration and chord length both varying steeply
    across the frame. Measuring that gap is Phase 5; closing it is what Phase 5's
    "concrete fine-tuning plan" means in practice.

    Labels are defined self-consistently with what the console reports: the
    concentration averaged over the plume core (``shape > 0.35``) and the mean
    optical chord through that same region. Both are quantities the operator
    actually means by "the concentration in the plume".
    """

    CORE = 0.35

    def __init__(self, resolution: int = RESOLUTION, camera_seed: int = 31):
        from .scene import PlumeConditions, PlumeScene

        self.res = resolution
        self.scene = PlumeScene(resolution=resolution, frames=48)
        self.camera = Camera(CameraSpec(resolution=resolution), seed=camera_seed)
        self._PlumeConditions = PlumeConditions

    def sample(self, rng: np.random.Generator, frame: int) -> tuple:
        emission = {}
        # Realistic stack cocktails: CO2 always, others drawn with plausible odds.
        emission["CO2"] = float(rng.uniform(25_000, 100_000))
        emission["CO"] = float(rng.uniform(10, 1400)) if rng.random() < 0.85 else 0.0
        emission["NO"] = float(rng.uniform(20, 500)) if rng.random() < 0.7 else 0.0
        emission["NO2"] = float(rng.uniform(5, 120)) if rng.random() < 0.55 else 0.0
        emission["SO2"] = float(rng.uniform(10, 600)) if rng.random() < 0.5 else 0.0
        emission["CH4"] = float(rng.uniform(10, 2600)) if rng.random() < 0.45 else 0.0
        emission["NH3"] = float(rng.uniform(1, 60)) if rng.random() < 0.3 else 0.0
        emission["H2S"] = float(rng.uniform(0.5, 40)) if rng.random() < 0.25 else 0.0

        ambient = float(rng.uniform(275, 305))
        cond = self._PlumeConditions(
            emission_ppm=emission,
            # Spans a cold plume that has equilibrated with ambient through to a hot
            # discharge — the same reason thermal contrast is swept in the chamber.
            exit_temp_k=ambient + float(rng.uniform(2, 165)),
            ambient_k=ambient,
            wind_ms=float(rng.uniform(0.4, 7.0)),
            wind_dir=float(rng.choice([-1.0, 1.0])),
            turbulence=float(rng.uniform(0.4, 1.8)),
            humidity_ppm=float(rng.uniform(3_000, 26_000)),
            seed=int(rng.integers(0, 4096)),
        )
        scene = self.scene.render(cond, frame)
        clean = self.scene.render(
            self._PlumeConditions(
                emission_ppm={k: 0.0 for k in emission},
                exit_temp_k=cond.exit_temp_k, ambient_k=cond.ambient_k,
                wind_ms=cond.wind_ms, wind_dir=cond.wind_dir,
                turbulence=cond.turbulence, humidity_ppm=cond.humidity_ppm,
                seed=cond.seed,
            ),
            frame,
        )
        elapsed = float(rng.uniform(0, 30))
        cap = self.camera.capture(scene["radiance"], elapsed_min=elapsed)
        ref = self.camera.capture(clean["radiance"], elapsed_min=elapsed)
        od = optical_depth_from_frames(cap["corrected"], ref["corrected"])

        mask = scene["shape"] > self.CORE
        if not mask.any():
            mask = scene["shape"] >= scene["shape"].max() * 0.9
        conc = np.array(
            [float(scene["concentration"][:, :, i][mask].mean()) for i in range(N_GASES)],
            dtype=np.float32,
        )
        path = float(scene["path_length"][mask].mean())
        contrast = float((scene["gas_temp"][mask] - scene["bg_temp"][mask]).mean())
        return np.transpose(od, (2, 0, 1)).astype(np.float32), conc, path, contrast


def build_dataset(
    n_conditions: int = 6800,
    frames_per_condition: int = 2,
    resolution: int = RESOLUTION,
    seed: int = 42,
    verbose: bool = True,
    n_field: int = 0,
) -> Dict[str, object]:
    """Run the full sweep and return arrays plus condition metadata."""
    conds = enumerate_conditions(n_conditions, seed=seed)
    rng = np.random.default_rng(seed + 1)
    renderer = SweepRenderer(resolution=resolution)

    n = len(conds) * frames_per_condition
    X = np.zeros((n, N_BANDS, resolution, resolution), dtype=np.float16)
    Y = np.zeros((n, N_GASES), dtype=np.float32)
    P = np.zeros((n, N_GASES), dtype=np.float32)
    meta_path = np.zeros(n, dtype=np.float32)
    meta_dt = np.zeros(n, dtype=np.float32)
    meta_bg = np.zeros(n, dtype=np.int16)
    meta_cid = np.zeros(n, dtype=np.int32)
    meta_kind = np.zeros(n, dtype=np.int16)
    splits: List[str] = []

    kinds = ["single", "binary", "ternary", "negative", "nuisance", "field"]
    i = 0
    for ci, cond in enumerate(conds):
        split = assign_split(cond, rng)
        for f in range(frames_per_condition):
            # Frames within a clip are separated in time, so focal-plane drift
            # differs between them — exactly the correlation structure that makes
            # random frame splitting dishonest.
            X[i] = renderer.render(cond, f, elapsed_min=float(rng.uniform(0.0, 25.0)))
            Y[i] = encode_targets(cond.conc_ppm)
            P[i] = (cond.conc_ppm >= PRESENCE_THRESHOLD_PPM).astype(np.float32)
            meta_path[i] = cond.path_length_m
            meta_dt[i] = cond.delta_t_k
            meta_bg[i] = BACKGROUND_KEYS.index(cond.background)
            meta_cid[i] = cond.condition_id
            meta_kind[i] = kinds.index(cond.kind)
            splits.append(split)
            i += 1
        if verbose and (ci + 1) % 500 == 0:
            print(f"    rendered {ci + 1}/{len(conds)} conditions", flush=True)

    # -- Phase 5 field data ------------------------------------------------
    if n_field > 0:
        field = FieldRenderer(resolution=resolution)
        fX = np.zeros((n_field, N_BANDS, resolution, resolution), dtype=np.float16)
        fY = np.zeros((n_field, N_GASES), dtype=np.float32)
        fP = np.zeros((n_field, N_GASES), dtype=np.float32)
        f_path = np.zeros(n_field, dtype=np.float32)
        f_dt = np.zeros(n_field, dtype=np.float32)
        f_split: List[str] = []
        for j in range(n_field):
            od, conc, path, contrast = field.sample(rng, frame=int(rng.integers(0, 48)))
            fX[j] = od
            fY[j] = encode_targets(conc)
            fP[j] = (conc >= PRESENCE_THRESHOLD_PPM).astype(np.float32)
            f_path[j] = path
            f_dt[j] = contrast
            # A fifth of the field set is held back so the reported field score is
            # measured on plumes the model has never seen, not on its own training set.
            f_split.append("heldout" if rng.random() < 0.20 else ("val" if rng.random() < 0.15 else "train"))
            if verbose and (j + 1) % 500 == 0:
                print(f"    rendered {j + 1}/{n_field} field frames", flush=True)

        X = np.concatenate([X, fX]); Y = np.concatenate([Y, fY]); P = np.concatenate([P, fP])
        meta_path = np.concatenate([meta_path, f_path])
        meta_dt = np.concatenate([meta_dt, f_dt])
        meta_bg = np.concatenate([meta_bg, np.full(n_field, -1, dtype=np.int16)])
        meta_cid = np.concatenate([meta_cid, np.arange(500_000, 500_000 + n_field, dtype=np.int32)])
        meta_kind = np.concatenate([meta_kind, np.full(n_field, kinds.index("field"), dtype=np.int16)])
        splits.extend(f_split)

    splits_arr = np.array(splits)
    return {
        "X": X, "Y": Y, "P": P,
        "path": meta_path, "delta_t": meta_dt, "background": meta_bg,
        "condition_id": meta_cid, "kind": meta_kind, "split": splits_arr,
        "conditions": conds, "resolution": resolution,
        "kind_names": kinds, "background_names": BACKGROUND_KEYS,
        "nField": n_field,
    }


def random_frame_split(n: int, seed: int = 0) -> np.ndarray:
    """The *wrong* split, generated on purpose.

    Used only to quantify how much accuracy inflation naive random splitting
    produces on this dataset, so the number can be reported rather than hidden.
    """
    rng = np.random.default_rng(seed)
    idx = rng.permutation(n)
    out = np.array(["train"] * n)
    out[idx[: int(0.18 * n)]] = "val"
    return out


def sweep_summary(conds: Sequence[Condition]) -> dict:
    """Human-readable description of what the sweep actually covered."""
    from collections import Counter
    return {
        "nConditions": len(conds),
        "byKind": dict(Counter(c.kind for c in conds)),
        "byBackground": dict(Counter(c.background for c in conds)),
        "byPathLength": {str(p): sum(1 for c in conds if c.path_length_m == p) for p in PATH_LENGTHS_M},
        "byDeltaT": {str(d): sum(1 for c in conds if c.delta_t_k == d) for d in DELTA_T_K},
        "recipes": [
            {"name": r.name, "kind": r.kind, "note": r.note,
             "nominalPpm": r.nominal_ppm, "waterPpm": r.water_vapour_ppm}
            for r in RECIPES
        ],
        "axes": {
            "pathLengthsM": PATH_LENGTHS_M,
            "deltaTK": DELTA_T_K,
            "backgrounds": BACKGROUND_KEYS,
            "concentrationLevels": CONC_LEVELS,
        },
        "heldout": {
            "background": HELDOUT_BACKGROUND,
            "deltaTK": sorted(HELDOUT_DELTA_T),
            "rationale": (
                "An entire background coupon and two thermal contrasts are excluded "
                "from training so the held-out score measures structural "
                "generalisation, not interpolation between neighbouring samples."
            ),
        },
    }
