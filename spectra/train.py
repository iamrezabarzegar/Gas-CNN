"""Phase 4 training and Phase 5 evaluation.

Produces the model the live service runs, plus every number the Model Studio page
displays. Nothing on that page is typed in by hand; if a metric looks unflattering
it is because the model earned it.

The staged progression from Section 5 is run as a genuine ablation, not a story:

  Stage A  single band, gas-present/absent only    -- prove the baseline works
  Stage B  all 8 bands stacked as channels         -- does spectral shape help?
  Stage C  + concentration regression head          -- multi-task, still no unmixing
  Stage D  + physics-decoded unmixing autoencoder   -- the deployed model

Each stage is a separately trained model evaluated on identical held-out data, so
the reported deltas are attributable to the architectural change alone.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, TensorDataset

from .dataset import (
    FULL_SCALE_PPM,
    PRESENCE_THRESHOLD_PPM,
    RESOLUTION,
    Condition,
    build_dataset,
    decode_targets,
    encode_targets,
    random_frame_split,
    sweep_summary,
)
from .model import SpectraLoss, SpectraNet, count_parameters
from .spectral import BAND_KEYS, GAS_KEYS, N_BANDS, N_GASES

torch.manual_seed(7)
np.random.seed(7)

ARTIFACT_DIR = Path(__file__).resolve().parents[1] / "artifacts"
ARTIFACT_DIR.mkdir(exist_ok=True)


# --------------------------------------------------------------------------
# Stage variants
# --------------------------------------------------------------------------
@dataclass
class StageSpec:
    key: str
    label: str
    description: str
    bands: List[int]          # which input channels this stage may use
    use_unmixing: bool
    use_regression: bool
    epochs: int
    #: Stages A-D are trained on calibration-chamber data only, which is what the
    #: physical rig produces. Stage E adds field plume scenes — the Phase 5
    #: fine-tuning step — so the two can be compared on identical field held-out data.
    use_field: bool = False


def stage_specs(epochs: int) -> List[StageSpec]:
    co_band = BAND_KEYS.index("B4")
    return [
        StageSpec(
            "A", "Stage A — single-band baseline",
            "One narrowband image (4.67 um, the CO fundamental), gas-present vs "
            "gas-absent only. Establishes that the signal exists at all before any "
            "complexity is added.",
            bands=[co_band], use_unmixing=False, use_regression=False, epochs=epochs,
        ),
        StageSpec(
            "B", "Stage B — multi-band spectral stack",
            "All 8 filter bands stacked as input channels, so the network can use "
            "spectral shape instead of one band in isolation. Still classification only.",
            bands=list(range(N_BANDS)), use_unmixing=False, use_regression=False, epochs=epochs,
        ),
        StageSpec(
            "C", "Stage C — multi-task quantification",
            "Shared backbone with two heads: gas identity (classification) and "
            "concentration (regression), conditioned on the recorded path length.",
            bands=list(range(N_BANDS)), use_unmixing=False, use_regression=True, epochs=epochs,
        ),
        StageSpec(
            "D", "Stage D — physics-decoded unmixing",
            "Adds a spectral unmixing autoencoder whose decoder is the "
            "radiative-transfer equation itself, disentangling overlapping bands and "
            "recovering the thermal-contrast field jointly with concentration.",
            bands=list(range(N_BANDS)), use_unmixing=True, use_regression=True, epochs=epochs,
        ),
        StageSpec(
            "E", "Stage E — field-adapted",
            "The Stage D architecture retrained with turbulent stack-plume scenes added "
            "to the calibration sweep. Identical model, identical budget; only the "
            "training distribution changes. This is the Phase 5 fine-tuning step, and "
            "the difference between D and E measured on the same held-out plumes is the "
            "lab-to-field domain gap.",
            bands=list(range(N_BANDS)), use_unmixing=True, use_regression=True,
            epochs=epochs, use_field=True,
        ),
    ]


class StageModel(nn.Module):
    """Wraps :class:`SpectraNet` so a stage can disable parts of it cleanly."""

    def __init__(self, spec: StageSpec):
        super().__init__()
        self.spec = spec
        self.register_buffer("band_idx", torch.tensor(spec.bands, dtype=torch.long))
        self.net = SpectraNet()
        if not spec.use_unmixing:
            # The unmixing path is bypassed entirely inside SpectraNet.forward, so
            # its parameters are also excluded from the optimiser — otherwise weight
            # decay would keep updating weights that affect nothing.
            for p in self.net.unmix.parameters():
                p.requires_grad_(False)

    def forward(self, x: torch.Tensor, path_length: torch.Tensor) -> Dict[str, torch.Tensor]:
        if len(self.spec.bands) < N_BANDS:
            # Stage A sees one band. Masking rather than slicing keeps the tensor
            # shape fixed across stages, so the ablation isolates the information
            # available to the model rather than its parameter count.
            mask = torch.zeros_like(x)
            mask[:, self.band_idx] = 1.0
            x = x * mask
        return self.net(x, path_length, use_unmixing=self.spec.use_unmixing)


# --------------------------------------------------------------------------
# Metrics
# --------------------------------------------------------------------------
def regression_metrics(pred_ppm: np.ndarray, true_ppm: np.ndarray) -> List[dict]:
    """Per-gas MAE / RMSE / R2 / bias against the reference analyzer.

    Computed over samples where the gas is actually present, because averaging in
    thousands of true-zero samples makes any model look excellent.
    """
    rows = []
    for i, g in enumerate(GAS_KEYS):
        present = true_ppm[:, i] >= PRESENCE_THRESHOLD_PPM[i]
        if present.sum() < 5:
            rows.append({"gas": g, "n": int(present.sum()), "maePpm": None,
                         "rmsePpm": None, "r2": None, "biasPpm": None, "maePct": None})
            continue
        p, t = pred_ppm[present, i], true_ppm[present, i]
        err = p - t
        ss_res = float(np.sum(err ** 2))
        ss_tot = float(np.sum((t - t.mean()) ** 2))
        rows.append({
            "gas": g,
            "n": int(present.sum()),
            "maePpm": float(np.mean(np.abs(err))),
            "rmsePpm": float(np.sqrt(np.mean(err ** 2))),
            "r2": float(1.0 - ss_res / ss_tot) if ss_tot > 0 else None,
            "biasPpm": float(np.mean(err)),
            "maePct": float(np.mean(np.abs(err) / np.maximum(t, 1e-6)) * 100.0),
        })
    return rows


def classification_metrics(prob: np.ndarray, truth: np.ndarray, thr: float = 0.5) -> List[dict]:
    rows = []
    for i, g in enumerate(GAS_KEYS):
        pred = prob[:, i] >= thr
        act = truth[:, i] >= 0.5
        tp = int(np.sum(pred & act)); fp = int(np.sum(pred & ~act))
        fn = int(np.sum(~pred & act)); tn = int(np.sum(~pred & ~act))
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
        rows.append({
            "gas": g, "tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "precision": prec, "recall": rec, "f1": f1,
            "accuracy": (tp + tn) / max(tp + tn + fp + fn, 1),
        })
    return rows


def dominant_gas_confusion(prob: np.ndarray, truth_ppm: np.ndarray) -> dict:
    """Multiclass confusion over the dominant species (plus a 'none' class).

    Multi-label metrics are the correct evaluation, but a square confusion matrix
    is what actually communicates *which* gases get mistaken for each other — and
    for this suite the interesting cell is CO against CO2.
    """
    labels = GAS_KEYS + ["none"]
    n = len(labels)
    fs = FULL_SCALE_PPM
    truth_rel = truth_ppm / fs
    true_idx = np.where(truth_rel.max(axis=1) < 0.02, n - 1, truth_rel.argmax(axis=1))
    pred_idx = np.where(prob.max(axis=1) < 0.5, n - 1, prob.argmax(axis=1))
    m = np.zeros((n, n), dtype=int)
    for t, p in zip(true_idx, pred_idx):
        m[int(t), int(p)] += 1
    return {"labels": labels, "matrix": m.tolist(),
            "accuracy": float(np.trace(m) / max(m.sum(), 1))}


# --------------------------------------------------------------------------
# Training loop
# --------------------------------------------------------------------------
def make_loaders(
    data: dict,
    split: np.ndarray,
    batch: int = 128,
    domain: str = "all",
) -> Dict[str, DataLoader]:
    """Build train/val/heldout loaders.

    ``domain`` selects which scene type is included: ``chamber`` for the calibration
    rig only, ``field`` for plume scenes only, ``all`` for both. Keeping these
    separable is what makes the domain-gap comparison meaningful — Stage D must never
    see a plume, and both stages must be scored on exactly the same held-out plumes.
    """
    X = torch.from_numpy(data["X"].astype(np.float32))
    Y = torch.from_numpy(data["Y"])
    P = torch.from_numpy(data["P"])
    L = torch.from_numpy(data["path"])

    field_idx = data["kind_names"].index("field") if "field" in data["kind_names"] else -1
    is_field = data["kind"] == field_idx
    if domain == "chamber":
        allowed = ~is_field
    elif domain == "field":
        allowed = is_field
    else:
        allowed = np.ones_like(is_field, dtype=bool)

    loaders = {}
    for name in ("train", "val", "heldout"):
        idx = np.where((split == name) & allowed)[0]
        if len(idx) == 0:
            continue
        ds = TensorDataset(X[idx], Y[idx], P[idx], L[idx])
        loaders[name] = DataLoader(ds, batch_size=batch, shuffle=(name == "train"),
                                   drop_last=(name == "train" and len(idx) > batch))
    return loaders


@torch.no_grad()
def evaluate(model: nn.Module, loader: DataLoader) -> Dict[str, np.ndarray]:
    model.eval()
    probs, concs, ys, ps, ls, feats, logvars = [], [], [], [], [], [], []
    for x, y, p, l in loader:
        out = model(x, l)
        probs.append(torch.sigmoid(out["presence_logit"]).numpy())
        concs.append(out["conc"].numpy())
        logvars.append(out["log_var"].numpy())
        feats.append(out["features"].numpy())
        ys.append(y.numpy()); ps.append(p.numpy()); ls.append(l.numpy())
    return {
        "prob": np.concatenate(probs), "conc": np.concatenate(concs),
        "log_var": np.concatenate(logvars), "features": np.concatenate(feats),
        "y": np.concatenate(ys), "p": np.concatenate(ps), "path": np.concatenate(ls),
    }


def train_stage(
    spec: StageSpec,
    loaders: Dict[str, DataLoader],
    verbose: bool = True,
) -> Tuple[StageModel, List[dict]]:
    model = StageModel(spec)

    # Fit input standardisation and class balance on the training split only —
    # touching val or held-out here would leak their statistics into the model.
    xs, ps = [], []
    for x, _, p, _ in loaders["train"]:
        xs.append(x); ps.append(p)
    x_all = torch.cat(xs); p_all = torch.cat(ps)
    model.net.fit_input_stats(x_all)
    rate = p_all.mean(dim=0).clamp(0.01, 0.99)
    # Capped well below the raw inverse base rate. Full inverse weighting (up to 24x
    # for NH3) buys recall 1.0 at precision 0.09 — the head simply predicts the rare
    # species everywhere, which is worse than useless on an alarm panel.
    pos_weight = ((1.0 - rate) / rate).sqrt().clamp(1.0, 3.0).numpy()
    del xs, ps, x_all, p_all

    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=2.2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=2.2e-3, total_steps=spec.epochs * max(len(loaders["train"]), 1),
        pct_start=0.25,
    )
    crit = SpectraLoss(FULL_SCALE_PPM, pos_weight=pos_weight)
    history: List[dict] = []

    for epoch in range(spec.epochs):
        model.train()
        # Physics terms ramp in: a reconstruction loss against a randomly
        # initialised encoder is noise, and it destabilises the heads if applied
        # from step zero.
        pw = 0.0 if not spec.use_unmixing else float(np.clip((epoch - 1) / 5.0, 0.0, 1.0))
        agg = {"total": 0.0, "presence": 0.0, "conc": 0.0, "recon": 0.0,
               "abundance": 0.0, "consistency": 0.0}
        nb = 0
        for x, y, p, l in loaders["train"]:
            opt.zero_grad(set_to_none=True)
            out = model(x, l)
            losses = crit(out, y, p, x, l, physics_weight=pw)
            # Each stage optimises exactly the terms its architecture supports.
            # The unmixing-derived terms are literally zero-gradient without the
            # unmixing path, so including them would only pollute the reported loss.
            if spec.use_unmixing:
                loss = losses["total"]
            elif spec.use_regression:
                loss = crit.w_presence * losses["presence"] + crit.w_conc * losses["conc"]
            else:
                loss = crit.w_presence * losses["presence"]
            loss.backward()
            torch.nn.utils.clip_grad_norm_(params, 2.0)
            opt.step(); sched.step()
            for k in agg:
                agg[k] += float(losses[k])
            nb += 1

        row = {"epoch": epoch + 1, **{k: v / max(nb, 1) for k, v in agg.items()},
               "lr": sched.get_last_lr()[0], "physicsWeight": pw}
        if "val" in loaders:
            ev = evaluate(model, loaders["val"])
            cm = classification_metrics(ev["prob"], ev["p"])
            row["valF1"] = float(np.mean([c["f1"] for c in cm]))
            if spec.use_regression:
                rm = regression_metrics(decode_targets(ev["conc"]), decode_targets(ev["y"]))
                vals = [r["maePct"] for r in rm if r["maePct"] is not None]
                row["valMaePct"] = float(np.mean(vals)) if vals else None
        history.append(row)
        if verbose:
            extra = f" valF1={row.get('valF1', 0):.3f}"
            if row.get("valMaePct") is not None:
                extra += f" valMAE%={row['valMaePct']:.1f}"
            print(f"    [{spec.key}] epoch {epoch+1}/{spec.epochs} "
                  f"loss={row['total']:.4f}{extra}", flush=True)
    return model, history


# --------------------------------------------------------------------------
# Phase 5 — blind test and out-of-distribution scoring
# --------------------------------------------------------------------------
def build_blind_test(n: int = 220, resolution: int = RESOLUTION, seed: int = 999) -> dict:
    """Unknown mixtures at unknown concentrations, generated after training.

    Stands in for the Phase 5 blind test: a third party sets a mixture the model
    has never seen and the prediction is recorded before the reference value is
    revealed. Recipes are sampled freely rather than drawn from the recipe book.
    """
    from .dataset import SweepRenderer
    from .dataset import BACKGROUND_KEYS, DELTA_T_K, PATH_LENGTHS_M

    rng = np.random.default_rng(seed)
    renderer = SweepRenderer(resolution=resolution, camera_seed=4242)
    X = np.zeros((n, N_BANDS, resolution, resolution), dtype=np.float32)
    Y = np.zeros((n, N_GASES), dtype=np.float32)
    P = np.zeros((n, N_GASES), dtype=np.float32)
    L = np.zeros(n, dtype=np.float32)
    recipes: List[dict] = []

    for i in range(n):
        k = int(rng.integers(0, 4))                     # 0-3 species present
        conc = np.zeros(N_GASES, dtype=np.float32)
        picks = rng.choice(N_GASES, size=k, replace=False) if k else []
        for gi in picks:
            conc[gi] = float(rng.uniform(0.06, 1.0)) * FULL_SCALE_PPM[gi]
        cond = Condition(
            condition_id=90000 + i, recipe=f"blind-{i}", kind="blind", conc_ppm=conc,
            water_ppm=float(rng.choice([0.0, 8000.0, 22000.0])),
            path_length_m=float(rng.choice(PATH_LENGTHS_M)),
            delta_t_k=float(rng.choice(DELTA_T_K)),
            background=str(rng.choice(BACKGROUND_KEYS)),
            level=1.0,
        )
        X[i] = renderer.render(cond, 0, elapsed_min=float(rng.uniform(0, 30)))
        Y[i] = encode_targets(conc)
        P[i] = (conc >= PRESENCE_THRESHOLD_PPM).astype(np.float32)
        L[i] = cond.path_length_m
        recipes.append({
            "id": i,
            "gases": {GAS_KEYS[gi]: round(float(conc[gi]), 1) for gi in picks},
            "pathLengthM": cond.path_length_m, "deltaTK": cond.delta_t_k,
            "background": cond.background, "waterPpm": cond.water_ppm,
        })
    return {"X": X, "Y": Y, "P": P, "L": L, "recipes": recipes}


class OODDetector:
    """Mahalanobis distance in backbone feature space.

    Flags live frames that do not look like anything in the calibration set — the
    "out-of-distribution" indicator the Diagnostics panel shows. This is the
    honest response to a domain gap: rather than silently extrapolating, the
    system says it is operating outside its evidence.
    """

    def __init__(self, train_features: np.ndarray, shrinkage: float = 0.12):
        train_features = np.nan_to_num(train_features, nan=0.0, posinf=0.0, neginf=0.0)
        self.mean = train_features.mean(axis=0)
        centred = train_features - self.mean
        cov = np.cov(centred, rowvar=False)
        cov = (1 - shrinkage) * cov + shrinkage * np.eye(cov.shape[0]) * np.trace(cov) / cov.shape[0]
        self.inv_cov = np.linalg.pinv(cov)
        d = self.distance(train_features)
        self.p95 = float(np.percentile(d, 95))
        self.p99 = float(np.percentile(d, 99))
        self.median = float(np.median(d))

    def distance(self, features: np.ndarray) -> np.ndarray:
        c = features - self.mean
        return np.sqrt(np.maximum(np.einsum("ij,jk,ik->i", c, self.inv_cov, c), 0.0))

    def score(self, features: np.ndarray) -> np.ndarray:
        """0 = typical of training data, 1 = far outside it."""
        return np.clip((self.distance(features) - self.median) / max(self.p99 - self.median, 1e-6), 0, 3)
