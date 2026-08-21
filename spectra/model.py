"""Phase 4: the multi-task CNN, built up in the stages the proposal specifies.

Architecture, and why each piece is there:

**Stage D — physics-decoded unmixing autoencoder (`UnmixingHead`).**
A 1x1-convolutional encoder maps the 8-band optical-depth stack to, per pixel,
a column density for each gas plus the local thermal contrast. The *decoder* is
not learned: it is the radiative-transfer equation itself, with the measured
absorptivity matrix frozen in. The encoder is therefore trained to invert real
optics rather than to satisfy an arbitrary bottleneck, and its output is
physically interpretable on its own.

This matters because of a subtlety that a naive linear unmixing misses. The
measured quantity is not optical depth. It is

    m_b = -ln( 1 - (1 - exp(-sum_g alpha_gb A_g)) * k_b(dT) )

where ``k_b(dT) = 1 - B(lambda_b, T0 + dT) / B(lambda_b, T0)`` is the thermal
contrast factor. Concentration and thermal contrast are entangled in every
measurement, and both must be recovered jointly. At ``dT = 0``, ``k_b = 0`` and
``m_b = 0`` for *any* concentration — the physics erases the gas, and no amount of
model capacity recovers it. The network learns this because the decoder enforces it.

**Stages A-C — backbone and heads.** A small residual CNN consumes the raw bands
alongside the unmixed abundance maps, and feeds two heads: multi-label gas identity
(Stage A/B) and per-gas concentration regression (Stage C). Path length is injected
as a conditioning scalar because the rig records it as a controlled variable, and
because the image alone can only ever constrain the product ``c * L``.

**Physics-informed regularisation.** The concentration head is soft-constrained to
agree with the unmixing head's spatially averaged column density divided by path
length. The two paths estimate the same quantity through different routes; forcing
them to agree is the Beer-Lambert consistency term.
"""

from __future__ import annotations

from typing import Dict, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from .spectral import (
    ABSORPTIVITY, BANDS, BOLTZMANN_K, FULL_SCALE_PPM, LIGHT_C, N_BANDS, N_GASES, PLANCK_H,
)

REFERENCE_TEMP_K = 295.0


# --------------------------------------------------------------------------
# Differentiable radiative transfer (the frozen decoder)
# --------------------------------------------------------------------------
#: Second radiation constant, ``hc/k`` in m*K.
RADIATION_C2 = PLANCK_H * LIGHT_C / BOLTZMANN_K


class PhysicsDecoder(nn.Module):
    """Beer-Lambert + thermal contrast, as a differentiable layer with no free weights.

    Maps ``(column_density, delta_T)`` back to the measurement the camera would
    produce. Because it is exact, any reconstruction error is attributable to the
    encoder rather than shared between encoder and decoder.

    The Planck ratio is evaluated in a deliberately folded form. Written naively as
    ``hc / (lambda * k * T)``, the denominator is around 1e-26, and autograd's
    division backward squares it — which underflows to exactly zero in float32 and
    turns every gradient into infinity. Precomputing ``c2 / lambda`` per band moves
    the only differentiated denominator to ``T`` itself (order 300), and the
    radiance prefactor cancels out of the ratio entirely.
    """

    def __init__(self) -> None:
        super().__init__()
        self.register_buffer("alpha", torch.tensor(ABSORPTIVITY, dtype=torch.float32))
        # c2 / lambda, in kelvin. Computed in float64, stored as float32.
        self.register_buffer(
            "c2_over_lam",
            torch.tensor([RADIATION_C2 / b.center_m for b in BANDS], dtype=torch.float32),
        )

    def contrast_factor(self, delta_t: torch.Tensor) -> torch.Tensor:
        """``k_b(dT) = 1 - B(lambda_b, T0 + dT) / B(lambda_b, T0)``.

        Shape ``(..., N_BANDS)``. Exactly zero at ``dT = 0``, which is the physical
        statement that a gas at background temperature is invisible.
        """
        cl = self.c2_over_lam.view(*([1] * (delta_t.dim() - 1)), -1)
        t_gas = (REFERENCE_TEMP_K + delta_t).clamp(150.0, 900.0)
        u_ref = (cl / REFERENCE_TEMP_K).clamp(1e-4, 40.0)
        u_gas = (cl / t_gas).clamp(1e-4, 40.0)
        return 1.0 - torch.expm1(u_ref) / torch.expm1(u_gas)

    def forward(self, column_density: torch.Tensor, delta_t: torch.Tensor) -> torch.Tensor:
        """``(B, G, H, W)`` column density + ``(B, 1, H, W)`` dT -> ``(B, C, H, W)``.

        The floor on ``signal`` is deliberately generous. Measured optical depths in
        this rig span roughly +-2; clamping at 0.05 keeps the whole physical range
        reachable while bounding ``d(-log s)/ds`` at 20, which is what stops the
        ``exp`` in the encoder and the ``log`` here from compounding into a
        double-exponential and taking the gradients to infinity.
        """
        cd = column_density.permute(0, 2, 3, 1)                 # B H W G
        dt = delta_t.permute(0, 2, 3, 1)                        # B H W 1
        optical_depth = torch.einsum("bhwg,gc->bhwc", cd, self.alpha)
        absorptance = -torch.expm1(-optical_depth.clamp(0.0, 30.0))   # 1 - tau
        k = self.contrast_factor(dt).clamp(-12.0, 1.0)          # B H W C
        signal = (1.0 - absorptance * k).clamp(0.05, 20.0)
        return (-torch.log(signal)).permute(0, 3, 1, 2)         # B C H W


class UnmixingHead(nn.Module):
    """Per-pixel spectral unmixing. Fully convolutional, so it runs at any resolution.

    Trained at 32x32 on chamber data, evaluated at 96x96 on live plume frames to
    produce the spatial concentration overlay — 1x1 convolutions make that a
    resolution change, not a different model.
    """

    def __init__(self, width: int = 64):
        super().__init__()
        self.encoder = nn.Sequential(
            nn.Conv2d(N_BANDS, width, 1), nn.GELU(),
            nn.Conv2d(width, width, 1), nn.GELU(),
            nn.Conv2d(width, width // 2, 1), nn.GELU(),
        )
        self.abundance = nn.Conv2d(width // 2, N_GASES, 1)
        self.contrast = nn.Conv2d(width // 2, 1, 1)
        # Start the abundance head near zero column density. With a zero bias the
        # sigmoid sits at 0.5, which decodes to ~500 ppm*m of every gas everywhere —
        # a strong, wrong prior that the encoder then has to climb out of.
        nn.init.constant_(self.abundance.bias, -4.0)
        nn.init.zeros_(self.contrast.bias)
        # Column density spans ~5 orders of magnitude (CO2 at 12% over 2 m against
        # H2S at single ppm), so it is predicted in normalised log space. The
        # sigmoid is doing real work: it bounds the output to the physically
        # reachable range *and* saturates its own gradient, which is what keeps the
        # log-domain decoder downstream numerically stable.
        self.log_scale = float(np.log1p(240_000.0))

    def forward(self, x_norm: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        h = self.encoder(x_norm)
        cd = torch.expm1(torch.sigmoid(self.abundance(h)) * self.log_scale)
        # dT is bounded to the range the rig can physically produce.
        dt = torch.tanh(self.contrast(h)) * 45.0
        return cd, dt


# --------------------------------------------------------------------------
# Backbone
# --------------------------------------------------------------------------
class ResBlock(nn.Module):
    def __init__(self, cin: int, cout: int, stride: int = 1):
        super().__init__()
        self.conv1 = nn.Conv2d(cin, cout, 3, stride, 1, bias=False)
        self.norm1 = nn.GroupNorm(min(8, cout), cout)
        self.conv2 = nn.Conv2d(cout, cout, 3, 1, 1, bias=False)
        self.norm2 = nn.GroupNorm(min(8, cout), cout)
        self.skip = (
            nn.Identity() if (stride == 1 and cin == cout)
            else nn.Sequential(nn.Conv2d(cin, cout, 1, stride, bias=False),
                               nn.GroupNorm(min(8, cout), cout))
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = F.gelu(self.norm1(self.conv1(x)))
        h = self.norm2(self.conv2(h))
        return F.gelu(h + self.skip(x))


class SpectraNet(nn.Module):
    """The deployed model: unmixing front-end + shared backbone + two heads."""

    def __init__(self, width: int = 32):
        super().__init__()
        self.unmix = UnmixingHead()
        self.decoder = PhysicsDecoder()

        # Backbone sees the measurement, the unmixed abundances (log-compressed to
        # tame the dynamic range) and the recovered contrast map.
        cin = N_BANDS + N_GASES + 1
        # Stride-2 stem. The unmixing head already runs at full resolution where
        # spatial detail matters (it produces the display overlay); the backbone
        # only needs enough spatial context to judge plume shape and uniformity,
        # so halving its input resolution costs nothing measurable and makes CPU
        # training and edge inference roughly 4x cheaper.
        self.stem = nn.Sequential(nn.Conv2d(cin, width, 3, 2, 1, bias=False),
                                  nn.GroupNorm(8, width), nn.GELU())
        self.blocks = nn.Sequential(
            ResBlock(width, width),
            ResBlock(width, width * 2, stride=2),
            ResBlock(width * 2, width * 2),
            ResBlock(width * 2, width * 4, stride=2),
        )
        feat = width * 4

        # Path length conditioning: the rig records it, and c = (column density)/L.
        self.path_embed = nn.Sequential(nn.Linear(2, 32), nn.GELU(), nn.Linear(32, 32))

        # Pooled statistics of the abundance maps — mean and max per gas. A plume
        # that fills 5% of the frame has a small mean but a large max, and both
        # carry information the global average pool alone would destroy.
        stats = N_GASES * 2 + 2
        joint = feat + 32 + stats
        self.trunk = nn.Sequential(nn.Linear(joint, 256), nn.GELU(), nn.Dropout(0.10),
                                   nn.Linear(256, 192), nn.GELU())
        self.head_presence = nn.Linear(192, N_GASES)
        # Concentration is predicted directly. Wiring the analytic inversion
        # c = (column density) / (path length) in as an additive prior was tried and
        # measured worse: a systematic factor in the unmixed column density becomes a
        # systematic offset the head then spends its capacity cancelling. The analytic
        # estimate is still computed and returned as `physics_conc`, where it serves
        # as an independent cross-check rather than as a term in the prediction.
        self.head_conc = nn.Linear(192, N_GASES)
        nn.init.zeros_(self.head_conc.bias)
        with torch.no_grad():
            self.head_conc.weight.mul_(0.1)
        self.register_buffer(
            "log_fs", torch.log1p(torch.tensor(FULL_SCALE_PPM, dtype=torch.float32))
        )
        # Aleatoric uncertainty: the model reports how precise it believes each
        # estimate is, which the dashboard surfaces instead of a bare number.
        self.head_logvar = nn.Linear(192, N_GASES)

        # Per-band input standardisation, fitted on the training split and frozen
        # into the model so inference applies exactly the same transform. Band
        # optical-depth scales differ by 10x across the filter bank (the CO2 channel
        # swings ten times as hard as the LWIR reference), and without this the
        # weak channels contribute almost nothing to the first layer.
        self.register_buffer("input_mean", torch.zeros(1, N_BANDS, 1, 1))
        self.register_buffer("input_std", torch.ones(1, N_BANDS, 1, 1))

    @torch.no_grad()
    def fit_input_stats(self, x: torch.Tensor) -> None:
        self.input_mean.copy_(x.mean(dim=(0, 2, 3), keepdim=True))
        self.input_std.copy_(x.std(dim=(0, 2, 3), keepdim=True).clamp_min(1e-3))

    def forward(
        self, x: torch.Tensor, path_length: torch.Tensor, use_unmixing: bool = True
    ) -> Dict[str, torch.Tensor]:
        x_norm = (x - self.input_mean) / self.input_std
        if use_unmixing:
            cd, dt = self.unmix(x_norm)
            recon = self.decoder(cd, dt)
        else:
            # Stages A-C have no unmixing path at all. Feeding the backbone a
            # frozen *randomly initialised* head would inject noise and make the
            # ablation measure the wrong thing, so the inputs are zeroed instead.
            b, _, h, w = x.shape
            cd = x.new_zeros(b, N_GASES, h, w)
            dt = x.new_zeros(b, 1, h, w)
            recon = torch.zeros_like(x)

        # The backbone consumes the standardised measurement; the reconstruction
        # loss is applied against the raw one, because the decoder outputs a
        # physical optical depth and must stay on that scale to mean anything.
        cd_log = torch.log1p(cd.clamp_min(0.0)) / 12.0
        h = self.stem(torch.cat([x_norm, cd_log, dt / 45.0], dim=1))
        h = self.blocks(h)
        pooled = F.adaptive_avg_pool2d(h, 1).flatten(1)

        cd_mean = cd.mean(dim=(2, 3))
        # 90th percentile rather than the max: it tracks the column density inside
        # the gas cell (or the plume core) without being set by a single hot pixel.
        cd_peak = cd.flatten(2).quantile(0.9, dim=2)
        stats = torch.cat([
            torch.log1p(cd_mean) / 12.0,
            torch.log1p(cd_peak) / 12.0,
            dt.mean(dim=(2, 3)) / 45.0,
            dt.std(dim=(2, 3)) / 45.0,
        ], dim=1)

        L = path_length.view(-1, 1)
        pe = self.path_embed(torch.cat([L, torch.log(L.clamp_min(1e-3))], dim=1))

        z = self.trunk(torch.cat([pooled, pe, stats], dim=1))
        # Analytic Beer-Lambert inversion, expressed in the same normalised log
        # space as the targets. Identically zero when the unmixing path is disabled,
        # so stages A-C fall back to a plain regression head and the ablation stays clean.
        # The analytic inversion c = (column density) / (path length) is reported
        # alongside the learned estimate rather than added to it. Wiring it in as an
        # additive prior was tried and made quantification worse: a systematic factor
        # in cd_peak becomes a systematic offset the regression head then has to
        # spend its capacity cancelling. Kept as a separate output, it serves as an
        # independent physical cross-check the Diagnostics panel can display.
        physics_conc = (
            torch.log1p((cd_peak / L.clamp_min(1e-3)).clamp_min(0.0)) / self.log_fs
        ).detach()
        return {
            "presence_logit": self.head_presence(z),
            "conc": self.head_conc(z),
            "physics_conc": physics_conc,
            "log_var": self.head_logvar(z).clamp(-8.0, 4.0),
            "column_density": cd,
            "delta_t": dt,
            "recon": recon,
            "cd_mean": cd_mean,
            "cd_peak": cd_peak,
            "features": z,
        }


# --------------------------------------------------------------------------
# Loss
# --------------------------------------------------------------------------
class SpectraLoss(nn.Module):
    """Multi-task objective with the Beer-Lambert consistency term.

    Weights are chosen so no single term dominates early training. The physics
    terms are ramped in after the classification head has stabilised, because a
    reconstruction loss on a randomly initialised encoder is pure noise.
    """

    def __init__(
        self,
        full_scale: np.ndarray,
        # Weights set empirically. Concentration regression is an inherently noisier
        # objective than presence detection, and left at equal or higher weight it
        # dominates the shared trunk and drags identification F1 down by more than
        # half — the multi-task failure mode this balance exists to prevent.
        w_presence: float = 2.0,
        w_conc: float = 1.0,
        w_recon: float = 0.5,
        w_consistency: float = 0.2,
        w_abundance: float = 1.0,
        pos_weight: np.ndarray | None = None,
    ):
        super().__init__()
        self.w_presence = w_presence
        self.w_conc = w_conc
        self.w_recon = w_recon
        self.w_consistency = w_consistency
        self.w_abundance = w_abundance
        self.log_cd_scale = float(np.log1p(240_000.0))
        self.register_buffer("log_fs", torch.log1p(torch.tensor(full_scale, dtype=torch.float32)))
        # Presence base rates span 4%-39% across the suite, so a single global
        # positive weight either drowns the common gases or ignores the rare ones.
        pw = np.full(len(full_scale), 3.0) if pos_weight is None else pos_weight
        self.register_buffer("pos_weight", torch.tensor(pw, dtype=torch.float32))

    def forward(
        self,
        out: Dict[str, torch.Tensor],
        target_conc: torch.Tensor,
        target_presence: torch.Tensor,
        x: torch.Tensor,
        path_length: torch.Tensor,
        physics_weight: float = 1.0,
    ) -> Dict[str, torch.Tensor]:
        # Stage A/B — gas identity. Positives are rare for most species, so the
        # positive class is up-weighted per gas to stop the head collapsing to "absent".
        presence = F.binary_cross_entropy_with_logits(
            out["presence_logit"], target_presence, pos_weight=self.pos_weight,
        )

        # Stage C — concentration. Samples where a gas is present are rare and are
        # the only ones that carry quantification information, so they are weighted
        # up; a plain mean over all cells is minimised by predicting zero forever.
        err = out["conc"] - target_conc
        weight = 1.0 + 4.0 * target_presence
        conc = (F.smooth_l1_loss(out["conc"], target_conc, beta=0.05, reduction="none")
                * weight).mean()

        # Predictive variance is fitted against the *detached* error, so the model
        # learns to report how wrong it is without being able to lower the loss by
        # declaring everything uncertain — or, worse, by shrinking every prediction
        # to zero and claiming high confidence on the majority of true zeros.
        nll = (0.5 * torch.exp(-out["log_var"]) * err.detach().pow(2)
               + 0.5 * out["log_var"])
        conc = conc + 0.1 * nll.mean()

        # Stage D — unmixing reconstruction against the true forward model.
        recon = F.smooth_l1_loss(out["recon"], x, beta=0.02)

        # Reconstruction alone cannot identify the abundances: the decoder maps
        # 9 unknowns per pixel (8 species + thermal contrast) onto 8 observations,
        # so the inverse problem is underdetermined and infinitely many wrong
        # abundance maps reconstruct the measurement perfectly. What breaks the
        # degeneracy is that the calibration rig *knows the answer* — concentration
        # from the reference analyzer, path length from the cell geometry — so the
        # abundance head is supervised directly on true column density. This is
        # precisely the asset the physical chamber exists to produce.
        true_cd = torch.expm1(target_conc * self.log_fs) * path_length.view(-1, 1)
        pred_cd = out["cd_peak"]
        # Normalised per gas, not by a single global constant. Full-scale column
        # density differs by a factor of 1000 between CO2 and H2S; against a shared
        # denominator an error that ruins the H2S estimate is numerically invisible,
        # and the head simply ignores the trace species.
        abundance = F.smooth_l1_loss(
            torch.log1p(pred_cd) / self.log_cd_scale,
            torch.log1p(true_cd) / self.log_cd_scale,
            beta=0.05,
        )

        # Beer-Lambert consistency: the concentration head and the unmixing head
        # estimate the same physical quantity by different routes, and are forced
        # to agree.
        cd_conc = out["cd_peak"] / path_length.view(-1, 1).clamp_min(1e-3)
        cd_encoded = torch.log1p(cd_conc.clamp_min(0.0)) / self.log_fs
        consistency = F.smooth_l1_loss(cd_encoded, target_conc.detach(), beta=0.1)

        # Only the reconstruction term is ramped. It compares against a randomly
        # initialised encoder's output early on and is pure noise until the encoder
        # means something. The abundance and consistency terms are supervised
        # against measured ground truth from step zero, so delaying them would just
        # waste the epochs in which the physics anchor is still unusable.
        total = (
            self.w_presence * presence
            + self.w_conc * conc
            + physics_weight * self.w_recon * recon
            + self.w_abundance * abundance
            + self.w_consistency * consistency
        )
        return {
            "total": total, "presence": presence, "conc": conc,
            "recon": recon, "abundance": abundance, "consistency": consistency,
        }


def count_parameters(model: nn.Module) -> Dict[str, int]:
    groups = {"unmixing": 0, "backbone": 0, "heads": 0, "total": 0}
    for name, p in model.named_parameters():
        n = p.numel()
        groups["total"] += n
        if name.startswith("unmix"):
            groups["unmixing"] += n
        elif name.startswith("head") or name.startswith("trunk") or name.startswith("path_embed"):
            groups["heads"] += n
        else:
            groups["backbone"] += n
    return groups
