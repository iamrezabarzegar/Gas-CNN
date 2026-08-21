"""Refit the out-of-distribution detector on the deployment distribution.

The OOD detector answers "does this frame look like anything the model was
calibrated on?" — so its reference distribution has to be the data the *deployed*
model was trained on. The training run fits it on chamber features only, which was
correct while the deployed model was chamber-trained. Once Stage E adds field
scenes, a chamber-only reference flags every real plume as out-of-distribution and
the guard fires permanently, which is worse than useless: a warning that is always
on is a warning nobody reads.

This refits against chamber + field without retraining the network, then rewrites
the OOD block in both the checkpoint and the model report.
"""
from __future__ import annotations

import json, sys, time, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import numpy as np
import torch

torch.set_num_threads(6)

from spectra.dataset import build_dataset
from spectra.model import SpectraNet
from spectra.train import ARTIFACT_DIR, OODDetector

t0 = time.time()
ckpt = torch.load(ARTIFACT_DIR / "spectranet.pt", map_location="cpu", weights_only=False)
model = SpectraNet()
model.load_state_dict(ckpt["state_dict"])
model.eval()

print("Rendering a reference sample of the deployment distribution...", flush=True)
data = build_dataset(n_conditions=1400, frames_per_condition=2, n_field=1400, verbose=False)

X = torch.from_numpy(data["X"].astype(np.float32))
L = torch.from_numpy(data["path"])
feats = []
with torch.no_grad():
    for i in range(0, len(X), 256):
        feats.append(model(X[i:i + 256], L[i:i + 256])["features"].numpy())
features = np.concatenate(feats)

field_kind = data["kind_names"].index("field")
is_field = data["kind"] == field_kind
print(f"  {len(features)} frames  ({int((~is_field).sum())} chamber, {int(is_field.sum())} field)")

ood = OODDetector(features)
d_all = ood.distance(features)
print(f"  median {ood.median:.2f}  p95 {ood.p95:.2f}  p99 {ood.p99:.2f}")
print(f"  chamber median {np.median(d_all[~is_field]):.2f} | field median {np.median(d_all[is_field]):.2f}")
frac = float((ood.score(features) > 1.0).mean())
print(f"  fraction of in-distribution frames that would trip the guard: {frac * 100:.1f}%")

ckpt["ood"] = {"mean": ood.mean.tolist(), "inv_cov": ood.inv_cov.tolist(),
               "median": ood.median, "p95": ood.p95, "p99": ood.p99}
torch.save(ckpt, ARTIFACT_DIR / "spectranet.pt")

report_path = ARTIFACT_DIR / "model_report.json"
if report_path.exists():
    report = json.loads(report_path.read_text(encoding="utf-8"))
    report["ood"] = {
        "median": ood.median, "p95": ood.p95, "p99": ood.p99,
        "chamberMedian": float(np.median(d_all[~is_field])),
        "fieldMedian": float(np.median(d_all[is_field])),
        "referenceDistribution": "chamber + field (matches the deployed model)",
        "falseTripRate": frac,
    }
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

print(f"Updated artifacts in {time.time() - t0:.0f}s", flush=True)
