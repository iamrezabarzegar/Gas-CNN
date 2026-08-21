"""Spectral physics: gas absorption, Planck radiance, Beer-Lambert transfer.

This module encodes the physical model the whole project rests on. Two facts from
the proposal drive every design decision here:

1. **Passive thermal IR gas imaging only sees a gas when the gas and the scene
   behind it are at different temperatures.** The measured signal is
   ``(1 - tau) * (L_gas - L_background)``; at zero thermal contrast it vanishes
   regardless of concentration. Thermal contrast is therefore a *controlled
   variable* in the calibration sweep, not an accident of the lab.

2. **O2 and N2 are homonuclear diatomics.** They have no dipole-moment change on
   vibration, are IR-inactive, and cannot be sensed by this modality at all.
   Their absorptivity is a hard zero in :data:`ABSORPTIVITY` and they are excluded
   from the CNN target vector. O2 reaches the dashboard only via a fused
   electrochemical/paramagnetic point sensor.

Absorptivity units are ``(ppm*m)^-1`` so that optical depth is simply
``alpha * concentration_ppm * path_length_m``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Sequence

import numpy as np

# --------------------------------------------------------------------------
# Physical constants (SI, CODATA 2018)
# --------------------------------------------------------------------------
PLANCK_H = 6.62607015e-34      # J*s
LIGHT_C = 2.99792458e8         # m/s
BOLTZMANN_K = 1.380649e-23     # J/K


# --------------------------------------------------------------------------
# Filter bank — a realistic narrowband filter wheel for an uncooled LWIR/MWIR rig
# --------------------------------------------------------------------------
@dataclass(frozen=True)
class Band:
    """One narrowband optical channel (bandpass filter in front of the camera)."""

    key: str
    center_um: float
    fwhm_um: float
    label: str
    purpose: str

    @property
    def center_m(self) -> float:
        return self.center_um * 1e-6


#: The eight-channel filter bank. Channel order is the CNN's input channel order.
#: Two reference channels carry no primary target gas — they anchor the
#: background/thermal-drift estimate so the network can separate "the scene got
#: warmer" from "a gas appeared".
BANDS: List[Band] = [
    Band("B1", 3.31, 0.12, "3.31 um", "CH4 / hydrocarbon C-H stretch"),
    Band("B2", 3.90, 0.20, "3.90 um", "MWIR reference window (no target band)"),
    Band("B3", 4.26, 0.11, "4.26 um", "CO2 asymmetric stretch"),
    Band("B4", 4.67, 0.12, "4.67 um", "CO fundamental"),
    Band("B5", 5.26, 0.15, "5.26 um", "NO fundamental"),
    Band("B6", 6.17, 0.18, "6.17 um", "NO2 / water-vapour bend region"),
    Band("B7", 7.35, 0.25, "7.35 um", "SO2 nu3"),
    Band("B8", 10.45, 0.40, "10.45 um", "NH3 nu2 / LWIR reference"),
]

BAND_KEYS: List[str] = [b.key for b in BANDS]
N_BANDS = len(BANDS)


# --------------------------------------------------------------------------
# Gas suite — phase-in order follows Section 4 of the proposal
# --------------------------------------------------------------------------
@dataclass(frozen=True)
class Gas:
    key: str
    formula: str
    name: str
    phase: int                       # proposal phase-in (1, 2, 3); 99 = excluded
    ir_active: bool
    typical_range_ppm: tuple         # plausible stack concentration range
    why_it_matters: str
    source: str
    optical_note: str
    color: str                       # dashboard series colour
    limit_ppm: float | None = None   # regulatory/alarm reference concentration
    limit_basis: str = ""


GASES: List[Gas] = [
    Gas(
        key="CO", formula="CO", name="Carbon monoxide", phase=1, ir_active=True,
        typical_range_ppm=(0.0, 1800.0),
        why_it_matters="Toxic, odourless; the primary marker of incomplete combustion.",
        source="Nearly all fuel-burning processes.",
        optical_note="Strong, well-separated fundamental at ~4.67 um — the easiest "
                     "quantification target in the suite.",
        color="#EA580C", limit_ppm=400.0,
        limit_basis="Typical industrial combustion-source guideline (indicative)",
    ),
    Gas(
        key="CO2", formula="CO2", name="Carbon dioxide", phase=1, ir_active=True,
        typical_range_ppm=(400.0, 120000.0),
        why_it_matters="Combustion-completeness indicator and greenhouse gas.",
        source="All combustion processes.",
        optical_note="Very strong band at ~4.26 um; saturates at long path lengths, "
                     "so path length must be swept independently of concentration.",
        color="#0891B2", limit_ppm=None,
        limit_basis="Not toxicity-limited; tracked for combustion efficiency",
    ),
    Gas(
        key="NO", formula="NO", name="Nitric oxide", phase=2, ir_active=True,
        typical_range_ppm=(0.0, 900.0),
        why_it_matters="NOx precursor; acid-rain and ozone-formation pathway.",
        source="High-temperature combustion (engines, furnaces).",
        optical_note="Usable but narrow band at ~5.26 um; needs careful filter choice.",
        color="#7C3AED", limit_ppm=200.0,
        limit_basis="Indicative NOx stack guideline (as NO)",
    ),
    Gas(
        key="NO2", formula="NO2", name="Nitrogen dioxide", phase=2, ir_active=True,
        typical_range_ppm=(0.0, 300.0),
        why_it_matters="Toxic, regulated pollutant; visible-brown plume component.",
        source="High-temperature combustion; NO oxidation downstream.",
        optical_note="Band near ~6.17 um sits inside the water-vapour bend region — "
                     "the single worst interference case in the suite.",
        color="#DB2777", limit_ppm=100.0,
        limit_basis="Indicative NOx stack guideline (as NO2)",
    ),
    Gas(
        key="SO2", formula="SO2", name="Sulfur dioxide", phase=2, ir_active=True,
        typical_range_ppm=(0.0, 1200.0),
        why_it_matters="Toxic, acid-rain precursor; tightly regulated.",
        source="Sulfur-containing fuels (coal, heavy fuel oils).",
        optical_note="Distinct bands at ~7.35 um and ~8.6 um, well clear of CO/CO2.",
        color="#B57F04", limit_ppm=350.0,
        limit_basis="Indicative SO2 stack guideline",
    ),
    Gas(
        key="CH4", formula="CH4", name="Methane / unburned HC", phase=2, ir_active=True,
        typical_range_ppm=(0.0, 5000.0),
        why_it_matters="Explosion risk, incomplete combustion, potent greenhouse gas.",
        source="Leaks, incomplete combustion, upstream fuel handling.",
        optical_note="Strong C-H band at ~3.31 um — the same regime commercial "
                     "methane OGI cameras already exploit.",
        color="#0D9488", limit_ppm=1000.0,
        limit_basis="Indicative leak-action threshold",
    ),
    Gas(
        key="NH3", formula="NH3", name="Ammonia", phase=3, ir_active=True,
        typical_range_ppm=(0.0, 200.0),
        why_it_matters="Toxic; used as reagent in SCR emission-control systems, so "
                       "ammonia slip is itself a control-quality signal.",
        source="SCR systems, chemical/fertiliser processes, refrigeration.",
        optical_note="Usable bands at ~10.4 and ~10.7 um.",
        color="#2563EB", limit_ppm=25.0,
        limit_basis="Indicative ammonia-slip limit",
    ),
    Gas(
        key="H2S", formula="H2S", name="Hydrogen sulfide", phase=3, ir_active=True,
        typical_range_ppm=(0.0, 120.0),
        why_it_matters="Highly toxic at low ppm; deadens the sense of smell before "
                       "it reaches dangerous concentration.",
        source="Oil and gas, wastewater treatment, some chemical processes.",
        optical_note="Weak IR activity — the hard case. Needs long path length or a "
                     "laser-based cross-check; treated as a research target, not a "
                     "quantification claim.",
        color="#DC2626", limit_ppm=10.0,
        limit_basis="Indicative occupational exposure reference",
    ),
]

#: Excluded from the optical pipeline on physical grounds. Kept in the model so the
#: dashboard can display *why* it is absent and where the number actually comes from.
EXCLUDED_GASES: List[Gas] = [
    Gas(
        key="O2", formula="O2", name="Oxygen", phase=99, ir_active=False,
        typical_range_ppm=(0.0, 210000.0),
        why_it_matters="Combustion-efficiency reference gas; excess-O2 is the single "
                       "most useful lever for tuning air-fuel ratio.",
        source="All combustion processes.",
        optical_note="Homonuclear diatomic — no dipole-moment change on vibration, "
                     "therefore IR-inactive. Physically unobtainable with this method. "
                     "Sourced from a fused electrochemical/paramagnetic point sensor.",
        color="#94A3B8",
    ),
    Gas(
        key="HCl", formula="HCl", name="Hydrogen chloride", phase=99, ir_active=True,
        typical_range_ppm=(0.0, 80.0),
        why_it_matters="Highly toxic and corrosive.",
        source="Glass manufacturing, some chemical/metallurgical processes.",
        optical_note="Strong IR absorber, but corrodes standard chamber hardware. "
                     "Deferred until chamber materials are upgraded.",
        color="#E879F9", limit_ppm=10.0,
    ),
]

GAS_KEYS: List[str] = [g.key for g in GASES]
N_GASES = len(GASES)
GAS_BY_KEY: Dict[str, Gas] = {g.key: g for g in GASES + EXCLUDED_GASES}

#: Per-gas full-scale concentration, taken from the top of each species' plausible
#: stack range. The suite spans three orders of magnitude (CO2 in percent, H2S in
#: single ppm), so regression targets are normalised against this and learned in
#: log space rather than raw ppm.
FULL_SCALE_PPM: np.ndarray = np.array(
    [g.typical_range_ppm[1] for g in GASES], dtype=np.float32
)


# --------------------------------------------------------------------------
# Absorptivity matrix  alpha[gas][band]   in (ppm*m)^-1
# --------------------------------------------------------------------------
# Values are band-integrated effective absorptivities over each filter's FWHM,
# scaled to reproduce realistic optical depths at industrially relevant
# concentration-path products. The off-diagonal terms are the whole point: they
# are what make mixture separation hard, and what the unmixing stage exists to
# undo. A pure diagonal matrix would make this problem trivial and unrealistic.
_ALPHA_TABLE: Dict[str, Dict[str, float]] = {
    #        B1 3.31   B2 3.90   B3 4.26   B4 4.67   B5 5.26   B6 6.17   B7 7.35   B8 10.45
    "CO":  {"B1": 0.0,      "B2": 2.0e-6,  "B3": 4.5e-5, "B4": 1.10e-3, "B5": 8.0e-5, "B6": 1.0e-6, "B7": 0.0,     "B8": 0.0},
    "CO2": {"B1": 1.5e-6,   "B2": 3.0e-6,  "B3": 2.50e-3,"B4": 9.5e-5,  "B5": 4.0e-6, "B6": 2.0e-6, "B7": 1.0e-6,  "B8": 4.0e-6},
    "NO":  {"B1": 0.0,      "B2": 0.0,     "B3": 6.0e-6, "B4": 3.0e-5,  "B5": 3.50e-4,"B6": 2.2e-5, "B7": 0.0,     "B8": 0.0},
    "NO2": {"B1": 0.0,      "B2": 0.0,     "B3": 2.0e-6, "B4": 4.0e-6,  "B5": 3.0e-5, "B6": 5.00e-4,"B7": 6.0e-5,  "B8": 8.0e-6},
    "SO2": {"B1": 0.0,      "B2": 0.0,     "B3": 3.0e-6, "B4": 2.0e-6,  "B5": 5.0e-6, "B6": 4.0e-5, "B7": 9.00e-4, "B8": 3.5e-5},
    "CH4": {"B1": 8.00e-4,  "B2": 6.0e-5,  "B3": 1.0e-6, "B4": 0.0,     "B5": 0.0,    "B6": 8.0e-6, "B7": 5.0e-6,  "B8": 2.0e-6},
    "NH3": {"B1": 1.2e-5,   "B2": 0.0,     "B3": 0.0,    "B4": 0.0,     "B5": 0.0,    "B6": 4.5e-5, "B7": 2.0e-5,  "B8": 1.20e-3},
    "H2S": {"B1": 1.0e-5,   "B2": 2.0e-6,  "B3": 0.0,    "B4": 1.0e-6,  "B5": 0.0,    "B6": 8.0e-6, "B7": 6.00e-5, "B8": 4.0e-6},
    # Nuisance species — present in the physics and in the negative training set,
    # never in the prediction target vector.
    "H2O": {"B1": 3.0e-6,   "B2": 1.5e-6,  "B3": 2.0e-6, "B4": 2.0e-6,  "B5": 1.2e-5, "B6": 4.0e-5, "B7": 1.8e-5,  "B8": 3.0e-6},
    # Hard zeros. IR-inactive: no dipole moment change on vibration.
    "O2":  {k: 0.0 for k in BAND_KEYS},
    "N2":  {k: 0.0 for k in BAND_KEYS},
}

#: ``ABSORPTIVITY[i, j]`` = absorptivity of ``GAS_KEYS[i]`` in ``BAND_KEYS[j]``.
ABSORPTIVITY: np.ndarray = np.array(
    [[_ALPHA_TABLE[g][b] for b in BAND_KEYS] for g in GAS_KEYS],
    dtype=np.float64,
)

#: Nuisance absorbers, same column order as :data:`ABSORPTIVITY`.
NUISANCE_KEYS: List[str] = ["H2O"]
NUISANCE_ABSORPTIVITY: np.ndarray = np.array(
    [[_ALPHA_TABLE[g][b] for b in BAND_KEYS] for g in NUISANCE_KEYS],
    dtype=np.float64,
)


def absorptivity_for(gas_key: str) -> np.ndarray:
    """Per-band absorptivity vector for one species, in ``(ppm*m)^-1``."""
    return np.array([_ALPHA_TABLE[gas_key][b] for b in BAND_KEYS], dtype=np.float64)


def band_selectivity_matrix() -> np.ndarray:
    """Row-normalised absorptivity — the 'spectral fingerprint' of each gas.

    Rows sum to 1, so two gases with similar shapes are genuinely hard to tell
    apart from band ratios alone. This is what the dashboard plots as the
    signature chart, and it is the honest picture of the separability problem.
    """
    a = ABSORPTIVITY.copy()
    row_sums = a.sum(axis=1, keepdims=True)
    row_sums[row_sums == 0] = 1.0
    return a / row_sums


def spectral_condition_number() -> float:
    """Condition number of the absorptivity matrix.

    A large value means near-collinear gas signatures: small measurement noise
    maps to large concentration error under naive linear inversion. This is the
    quantitative argument for a learned unmixing stage over a matrix pseudo-inverse.
    """
    return float(np.linalg.cond(ABSORPTIVITY @ ABSORPTIVITY.T + 1e-12 * np.eye(N_GASES)))


# --------------------------------------------------------------------------
# Radiometry
# --------------------------------------------------------------------------
def planck_radiance(wavelength_m: float | np.ndarray, temperature_k: float | np.ndarray) -> np.ndarray:
    """Spectral radiance of a blackbody, W*m^-2*sr^-1*m^-1.

    ``B(lambda, T) = 2hc^2 / lambda^5 / (exp(hc / (lambda k T)) - 1)``
    """
    lam = np.asarray(wavelength_m, dtype=np.float64)
    t = np.asarray(temperature_k, dtype=np.float64)
    t = np.maximum(t, 1.0)
    numerator = 2.0 * PLANCK_H * LIGHT_C**2 / lam**5
    exponent = PLANCK_H * LIGHT_C / (lam * BOLTZMANN_K * t)
    # clip guards the exp for cold scenes / short wavelengths
    return numerator / np.expm1(np.clip(exponent, 1e-9, 700.0))


def band_radiance(temperature_k: float | np.ndarray) -> np.ndarray:
    """Blackbody radiance evaluated at every filter centre.

    Returns shape ``(..., N_BANDS)``.
    """
    t = np.asarray(temperature_k, dtype=np.float64)
    centers = np.array([b.center_m for b in BANDS], dtype=np.float64)
    return planck_radiance(centers, t[..., None])


def transmittance(
    concentrations_ppm: np.ndarray,
    path_length_m: float | np.ndarray,
    nuisance_ppm: np.ndarray | None = None,
) -> np.ndarray:
    """Beer-Lambert transmittance per band.

    ``tau_b = exp( -sum_g alpha[g,b] * c_g * L )``

    Parameters
    ----------
    concentrations_ppm
        Shape ``(..., N_GASES)`` in the :data:`GAS_KEYS` order.
    path_length_m
        Scalar or broadcastable to ``concentrations_ppm[..., 0]``.
    nuisance_ppm
        Optional shape ``(..., len(NUISANCE_KEYS))`` — water vapour etc.
    """
    c = np.asarray(concentrations_ppm, dtype=np.float64)
    L = np.asarray(path_length_m, dtype=np.float64)
    optical_depth = np.einsum("...g,gb->...b", c, ABSORPTIVITY) * L[..., None]
    if nuisance_ppm is not None:
        n = np.asarray(nuisance_ppm, dtype=np.float64)
        optical_depth = optical_depth + np.einsum("...n,nb->...b", n, NUISANCE_ABSORPTIVITY) * L[..., None]
    return np.exp(-np.clip(optical_depth, 0.0, 60.0))


def observed_radiance(
    concentrations_ppm: np.ndarray,
    path_length_m: float | np.ndarray,
    gas_temp_k: float | np.ndarray,
    background_temp_k: float | np.ndarray,
    background_emissivity: float | np.ndarray = 0.95,
    nuisance_ppm: np.ndarray | None = None,
) -> np.ndarray:
    """Radiance reaching the camera through a gas column, per band.

    ``L_obs = tau * (eps_bg * B(T_bg) + (1 - eps_bg) * B(T_amb)) + (1 - tau) * B(T_gas)``

    The second term is the gas's own thermal emission (Kirchhoff: emissivity of the
    column equals its absorptivity, ``1 - tau``). A cold gas in front of a hot wall
    absorbs and reads dark; a hot gas in front of a cold wall emits and reads bright.
    Equal temperatures cancel the two terms exactly and the gas becomes invisible —
    the single most important behaviour this simulator has to get right.
    """
    tau = transmittance(concentrations_ppm, path_length_m, nuisance_ppm)
    eps = np.asarray(background_emissivity, dtype=np.float64)[..., None] \
        if np.ndim(background_emissivity) else float(background_emissivity)

    b_bg = band_radiance(background_temp_k)
    b_gas = band_radiance(gas_temp_k)
    # Non-emitted fraction of the background coupon reflects the (ambient) surround.
    reflected = (1.0 - eps) * band_radiance(np.asarray(background_temp_k) * 0.0 + 295.0)
    scene_behind = eps * b_bg + reflected
    return tau * scene_behind + (1.0 - tau) * b_gas


def apparent_temperature(radiance: np.ndarray, band_index: int) -> np.ndarray:
    """Invert Planck at one band centre to get apparent (brightness) temperature.

    This is what a radiometrically calibrated camera reports per pixel, and what
    the preprocessing stage produces after non-uniformity correction.
    """
    lam = BANDS[band_index].center_m
    r = np.maximum(np.asarray(radiance, dtype=np.float64), 1e-12)
    numerator = 2.0 * PLANCK_H * LIGHT_C**2 / lam**5
    return (PLANCK_H * LIGHT_C / (lam * BOLTZMANN_K)) / np.log1p(numerator / r)


# --------------------------------------------------------------------------
# Background coupons — Phase 1 "swappable backgrounds" rail
# --------------------------------------------------------------------------
@dataclass(frozen=True)
class Background:
    key: str
    label: str
    emissivity: float
    texture: str          # how the renderer patterns the coupon
    roughness: float      # relative spatial variance of emissivity


BACKGROUNDS: List[Background] = [
    Background("bare_metal", "Bare stainless coupon", 0.16, "specular", 0.10),
    Background("painted_steel", "Painted steel coupon", 0.92, "flat", 0.03),
    Background("refractory", "Refractory brick", 0.75, "brick", 0.14),
    Background("oxidised", "Oxidised mild steel", 0.61, "mottled", 0.09),
]
BACKGROUND_BY_KEY = {b.key: b for b in BACKGROUNDS}


# --------------------------------------------------------------------------
# Camera — uncooled microbolometer, the Phase 1 hardware choice
# --------------------------------------------------------------------------
@dataclass
class CameraSpec:
    """Uncooled microbolometer with a narrowband filter wheel.

    The Phase-1 rig deliberately uses cheap uncooled hardware. Its limitations —
    NETD around 50 mK, fixed-pattern non-uniformity, slow 1/f drift, and sequential
    rather than simultaneous band capture — are simulated rather than wished away,
    because they set the real detection floor.
    """

    resolution: int = 48
    netd_k: float = 0.050            # noise-equivalent temperature difference
    fpn_sigma_k: float = 0.35        # fixed-pattern (per-pixel) non-uniformity
    drift_k_per_min: float = 0.12    # uncorrected 1/f focal-plane drift
    well_depth_counts: int = 16383   # 14-bit ADC
    sequential_filters: bool = True  # filter wheel, not a snapshot mosaic
    label: str = "Uncooled microbolometer + 8-position filter wheel"

    #: Upgrade path from the proposal, exposed so the dashboard can contrast them.
    @staticmethod
    def cooled_upgrade() -> "CameraSpec":
        return CameraSpec(
            resolution=48, netd_k=0.018, fpn_sigma_k=0.08, drift_k_per_min=0.02,
            well_depth_counts=65535, sequential_filters=False,
            label="Cooled InSb/HgCdTe snapshot multispectral",
        )


def detection_floor_ppm_m(gas_key: str, delta_t_k: float, camera: CameraSpec) -> float:
    """Smallest concentration-path product this camera can resolve for a gas.

    Derived, not asserted: the strongest band's radiance change must exceed the
    camera's NETD expressed as a radiance difference at that band. Returns ``inf``
    for IR-inactive species and for zero thermal contrast, which is the correct
    and physically meaningful answer in both cases.
    """
    alpha = absorptivity_for(gas_key)
    if not np.any(alpha > 0) or abs(delta_t_k) < 1e-6:
        return float("inf")
    b = int(np.argmax(alpha))
    lam = BANDS[b].center_m
    t_bg = 300.0
    # Radiance contrast available from the thermal difference
    dl_available = abs(planck_radiance(lam, t_bg + delta_t_k) - planck_radiance(lam, t_bg))
    # Radiance change the camera can just detect
    dl_min = abs(planck_radiance(lam, t_bg + camera.netd_k) - planck_radiance(lam, t_bg))
    if dl_available <= 0:
        return float("inf")
    # (1 - exp(-alpha*cL)) * dl_available >= dl_min  ->  solve for cL
    ratio = float(np.clip(dl_min / dl_available, 1e-12, 0.999999))
    return float(-np.log(1.0 - ratio) / alpha[b])


def summarise_physics() -> dict:
    """Machine-readable physics summary consumed by the Science page."""
    cam = CameraSpec()
    return {
        "bands": [
            {
                "key": b.key, "centerUm": b.center_um, "fwhmUm": b.fwhm_um,
                "label": b.label, "purpose": b.purpose,
            }
            for b in BANDS
        ],
        "gases": [
            {
                "key": g.key, "formula": g.formula, "name": g.name, "phase": g.phase,
                "irActive": g.ir_active, "color": g.color,
                "whyItMatters": g.why_it_matters, "source": g.source,
                "opticalNote": g.optical_note,
                "limitPpm": g.limit_ppm, "limitBasis": g.limit_basis,
                "typicalRangePpm": list(g.typical_range_ppm),
                "absorptivity": {
                    bk: float(v) for bk, v in zip(BAND_KEYS, absorptivity_for(g.key))
                },
                "detectionFloorPpmM": {
                    "dt5": detection_floor_ppm_m(g.key, 5.0, cam),
                    "dt15": detection_floor_ppm_m(g.key, 15.0, cam),
                    "dt0": detection_floor_ppm_m(g.key, 0.0, cam),
                },
            }
            for g in GASES
        ],
        "excluded": [
            {
                "key": g.key, "formula": g.formula, "name": g.name,
                "irActive": g.ir_active, "color": g.color,
                "whyItMatters": g.why_it_matters, "opticalNote": g.optical_note,
                "reason": (
                    "Homonuclear diatomic: no dipole-moment change on vibration, "
                    "so it cannot absorb in the infrared at all."
                    if g.key == "O2" else
                    "Deferred on materials-compatibility grounds, not optical ones."
                ),
            }
            for g in EXCLUDED_GASES
        ],
        "selectivity": band_selectivity_matrix().tolist(),
        "conditionNumber": spectral_condition_number(),
        "camera": {
            "label": cam.label, "netdK": cam.netd_k, "fpnSigmaK": cam.fpn_sigma_k,
            "driftKPerMin": cam.drift_k_per_min, "resolution": cam.resolution,
            "sequentialFilters": cam.sequential_filters,
        },
        "cameraUpgrade": {
            "label": CameraSpec.cooled_upgrade().label,
            "netdK": CameraSpec.cooled_upgrade().netd_k,
            "fpnSigmaK": CameraSpec.cooled_upgrade().fpn_sigma_k,
            "sequentialFilters": CameraSpec.cooled_upgrade().sequential_filters,
        },
        "backgrounds": [
            {"key": b.key, "label": b.label, "emissivity": b.emissivity,
             "texture": b.texture, "roughness": b.roughness}
            for b in BACKGROUNDS
        ],
    }
