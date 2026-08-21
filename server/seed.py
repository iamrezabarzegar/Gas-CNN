"""Seed the demonstration database.

Historical readings are *generated*, not typed: a load profile drives combustion
chemistry, which drives emissions, and three scripted incidents are woven in so the
trend, alert, compliance and advisory views all have something real to show and all
agree with each other. A spike on the CO chart appears in the alert log and in the
advisory evidence because it is the same underlying series.
"""
from __future__ import annotations

import json
import math
import random
from datetime import datetime, timedelta, timezone

import numpy as np

from . import db
from .knowledge import DOCUMENTS
from .security import hash_password

GASES = ["CO", "CO2", "NO", "NO2", "SO2", "CH4", "NH3", "H2S"]

DEMO_USERS = [
    ("admin@example.com", "Avery Admin", "admin", "Demo!Admin2026",
     "Platform administrator"),
    ("engineer@example.com", "Dr Jordan Lee", "engineer", "Demo!Engineer2026",
     "Principal investigator, Mechanical Engineering"),
    ("operator@example.com", "Sam Operator", "operator", "Demo!Operator2026",
     "Control room operator, day shift"),
    ("viewer@example.com", "Compliance Desk", "viewer", "Demo!Viewer2026",
     "Environmental compliance, read only"),
]

SITES = [
    ("north-cracker", "North Cracker Plant", "Site A",
     "Ethylene cracker furnace F-201", "Natural gas", 42.0, "2019-04-12"),
    ("central-reheat", "Central Steel Works", "Site B",
     "Billet reheat furnace RF-3", "Mixed COG / natural gas", 31.5, "2021-09-30"),
    ("arak-boiler", "Arak Refinery", "Arak, Markazi",
     "Utility boiler B-12", "Heavy fuel oil", 55.0, "2017-06-21"),
]

DEVICES = [
    (1, "SPX-A7-0114", "F-201 north stack", "FLIR A700 + 8-band filter wheel",
     "NVIDIA Jetson Orin NX 16GB", "2.4.1", "online", 2.6),
    (1, "SPX-A7-0115", "F-201 south stack", "FLIR A700 + 8-band filter wheel",
     "NVIDIA Jetson Orin NX 16GB", "2.4.1", "online", 2.6),
    (2, "SPX-A7-0231", "RF-3 recuperator outlet", "Optris PI 640i + filter wheel",
     "NVIDIA Jetson Orin Nano 8GB", "2.4.1", "degraded", 1.9),
    (3, "SPX-C2-0402", "B-12 main stack", "Telops Hyper-Cam MW (cooled)",
     "NVIDIA Jetson AGX Orin 32GB", "2.5.0-rc2", "online", 3.4),
]

# Baseline emission chemistry per site, keyed by fuel. Heavy fuel oil carries far
# more sulfur; coke-oven gas blends run hotter and make more NOx.
SITE_PROFILE = {
    1: {"CO": 44, "CO2": 66000, "NO": 78, "NO2": 12, "SO2": 26, "CH4": 24, "NH3": 2.2, "H2S": 0.5},
    2: {"CO": 96, "CO2": 71000, "NO": 148, "NO2": 22, "SO2": 74, "CH4": 41, "NH3": 3.4, "H2S": 1.8},
    3: {"CO": 61, "CO2": 78000, "NO": 122, "NO2": 18, "SO2": 288, "CH4": 18, "NH3": 8.1, "H2S": 4.2},
}

ALERT_BASIS = (
    "Operator-configured alarm threshold. Not a regulatory limit — permit conditions "
    "are expressed as mass concentration at a reference O2 over an averaging period."
)


def _iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat()


def seed(force: bool = False) -> None:
    db.init_db()
    if not force and db.query_one("SELECT id FROM users LIMIT 1"):
        return

    with db.tx() as conn:
        for t in ("readings", "process_log", "alert_events", "alert_rules", "advisories",
                  "calibration_runs", "devices", "sites", "users", "kb_documents",
                  "audit_log", "refresh_tokens", "login_attempts"):
            conn.execute(f"DELETE FROM {t}")

    # -- users -----------------------------------------------------------
    for email, name, role, password, title in DEMO_USERS:
        db.execute(
            "INSERT INTO users (email, name, role, password_hash, job_title) VALUES (?,?,?,?,?)",
            (email, name, role, hash_password(password), title),
        )

    # -- sites and devices ------------------------------------------------
    for s in SITES:
        db.execute(
            "INSERT INTO sites (slug, name, location, process, fuel, stack_h_m, commissioned)"
            " VALUES (?,?,?,?,?,?,?)", s,
        )
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    for site_id, serial, label, cam, compute, fw, status, path_m in DEVICES:
        last_seen = now - timedelta(minutes=random.randint(0, 4))
        last_nuc = now - timedelta(hours=random.randint(2, 30))
        db.execute(
            "INSERT INTO devices (site_id, serial, label, camera, compute, firmware,"
            " status, last_seen, last_nuc, path_length_m, model_version)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (site_id, serial, label, cam, compute, fw, status,
             _iso(last_seen), _iso(last_nuc), path_m, "spectranet-1.0"),
        )

    # -- knowledge base ---------------------------------------------------
    for d in DOCUMENTS:
        db.execute(
            "INSERT INTO kb_documents (doc_key, title, source, category, body)"
            " VALUES (?,?,?,?,?)",
            (d["key"], d["title"], d["source"], d["category"], d["body"]),
        )

    # -- alert rules ------------------------------------------------------
    thresholds = {"CO": (300, 450), "NO": (150, 220), "NO2": (75, 110),
                  "SO2": (260, 380), "CH4": (700, 1200), "NH3": (18, 28),
                  "H2S": (7, 12), "CO2": (None, None)}
    for dev_id in range(1, len(DEVICES) + 1):
        for gas, (warn, crit) in thresholds.items():
            if warn is None:
                continue
            for level, thr in (("warning", warn), ("critical", crit)):
                db.execute(
                    "INSERT INTO alert_rules (device_id, gas, level, threshold_ppm,"
                    " dwell_sec, basis, updated_by) VALUES (?,?,?,?,?,?,?)",
                    (dev_id, gas, level, float(thr), 60 if level == "warning" else 30,
                     ALERT_BASIS, "engineer@example.com"),
                )

    _seed_timeseries(now)
    _seed_calibration(now)
    db.audit("system", "database.seed", "spectra.db", "Demo dataset generated")


def _seed_timeseries(now: datetime) -> None:
    """90 days of half-hourly readings driven by a load profile plus scripted incidents."""
    rng = np.random.default_rng(20260814)
    days, step_min = 90, 30
    steps = days * 24 * 60 // step_min
    start = now - timedelta(days=days)

    reading_rows, process_rows, events = [], [], []

    for dev_id, (site_id, serial, *_rest) in enumerate(DEVICES, start=1):
        base = SITE_PROFILE[site_id]
        # Per-device slow drift, so no two devices look like copies of each other.
        drift_phase = rng.uniform(0, 2 * math.pi)

        for i in range(steps):
            ts = start + timedelta(minutes=i * step_min)
            day_frac = (ts.hour * 60 + ts.minute) / 1440.0
            weekday = ts.weekday()

            # Load: two production shifts, reduced at weekends.
            shift = 0.62 + 0.30 * math.sin(2 * math.pi * (day_frac - 0.22)) \
                         + 0.12 * math.sin(4 * math.pi * (day_frac - 0.10))
            if weekday >= 4:
                shift *= 0.84
            load = float(np.clip(shift * 100 + rng.normal(0, 3.2), 28, 100))
            firing = float(np.clip(load * 0.96 + rng.normal(0, 2.4), 22, 100))

            # Excess O2 follows load inversely (trim loop lags on ramps).
            o2 = float(np.clip(5.6 - load * 0.028 + rng.normal(0, 0.28), 0.8, 9.0))
            afr = float(np.clip(14.0 + o2 * 1.28 + rng.normal(0, 0.22), 12.0, 26.0))
            flue = float(np.clip(210 + load * 1.02 + rng.normal(0, 6.5), 190, 430))

            day_index = i * step_min / 1440.0
            slow = 1.0 + 0.06 * math.sin(2 * math.pi * day_index / 30.0 + drift_phase)

            vals = {}
            for gas in GASES:
                b = base[gas] * slow
                if gas == "CO":
                    # CO explodes as excess O2 falls below the knee — the steep curve.
                    v = b * (1.0 + 5.5 * math.exp(-(o2 - 0.6) * 1.9)) * (0.55 + load / 145.0)
                elif gas in ("NO", "NO2"):
                    v = b * (0.42 + (flue / 300.0) ** 2.4) * (0.6 + load / 190.0)
                elif gas == "CO2":
                    v = b * (0.55 + load / 155.0) * (1.0 - (o2 - 3.0) * 0.021)
                elif gas == "CH4":
                    v = b * (1.0 + 2.6 * math.exp(-(o2 - 0.4) * 2.4))
                else:
                    v = b * (0.7 + load / 260.0)
                vals[gas] = max(v * float(rng.normal(1.0, 0.075)), 0.0)

            # -- scripted incidents -----------------------------------------
            # 1. High-sulfur fuel batch on the HFO boiler, days 58-66.
            if dev_id == 4 and 58 <= day_index <= 66:
                vals["SO2"] *= 1.85
                vals["H2S"] *= 1.6
            # 2. Progressive burner fouling on the reheat furnace, from day 40.
            if dev_id == 3 and day_index > 40:
                fouling = min((day_index - 40) / 45.0, 1.0)
                vals["CO"] *= 1.0 + 2.1 * fouling
                vals["CH4"] *= 1.0 + 1.3 * fouling
                o2 = min(o2 + 1.5 * fouling, 9.0)
            # 3. SCR ammonia slip event on the HFO boiler, days 72-77.
            if dev_id == 4 and 72 <= day_index <= 77:
                vals["NH3"] *= 3.4
            # 4. Short air-starvation excursions.
            if rng.random() < 0.0016:
                vals["CO"] *= rng.uniform(3.0, 7.0)
                vals["CH4"] *= rng.uniform(2.0, 4.5)

            ts_s = _iso(ts)
            for gas in GASES:
                conf = float(np.clip(rng.normal(0.90, 0.06), 0.35, 0.995))
                sigma = vals[gas] * float(np.clip(rng.normal(0.09, 0.03), 0.02, 0.35))
                reading_rows.append((dev_id, ts_s, gas, round(vals[gas], 3),
                                     round(conf, 3), round(sigma, 3), "cnn"))
            # O2 comes from the fused conventional sensor, never the optical pipeline.
            reading_rows.append((dev_id, ts_s, "O2", round(o2 * 10000, 1), 0.99,
                                 round(o2 * 120, 1), "fused-sensor"))
            process_rows.append((dev_id, ts_s, round(afr, 2), round(o2, 2),
                                 round(firing, 1), round(flue, 1), round(load, 1)))

    db.executemany(
        "INSERT INTO readings (device_id, ts, gas, ppm, confidence, sigma_ppm, source)"
        " VALUES (?,?,?,?,?,?,?)", reading_rows,
    )
    db.executemany(
        "INSERT INTO process_log (device_id, ts, air_fuel_ratio, excess_o2_pct,"
        " firing_rate_pct, flue_temp_c, load_pct) VALUES (?,?,?,?,?,?,?)", process_rows,
    )
    _derive_alert_events()


def _derive_alert_events() -> None:
    """Alert history is derived from the readings, not invented alongside them.

    Anything else lets the alert log and the trend chart disagree, which is exactly
    the inconsistency that makes a demo feel fake under inspection.
    """
    rules = db.query("SELECT * FROM alert_rules WHERE enabled = 1")
    for rule in rules:
        rows = db.query(
            "SELECT ts, ppm FROM readings WHERE device_id = ? AND gas = ? AND ppm > ?"
            " ORDER BY ts", (rule["device_id"], rule["gas"], rule["threshold_ppm"]),
        )
        if not rows:
            continue
        # Group consecutive exceedances (>90 min apart starts a new event).
        events, current = [], None
        for r in rows:
            t = datetime.fromisoformat(r["ts"])
            if current and (t - current["last"]).total_seconds() <= 5400:
                current["last"] = t
                current["peak"] = max(current["peak"], r["ppm"])
            else:
                if current:
                    events.append(current)
                current = {"start": t, "last": t, "peak": r["ppm"]}
        if current:
            events.append(current)

        rng = random.Random(rule["id"])
        operators = ["operator@example.com", "engineer@example.com"]
        notes = ["Reviewed — transient during load ramp", "Correlated with burner service window",
                 "Cross-checked against the fused O2 sensor", "Escalated to shift supervisor", ""]
        now_utc = datetime.now(timezone.utc)
        for e in events[-14:]:
            ended = e["last"] + timedelta(minutes=30)
            # A plant that never acknowledges anything is not a plant anyone runs.
            # Older events are almost all closed out; the last day or so is still open,
            # which is what gives the console a realistic working backlog.
            age_h = (now_utc - e["start"].replace(tzinfo=timezone.utc)).total_seconds() / 3600
            acked = age_h > 30 and rng.random() < 0.88
            db.execute(
                "INSERT INTO alert_events (rule_id, device_id, gas, level, peak_ppm,"
                " threshold_ppm, started_at, ended_at, acknowledged_by, acknowledged_at, note)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (rule["id"], rule["device_id"], rule["gas"], rule["level"],
                 round(e["peak"], 2), rule["threshold_ppm"], _iso(e["start"]), _iso(ended),
                 rng.choice(operators) if acked else None,
                 _iso(ended + timedelta(minutes=rng.randint(5, 240))) if acked else None,
                 rng.choice(notes) if acked else ""),
            )


def _seed_calibration(now: datetime) -> None:
    """Chamber runs, mirroring the Phase 2 protocol log."""
    rng = random.Random(4242)
    recipes = [
        ("CO single", {"CO": 1600}), ("CO2 single", {"CO2": 90000}),
        ("CO + CO2 (lean)", {"CO": 200, "CO2": 80000}),
        ("CO + CO2 (rich)", {"CO": 1400, "CO2": 45000}),
        ("NO + NO2", {"NO": 600, "NO2": 180}), ("SO2 single", {"SO2": 1000}),
        ("CH4 single", {"CH4": 4000}), ("NH3 + NO", {"NH3": 120, "NO": 400}),
        ("Empty chamber", {}), ("Water vapour", {}),
        ("Thermal gradient only", {}), ("Diesel engine bench", {"CO": 850, "CO2": 75000, "NO": 700}),
    ]
    operators = ["Student (ME)", "Sam Operator", "Lab technician", "Dr Lee"]
    backgrounds = ["painted_steel", "refractory", "oxidised", "bare_metal"]
    for i in range(46):
        name, gases = rng.choice(recipes)
        ran = now - timedelta(days=rng.randint(1, 120), hours=rng.randint(0, 20))
        db.execute(
            "INSERT INTO calibration_runs (ran_at, operator, recipe, gases_json,"
            " path_length_m, delta_t_k, background, frames, analyzer, notes)"
            " VALUES (?,?,?,?,?,?,?,?,?,?)",
            (_iso(ran), rng.choice(operators), name, json.dumps(gases),
             rng.choice([0.25, 0.5, 1.0, 2.0]),
             rng.choice([-12.0, -5.0, 1.5, 4.0, 9.0, 18.0, 30.0]),
             rng.choice(backgrounds), rng.randint(90, 340),
             "Gasmet DX4000 FTIR",
             rng.choice(["", "", "", "Purge cycle extended — residual CO2 from prior run",
                         "Window cleaned before run", "Reference analyzer re-zeroed"])),
        )


if __name__ == "__main__":
    seed(force=True)
    print("seeded", db.query_one("SELECT COUNT(*) c FROM readings")["c"], "readings")
