"""Scene synthesis: calibration chamber, turbulent stack plume, camera capture.

Two scene generators live here and they are deliberately different, because the gap
between them *is* the research risk the proposal calls out in Phase 5:

* :class:`ChamberScene` — the Phase-1 lab rig. Controlled path length, controlled
  thermal contrast, a swappable background coupon, near-uniform gas fill. This is
  what the CNN is trained on.
* :class:`PlumeScene` — a real stack discharging into open air. Turbulent, meandering,
  entraining ambient air, with column density varying across the frame and no
  controlled anything. This is what the CNN is *deployed* on.

Training on the first and running on the second is the domain gap, and the demo
measures it rather than pretending it away.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Sequence, Tuple

import numpy as np

from .spectral import (
    BACKGROUND_BY_KEY,
    BANDS,
    Background,
    CameraSpec,
    GAS_KEYS,
    N_BANDS,
    N_GASES,
    apparent_temperature,
    band_radiance,
    observed_radiance,
)

# --------------------------------------------------------------------------
# Turbulence — band-limited fractal noise with a Kolmogorov-like spectral slope
# --------------------------------------------------------------------------
def fractal_noise_3d(
    shape: Tuple[int, int, int],
    beta: float = 1.4,
    seed: int = 0,
    lowest_mode: int = 2,
) -> np.ndarray:
    """Periodic 3D fractal noise via spectral synthesis.

    A white-noise field is shaped in Fourier space by ``|k|^-beta`` and transformed
    back. Because the synthesis is done on a periodic lattice, the result tiles
    seamlessly in all three axes — the time axis included, which is what lets the
    live view loop forever without a visible seam.

    ``beta`` near 5/3 approximates an inertial-range turbulent cascade; slightly
    lower values keep small-scale structure visible at display resolution.
    """
    t, h, w = shape
    rng = np.random.default_rng(seed)
    white = rng.standard_normal(shape)
    spectrum = np.fft.fftn(white)

    kt = np.fft.fftfreq(t)[:, None, None] * t
    ky = np.fft.fftfreq(h)[None, :, None] * h
    kx = np.fft.fftfreq(w)[None, None, :] * w
    k = np.sqrt(kt**2 + ky**2 + kx**2)

    envelope = np.zeros_like(k)
    live = k >= lowest_mode
    envelope[live] = k[live] ** (-beta)
    spectrum *= envelope

    out = np.real(np.fft.ifftn(spectrum))
    out -= out.mean()
    std = out.std()
    return (out / std).astype(np.float32) if std > 0 else out.astype(np.float32)


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    """Hermite interpolation between two edges.

    ``edge0 > edge1`` is legal and inverts the ramp — the denominator keeps its
    sign and is only guarded against being exactly zero.
    """
    denom = edge1 - edge0
    if abs(denom) < 1e-9:
        denom = 1e-9 if denom >= 0 else -1e-9
    t = np.clip((x - edge0) / denom, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# --------------------------------------------------------------------------
# Background coupon rendering
# --------------------------------------------------------------------------
def render_background(bg: Background, res: int, seed: int = 0) -> Tuple[np.ndarray, np.ndarray]:
    """Emissivity and relative-temperature maps for one background coupon.

    Returns ``(emissivity[res, res], temp_offset_k[res, res])``. Real coupons are
    not flat: brick has mortar lines at a different emissivity, oxidised steel is
    mottled, bare metal specularly reflects the room. Training against a single
    perfectly uniform background is exactly how a model learns the background
    instead of the gas.
    """
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:res, 0:res].astype(np.float32)
    eps = np.full((res, res), bg.emissivity, dtype=np.float32)

    if bg.texture == "brick":
        row = (yy // (res / 6.0)).astype(int)
        stagger = (row % 2) * 0.5
        u = (xx / (res / 4.0)) + stagger
        mortar = (np.abs(u - np.round(u)) < 0.09) | (np.abs(yy / (res / 6.0) - np.round(yy / (res / 6.0))) < 0.09)
        eps = np.where(mortar, bg.emissivity * 1.12, eps)
    elif bg.texture == "mottled":
        blotch = fractal_noise_3d((1, res, res), beta=1.9, seed=seed + 11)[0]
        eps = eps * (1.0 + 0.25 * blotch)
    elif bg.texture == "specular":
        # A low-emissivity metal coupon mirrors the room: broad, soft gradients.
        glint = fractal_noise_3d((1, res, res), beta=2.6, seed=seed + 23)[0]
        eps = eps * (1.0 + 0.45 * glint)

    grain = fractal_noise_3d((1, res, res), beta=2.2, seed=seed + 37)[0]
    eps = np.clip(eps * (1.0 + bg.roughness * grain), 0.03, 0.99).astype(np.float32)

    # Coupons are never perfectly isothermal — mounting hardware sinks heat.
    temp_offset = (0.6 * fractal_noise_3d((1, res, res), beta=2.4, seed=seed + 53)[0]).astype(np.float32)
    return eps, temp_offset


# --------------------------------------------------------------------------
# Calibration chamber — the Phase 1 rig
# --------------------------------------------------------------------------
@dataclass
class ChamberConditions:
    """One row of the Phase-2 factorial sweep."""

    concentrations_ppm: np.ndarray          # (N_GASES,)
    path_length_m: float
    delta_t_k: float                        # gas minus background
    background_key: str
    ambient_k: float = 295.0
    water_vapour_ppm: float = 0.0
    seed: int = 0
    #: Seed for the background coupon texture. Held fixed across the frames of one
    #: clip because the coupon is a physical object that does not change between
    #: frames — only the gas and the camera noise do. If this varied per frame, the
    #: background would stop cancelling in the difference image and the residual
    #: would swamp the gas signal.
    texture_seed: int | None = None

    def background(self) -> Background:
        return BACKGROUND_BY_KEY[self.background_key]

    def bg_seed(self) -> int:
        return self.seed if self.texture_seed is None else self.texture_seed


class ChamberScene:
    """Renders the sealed gas cell as the camera sees it.

    The chamber is a fixed, known geometry, so path length is a *recorded controlled
    variable* rather than an estimate — the property that turns this rig's output
    into ground truth instead of an educated guess.
    """

    def __init__(self, resolution: int = 48):
        self.res = resolution
        # Window aperture: the gas column is only visible through the ZnSe window.
        yy, xx = np.mgrid[0:resolution, 0:resolution].astype(np.float32)
        cy = cx = (resolution - 1) / 2.0
        r = np.sqrt(((yy - cy) / (resolution * 0.36)) ** 2 + ((xx - cx) / (resolution * 0.38)) ** 2)
        self.window_mask = _smoothstep(1.02, 0.88, r).astype(np.float32)

    def render(self, cond: ChamberConditions) -> Dict[str, np.ndarray]:
        res = self.res
        bg = cond.background()
        eps, bg_temp_offset = render_background(bg, res, seed=cond.bg_seed())

        t_bg = cond.ambient_k + bg_temp_offset
        # Convective stratification inside the cell: the heater band drives a
        # vertical gradient, so gas temperature is not a single number.
        yy = np.linspace(1.0, 0.0, res, dtype=np.float32)[:, None]
        strat = (0.12 * cond.delta_t_k) * (yy - 0.5)
        swirl = 0.05 * abs(cond.delta_t_k) * fractal_noise_3d((1, res, res), beta=2.0, seed=cond.seed + 71)[0]
        t_gas = cond.ambient_k + cond.delta_t_k + strat + swirl

        # Concentration field: well mixed by the manifold, with a small residual
        # gradient near the inlet that the purge cycle never fully removes.
        mix = 1.0 + 0.045 * fractal_noise_3d((1, res, res), beta=2.3, seed=cond.seed + 97)[0]
        mix = np.clip(mix, 0.85, 1.15).astype(np.float32)
        conc = cond.concentrations_ppm[None, None, :] * mix[:, :, None] * self.window_mask[:, :, None]

        h2o = np.full((res, res, 1), cond.water_vapour_ppm, dtype=np.float32) * mix[:, :, None]
        path = np.full((res, res), cond.path_length_m, dtype=np.float32)

        radiance = observed_radiance(
            concentrations_ppm=conc,
            path_length_m=path,
            gas_temp_k=t_gas,
            background_temp_k=t_bg,
            background_emissivity=eps,
            nuisance_ppm=h2o,
        )
        # Outside the window the camera sees the chamber body, not the gas column.
        body = band_radiance(np.full((res, res), cond.ambient_k - 0.8, dtype=np.float32))
        wm = self.window_mask[:, :, None]
        radiance = radiance * wm + body * (1.0 - wm)

        return {
            "radiance": radiance.astype(np.float32),               # (H, W, N_BANDS)
            "concentration": conc.astype(np.float32),              # (H, W, N_GASES)
            "path_length": path,
            "gas_temp": t_gas.astype(np.float32),
            "bg_temp": np.broadcast_to(t_bg, (res, res)).astype(np.float32),
            "emissivity": eps,
            "window_mask": self.window_mask,
        }


# --------------------------------------------------------------------------
# Field deployment — a real stack plume
# --------------------------------------------------------------------------
@dataclass
class PlumeConditions:
    """Operating state of the monitored source."""

    emission_ppm: Dict[str, float]     # concentration at the stack mouth
    exit_temp_k: float = 418.0
    ambient_k: float = 291.0
    wind_ms: float = 2.4
    wind_dir: float = 1.0              # +1 drift right, -1 drift left
    turbulence: float = 1.0            # 0.4 calm .. 1.8 gusty
    plume_width_m: float = 0.55        # stack inner diameter
    humidity_ppm: float = 9000.0
    seed: int = 7


class PlumeScene:
    """Turbulent buoyant plume above an industrial stack.

    Concentration decays with height as ambient air is entrained, the centreline
    meanders with the wind, and the optical path through the plume is the chord
    length across it — so the observable (column density, ppm*m) is genuinely a
    product of two varying quantities rather than a painted-on gradient.
    """

    def __init__(self, resolution: int = 48, frames: int = 96):
        self.res = resolution
        self.frames = frames
        self._noise_cache: Dict[int, np.ndarray] = {}
        self._fine_cache: Dict[int, np.ndarray] = {}

    def _noise(self, seed: int) -> np.ndarray:
        if seed not in self._noise_cache:
            self._noise_cache[seed] = fractal_noise_3d(
                (self.frames, self.res, self.res), beta=1.45, seed=seed
            )
        return self._noise_cache[seed]

    def _fine(self, seed: int) -> np.ndarray:
        if seed not in self._fine_cache:
            self._fine_cache[seed] = fractal_noise_3d(
                (self.frames, self.res, self.res), beta=0.85, seed=seed + 1013, lowest_mode=4
            )
        return self._fine_cache[seed]

    def render(self, cond: PlumeConditions, frame: int) -> Dict[str, np.ndarray]:
        res = self.res
        f = frame % self.frames
        phase = 2.0 * np.pi * f / self.frames

        yy, xx = np.mgrid[0:res, 0:res].astype(np.float32)
        # Normalised coordinates: v = 0 at the stack mouth, 1 at the top of frame.
        v = (res - 1 - yy) / (res - 1)
        u = xx / (res - 1)

        stack_x = 0.34
        # Centreline: wind advection plus a slow meander. Bending increases with
        # height as the plume loses vertical momentum to the crossflow.
        bend = cond.wind_dir * (cond.wind_ms / 9.0) * (v ** 1.55)
        meander = 0.05 * cond.turbulence * np.sin(phase * 1.0 + 2.4 * v) \
                + 0.03 * cond.turbulence * np.sin(phase * 1.7 - 3.9 * v)
        centre = stack_x + bend + meander * v

        # Plume half-width grows roughly linearly with height (entrainment).
        sigma = 0.045 + 0.30 * v * (0.6 + 0.5 * cond.turbulence)
        offset = (u - centre) / np.maximum(sigma, 1e-4)

        core = np.exp(-0.5 * offset ** 2)
        rising = _smoothstep(-0.02, 0.06, v)            # emerges at the stack mouth
        dilution = 1.0 / (1.0 + 5.2 * v ** 1.25)        # entrainment of ambient air

        big = self._noise(cond.seed)[f]
        small = self._fine(cond.seed)[f]
        eddies = 1.0 + cond.turbulence * (0.55 * big + 0.28 * small) * _smoothstep(0.02, 0.35, v)
        eddies = np.clip(eddies, 0.0, 2.6)

        shape = (core * rising * dilution * eddies).astype(np.float32)
        shape = np.clip(shape, 0.0, None)

        # Optical path: chord through a roughly cylindrical plume of radius ~2*sigma.
        radius_m = np.maximum(2.0 * sigma * 3.2 * cond.plume_width_m / 0.55, 1e-3)
        chord = 2.0 * radius_m * np.sqrt(np.clip(1.0 - (offset / 3.0) ** 2, 0.0, 1.0))
        path = np.maximum(chord, 1e-3).astype(np.float32)

        conc = np.zeros((res, res, N_GASES), dtype=np.float32)
        for i, key in enumerate(GAS_KEYS):
            conc[:, :, i] = shape * float(cond.emission_ppm.get(key, 0.0))

        # Plume cools toward ambient as it rises and entrains — this is what
        # collapses the thermal contrast and makes the far field genuinely hard.
        t_plume = cond.ambient_k + (cond.exit_temp_k - cond.ambient_k) * dilution * np.clip(core * 1.4, 0.0, 1.0)
        t_plume = t_plume + 1.2 * cond.turbulence * big * shape

        # Background: sky gradient, plus the stack structure and a wall.
        sky = cond.ambient_k - 16.0 + 11.0 * (1.0 - v)
        wall = _smoothstep(0.55, 0.48, v) * 1.0
        t_bg = sky * (1.0 - wall) + (cond.ambient_k + 2.5) * wall
        eps_bg = np.full((res, res), 0.90, dtype=np.float32)
        eps_bg = np.where(wall > 0.5, 0.93, 0.86).astype(np.float32)

        # Stack silhouette: hot metal shell on the left of frame.
        stack_body = (np.abs(u - stack_x) < 0.055) & (v < 0.04)
        t_bg = np.where(stack_body, cond.exit_temp_k - 55.0, t_bg).astype(np.float32)

        h2o = np.full((res, res, 1), cond.humidity_ppm, dtype=np.float32)
        h2o = h2o + (shape[:, :, None] * cond.humidity_ppm * 1.4)   # combustion water

        radiance = observed_radiance(
            concentrations_ppm=conc,
            path_length_m=path,
            gas_temp_k=t_plume,
            background_temp_k=t_bg,
            background_emissivity=eps_bg,
            nuisance_ppm=h2o,
        )

        return {
            "radiance": radiance.astype(np.float32),
            "concentration": conc.astype(np.float32),
            "path_length": path,
            "column_density": (conc * path[:, :, None]).astype(np.float32),
            "gas_temp": t_plume.astype(np.float32),
            "bg_temp": t_bg,
            "shape": shape,
        }


# --------------------------------------------------------------------------
# Camera capture + Phase 3 preprocessing
# --------------------------------------------------------------------------
class Camera:
    """Converts scene radiance into the digital frames the pipeline actually sees.

    Everything degrading about cheap uncooled hardware happens here: photon and
    read noise at the NETD level, a fixed per-pixel offset pattern, slow focal-plane
    drift, and — because a filter wheel cannot capture eight bands at once — a small
    time skew between channels. The preprocessing stage then has to undo it.
    """

    def __init__(self, spec: CameraSpec | None = None, seed: int = 0):
        self.spec = spec or CameraSpec()
        rng = np.random.default_rng(seed)
        res = self.spec.resolution
        # Fixed-pattern noise is *fixed*: burned into the focal plane at manufacture,
        # identical every frame, and removable only by a blackbody NUC.
        self.fpn = rng.standard_normal((res, res, N_BANDS)).astype(np.float32) * self.spec.fpn_sigma_k
        self.gain = (1.0 + 0.015 * rng.standard_normal((res, res, N_BANDS))).astype(np.float32)
        self._rng = rng

    def capture(
        self,
        radiance: np.ndarray,
        elapsed_min: float = 0.0,
        apply_nuc: bool = True,
    ) -> Dict[str, np.ndarray]:
        """Radiance -> apparent temperature frames, with and without correction."""
        res = radiance.shape[0]
        bt = np.stack(
            [apparent_temperature(radiance[:, :, b], b) for b in range(N_BANDS)],
            axis=-1,
        ).astype(np.float32)

        raw = bt * self.gain + self.fpn
        raw = raw + self.spec.drift_k_per_min * elapsed_min          # 1/f drift
        raw = raw + self._rng.standard_normal(raw.shape).astype(np.float32) * self.spec.netd_k

        if self.spec.sequential_filters:
            # Filter wheel: band b is exposed ~b*12 ms after band 0. In a moving
            # plume that is a real, uncorrectable-by-averaging registration error.
            raw = raw + (np.arange(N_BANDS, dtype=np.float32) * 0.004)[None, None, :]

        corrected = (raw - self.fpn) / self.gain if apply_nuc else raw
        return {"raw": raw, "corrected": corrected.astype(np.float32), "truth_bt": bt}


def optical_depth_from_frames(
    corrected: np.ndarray,
    reference: np.ndarray,
    eps: float = 1e-6,
) -> np.ndarray:
    """Background-subtracted optical depth — the Phase-3 difference image.

    Working in optical-depth space rather than raw counts is what makes the
    learning problem tractable: it linearises Beer-Lambert, so a doubling of
    concentration-path product becomes a doubling of the feature, and it cancels
    the static scene. Radiance is reconstructed from apparent temperature at each
    band centre before the ratio, because temperature is not linear in radiance.
    """
    lam_r = np.stack(
        [band_radiance(corrected[:, :, b])[..., b] for b in range(N_BANDS)], axis=-1
    )
    lam_ref = np.stack(
        [band_radiance(reference[:, :, b])[..., b] for b in range(N_BANDS)], axis=-1
    )
    ratio = np.clip(lam_r / np.maximum(lam_ref, eps), 1e-4, 1e4)
    return (-np.log(ratio)).astype(np.float32)


def false_colour(frame_k: np.ndarray, lo: float | None = None, hi: float | None = None) -> np.ndarray:
    """Normalise an apparent-temperature frame to uint8 for display."""
    lo = float(np.percentile(frame_k, 1.0)) if lo is None else lo
    hi = float(np.percentile(frame_k, 99.0)) if hi is None else hi
    if hi - lo < 1e-6:
        hi = lo + 1e-6
    return np.clip((frame_k - lo) / (hi - lo) * 255.0, 0, 255).astype(np.uint8)
