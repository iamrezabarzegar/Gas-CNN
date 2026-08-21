"""Curated knowledge base for the advisory module.

Section 6.3 of the proposal is explicit that this is a safety- and regulation-adjacent
domain where hallucinated suggestions are not acceptable, and that retrieval against
verified sources plus a rules engine must be the backbone — with any language model
used to explain and prioritise, never to invent.

So this file is the substrate. Every advisory the system emits cites one or more of
these entries, and the UI links back to the text. Nothing reaches an operator that is
not traceable to a document here plus the sensor readings that triggered it.

The numeric values below are engineering rules of thumb and indicative reference
figures for a demonstration system. They are not a substitute for the permit
conditions, standards, and jurisdiction-specific limits that actually bind a given
facility, and the UI says so wherever a limit is displayed.
"""
from __future__ import annotations

from typing import List, TypedDict


class Doc(TypedDict):
    key: str
    title: str
    source: str
    category: str
    body: str


DOCUMENTS: List[Doc] = [
    {
        "key": "excess-air-window",
        "title": "Excess air and the optimum combustion window",
        "source": "Combustion engineering practice — boiler tuning fundamentals",
        "category": "combustion-optimisation",
        "body": (
            "Complete combustion requires more air than stoichiometry alone predicts, because "
            "mixing is never perfect. The excess is normally expressed as flue-gas oxygen. "
            "Typical operating windows are roughly 1-3% O2 for natural gas, 3-4% for fuel oil, "
            "and 3-6% for solid fuels; larger units with better burner control sit at the low "
            "end of each range.\n\n"
            "Both directions cost money and emissions. Too little air leaves fuel unburned and "
            "CO rises sharply — the CO curve is close to vertical once air falls below the knee, "
            "so a small deficiency produces a large excursion. Too much air carries usable heat "
            "up the stack as sensible loss and, above roughly 3-4% O2, tends to raise thermal "
            "NOx as well. Every 1% of unnecessary excess O2 costs on the order of 0.5-1% of "
            "fuel efficiency depending on flue temperature.\n\n"
            "The practical target is the lowest excess air that holds CO below the site limit "
            "with adequate margin for load swings, ambient changes and fuel variability. That "
            "margin is a control decision, not a fixed number: a unit that cycles hard needs "
            "more headroom than one that runs at steady base load."
        ),
    },
    {
        "key": "co-incomplete-combustion",
        "title": "Carbon monoxide as the incomplete-combustion indicator",
        "source": "Combustion engineering practice — emissions diagnostics",
        "category": "combustion-optimisation",
        "body": (
            "CO is the most informative single indicator of combustion quality because it is "
            "produced only when carbon fails to oxidise fully. Interpreting it requires reading "
            "it together with excess oxygen, and the two-variable pattern separates the cases:\n\n"
            "High CO with LOW excess O2 is an air-quantity problem. There is not enough "
            "combustion air. The response is to increase excess air toward the target window.\n\n"
            "High CO with NORMAL or HIGH excess O2 is an air-quality problem, and raising the "
            "air further will not fix it and may make it worse. There is enough oxygen in the "
            "furnace but it is not reaching the fuel. Causes include burner fouling or damage, "
            "poor register or damper settings, flame impingement on cold surfaces quenching the "
            "reaction before completion, air-fuel maldistribution across multiple burners, or "
            "short residence time at high firing rate.\n\n"
            "A rising CO trend at constant load and constant O2 is a maintenance signal: "
            "something in the burner or air path is drifting."
        ),
    },
    {
        "key": "nox-formation",
        "title": "NOx formation mechanisms and their control levers",
        "source": "Combustion engineering practice — NOx control",
        "category": "combustion-optimisation",
        "body": (
            "NOx forms by three distinct routes and each responds to a different lever, so "
            "control begins with identifying which one dominates.\n\n"
            "Thermal NOx (Zeldovich) comes from atmospheric nitrogen fixing at high flame "
            "temperature. It is strongly non-linear in temperature and becomes dominant above "
            "roughly 1400 C. Levers: lower peak flame temperature via flue gas recirculation, "
            "staged air or staged fuel, steam or water injection, and reduced excess air.\n\n"
            "Fuel NOx comes from nitrogen chemically bound in the fuel. It dominates for coal "
            "and heavy oil and is largely insensitive to flame temperature. Levers: fuel "
            "staging, air staging to create a fuel-rich primary zone, and fuel selection.\n\n"
            "Prompt NOx forms in fuel-rich flame fronts and is usually a minor contributor.\n\n"
            "The diagnostic signature matters: NOx that tracks flue-gas temperature and firing "
            "rate is thermal; NOx that tracks fuel composition while temperature stays flat is "
            "fuel NOx. Note also that reducing excess air lowers thermal NOx but raises CO — "
            "the two constraints pull in opposite directions and define the tuning envelope."
        ),
    },
    {
        "key": "flue-gas-recirculation",
        "title": "Flue gas recirculation (FGR)",
        "source": "Emission-control technology reference",
        "category": "control-technology",
        "body": (
            "FGR routes a portion of cooled flue gas back into the combustion air. The inert "
            "mass absorbs heat and dilutes oxygen, lowering peak flame temperature and "
            "suppressing thermal NOx. Recirculation rates of 10-20% typically achieve 40-70% "
            "thermal NOx reduction on gas-fired units.\n\n"
            "Limits and side effects: excessive FGR destabilises the flame and can cause "
            "pulsation, loss of turndown, and rising CO. It is far less effective against fuel "
            "NOx, since that route does not depend on flame temperature. Retrofit requires "
            "ducting, a recirculation fan and burner compatibility, so it is a capital project "
            "rather than a control-room adjustment."
        ),
    },
    {
        "key": "low-nox-burners",
        "title": "Low-NOx burners and staged combustion",
        "source": "Emission-control technology reference",
        "category": "control-technology",
        "body": (
            "Low-NOx burners internally stage the introduction of air or fuel so combustion "
            "proceeds through a fuel-rich zone (which suppresses fuel NOx) followed by a "
            "cooler burnout zone (which suppresses thermal NOx). Typical reductions are 30-60% "
            "relative to a conventional burner, and they combine with FGR for more.\n\n"
            "The characteristic trade-off is a longer, lazier flame with a greater tendency "
            "toward CO and unburned carbon if the burnout zone is short or badly mixed. A unit "
            "retrofitted with low-NOx burners often needs its excess-air setpoint re-tuned "
            "upward slightly, which recovers some of the CO margin at a small NOx cost."
        ),
    },
    {
        "key": "scr-ammonia-slip",
        "title": "SCR, SNCR and ammonia slip",
        "source": "Emission-control technology reference",
        "category": "control-technology",
        "body": (
            "Selective catalytic reduction injects ammonia or urea upstream of a catalyst, "
            "converting NOx to nitrogen and water at roughly 300-400 C, with 70-90% reduction "
            "typical. Selective non-catalytic reduction does the same without a catalyst in a "
            "narrow 870-1100 C window and achieves less, around 30-50%.\n\n"
            "Ammonia slip is unreacted reagent passing through to the stack, and it is a direct "
            "measure of injection control quality. Slip rises when reagent is over-injected, "
            "when the catalyst has aged or been poisoned, when temperature drifts out of the "
            "active window, or when flow distribution across the catalyst face is uneven.\n\n"
            "The diagnostic pattern worth watching for: NH3 rising while NOx removal stays flat "
            "or worsens indicates the reagent is no longer being used productively — usually "
            "catalyst deactivation rather than an injection-rate error. Slip also forms "
            "ammonium bisulfate downstream where sulfur is present, fouling air heaters."
        ),
    },
    {
        "key": "so2-control",
        "title": "SO2 control: fuel sulfur, sorbent injection and scrubbing",
        "source": "Emission-control technology reference",
        "category": "control-technology",
        "body": (
            "Essentially all fuel sulfur converts to SO2 during combustion, so stack SO2 is a "
            "near-direct readout of fuel sulfur content and firing rate. Combustion tuning does "
            "not reduce it — this is a fuel or post-combustion problem.\n\n"
            "Options in rough order of capital cost: switch to a lower-sulfur fuel; dry sorbent "
            "injection of lime or sodium bicarbonate for 50-80% removal; spray dryer absorber "
            "for 80-92%; wet limestone flue gas desulfurisation for 90-98%.\n\n"
            "A step change in SO2 with no change in load or firing rate almost always indicates "
            "a fuel batch change rather than an equipment fault, and is worth correlating with "
            "fuel delivery records before any equipment is investigated."
        ),
    },
    {
        "key": "methane-slip-ldar",
        "title": "Unburned hydrocarbons, methane slip and leak detection",
        "source": "Leak detection and repair practice",
        "category": "combustion-optimisation",
        "body": (
            "Methane at a combustion stack has two quite different explanations. Methane slip "
            "is fuel passing through unburned, and it appears alongside elevated CO because "
            "both indicate incomplete combustion; it is most common in lean-burn reciprocating "
            "engines and during start-up, low-load or unstable-flame operation. A methane "
            "signal without a corresponding CO signal is more likely a leak upstream of the "
            "burner — a valve, flange or seal passing raw fuel — and is a safety issue as well "
            "as an emissions one, because methane is explosive between roughly 5 and 15% in air.\n\n"
            "Optical gas imaging is well established for this second case: the 3.3 um C-H "
            "absorption band is exactly what commercial methane OGI cameras use, and spatial "
            "imaging locates the source in a way a point sensor cannot."
        ),
    },
    {
        "key": "oxygen-trim-control",
        "title": "Oxygen trim and closed-loop combustion control",
        "source": "Control engineering practice",
        "category": "combustion-optimisation",
        "body": (
            "An oxygen trim loop measures flue-gas O2 and continuously adjusts the air damper "
            "against a load-indexed setpoint curve, correcting for ambient temperature, "
            "barometric pressure, fuel variability and mechanical drift in the linkage that an "
            "open-loop fuel-air cam cannot see. Fuel savings of 1-3% are typical on a unit that "
            "previously ran open-loop.\n\n"
            "CO trim goes one step further and drives excess air down until CO begins to rise, "
            "holding the unit just above the knee of the CO curve. That extracts the last of "
            "the available efficiency but requires reliable CO measurement and a conservative "
            "safety margin, because the CO curve is steep and the excursion is fast."
        ),
    },
    {
        "key": "burner-maintenance",
        "title": "Burner condition, fouling and drift",
        "source": "Maintenance engineering practice",
        "category": "maintenance",
        "body": (
            "Emissions drift is often mechanical rather than a control-setting problem. Common "
            "causes: fouled or partially blocked burner tips distorting the fuel spray pattern; "
            "warped or eroded diffusers and swirlers degrading mixing; air register linkage "
            "wear introducing hysteresis so the same demand gives different actual positions; "
            "air heater leakage diluting the measured O2 and misleading the trim loop; and "
            "furnace pressure drift changing the air split between burners.\n\n"
            "The signature is a slow monotonic trend in CO or NOx at constant load and constant "
            "measured O2, over days to weeks. If emissions correlate with time since last "
            "burner service rather than with any operating variable, the answer is inspection, "
            "not retuning — and retuning around a mechanical fault hides it until it worsens."
        ),
    },
    {
        "key": "stack-loss-efficiency",
        "title": "Stack loss and combustion efficiency",
        "source": "Combustion engineering practice — thermal efficiency",
        "category": "efficiency",
        "body": (
            "The dominant efficiency loss in most fired equipment is sensible heat carried out "
            "of the stack, set by flue gas temperature and mass flow. Excess air drives mass "
            "flow, which is why excess-air control and efficiency control are the same problem.\n\n"
            "Two useful rules of thumb: reducing flue gas temperature by about 20 C recovers "
            "roughly 1% of fuel; each 1% reduction in excess O2 is worth roughly 0.5-1% of fuel "
            "depending on stack temperature. A rising flue temperature at constant load and "
            "constant excess air indicates heat-transfer surface fouling on the fire side or "
            "scale on the water side.\n\n"
            "CO2 concentration rises as excess air falls, so at a fixed fuel and load a higher "
            "measured CO2 generally indicates better combustion efficiency, not worse "
            "environmental performance — the total CO2 mass emitted is what matters for "
            "greenhouse accounting, and that falls as efficiency improves."
        ),
    },
    {
        "key": "regulatory-framing",
        "title": "Regulatory framing and how limits are actually expressed",
        "source": "Regulatory practice overview",
        "category": "compliance",
        "body": (
            "Emission limits are rarely a single instantaneous ppm number. They are usually "
            "expressed as a mass concentration (mg/Nm3) or mass rate, referenced to a stated "
            "oxygen content (commonly 3%, 6% or 15% O2 depending on equipment class), on a dry "
            "basis, and averaged over a defined period — half-hourly, daily or monthly. "
            "Comparing a raw instantaneous ppm reading against a limit stated this way is not a "
            "compliance determination.\n\n"
            "The oxygen reference correction matters especially, because it prevents a facility "
            "from meeting a concentration limit simply by diluting the flue gas with extra air. "
            "Applying it requires an O2 measurement, which for this system comes from a fused "
            "conventional sensor rather than the optical pipeline.\n\n"
            "Binding requirements come from the facility's own permit and the standards of its "
            "jurisdiction — EU Industrial Emissions Directive and its BAT conclusions, US EPA "
            "NSPS and MACT rules, and national equivalents. Figures configured in a monitoring "
            "system are operational alarm thresholds chosen by the operator; they are not "
            "themselves the legal limit."
        ),
    },
    {
        "key": "monitoring-vs-certified",
        "title": "Advisory monitoring versus certified measurement",
        "source": "Measurement assurance practice",
        "category": "compliance",
        "body": (
            "A continuous emission monitoring system used for regulatory reporting is subject "
            "to certification, defined calibration intervals, relative accuracy test audits "
            "against a reference method, and documented availability requirements.\n\n"
            "An optical imaging system of the kind described here is a monitoring and advisory "
            "layer. It provides spatial coverage and rapid indication that point sensors cannot, "
            "at a fraction of the instrument cost per measured species, and it is genuinely "
            "useful for operations. It is not a certified replacement for a compliance "
            "instrument, and positioning it as one creates liability without adding assurance. "
            "The correct framing is that it augments and cross-checks certified instruments, "
            "and flags when its own readings should not be trusted."
        ),
    },
    {
        "key": "model-confidence-ood",
        "title": "Acting on model output: confidence and out-of-distribution conditions",
        "source": "Machine-learning assurance practice",
        "category": "assurance",
        "body": (
            "A learned quantification model is valid over the conditions it was calibrated "
            "across. Outside them it does not fail loudly; it extrapolates, and returns a "
            "confident number that happens to be wrong.\n\n"
            "Two guards matter operationally. First, a predictive uncertainty per reading, so "
            "an estimate with a wide error bar is visibly different from a tight one. Second, an "
            "out-of-distribution detector comparing live features against the calibration set, "
            "which flags scenes that resemble nothing in training — an unfamiliar background, a "
            "thermal contrast outside the swept range, an unmodelled interferent, or optics "
            "degradation.\n\n"
            "When either guard trips, the correct response is to suspend automated advisories, "
            "fall back to fused conventional sensors, and treat the imaging output as "
            "qualitative until recalibration. Thermal contrast near zero deserves particular "
            "care: the physics guarantees the gas is invisible, so a low reading in that "
            "regime is evidence of nothing at all rather than evidence of a clean stack."
        ),
    },
    {
        "key": "calibration-drift",
        "title": "Calibration drift in uncooled thermal imagers",
        "source": "Infrared instrumentation practice",
        "category": "maintenance",
        "body": (
            "Uncooled microbolometers drift. Focal-plane temperature changes shift the whole "
            "array's response, and per-pixel non-uniformity re-emerges over hours. A "
            "non-uniformity correction against a blackbody or an internal shutter reference "
            "restores flat field response and should run on a schedule, not on demand.\n\n"
            "Symptoms of overdue correction: a rising spatial noise floor, apparent gas "
            "structure that does not move with the plume, and a systematic bias in quantified "
            "concentration that correlates with ambient temperature or time since power-on "
            "rather than with anything happening at the stack. Optics contamination — dust, "
            "soot or moisture on the window — produces a similar bias and is worth ruling out "
            "at the same inspection."
        ),
    },
]


DOC_BY_KEY = {d["key"]: d for d in DOCUMENTS}
