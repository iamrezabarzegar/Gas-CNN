"""AI-driven emission-reduction advisory (proposal Section 6).

Architecture, in the order the proposal prescribes it:

1. **A deterministic rules engine** evaluates the live and recent gas readings
   against process parameters. Rules are explicit, inspectable functions with
   named conditions. They decide *whether* there is something to say and *how
   severe* it is. Nothing is generated at this step.
2. **BM25 retrieval** pulls the supporting passages from the curated knowledge
   base for whichever rule fired. Every advisory carries its citations.
3. **A language model, optionally**, rewrites the retrieved material and the
   evidence into operator-facing prose. It is given the rule's conclusion and the
   retrieved text and asked to explain and prioritise — never to diagnose. If no
   API key is configured the system falls back to grounded templates and remains
   fully functional, which is the correct dependency posture for a safety-adjacent
   feature.

The module never issues control commands. Every output is advisory, addressed to a
human operator, and traceable to both the readings that triggered it and the
reference material behind it.
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Sequence

from .knowledge import DOC_BY_KEY, DOCUMENTS


# --------------------------------------------------------------------------
# BM25 retrieval
# --------------------------------------------------------------------------
_TOKEN = re.compile(r"[a-z0-9]+")


def _tokenise(text: str) -> List[str]:
    return _TOKEN.findall(text.lower())


class BM25:
    """Standard Okapi BM25 over the knowledge base.

    Small enough to be exact rather than approximate, and deterministic — the same
    query returns the same citations every time, which matters when an advisory has
    to be defensible after the fact.
    """

    def __init__(self, docs: Sequence[dict], k1: float = 1.4, b: float = 0.72):
        self.docs = list(docs)
        self.k1, self.b = k1, b
        self.tokens = [_tokenise(f"{d['title']} {d['category']} {d['body']}") for d in self.docs]
        self.lengths = [len(t) for t in self.tokens]
        self.avg_len = sum(self.lengths) / max(len(self.lengths), 1)
        self.tf = [Counter(t) for t in self.tokens]
        df: Counter = Counter()
        for t in self.tokens:
            df.update(set(t))
        n = len(self.docs)
        self.idf = {
            term: math.log(1.0 + (n - c + 0.5) / (c + 0.5)) for term, c in df.items()
        }

    def search(self, query: str, top_k: int = 3) -> List[tuple[dict, float]]:
        q = _tokenise(query)
        scores: List[tuple[dict, float]] = []
        for i, doc in enumerate(self.docs):
            s = 0.0
            for term in q:
                f = self.tf[i].get(term, 0)
                if not f:
                    continue
                denom = f + self.k1 * (1 - self.b + self.b * self.lengths[i] / self.avg_len)
                s += self.idf.get(term, 0.0) * f * (self.k1 + 1) / denom
            if s > 0:
                scores.append((doc, s))
        scores.sort(key=lambda x: -x[1])
        return scores[:top_k]


RETRIEVER = BM25(DOCUMENTS)


# --------------------------------------------------------------------------
# Rules engine
# --------------------------------------------------------------------------
@dataclass
class Signals:
    """Everything a rule is allowed to look at."""

    gases_ppm: Dict[str, float]           # current CNN estimate
    trend_ppm_per_hr: Dict[str, float]    # recent slope
    baseline_ppm: Dict[str, float]        # 7-day median
    confidence: Dict[str, float]          # per-gas model confidence
    sigma_ppm: Dict[str, float]           # predictive uncertainty
    excess_o2_pct: float                  # from the fused conventional sensor
    air_fuel_ratio: float
    flue_temp_c: float
    firing_rate_pct: float
    load_pct: float
    days_since_service: int
    ood_score: float                      # 0 = typical of calibration set
    thermal_contrast_k: float
    limits_ppm: Dict[str, float]


@dataclass
class Finding:
    rule_id: str
    title: str
    severity: str                          # info | advisory | urgent
    confidence: float
    conclusion: str
    actions: List[str]
    evidence: List[dict]
    doc_keys: List[str]
    query: str


Rule = Callable[[Signals], Optional[Finding]]
RULES: List[Rule] = []


def confident(s: Signals, gas: str) -> float:
    """The concentration estimate, gated on the identification head believing the gas
    is actually present.

    Rules use this rather than the raw estimate because the regression head over-reads
    at low concentration — a genuinely empty stack can produce a hundred ppm of
    apparent CO — and a rule keyed to the bare number fires on that, which is how an
    operator learns to ignore the advisory panel.

    The gate is the *presence* probability, not the predictive variance. The
    identification head is well calibrated (0.93 F1 in the chamber, 0.76 on held-out
    plumes); the variance head is not — it currently reports one sigma at two to three
    times the estimate for several species, so subtracting it zeroes every trigger.
    That over-estimate is displayed honestly on the Diagnostics panel, where a wide
    error bar is useful information, but it is not sound enough to gate a decision on.
    """
    if s.confidence.get(gas, 0.0) < 0.5:
        return 0.0
    return s.gases_ppm.get(gas, 0.0)


def rule(fn: Rule) -> Rule:
    RULES.append(fn)
    return fn


def _ev(label: str, value: str, detail: str = "") -> dict:
    return {"label": label, "value": value, "detail": detail}


# -- Guard rules run first: if the measurement cannot be trusted, nothing else
#    in this module should be acted on. -------------------------------------
@rule
def r_out_of_distribution(s: Signals) -> Optional[Finding]:
    if s.ood_score < 1.0:
        return None
    return Finding(
        rule_id="GUARD-OOD",
        title="Live conditions fall outside the calibration envelope",
        severity="urgent" if s.ood_score > 1.6 else "advisory",
        confidence=0.94,
        conclusion=(
            "The out-of-distribution detector reports that current frames do not resemble "
            "anything in the calibration dataset. Concentration estimates in this state are "
            "extrapolation, not measurement, and downstream advisories are suspended."
        ),
        actions=[
            "Treat optical readings as qualitative until the condition clears.",
            "Cross-check against the fused conventional sensors before any process change.",
            "Check for an unmodelled interferent, an altered background, or optics contamination.",
            "If the condition persists, schedule a calibration run covering this regime.",
        ],
        evidence=[
            _ev("OOD score", f"{s.ood_score:.2f}", "1.0 = 99th percentile of calibration features"),
            _ev("Thermal contrast", f"{s.thermal_contrast_k:+.1f} K"),
        ],
        doc_keys=["model-confidence-ood", "calibration-drift"],
        query="out of distribution model confidence extrapolation calibration envelope",
    )


@rule
def r_low_thermal_contrast(s: Signals) -> Optional[Finding]:
    if abs(s.thermal_contrast_k) > 2.5:
        return None
    return Finding(
        rule_id="GUARD-CONTRAST",
        title="Thermal contrast near zero — gas is physically unobservable",
        severity="advisory",
        confidence=0.99,
        conclusion=(
            "Gas and background are within a few kelvin of each other. The measured signal is "
            "proportional to (1 - transmittance) x (gas radiance - background radiance), so at "
            "zero contrast it vanishes for any concentration. A low reading right now is "
            "evidence of nothing, and must not be read as a clean stack."
        ),
        actions=[
            "Do not interpret current low readings as absence of gas.",
            "Rely on the fused conventional sensors while this condition holds.",
            "If it persists, the viewing geometry or background should be reconsidered.",
        ],
        evidence=[
            _ev("Thermal contrast", f"{s.thermal_contrast_k:+.1f} K", "detection requires roughly >3 K"),
        ],
        doc_keys=["model-confidence-ood"],
        query="thermal contrast zero gas invisible detection floor physics",
    )


@rule
def r_low_confidence(s: Signals) -> Optional[Finding]:
    # Only species that actually matter right now count. An earlier version tested
    # `ppm > 0`, which flagged every trace species sitting near zero — where low
    # confidence is the *correct* answer, not a fault — so the guard fired on every
    # frame. A permanent warning is one nobody reads. The test is now: the model is
    # reporting a concentration worth acting on, and is unsure about it.
    weak = {
        g: c for g, c in s.confidence.items()
        if c < 0.55 and s.gases_ppm.get(g, 0.0) > 0.15 * s.limits_ppm.get(g, 1e9)
    }
    if len(weak) < 2:
        return None
    return Finding(
        rule_id="GUARD-CONF",
        title="Model confidence degraded across multiple species",
        severity="advisory",
        confidence=0.8,
        conclusion=(
            f"{len(weak)} species are being reported below the 0.55 confidence floor. This "
            "usually indicates drift in the focal-plane response rather than a process change."
        ),
        actions=[
            "Run a non-uniformity correction against the blackbody reference.",
            "Inspect the optical window for dust, soot or condensation.",
            "Compare against the fused conventional sensors to bound the drift.",
        ],
        evidence=[_ev(g, f"confidence {c:.2f}") for g, c in sorted(weak.items())],
        doc_keys=["calibration-drift", "model-confidence-ood"],
        query="calibration drift non-uniformity correction confidence microbolometer",
    )


# -- Combustion diagnosis ----------------------------------------------------
@rule
def r_co_low_o2(s: Signals) -> Optional[Finding]:
    co = s.gases_ppm.get("CO", 0.0)
    if confident(s, "CO") < s.limits_ppm.get("CO", 400.0) * 0.7 or s.excess_o2_pct > 2.2:
        return None
    return Finding(
        rule_id="COMB-01",
        title="Elevated CO with low excess oxygen — combustion air deficiency",
        severity="urgent" if co > s.limits_ppm.get("CO", 400.0) else "advisory",
        confidence=0.9,
        conclusion=(
            f"CO is at {co:.0f} ppm while flue-gas O2 is only {s.excess_o2_pct:.1f}%. That "
            "combination is the signature of insufficient combustion air: there is not enough "
            "oxygen to complete carbon oxidation. The CO curve is steep below the knee, so a "
            "small air deficiency produces a disproportionately large excursion."
        ),
        actions=[
            "Increase combustion air toward the fuel-appropriate excess-O2 window "
            "(roughly 1-3% for gas, 3-4% for oil, 3-6% for solid fuel).",
            "Make the change in small steps and watch CO respond before continuing.",
            "If an O2 trim loop is installed, verify its setpoint curve against current load.",
            "Expect a small NOx increase as excess air rises — this is the normal trade-off.",
        ],
        evidence=[
            _ev("CO", f"{co:.0f} ppm", f"alarm threshold {s.limits_ppm.get('CO', 400):.0f} ppm"),
            _ev("Excess O2", f"{s.excess_o2_pct:.1f}%", "fused electrochemical sensor"),
            _ev("Air-fuel ratio", f"{s.air_fuel_ratio:.2f}"),
            _ev("Firing rate", f"{s.firing_rate_pct:.0f}%"),
        ],
        doc_keys=["co-incomplete-combustion", "excess-air-window", "oxygen-trim-control"],
        query="carbon monoxide low excess oxygen combustion air deficiency increase excess air",
    )


@rule
def r_co_high_o2(s: Signals) -> Optional[Finding]:
    co = s.gases_ppm.get("CO", 0.0)
    if confident(s, "CO") < s.limits_ppm.get("CO", 400.0) * 0.7 or s.excess_o2_pct < 4.2:
        return None
    return Finding(
        rule_id="COMB-02",
        title="Elevated CO despite ample excess oxygen — mixing or burner fault",
        severity="urgent" if co > s.limits_ppm.get("CO", 400.0) else "advisory",
        confidence=0.86,
        conclusion=(
            f"CO is at {co:.0f} ppm with {s.excess_o2_pct:.1f}% excess O2. There is plenty of "
            "oxygen in the furnace and it is not reaching the fuel, so this is an air-quality "
            "problem rather than an air-quantity one. Adding more air will not fix it and will "
            "cost efficiency."
        ),
        actions=[
            "Do NOT increase combustion air further — that is the wrong lever for this pattern.",
            "Inspect burner tips, diffusers and swirlers for fouling, erosion or damage.",
            "Check air register positions and linkage for wear or hysteresis.",
            "Check for flame impingement quenching the reaction on cold surfaces.",
            "On multi-burner units, check air-fuel distribution between burners.",
        ],
        evidence=[
            _ev("CO", f"{co:.0f} ppm"),
            _ev("Excess O2", f"{s.excess_o2_pct:.1f}%", "well above the target window"),
            _ev("Days since burner service", str(s.days_since_service)),
            _ev("Load", f"{s.load_pct:.0f}%"),
        ],
        doc_keys=["co-incomplete-combustion", "burner-maintenance", "excess-air-window"],
        query="high CO adequate oxygen poor mixing burner fouling flame impingement maldistribution",
    )


@rule
def r_thermal_nox(s: Signals) -> Optional[Finding]:
    nox = s.gases_ppm.get("NO", 0.0) + s.gases_ppm.get("NO2", 0.0)
    limit = s.limits_ppm.get("NO", 200.0)
    if confident(s, "NO") + confident(s, "NO2") < limit * 0.7 or s.flue_temp_c < 320:
        return None
    return Finding(
        rule_id="COMB-03",
        title="NOx elevated with high flue temperature — thermal NOx pathway",
        severity="urgent" if nox > limit * 1.15 else "advisory",
        confidence=0.82,
        conclusion=(
            f"Combined NOx is {nox:.0f} ppm with flue gas at {s.flue_temp_c:.0f} C. NOx tracking "
            "temperature rather than fuel composition points to the thermal (Zeldovich) route, "
            "which is strongly non-linear in peak flame temperature — so modest temperature "
            "reductions yield large NOx reductions."
        ),
        actions=[
            "Reduce excess air toward the low end of the window, watching CO for the limit.",
            "If flue gas recirculation is fitted, verify the recirculation rate is at design.",
            "Consider staged air or staged fuel operation if the burner supports it.",
            "Longer term, evaluate low-NOx burner retrofit (30-60% typical reduction).",
        ],
        evidence=[
            _ev("NO", f"{s.gases_ppm.get('NO', 0):.0f} ppm"),
            _ev("NO2", f"{s.gases_ppm.get('NO2', 0):.0f} ppm"),
            _ev("Flue temperature", f"{s.flue_temp_c:.0f} C"),
            _ev("Excess O2", f"{s.excess_o2_pct:.1f}%"),
        ],
        doc_keys=["nox-formation", "flue-gas-recirculation", "low-nox-burners"],
        query="thermal NOx flame temperature flue gas recirculation staged combustion reduction",
    )


@rule
def r_ammonia_slip(s: Signals) -> Optional[Finding]:
    nh3 = s.gases_ppm.get("NH3", 0.0)
    if confident(s, "NH3") < s.limits_ppm.get("NH3", 25.0) * 0.6:
        return None
    nox_falling = s.trend_ppm_per_hr.get("NO", 0.0) < -1.0
    return Finding(
        rule_id="SCR-01",
        title="Ammonia slip above the target band",
        severity="urgent" if nh3 > s.limits_ppm.get("NH3", 25.0) else "advisory",
        confidence=0.84,
        conclusion=(
            f"NH3 is at {nh3:.1f} ppm. "
            + ("NOx is falling at the same time, which is consistent with straightforward "
               "reagent over-injection — the SCR is working and simply being overfed."
               if nox_falling else
               "NOx is not improving in step, which points to catalyst deactivation or "
               "maldistribution rather than an injection-rate error: the reagent is being "
               "consumed without doing useful work.")
        ),
        actions=(
            ["Reduce reagent injection rate in small steps and monitor NOx for slip-back."]
            if nox_falling else
            ["Check catalyst inlet temperature is inside the 300-400 C active window.",
             "Assess catalyst activity and remaining life; check for poisoning or masking.",
             "Check reagent distribution uniformity across the catalyst face."]
        ) + [
            "Watch for ammonium bisulfate formation on downstream air heater surfaces where "
            "sulfur is present.",
        ],
        evidence=[
            _ev("NH3", f"{nh3:.1f} ppm", f"target below {s.limits_ppm.get('NH3', 25):.0f} ppm"),
            _ev("NO trend", f"{s.trend_ppm_per_hr.get('NO', 0.0):+.1f} ppm/hr"),
            _ev("Flue temperature", f"{s.flue_temp_c:.0f} C", "SCR window is 300-400 C"),
        ],
        doc_keys=["scr-ammonia-slip", "nox-formation"],
        query="ammonia slip SCR catalyst deactivation reagent injection distribution",
    )


@rule
def r_sulfur_step(s: Signals) -> Optional[Finding]:
    so2 = s.gases_ppm.get("SO2", 0.0)
    base = s.baseline_ppm.get("SO2", 0.0)
    if confident(s, "SO2") < s.limits_ppm.get("SO2", 350.0) * 0.5 or so2 < base * 1.5:
        return None
    return Finding(
        rule_id="FUEL-01",
        title="SO2 step change — fuel sulfur content",
        severity="urgent" if so2 > s.limits_ppm.get("SO2", 350.0) else "advisory",
        confidence=0.88,
        conclusion=(
            f"SO2 is at {so2:.0f} ppm against a 7-day baseline of {base:.0f} ppm, with no "
            "corresponding change in load. Essentially all fuel sulfur converts to SO2, so "
            "stack SO2 is a near-direct readout of fuel sulfur — combustion tuning will not "
            "move it."
        ),
        actions=[
            "Correlate against fuel delivery records; a batch change is the most likely cause.",
            "Verify the sulfur specification of the current fuel batch.",
            "If elevated sulfur will persist, evaluate sorbent injection or scrubbing capacity.",
            "Do not attempt to address this by adjusting combustion air.",
        ],
        evidence=[
            _ev("SO2 now", f"{so2:.0f} ppm"),
            _ev("7-day baseline", f"{base:.0f} ppm"),
            _ev("Load", f"{s.load_pct:.0f}%", "unchanged — rules out a firing-rate explanation"),
        ],
        doc_keys=["so2-control", "regulatory-framing"],
        query="sulfur dioxide fuel sulfur content scrubbing sorbent injection fuel switch",
    )


@rule
def r_methane(s: Signals) -> Optional[Finding]:
    ch4 = s.gases_ppm.get("CH4", 0.0)
    if confident(s, "CH4") < s.limits_ppm.get("CH4", 1000.0) * 0.4:
        return None
    co_elevated = s.gases_ppm.get("CO", 0.0) > s.limits_ppm.get("CO", 400.0) * 0.5
    return Finding(
        rule_id="HC-01",
        title=("Unburned hydrocarbons — methane slip" if co_elevated
               else "Methane detected without a combustion signature — probable leak"),
        severity="urgent",
        confidence=0.87,
        conclusion=(
            f"CH4 is at {ch4:.0f} ppm. "
            + ("CO is elevated in step, which is consistent with methane slipping through "
               "unburned — a combustion-completeness problem."
               if co_elevated else
               "CO is NOT elevated, so this is unlikely to be combustion slip. Raw fuel "
               "reaching the stack without a combustion signature points to a leak upstream "
               "of the burner. This is a safety issue as well as an emissions one: methane is "
               "explosive between roughly 5 and 15% in air.")
        ),
        actions=(
            ["Check flame stability and burner turndown; verify the unit is not operating "
             "below its stable minimum.",
             "Review start-up and low-load procedures if the excursion is transient."]
            if co_elevated else
            ["Treat as a potential fuel leak and follow site gas-leak procedure.",
             "Use the spatial overlay to localise the source — this is precisely what a "
             "point sensor cannot do.",
             "Inspect valves, flanges and seals upstream of the burner."]
        ),
        evidence=[
            _ev("CH4", f"{ch4:.0f} ppm"),
            _ev("CO", f"{s.gases_ppm.get('CO', 0):.0f} ppm",
                "elevated in step" if co_elevated else "NOT elevated — differentiates the cause"),
            _ev("Firing rate", f"{s.firing_rate_pct:.0f}%"),
        ],
        doc_keys=["methane-slip-ldar", "co-incomplete-combustion"],
        query="methane unburned hydrocarbon leak detection repair optical gas imaging slip",
    )


@rule
def r_efficiency_drift(s: Signals) -> Optional[Finding]:
    if s.days_since_service < 45:
        return None
    co_trend = s.trend_ppm_per_hr.get("CO", 0.0)
    if co_trend < 0.4:
        return None
    return Finding(
        rule_id="MAINT-01",
        title="Slow CO drift correlated with time since service",
        severity="advisory",
        confidence=0.72,
        conclusion=(
            f"CO has been trending up at {co_trend:+.1f} ppm/hr with excess O2 and load steady, "
            f"and it is {s.days_since_service} days since the last burner service. A monotonic "
            "drift at constant operating point is a mechanical signal, not a control-setting "
            "one. Retuning around it would mask the underlying cause."
        ),
        actions=[
            "Schedule burner inspection rather than adjusting setpoints.",
            "Check burner tips for fouling and the air register linkage for wear.",
            "Check the air heater for leakage — it dilutes measured O2 and misleads the trim loop.",
            "Compare flue temperature against its own baseline to check for surface fouling.",
        ],
        evidence=[
            _ev("CO trend", f"{co_trend:+.1f} ppm/hr"),
            _ev("Days since service", str(s.days_since_service)),
            _ev("Excess O2", f"{s.excess_o2_pct:.1f}%", "stable — rules out a control drift"),
            _ev("Flue temperature", f"{s.flue_temp_c:.0f} C"),
        ],
        doc_keys=["burner-maintenance", "stack-loss-efficiency"],
        query="emissions drift burner fouling maintenance interval air heater leakage",
    )


@rule
def r_excess_air_efficiency(s: Signals) -> Optional[Finding]:
    if s.excess_o2_pct < 5.5 or confident(s, "CO") > s.limits_ppm.get("CO", 400.0) * 0.5:
        return None
    saving = (s.excess_o2_pct - 3.0) * 0.75
    return Finding(
        rule_id="EFF-01",
        title="Excess air above the efficient window with CO margin available",
        severity="info",
        confidence=0.78,
        conclusion=(
            f"Flue-gas O2 is {s.excess_o2_pct:.1f}% while CO remains low at "
            f"{s.gases_ppm.get('CO', 0):.0f} ppm. There is headroom to reduce combustion air: "
            f"the excess is carrying heat up the stack, worth roughly {saving:.1f}% of fuel, "
            "and above 3-4% O2 it also tends to raise thermal NOx."
        ),
        actions=[
            "Reduce excess air in small steps toward the target window, watching CO.",
            "Stop while CO still has comfortable margin — the CO curve is steep at the knee.",
            "Retain enough margin for load swings, ambient change and fuel variability.",
            "Expect a NOx reduction alongside the efficiency gain.",
        ],
        evidence=[
            _ev("Excess O2", f"{s.excess_o2_pct:.1f}%", "target window roughly 1-4%"),
            _ev("CO", f"{s.gases_ppm.get('CO', 0):.0f} ppm", "ample margin to the threshold"),
            _ev("Estimated fuel saving", f"~{saving:.1f}%", "indicative, from stack-loss rules of thumb"),
            _ev("Flue temperature", f"{s.flue_temp_c:.0f} C"),
        ],
        doc_keys=["excess-air-window", "stack-loss-efficiency", "oxygen-trim-control"],
        query="excess air efficiency stack loss oxygen trim fuel saving optimum window",
    )


# --------------------------------------------------------------------------
# Orchestration
# --------------------------------------------------------------------------
SEVERITY_ORDER = {"urgent": 0, "advisory": 1, "info": 2}


def evaluate(signals: Signals) -> List[Finding]:
    """Run every rule, then order by severity and confidence.

    Guard rules suppress process advisories: if the measurement itself is not
    trustworthy, recommending a process change based on it would be exactly the
    failure mode the human-in-the-loop framing exists to prevent.
    """
    findings = [f for f in (r(signals) for r in RULES) if f is not None]
    guards = [f for f in findings if f.rule_id.startswith("GUARD")]
    blocking = [f for f in guards if f.rule_id in ("GUARD-OOD", "GUARD-CONTRAST")]
    if blocking:
        findings = guards
    findings.sort(key=lambda f: (SEVERITY_ORDER[f.severity], -f.confidence))
    return findings


def with_citations(finding: Finding, top_k: int = 3) -> dict:
    """Attach retrieved passages. Rule-named documents are always included."""
    retrieved = RETRIEVER.search(finding.query, top_k=top_k + 2)
    keys: List[str] = list(finding.doc_keys)
    for doc, _ in retrieved:
        if doc["key"] not in keys and len(keys) < top_k + 1:
            keys.append(doc["key"])
    score_by_key = {d["key"]: s for d, s in retrieved}
    citations = []
    for k in keys:
        doc = DOC_BY_KEY.get(k)
        if not doc:
            continue
        citations.append({
            "key": k, "title": doc["title"], "source": doc["source"],
            "category": doc["category"],
            "relevance": round(score_by_key.get(k, 0.0), 3),
            "excerpt": doc["body"].split("\n\n")[0][:420],
        })
    return {
        "ruleId": finding.rule_id,
        "title": finding.title,
        "severity": finding.severity,
        "confidence": round(finding.confidence, 3),
        "conclusion": finding.conclusion,
        "actions": finding.actions,
        "evidence": finding.evidence,
        "citations": citations,
        "generator": "rules+rag",
    }


def explain_with_llm(advisory: dict, api_key: str, model: str) -> dict:
    """Optional narrative layer.

    The model receives the rule's conclusion and the retrieved passages and is asked
    to compose an operator briefing. It is explicitly instructed not to introduce any
    recommendation not already present. If anything goes wrong — no key, no network,
    an API error — the grounded version is returned unchanged, because the advisory
    must not depend on an external service to be correct.
    """
    if not api_key:
        return advisory
    try:
        import urllib.request

        context = "\n\n".join(
            f"[{c['key']}] {c['title']} ({c['source']})\n{c['excerpt']}"
            for c in advisory["citations"]
        )
        evidence = "\n".join(f"- {e['label']}: {e['value']} {e['detail']}".rstrip()
                             for e in advisory["evidence"])
        prompt = (
            "You are drafting an operator briefing for an industrial emissions monitoring "
            "system. A deterministic rules engine has already reached the conclusion and "
            "selected the recommended actions. Your job is to explain and prioritise them "
            "clearly for a control-room engineer.\n\n"
            "Hard constraints:\n"
            "- Do NOT introduce any recommendation not in the list below.\n"
            "- Do NOT invent numbers. Use only the evidence given.\n"
            "- This is advisory only; a human decides and acts. Never phrase it as a command "
            "to equipment.\n"
            "- 120 words maximum, plain prose, no preamble.\n\n"
            f"FINDING: {advisory['title']}\n"
            f"RULE CONCLUSION: {advisory['conclusion']}\n\n"
            f"SENSOR EVIDENCE:\n{evidence}\n\n"
            f"RECOMMENDED ACTIONS:\n" + "\n".join(f"- {a}" for a in advisory["actions"]) +
            f"\n\nREFERENCE MATERIAL:\n{context}"
        )
        body = json.dumps({
            "model": model, "max_tokens": 400,
            "messages": [{"role": "user", "content": prompt}],
        }).encode()
        req = urllib.request.Request(
            "https://api.anthropic.com/v1/messages", data=body,
            headers={"content-type": "application/json", "x-api-key": api_key,
                     "anthropic-version": "2023-06-01"},
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            payload = json.loads(resp.read())
        text = "".join(b.get("text", "") for b in payload.get("content", []))
        if text.strip():
            advisory = {**advisory, "narrative": text.strip(), "generator": "rules+rag+llm"}
    except Exception as exc:                                   # noqa: BLE001
        advisory = {**advisory, "llmError": type(exc).__name__}
    return advisory
