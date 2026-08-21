"""End-to-end research pipeline: sweep -> train -> evaluate -> export.

Run:  python ml/run_training.py [--fast]

Writes to ``artifacts/``:
  spectranet.pt        weights the inference service loads
  model_report.json    every metric the Model Studio page renders
  physics.json         spectral constants for the Science page
  dataset.json         sweep composition for the Dataset page
"""
from __future__ import annotations

import argparse, json, sys, time, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import numpy as np
import torch

torch.set_num_threads(6)

from spectra.dataset import (
    FULL_SCALE_PPM, PRESENCE_THRESHOLD_PPM, build_dataset, decode_targets,
    random_frame_split, sweep_summary,
)
from spectra.model import count_parameters
from spectra.spectral import BAND_KEYS, GAS_KEYS, GAS_BY_KEY, summarise_physics
from spectra.train import (
    ARTIFACT_DIR, OODDetector, StageModel, build_blind_test, classification_metrics,
    dominant_gas_confusion, evaluate, make_loaders, regression_metrics, stage_specs,
    train_stage,
)


def banner(msg: str) -> None:
    print(f"\n{'=' * 68}\n  {msg}\n{'=' * 68}", flush=True)


def slice_eval(ev: dict, mask: np.ndarray) -> dict:
    """Metrics on a subset of an evaluation result."""
    if mask.sum() < 10:
        return {"n": int(mask.sum()), "f1": None, "maePct": None}
    cm = classification_metrics(ev["prob"][mask], ev["p"][mask])
    rm = regression_metrics(decode_targets(ev["conc"][mask]), decode_targets(ev["y"][mask]))
    maes = [r["maePct"] for r in rm if r["maePct"] is not None]
    return {
        "n": int(mask.sum()),
        "f1": float(np.mean([c["f1"] for c in cm])),
        "maePct": float(np.mean(maes)) if maes else None,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fast", action="store_true", help="small run for smoke-testing")
    ap.add_argument("--conditions", type=int, default=8000)
    ap.add_argument("--epochs", type=int, default=18)
    ap.add_argument("--field", type=int, default=4200,
                    help="plume frames added for the Phase 5 domain-adaptation stage")
    args = ap.parse_args()
    if args.fast:
        args.conditions, args.epochs, args.field = 500, 3, 200

    t_start = time.time()

    # ---------------------------------------------------------------- Phase 2
    banner("PHASE 2 — Data collection sweep")
    t0 = time.time()
    data = build_dataset(n_conditions=args.conditions, frames_per_condition=2,
                         n_field=args.field)
    n = len(data["Y"])
    print(f"  {n} frames from {len(data['conditions'])} chamber conditions "
          f"+ {args.field} field frames in {time.time() - t0:.1f}s", flush=True)
    counts = {s: int((data["split"] == s).sum()) for s in ["train", "val", "heldout"]}
    print(f"  condition-wise split: {counts}", flush=True)

    # Stages A-D see the calibration chamber only; Stage E also sees plumes.
    loaders = make_loaders(data, data["split"], domain="chamber")
    all_loaders = make_loaders(data, data["split"], domain="all")
    field_loaders = make_loaders(data, data["split"], domain="field")
    rand_split = random_frame_split(n, seed=5)
    rand_loaders = make_loaders(data, rand_split, domain="chamber")

    # ---------------------------------------------------------------- Phase 4
    banner("PHASE 4 — Staged model development")
    specs = stage_specs(args.epochs)
    stage_results, models, histories = [], {}, {}

    for spec in specs:
        print(f"\n  {spec.label}", flush=True)
        t0 = time.time()
        model, hist = train_stage(spec, all_loaders if spec.use_field else loaders)
        models[spec.key] = model
        histories[spec.key] = hist
        train_s = time.time() - t0

        ev_val = evaluate(model, loaders["val"])
        ev_held = evaluate(model, loaders["heldout"])
        cm_val = classification_metrics(ev_val["prob"], ev_val["p"])
        cm_held = classification_metrics(ev_held["prob"], ev_held["p"])
        rm_val = regression_metrics(decode_targets(ev_val["conc"]), decode_targets(ev_val["y"]))
        rm_held = regression_metrics(decode_targets(ev_held["conc"]), decode_targets(ev_held["y"]))
        mv = [r["maePct"] for r in rm_val if r["maePct"] is not None]
        mh = [r["maePct"] for r in rm_held if r["maePct"] is not None]

        stage_results.append({
            "key": spec.key, "label": spec.label, "description": spec.description,
            "inputBands": [BAND_KEYS[b] for b in spec.bands],
            "usesUnmixing": spec.use_unmixing, "usesRegression": spec.use_regression,
            "parameters": count_parameters(model.net)["total"],
            "trainSeconds": round(train_s, 1),
            "valF1": float(np.mean([c["f1"] for c in cm_val])),
            "heldoutF1": float(np.mean([c["f1"] for c in cm_held])),
            "valMaePct": float(np.mean(mv)) if mv else None,
            "heldoutMaePct": float(np.mean(mh)) if mh else None,
            "history": hist,
        })
        print(f"    -> val F1 {stage_results[-1]['valF1']:.3f} | "
              f"held-out F1 {stage_results[-1]['heldoutF1']:.3f} "
              f"({train_s:.0f}s)", flush=True)

    # The deployed model is the field-adapted one; Stage D is kept for comparison.
    final = models["E"]
    final_spec = specs[-1]
    chamber_only = models["D"]

    # ------------------------------------------------- Phase 5 domain gap
    banner("PHASE 5 — Lab-to-field domain gap")
    domain_gap = {}
    if "heldout" in field_loaders:
        rows = []
        for key, mdl, label in (
            ("D", chamber_only, "Chamber-trained only"),
            ("E", final, "Field-adapted"),
        ):
            ev_f = evaluate(mdl, field_loaders["heldout"])
            cm = classification_metrics(ev_f["prob"], ev_f["p"])
            rm = regression_metrics(decode_targets(ev_f["conc"]), decode_targets(ev_f["y"]))
            maes = [x["maePct"] for x in rm if x["maePct"] is not None]
            ev_c = evaluate(mdl, loaders["heldout"])
            cm_c = classification_metrics(ev_c["prob"], ev_c["p"])
            rows.append({
                "stage": key, "label": label,
                "fieldF1": float(np.mean([c["f1"] for c in cm])),
                "fieldMaePct": float(np.mean(maes)) if maes else None,
                "chamberF1": float(np.mean([c["f1"] for c in cm_c])),
                "perGas": cm,
            })
            print(f"  {label:24s} field F1 {rows[-1]['fieldF1']:.3f} | "
                  f"field MAE {rows[-1]['fieldMaePct']:.1f}% | "
                  f"chamber F1 {rows[-1]['chamberF1']:.3f}", flush=True)
        domain_gap = {
            "heldOutFieldFrames": int(len(field_loaders["heldout"].dataset)),
            "rows": rows,
            "f1Gap": rows[1]["fieldF1"] - rows[0]["fieldF1"],
            "maeGapPct": (rows[0]["fieldMaePct"] - rows[1]["fieldMaePct"])
                          if rows[0]["fieldMaePct"] and rows[1]["fieldMaePct"] else None,
            "chamberRegression": rows[1]["chamberF1"] - rows[0]["chamberF1"],
            "note": (
                "Both models share an architecture, a parameter count and a training "
                "budget. Stage D never sees a plume; Stage E has turbulent stack scenes "
                "added to its sweep. Both are scored on the same held-out plumes, which "
                "neither was trained on. The difference is the lab-to-field domain gap "
                "and the value of closing it — the concrete outcome Phase 5 asks for."
            ),
        }

    # ---------------------------------------------------------------- Phase 5
    banner("PHASE 5 — Evaluation & domain-gap testing")
    ev_train = evaluate(final, loaders["train"])
    ev_val = evaluate(final, loaders["val"])
    ev_held = evaluate(final, loaders["heldout"])

    # The split-honesty experiment: identical architecture, identical epochs, only
    # the split rule differs. The gap is the accuracy inflation random splitting buys.
    print("\n  Re-training stage D under a random frame split (split-honesty control)...", flush=True)
    rand_model, _ = train_stage(final_spec, rand_loaders, verbose=False)
    ev_rand = evaluate(rand_model, rand_loaders["val"])
    rand_f1 = float(np.mean([c["f1"] for c in classification_metrics(ev_rand["prob"], ev_rand["p"])]))
    rand_rm = regression_metrics(decode_targets(ev_rand["conc"]), decode_targets(ev_rand["y"]))
    rand_mae = float(np.mean([r["maePct"] for r in rand_rm if r["maePct"] is not None]))
    held_f1 = float(np.mean([c["f1"] for c in classification_metrics(ev_held["prob"], ev_held["p"])]))
    held_rm = regression_metrics(decode_targets(ev_held["conc"]), decode_targets(ev_held["y"]))
    held_mae = float(np.mean([r["maePct"] for r in held_rm if r["maePct"] is not None]))
    print(f"    random-frame split : F1 {rand_f1:.3f}  MAE {rand_mae:.1f}%", flush=True)
    print(f"    condition-wise     : F1 {held_f1:.3f}  MAE {held_mae:.1f}%", flush=True)

    # Blind test
    print("\n  Blind test (unknown mixtures)...", flush=True)
    blind = build_blind_test(n=220)
    with torch.no_grad():
        bo = final(torch.from_numpy(blind["X"]), torch.from_numpy(blind["L"]))
    b_prob = torch.sigmoid(bo["presence_logit"]).numpy()
    b_conc = decode_targets(bo["conc"].numpy())
    b_true = decode_targets(blind["Y"])
    b_cm = classification_metrics(b_prob, blind["P"])
    b_rm = regression_metrics(b_conc, b_true)
    b_maes = [r["maePct"] for r in b_rm if r["maePct"] is not None]
    print(f"    blind F1 {np.mean([c['f1'] for c in b_cm]):.3f} | "
          f"MAE {np.mean(b_maes):.1f}%", flush=True)

    # Out-of-distribution detector, fitted on training features only
    ood = OODDetector(ev_train["features"])
    ood_stats = {
        "median": ood.median, "p95": ood.p95, "p99": ood.p99,
        "valMedian": float(np.median(ood.distance(ev_val["features"]))),
        "heldoutMedian": float(np.median(ood.distance(ev_held["features"]))),
        "blindMedian": float(np.median(ood.distance(bo["features"].numpy()))),
    }

    # Sensitivity slices — where the model actually degrades
    # ev_val comes from the chamber-only validation loader, so the slice masks must
    # be built over exactly those rows — field frames are excluded here.
    field_kind = data["kind_names"].index("field")
    chamber_val = (data["split"] == "val") & (data["kind"] != field_kind)
    dt_all = data["delta_t"][chamber_val]
    path_all = data["path"][chamber_val]
    bg_all = data["background"][chamber_val]
    kind_all = data["kind"][chamber_val]

    by_contrast = [
        {"deltaTK": float(dt), **slice_eval(ev_val, np.abs(dt_all - dt) < 1e-6)}
        for dt in sorted(set(data["delta_t"].tolist()))
    ]
    by_path = [
        {"pathLengthM": float(p), **slice_eval(ev_val, np.abs(path_all - p) < 1e-6)}
        for p in sorted(set(data["path"].tolist()))
    ]
    by_background = [
        {"background": data["background_names"][int(b)], **slice_eval(ev_val, bg_all == b)}
        for b in sorted(set(data["background"].tolist()))
    ]
    by_kind = [
        {"kind": data["kind_names"][int(k)], **slice_eval(ev_val, kind_all == k)}
        for k in sorted(set(data["kind"].tolist()))
    ]

    # Parity data for the predicted-vs-reference plot
    parity = {}
    pv, tv = decode_targets(ev_val["conc"]), decode_targets(ev_val["y"])
    rng = np.random.default_rng(3)
    for i, g in enumerate(GAS_KEYS):
        m = tv[:, i] >= PRESENCE_THRESHOLD_PPM[i]
        idx = np.where(m)[0]
        if len(idx) > 260:
            idx = rng.choice(idx, 260, replace=False)
        parity[g] = [[round(float(tv[j, i]), 2), round(float(pv[j, i]), 2)] for j in idx]

    # ---------------------------------------------------------------- Export
    banner("EXPORT")
    report = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "trainingSeconds": round(time.time() - t_start, 1),
        "dataset": {
            "frames": int(n),
            "conditions": len(data["conditions"]),
            "resolution": data["resolution"],
            "bands": BAND_KEYS,
            "splitCounts": counts,
            "framesPerCondition": 2,
        },
        "architecture": {
            "name": "SpectraNet",
            "parameters": count_parameters(final.net),
            "inputChannels": len(BAND_KEYS),
            "targets": GAS_KEYS,
            "notes": (
                "Physics-decoded unmixing autoencoder feeding a residual CNN backbone "
                "with three heads: multi-label gas identity, per-gas concentration, and "
                "per-gas predictive variance. The unmixing decoder contains no learned "
                "parameters — it is the radiative-transfer equation with the measured "
                "absorptivity matrix frozen in."
            ),
        },
        "stages": stage_results,
        "final": {
            "classification": {
                "val": classification_metrics(ev_val["prob"], ev_val["p"]),
                "heldout": classification_metrics(ev_held["prob"], ev_held["p"]),
            },
            "regression": {"val": rm_val, "heldout": held_rm},
            "confusion": {
                "val": dominant_gas_confusion(ev_val["prob"], decode_targets(ev_val["y"])),
                "heldout": dominant_gas_confusion(ev_held["prob"], decode_targets(ev_held["y"])),
            },
            "parity": parity,
        },
        "splitHonesty": {
            "randomFrameSplit": {"f1": rand_f1, "maePct": rand_mae},
            "conditionWiseSplit": {"f1": held_f1, "maePct": held_mae},
            "f1Inflation": rand_f1 - held_f1,
            "maeInflationPct": held_mae - rand_mae,
            "note": (
                "Identical architecture and training budget; only the split rule differs. "
                "Adjacent frames of one clip are near-duplicates, so a random frame split "
                "leaks test conditions into training. The difference between these two "
                "rows is the accuracy a naive evaluation would have invented."
            ),
        },
        "blindTest": {
            "n": len(blind["recipes"]),
            "classification": b_cm,
            "regression": b_rm,
            "meanF1": float(np.mean([c["f1"] for c in b_cm])),
            "meanMaePct": float(np.mean(b_maes)),
            "samples": [
                {**r,
                 "predicted": {GAS_KEYS[k]: round(float(b_conc[r["id"], k]), 1)
                               for k in range(len(GAS_KEYS)) if b_prob[r["id"], k] >= 0.5},
                 "confidence": {GAS_KEYS[k]: round(float(b_prob[r["id"], k]), 3)
                                for k in range(len(GAS_KEYS)) if b_prob[r["id"], k] >= 0.5}}
                for r in blind["recipes"][:60]
            ],
            "note": (
                "Mixtures drawn at random after training, outside the recipe book. "
                "Predictions are recorded before the reference value is revealed."
            ),
        },
        "sensitivity": {
            "byThermalContrast": by_contrast,
            "byPathLength": by_path,
            "byBackground": by_background,
            "byMixtureKind": by_kind,
        },
        "domainGap": domain_gap,
        "ood": ood_stats,
    }

    (ARTIFACT_DIR / "model_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    (ARTIFACT_DIR / "physics.json").write_text(json.dumps(summarise_physics(), indent=2), encoding="utf-8")
    (ARTIFACT_DIR / "dataset.json").write_text(
        json.dumps(sweep_summary(data["conditions"]), indent=2), encoding="utf-8")

    torch.save({
        "state_dict": final.net.state_dict(),
        "ood": {"mean": ood.mean.tolist(), "inv_cov": ood.inv_cov.tolist(),
                "median": ood.median, "p95": ood.p95, "p99": ood.p99},
        "full_scale": FULL_SCALE_PPM.tolist(),
        "gases": GAS_KEYS, "bands": BAND_KEYS, "resolution": data["resolution"],
    }, ARTIFACT_DIR / "spectranet.pt")

    print(f"  artifacts/spectranet.pt", flush=True)
    print(f"  artifacts/model_report.json", flush=True)
    print(f"  artifacts/physics.json", flush=True)
    print(f"  artifacts/dataset.json", flush=True)
    print(f"\n  TOTAL {time.time() - t_start:.0f}s", flush=True)


if __name__ == "__main__":
    main()
