"""Live inference: plume simulation -> preprocessing -> CNN -> dashboard payload.

This is the deployed data flow from Section 5, Phase 6, executed for real on every
frame: camera frames, edge preprocessing (radiometric correction and background
subtraction), CNN inference for gas identity and concentration, then buffering and
publication.

The model running here is Stage E from ``ml/run_training.py`` — the field-adapted
one. Its Stage D predecessor, trained on calibration-chamber data alone, scored 0.93
F1 in the chamber and 0.26 on held-out plumes; that collapse is the lab-to-field
domain gap the proposal's Phase 5 exists to find, and folding plume scenes into the
sweep is the fine-tuning step that closes it.

The OOD score reported alongside every frame is the system's own estimate of how far
outside its calibration it currently is. Its reference distribution is refitted by
``ml/refit_ood.py`` to match whatever the deployed model was trained on — a detector
calibrated on a narrower distribution than the model flags every real frame, and a
guard that is always on is a guard nobody reads.
"""
from __future__ import annotations

import base64
import math
import sys
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from spectra.dataset import PRESENCE_THRESHOLD_PPM, decode_targets
from spectra.model import SpectraNet
from spectra.scene import Camera, PlumeConditions, PlumeScene, optical_depth_from_frames
from spectra.spectral import (
    BAND_KEYS, CameraSpec, FULL_SCALE_PPM, GAS_BY_KEY, GAS_KEYS, N_BANDS, N_GASES,
)

from .config import ARTIFACTS, FRAME_RES, OVERLAY_RES

torch.set_num_threads(2)          # leave headroom for the web server


# --------------------------------------------------------------------------
# Scenarios — operating states the demo can be driven through
# --------------------------------------------------------------------------
@dataclass
class Scenario:
    key: str
    label: str
    description: str
    emission_ppm: Dict[str, float]
    exit_temp_k: float = 418.0
    ambient_k: float = 291.0
    wind_ms: float = 2.4
    turbulence: float = 1.0
    excess_o2_pct: float = 3.4
    air_fuel_ratio: float = 17.2
    flue_temp_c: float = 288.0
    firing_rate_pct: float = 72.0
    load_pct: float = 74.0
    days_since_service: int = 21
    expects: str = ""


SCENARIOS: List[Scenario] = [
    Scenario(
        key="nominal", label="Nominal operation",
        description="Well-tuned burner at steady load. Everything inside its window.",
        emission_ppm={"CO": 42.0, "CO2": 68000.0, "NO": 74.0, "NO2": 11.0,
                      "SO2": 38.0, "CH4": 22.0, "NH3": 2.4, "H2S": 0.6},
        excess_o2_pct=3.2, flue_temp_c=282.0, days_since_service=12,
        expects="No advisory beyond routine information.",
    ),
    Scenario(
        key="rich", label="Air-starved combustion",
        description="Combustion air has fallen below the knee of the CO curve.",
        emission_ppm={"CO": 1150.0, "CO2": 84000.0, "NO": 46.0, "NO2": 7.0,
                      "SO2": 44.0, "CH4": 190.0, "NH3": 1.8, "H2S": 1.2},
        excess_o2_pct=1.2, air_fuel_ratio=14.6, flue_temp_c=274.0,
        firing_rate_pct=88.0, load_pct=90.0, exit_temp_k=442.0,
        expects="COMB-01 — increase combustion air.",
    ),
    Scenario(
        key="fouled", label="Fouled burner",
        description="Ample oxygen, poor mixing. The lever that fixes the previous "
                    "case makes this one worse.",
        emission_ppm={"CO": 1250.0, "CO2": 52000.0, "NO": 58.0, "NO2": 9.0,
                      "SO2": 41.0, "CH4": 95.0, "NH3": 2.0, "H2S": 0.9},
        excess_o2_pct=6.4, air_fuel_ratio=21.8, flue_temp_c=304.0,
        days_since_service=78, turbulence=1.25,
        expects="COMB-02 — inspect burner, do NOT add air.",
    ),
    Scenario(
        key="thermal_nox", label="High-temperature NOx",
        description="High firing rate driving the thermal NOx pathway.",
        emission_ppm={"CO": 28.0, "CO2": 76000.0, "NO": 520.0, "NO2": 78.0,
                      "SO2": 52.0, "CH4": 14.0, "NH3": 3.1, "H2S": 0.5},
        excess_o2_pct=3.6, flue_temp_c=396.0, firing_rate_pct=97.0,
        load_pct=98.0, exit_temp_k=482.0, turbulence=1.35,
        expects="COMB-03 — thermal NOx mitigation.",
    ),
    Scenario(
        key="ammonia_slip", label="SCR ammonia slip",
        description="Reagent passing through unreacted while NOx removal stalls.",
        emission_ppm={"CO": 38.0, "CO2": 64000.0, "NO": 96.0, "NO2": 14.0,
                      "SO2": 47.0, "CH4": 18.0, "NH3": 105.0, "H2S": 0.7},
        excess_o2_pct=3.8, flue_temp_c=268.0, days_since_service=54,
        expects="SCR-01 — catalyst deactivation, not an injection error.",
    ),
    Scenario(
        key="sulfur", label="High-sulfur fuel batch",
        description="A fuel change no amount of combustion tuning will fix.",
        emission_ppm={"CO": 54.0, "CO2": 71000.0, "NO": 88.0, "NO2": 13.0,
                      "SO2": 415.0, "CH4": 26.0, "NH3": 2.2, "H2S": 14.0},
        excess_o2_pct=3.5, flue_temp_c=291.0,
        expects="FUEL-01 — fuel sulfur, check delivery records.",
    ),
    Scenario(
        key="methane_leak", label="Upstream methane leak",
        description="Raw fuel reaching the stack with no combustion signature. "
                    "The case only spatial imaging can localise.",
        emission_ppm={"CO": 36.0, "CO2": 58000.0, "NO": 62.0, "NO2": 9.0,
                      "SO2": 33.0, "CH4": 2400.0, "NH3": 1.6, "H2S": 2.1},
        excess_o2_pct=3.9, flue_temp_c=279.0, turbulence=1.5,
        expects="HC-01 — leak, not slip. Safety issue.",
    ),
    Scenario(
        key="low_contrast", label="Near-zero thermal contrast",
        description="Plume has cooled to ambient. The physics erases the gas — "
                    "the case where a low reading means nothing at all.",
        emission_ppm={"CO": 520.0, "CO2": 79000.0, "NO": 180.0, "NO2": 24.0,
                      "SO2": 96.0, "CH4": 140.0, "NH3": 6.0, "H2S": 3.0},
        exit_temp_k=293.0, ambient_k=291.0, excess_o2_pct=2.4,
        flue_temp_c=252.0, turbulence=0.7,
        expects="GUARD-CONTRAST — readings must not be trusted.",
    ),
    Scenario(
        key="efficiency", label="Over-aerated / efficiency headroom",
        description="Clean but wasteful: heat going up the stack as excess air.",
        emission_ppm={"CO": 18.0, "CO2": 41000.0, "NO": 52.0, "NO2": 8.0,
                      "SO2": 29.0, "CH4": 9.0, "NH3": 1.4, "H2S": 0.3},
        excess_o2_pct=7.8, air_fuel_ratio=24.1, flue_temp_c=316.0,
        load_pct=62.0, firing_rate_pct=58.0,
        expects="EFF-01 — reduce excess air, recover fuel.",
    ),
]

SCENARIO_BY_KEY = {s.key: s for s in SCENARIOS}


# --------------------------------------------------------------------------
# Engine
# --------------------------------------------------------------------------
class InferenceEngine:
    """Holds the trained model and drives the live simulation."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.model: Optional[SpectraNet] = None
        self.ood_mean: Optional[np.ndarray] = None
        self.ood_inv_cov: Optional[np.ndarray] = None
        self.ood_median = 0.0
        self.ood_p99 = 1.0
        self.model_version = "untrained"
        self.trained = False

        self.scene = PlumeScene(resolution=FRAME_RES, frames=96)
        self.camera = Camera(CameraSpec(resolution=FRAME_RES), seed=99)
        self._frame = 0
        self._load()

    # -- model ------------------------------------------------------------
    def _load(self) -> None:
        path = ARTIFACTS / "spectranet.pt"
        if not path.exists():
            return
        try:
            ckpt = torch.load(path, map_location="cpu", weights_only=False)
            model = SpectraNet()
            model.load_state_dict(ckpt["state_dict"])
            model.eval()
            self.model = model
            ood = ckpt.get("ood", {})
            self.ood_mean = np.array(ood.get("mean", []), dtype=np.float64)
            self.ood_inv_cov = np.array(ood.get("inv_cov", []), dtype=np.float64)
            self.ood_median = float(ood.get("median", 0.0))
            self.ood_p99 = float(ood.get("p99", 1.0))
            self.model_version = f"spectranet-1.0 ({path.stat().st_size // 1024} kB)"
            self.trained = True
        except Exception as exc:                                # noqa: BLE001
            print(f"[inference] could not load model: {exc}")

    def reload(self) -> bool:
        with self.lock:
            self._load()
        return self.trained

    # -- simulation -------------------------------------------------------
    def render(self, scenario_key: str, frame: Optional[int] = None) -> dict:
        sc = SCENARIO_BY_KEY.get(scenario_key, SCENARIOS[0])
        if frame is None:
            self._frame += 1
            frame = self._frame
        cond = PlumeConditions(
            emission_ppm=sc.emission_ppm, exit_temp_k=sc.exit_temp_k,
            ambient_k=sc.ambient_k, wind_ms=sc.wind_ms, turbulence=sc.turbulence,
            seed=17,
        )
        scene = self.scene.render(cond, frame)

        # Background reference: the same scene with no plume. In the field this is a
        # plume-free frame captured during a lull, which is standard OGI practice —
        # the difference image is what makes the gas signal tractable.
        clean_cond = PlumeConditions(
            emission_ppm={k: 0.0 for k in sc.emission_ppm},
            exit_temp_k=sc.exit_temp_k, ambient_k=sc.ambient_k,
            wind_ms=sc.wind_ms, turbulence=sc.turbulence, seed=17,
        )
        clean = self.scene.render(clean_cond, frame)

        cap = self.camera.capture(scene["radiance"], elapsed_min=(frame % 240) * 0.05)
        ref = self.camera.capture(clean["radiance"], elapsed_min=(frame % 240) * 0.05)
        od = optical_depth_from_frames(cap["corrected"], ref["corrected"])
        return {"scene": scene, "capture": cap, "od": od, "scenario": sc}

    # -- inference --------------------------------------------------------
    @torch.no_grad()
    def infer(self, od: np.ndarray, path_length_m: float) -> dict:
        """Run the CNN. Scalars at training resolution, overlay at display resolution."""
        x = torch.from_numpy(np.transpose(od, (2, 0, 1))[None]).float()

        if self.model is None:
            zeros = np.zeros(N_GASES, dtype=np.float32)
            return {
                "ppm": zeros, "prob": zeros, "sigma": zeros,
                "overlay": np.zeros((N_GASES, OVERLAY_RES, OVERLAY_RES), dtype=np.float32),
                "delta_t": np.zeros((OVERLAY_RES, OVERLAY_RES), dtype=np.float32),
                "ood": 0.0, "physics_ppm": zeros,
            }

        # Scalar heads: the backbone was trained on 32x32 chamber frames, so the
        # live frame is average-pooled to that scale rather than fed at 96x96.
        x32 = torch.nn.functional.adaptive_avg_pool2d(x, 32)
        L = torch.tensor([path_length_m], dtype=torch.float32)
        out = self.model(x32, L)

        ppm = decode_targets(out["conc"].numpy())[0]
        prob = torch.sigmoid(out["presence_logit"]).numpy()[0]
        # Predictive standard deviation, propagated from normalised log space to ppm.
        log_fs = np.log1p(FULL_SCALE_PPM)
        sigma_norm = np.exp(0.5 * out["log_var"].numpy()[0])
        sigma_ppm = sigma_norm * log_fs * (ppm + 1.0)
        physics_ppm = decode_targets(out["physics_conc"].numpy())[0]

        # Spatial overlay: the unmixing head is 1x1-convolutional, so it runs at
        # whatever resolution it is handed. Trained at 32, evaluated at 48 here.
        xo = torch.nn.functional.adaptive_avg_pool2d(x, OVERLAY_RES)
        xo_norm = (xo - self.model.input_mean) / self.model.input_std
        cd, dt = self.model.unmix(xo_norm)
        overlay = (cd[0].numpy() / max(path_length_m, 1e-3))

        ood = 0.0
        if self.ood_mean is not None and self.ood_mean.size:
            f = out["features"].numpy()[0].astype(np.float64) - self.ood_mean
            d = float(np.sqrt(max(f @ self.ood_inv_cov @ f, 0.0)))
            ood = (d - self.ood_median) / max(self.ood_p99 - self.ood_median, 1e-6)

        return {
            "ppm": ppm, "prob": prob, "sigma": sigma_ppm,
            "overlay": overlay, "delta_t": dt[0, 0].numpy(),
            "ood": float(np.clip(ood, 0.0, 3.0)), "physics_ppm": physics_ppm,
        }

    # -- payload ----------------------------------------------------------
    def frame_payload(self, scenario_key: str, path_length_m: float = 2.6) -> dict:
        with self.lock:
            r = self.render(scenario_key)
            pred = self.infer(r["od"], path_length_m)

        sc = r["scenario"]
        scene = r["scene"]
        # Broadband apparent temperature, for the thermal image the operator sees.
        thermal = r["capture"]["corrected"][:, :, BAND_KEYS.index("B2")]
        lo, hi = float(np.percentile(thermal, 1)), float(np.percentile(thermal, 99.6))
        img = np.clip((thermal - lo) / max(hi - lo, 1e-6) * 255.0, 0, 255).astype(np.uint8)

        # True in-plume concentration, for the honest error readout the demo shows.
        mask = scene["shape"] > 0.35
        truth = {}
        for i, g in enumerate(GAS_KEYS):
            c = scene["concentration"][:, :, i]
            truth[g] = float(c[mask].mean()) if mask.any() else 0.0

        contrast = float(np.mean(scene["gas_temp"][mask] - scene["bg_temp"][mask])) if mask.any() else 0.0

        overlays, spatial_ppm = {}, {}
        for i, g in enumerate(GAS_KEYS):
            m = pred["overlay"][i]
            top = float(np.percentile(m, 99.0)) or 1.0
            spatial_ppm[g] = float(np.percentile(m, 98.0))
            overlays[g] = {
                "data": base64.b64encode(
                    np.clip(m / max(top, 1e-6) * 255.0, 0, 255).astype(np.uint8).tobytes()
                ).decode("ascii"),
                "peakPpm": round(top, 2),
            }

        gases = []
        for i, g in enumerate(GAS_KEYS):
            meta = GAS_BY_KEY[g]
            # The regression head is the reported value. It is supervised directly on
            # plume-core concentration in the field portion of the sweep, so it learns
            # the plume's spatial statistics rather than having to be corrected for
            # them. The unmixing head's 98th-percentile column density is kept
            # alongside as an independent spatial cross-check: before field adaptation
            # it was the better of the two, and the pair disagreeing is a useful signal.
            gases.append({
                "gas": g,
                "ppm": round(float(pred["ppm"][i]), 2),
                "spatialPpm": round(spatial_ppm[g], 2),
                "truthPpm": round(truth[g], 2),
                "confidence": round(float(pred["prob"][i]), 3),
                "sigmaPpm": round(float(pred["sigma"][i]), 2),
                "physicsPpm": round(float(pred["physics_ppm"][i]), 2),
                "detected": bool(pred["prob"][i] >= 0.5),
                "limitPpm": meta.limit_ppm,
                "color": meta.color,
            })

        return {
            "frame": self._frame,
            "scenario": {"key": sc.key, "label": sc.label, "description": sc.description,
                         "expects": sc.expects},
            "thermal": {
                "width": FRAME_RES, "height": FRAME_RES,
                "data": base64.b64encode(img.tobytes()).decode("ascii"),
                "minK": round(lo, 2), "maxK": round(hi, 2),
            },
            "overlays": {"resolution": OVERLAY_RES, "gases": overlays},
            "gases": gases,
            "diagnostics": {
                "thermalContrastK": round(contrast, 2),
                "estimatedContrastK": round(float(np.mean(pred["delta_t"])), 2),
                "oodScore": round(pred["ood"], 3),
                "pathLengthM": path_length_m,
                "modelVersion": self.model_version,
                "trained": self.trained,
            },
            "process": {
                "excessO2Pct": sc.excess_o2_pct,
                "airFuelRatio": sc.air_fuel_ratio,
                "flueTempC": sc.flue_temp_c,
                "firingRatePct": sc.firing_rate_pct,
                "loadPct": sc.load_pct,
                "daysSinceService": sc.days_since_service,
            },
        }


ENGINE = InferenceEngine()
