"""Physics sanity checks. Run before trusting anything downstream."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import numpy as np
from spectra.spectral import (
    ABSORPTIVITY, BANDS, GAS_KEYS, N_GASES, CameraSpec,
    absorptivity_for, band_radiance, detection_floor_ppm_m,
    observed_radiance, planck_radiance, spectral_condition_number, transmittance,
)
from spectra.scene import ChamberScene, ChamberConditions, Camera, optical_depth_from_frames

FAIL = []
def check(name, cond, detail=""):
    print(f"  {'PASS' if cond else 'FAIL'}  {name}{('  -> ' + detail) if detail else ''}")
    if not cond:
        FAIL.append(name)

def conc(**kw):
    c = np.zeros(N_GASES)
    for k, v in kw.items():
        c[GAS_KEYS.index(k)] = v
    return c

print("\n[1] Planck radiance")
b300 = planck_radiance(4.26e-6, 300.0)
b400 = planck_radiance(4.26e-6, 400.0)
check("radiance increases with temperature", b400 > b300, f"{b300:.3e} -> {b400:.3e}")
check("magnitude is physical at 4.26um/300K", 1e5 < b300 < 1e7, f"{b300:.3e} W/m2/sr/m")
# Wien: peak of 300K blackbody near 9.66 um
lams = np.linspace(1e-6, 30e-6, 4000)
peak = lams[np.argmax(planck_radiance(lams, 300.0))] * 1e6
check("Wien displacement law reproduced", abs(peak - 9.66) < 0.15, f"peak at {peak:.2f} um (expect 9.66)")

print("\n[2] IR-inactive species")
check("O2 absorptivity is exactly zero in all bands", np.all(absorptivity_for("O2") == 0.0))
check("N2 absorptivity is exactly zero in all bands", np.all(absorptivity_for("N2") == 0.0))
check("O2 absent from the CNN target vector", "O2" not in GAS_KEYS, f"targets = {GAS_KEYS}")
check("O2 detection floor is infinite at any contrast",
      detection_floor_ppm_m("O2", 20.0, CameraSpec()) == float("inf"))

print("\n[3] Beer-Lambert scaling")
t1 = transmittance(conc(CO=100.0), 1.0)
t2 = transmittance(conc(CO=200.0), 1.0)
od1, od2 = -np.log(t1[3]), -np.log(t2[3])
check("doubling concentration doubles optical depth", abs(od2 / od1 - 2.0) < 1e-9, f"{od1:.4f} -> {od2:.4f}")
tL = transmittance(conc(CO=100.0), 2.0)
check("doubling path length doubles optical depth", abs(-np.log(tL[3]) / od1 - 2.0) < 1e-9)
check("concentration-path product is what matters",
      np.allclose(transmittance(conc(CO=200.0), 1.0), transmittance(conc(CO=100.0), 2.0)))
check("transmittance bounded in (0, 1]", 0 < t1.min() and t1.max() <= 1.0)

print("\n[4] Thermal contrast is the gate on visibility")
c = conc(CO=800.0, CO2=40000.0)
r_zero = observed_radiance(c, 1.0, gas_temp_k=300.0, background_temp_k=300.0, background_emissivity=1.0)
r_ref  = observed_radiance(np.zeros(N_GASES), 1.0, gas_temp_k=300.0, background_temp_k=300.0, background_emissivity=1.0)
check("zero thermal contrast -> zero gas signal",
      np.allclose(r_zero, r_ref, rtol=1e-12), f"max |diff| = {np.abs(r_zero - r_ref).max():.3e}")
sig = []
for dt in [0.0, 2.0, 5.0, 10.0, 20.0, 40.0]:
    rg = observed_radiance(c, 1.0, 300.0 + dt, 300.0, 1.0)
    rb = observed_radiance(np.zeros(N_GASES), 1.0, 300.0 + dt, 300.0, 1.0)
    sig.append(abs(rg[3] - rb[3]) / rb[3])
check("signal grows monotonically with |thermal contrast|", all(np.diff(sig) > 0),
      "contrast fractions " + ", ".join(f"{s:.4f}" for s in sig))
r_cold = observed_radiance(c, 1.0, 285.0, 305.0, 1.0)
r_hot  = observed_radiance(c, 1.0, 325.0, 305.0, 1.0)
r_none = observed_radiance(np.zeros(N_GASES), 1.0, 300.0, 305.0, 1.0)
check("cold gas on hot background reads dark (absorption)", r_cold[3] < r_none[3])
check("hot gas on cold background reads bright (emission)", r_hot[3] > r_none[3])

print("\n[5] Spectral separability")
sel = ABSORPTIVITY / ABSORPTIVITY.sum(axis=1, keepdims=True)
for g, b in [("CO", "B4"), ("CO2", "B3"), ("CH4", "B1"), ("SO2", "B7"), ("NH3", "B8"), ("NO", "B5"), ("NO2", "B6")]:
    gi, bi = GAS_KEYS.index(g), [x.key for x in BANDS].index(b)
    check(f"{g} peaks in its design band {b}", int(np.argmax(ABSORPTIVITY[gi])) == bi)
cross = ABSORPTIVITY[GAS_KEYS.index("CO2"), 3] / ABSORPTIVITY[GAS_KEYS.index("CO"), 3]
check("CO2 measurably contaminates the CO band (mixtures are hard)", 0.01 < cross < 0.5, f"ratio {cross:.3f}")
cn = spectral_condition_number()
check("absorptivity matrix is ill-conditioned (motivates learned unmixing)", cn > 50, f"cond = {cn:.1f}")

print("\n[6] Detection floor ordering")
cam = CameraSpec()
f_co_hi = detection_floor_ppm_m("CO", 20.0, cam)
f_co_lo = detection_floor_ppm_m("CO", 3.0, cam)
f_h2s   = detection_floor_ppm_m("H2S", 20.0, cam)
check("lower thermal contrast raises the detection floor", f_co_lo > f_co_hi, f"{f_co_hi:.1f} -> {f_co_lo:.1f} ppm*m")
check("H2S floor far worse than CO (the 'hard case')", f_h2s > 5 * f_co_hi, f"CO {f_co_hi:.1f} vs H2S {f_h2s:.1f} ppm*m")
check("zero contrast -> infinite floor", detection_floor_ppm_m("CO", 0.0, cam) == float("inf"))

print("\n[7] Chamber render + preprocessing")
sc = ChamberScene(48)
gas = sc.render(ChamberConditions(conc(CO=600.0), 1.0, 18.0, "painted_steel", seed=3))
empty = sc.render(ChamberConditions(np.zeros(N_GASES), 1.0, 18.0, "painted_steel", seed=3))
check("radiance frame shape is (48,48,8)", gas["radiance"].shape == (48, 48, 8), str(gas["radiance"].shape))
check("radiance finite and positive", np.all(np.isfinite(gas["radiance"])) and gas["radiance"].min() > 0)
cam_ = Camera(seed=1)
fg = cam_.capture(gas["radiance"]); fe = cam_.capture(empty["radiance"])
od = optical_depth_from_frames(fg["corrected"], fe["corrected"])
co_od = od[20:28, 20:28, 3].mean()
off_od = od[20:28, 20:28, 7].mean()
check("CO band shows optical depth in the difference image", abs(co_od) > 0.02, f"B4 od = {co_od:.4f}")
check("unrelated LWIR band stays near zero", abs(off_od) < abs(co_od) * 0.5, f"B8 od = {off_od:.4f}")
nuc_err = np.abs(fg["corrected"] - fg["truth_bt"]).mean()
raw_err = np.abs(fg["raw"] - fg["truth_bt"]).mean()
check("non-uniformity correction reduces error", nuc_err < raw_err, f"raw {raw_err:.4f} K -> NUC {nuc_err:.4f} K")

print("\n" + "=" * 62)
print("ALL CHECKS PASSED" if not FAIL else f"{len(FAIL)} FAILED: {FAIL}")
sys.exit(1 if FAIL else 0)
