"""SPECTRA API.

Serves the console: authentication, telemetry history, alerts, diagnostics,
compliance reporting, the advisory engine, the calibration-chamber simulator, and a
WebSocket carrying live inference at ``LIVE_HZ``.
"""
from __future__ import annotations

import asyncio
import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal, Optional

import numpy as np
from fastapi import (
    Body, Depends, FastAPI, HTTPException, Query, Request, Response, WebSocket,
    WebSocketDisconnect, status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, EmailStr, Field

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from spectra.spectral import BAND_KEYS, GAS_BY_KEY, GAS_KEYS, summarise_physics

from . import db
from .advisory import Signals, evaluate, explain_with_llm, with_citations
from .config import (
    ANTHROPIC_API_KEY, ADVISORY_MODEL, ARTIFACTS, CORS_ORIGINS, LIVE_HZ,
    REFRESH_TTL_DAYS,
)
from .inference import ENGINE, SCENARIOS, SCENARIO_BY_KEY
from .knowledge import DOC_BY_KEY, DOCUMENTS
from .security import (
    client_ip, current_user, decode_token, hash_password, is_locked_out,
    make_access_token, make_refresh_token, prune_attempts, record_attempt,
    refresh_is_valid, require_role, revoke_refresh, verify_password,
)
from .seed import seed

app = FastAPI(title="SPECTRA API", version="1.0.0", docs_url="/api/docs",
              openapi_url="/api/openapi.json")

app.add_middleware(
    CORSMiddleware, allow_origins=CORS_ORIGINS, allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    return response


@app.on_event("startup")
def _startup() -> None:
    seed()
    prune_attempts()


def _artifact(name: str) -> dict:
    path = ARTIFACTS / name
    if not path.exists():
        raise HTTPException(503, f"{name} not built yet — run ml/run_training.py")
    return json.loads(path.read_text(encoding="utf-8"))


# ==========================================================================
# Auth
# ==========================================================================
class LoginBody(BaseModel):
    email: str
    password: str


@app.post("/api/auth/login")
def login(body: LoginBody, request: Request, response: Response) -> dict:
    ip = client_ip(request)
    key = f"{body.email.lower()}|{ip}"
    locked, remaining = is_locked_out(key)
    if locked:
        db.audit(body.email, "auth.login", detail="rate limited", ip=ip, outcome="blocked")
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Too many failed attempts. Try again in {remaining} seconds.",
        )

    user = db.query_one("SELECT * FROM users WHERE email = ?", (body.email.lower().strip(),))
    # Verify even when the user is absent, so response time does not reveal
    # whether an address exists.
    stored = user["password_hash"] if user else b"$2b$12$" + b"x" * 53
    ok = verify_password(body.password, stored) and user is not None and user["is_active"]
    record_attempt(key, ok)
    if not ok:
        db.audit(body.email, "auth.login", detail="bad credentials", ip=ip, outcome="fail")
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")

    db.execute("UPDATE users SET last_login = datetime('now') WHERE id = ?", (user["id"],))
    refresh, expires = make_refresh_token(user["id"])
    response.set_cookie(
        "spectra_refresh", refresh, httponly=True, samesite="lax",
        max_age=REFRESH_TTL_DAYS * 86400, path="/api/auth",
    )
    db.audit(user["email"], "auth.login", ip=ip)
    return {
        "accessToken": make_access_token(user),
        "user": {"id": user["id"], "email": user["email"], "name": user["name"],
                 "role": user["role"], "jobTitle": user["job_title"]},
    }


@app.post("/api/auth/refresh")
def refresh_token(request: Request) -> dict:
    token = request.cookies.get("spectra_refresh")
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "No refresh token")
    payload = decode_token(token, "refresh")
    if not refresh_is_valid(payload["jti"]):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Refresh token revoked or expired")
    user = db.query_one("SELECT * FROM users WHERE id = ?", (int(payload["sub"]),))
    if user is None or not user["is_active"]:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account unavailable")
    return {
        "accessToken": make_access_token(user),
        "user": {"id": user["id"], "email": user["email"], "name": user["name"],
                 "role": user["role"], "jobTitle": user["job_title"]},
    }


@app.post("/api/auth/logout")
def logout(request: Request, response: Response) -> dict:
    token = request.cookies.get("spectra_refresh")
    if token:
        try:
            revoke_refresh(decode_token(token, "refresh")["jti"])
        except HTTPException:
            pass
    response.delete_cookie("spectra_refresh", path="/api/auth")
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict = Depends(current_user)) -> dict:
    return {"id": user["id"], "email": user["email"], "name": user["name"],
            "role": user["role"], "jobTitle": user["job_title"]}


@app.get("/api/auth/demo-accounts")
def demo_accounts() -> list[dict]:
    """Demo credentials, exposed deliberately so the console can be explored.

    This endpoint exists because this is a demonstration system. It would be
    removed before any real deployment, and the roles it lists are the same RBAC
    tiers the API actually enforces.
    """
    from .seed import DEMO_USERS
    return [
        {"email": e, "password": p, "role": r, "name": n, "jobTitle": t}
        for e, n, r, p, t in DEMO_USERS
    ]


# ==========================================================================
# Reference data
# ==========================================================================
@app.get("/api/physics")
def physics() -> dict:
    return summarise_physics()


@app.get("/api/model/report")
def model_report() -> dict:
    return _artifact("model_report.json")


@app.get("/api/dataset")
def dataset() -> dict:
    return _artifact("dataset.json")


@app.get("/api/knowledge")
def knowledge() -> list[dict]:
    return [{"key": d["key"], "title": d["title"], "source": d["source"],
             "category": d["category"], "body": d["body"]} for d in DOCUMENTS]


@app.get("/api/scenarios")
def scenarios() -> list[dict]:
    return [{"key": s.key, "label": s.label, "description": s.description,
             "expects": s.expects} for s in SCENARIOS]


@app.get("/api/sites")
def sites(user: dict = Depends(current_user)) -> list[dict]:
    rows = db.query("SELECT * FROM sites ORDER BY id")
    for r in rows:
        r["devices"] = db.query(
            "SELECT id, serial, label, camera, compute, firmware, status, last_seen,"
            " last_nuc, path_length_m, model_version FROM devices WHERE site_id = ?",
            (r["id"],),
        )
    return rows


@app.get("/api/devices")
def devices(user: dict = Depends(current_user)) -> list[dict]:
    return db.query(
        "SELECT d.*, s.name AS site_name, s.location, s.process, s.fuel"
        " FROM devices d JOIN sites s ON s.id = d.site_id ORDER BY d.id"
    )


# ==========================================================================
# Telemetry
# ==========================================================================
@app.get("/api/readings")
def readings(
    device_id: int = Query(1),
    days: int = Query(7, ge=1, le=90),
    bucket_min: int = Query(60, ge=30, le=1440),
    user: dict = Depends(current_user),
) -> dict:
    """Aggregated time series. Bucketing happens in SQL, not in the browser."""
    since = (datetime.now(timezone.utc) - timedelta(days=days)).replace(microsecond=0)
    rows = db.query(
        """
        SELECT gas,
               strftime('%Y-%m-%dT%H:00:00', ts) AS hour,
               AVG(ppm) AS avg_ppm, MAX(ppm) AS max_ppm, MIN(ppm) AS min_ppm,
               AVG(confidence) AS avg_conf, COUNT(*) AS n
        FROM readings
        WHERE device_id = ? AND ts >= ?
        GROUP BY gas, hour ORDER BY hour
        """,
        (device_id, since.isoformat()),
    )
    series: dict[str, list] = {}
    for r in rows:
        series.setdefault(r["gas"], []).append({
            "t": r["hour"], "avg": round(r["avg_ppm"], 3), "max": round(r["max_ppm"], 3),
            "min": round(r["min_ppm"], 3), "confidence": round(r["avg_conf"], 3),
        })
    limits = {g: GAS_BY_KEY[g].limit_ppm for g in GAS_KEYS if GAS_BY_KEY[g].limit_ppm}
    return {"deviceId": device_id, "days": days, "series": series, "limits": limits}


@app.get("/api/process")
def process_series(
    device_id: int = Query(1), days: int = Query(7, ge=1, le=90),
    user: dict = Depends(current_user),
) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=days)).replace(microsecond=0)
    return db.query(
        """
        SELECT strftime('%Y-%m-%dT%H:00:00', ts) AS t,
               AVG(air_fuel_ratio) AS afr, AVG(excess_o2_pct) AS o2,
               AVG(firing_rate_pct) AS firing, AVG(flue_temp_c) AS flue,
               AVG(load_pct) AS load
        FROM process_log WHERE device_id = ? AND ts >= ?
        GROUP BY t ORDER BY t
        """,
        (device_id, since.isoformat()),
    )


@app.get("/api/readings/export")
def export_readings(
    device_id: int = Query(1), days: int = Query(7, ge=1, le=90),
    user: dict = Depends(current_user),
) -> Response:
    since = (datetime.now(timezone.utc) - timedelta(days=days)).replace(microsecond=0)
    rows = db.query(
        "SELECT ts, gas, ppm, confidence, sigma_ppm, source FROM readings"
        " WHERE device_id = ? AND ts >= ? ORDER BY ts, gas",
        (device_id, since.isoformat()),
    )
    lines = ["timestamp_utc,gas,ppm,confidence,sigma_ppm,source"]
    lines += [f"{r['ts']},{r['gas']},{r['ppm']},{r['confidence']},{r['sigma_ppm']},{r['source']}"
              for r in rows]
    db.audit(user["email"], "readings.export", f"device:{device_id}", f"{len(rows)} rows")
    return Response(
        "\n".join(lines), media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="spectra-{device_id}-{days}d.csv"'},
    )


# ==========================================================================
# Alerts
# ==========================================================================
@app.get("/api/alerts")
def alerts(device_id: Optional[int] = None, limit: int = Query(60, le=300),
           user: dict = Depends(current_user)) -> list[dict]:
    sql = ("SELECT e.*, d.serial, d.label FROM alert_events e"
           " JOIN devices d ON d.id = e.device_id")
    params: list = []
    if device_id:
        sql += " WHERE e.device_id = ?"
        params.append(device_id)
    sql += " ORDER BY e.started_at DESC LIMIT ?"
    params.append(limit)
    return db.query(sql, params)


@app.get("/api/alert-rules")
def alert_rules(device_id: int = Query(1), user: dict = Depends(current_user)) -> list[dict]:
    return db.query(
        "SELECT * FROM alert_rules WHERE device_id = ? ORDER BY gas, level", (device_id,)
    )


class RuleUpdate(BaseModel):
    threshold_ppm: float = Field(gt=0, le=500000)
    dwell_sec: int = Field(ge=5, le=3600)
    enabled: bool


@app.patch("/api/alert-rules/{rule_id}")
def update_rule(rule_id: int, body: RuleUpdate,
                user: dict = Depends(require_role("operator"))) -> dict:
    existing = db.query_one("SELECT * FROM alert_rules WHERE id = ?", (rule_id,))
    if existing is None:
        raise HTTPException(404, "Rule not found")
    db.execute(
        "UPDATE alert_rules SET threshold_ppm = ?, dwell_sec = ?, enabled = ?,"
        " updated_by = ?, updated_at = datetime('now') WHERE id = ?",
        (body.threshold_ppm, body.dwell_sec, int(body.enabled), user["email"], rule_id),
    )
    db.audit(user["email"], "alert_rule.update", f"rule:{rule_id}",
             f"{existing['gas']} {existing['level']}: "
             f"{existing['threshold_ppm']} -> {body.threshold_ppm} ppm")
    return db.query_one("SELECT * FROM alert_rules WHERE id = ?", (rule_id,))


@app.post("/api/alerts/{event_id}/acknowledge")
def acknowledge(event_id: int, note: str = Body("", embed=True),
                user: dict = Depends(require_role("operator"))) -> dict:
    if db.query_one("SELECT id FROM alert_events WHERE id = ?", (event_id,)) is None:
        raise HTTPException(404, "Alert not found")
    db.execute(
        "UPDATE alert_events SET acknowledged_by = ?, acknowledged_at = datetime('now'),"
        " note = ? WHERE id = ?", (user["email"], note[:500], event_id),
    )
    db.audit(user["email"], "alert.acknowledge", f"event:{event_id}", note[:200])
    return db.query_one("SELECT * FROM alert_events WHERE id = ?", (event_id,))


# ==========================================================================
# Advisory
# ==========================================================================
def _build_signals(device_id: int, scenario_key: str) -> tuple[Signals, dict]:
    sc = SCENARIO_BY_KEY.get(scenario_key, SCENARIOS[0])
    payload = ENGINE.frame_payload(scenario_key)
    gases = {g["gas"]: g["ppm"] for g in payload["gases"]}
    conf = {g["gas"]: g["confidence"] for g in payload["gases"]}
    sigma = {g["gas"]: g["sigmaPpm"] for g in payload["gases"]}

    baseline = {
        r["gas"]: r["p50"] for r in db.query(
            "SELECT gas, AVG(ppm) AS p50 FROM readings WHERE device_id = ?"
            " AND ts >= datetime('now','-7 days') GROUP BY gas", (device_id,)
        )
    }
    trend_rows = db.query(
        "SELECT gas, AVG(ppm) AS recent FROM readings WHERE device_id = ?"
        " AND ts >= datetime('now','-6 hours') GROUP BY gas", (device_id,)
    )
    trend = {r["gas"]: (r["recent"] - baseline.get(r["gas"], r["recent"])) / 6.0
             for r in trend_rows}

    limits = {g: GAS_BY_KEY[g].limit_ppm or 1e9 for g in GAS_KEYS}
    rules = db.query(
        "SELECT gas, threshold_ppm FROM alert_rules WHERE device_id = ? AND level = 'warning'",
        (device_id,),
    )
    for r in rules:
        limits[r["gas"]] = r["threshold_ppm"]

    signals = Signals(
        gases_ppm=gases, trend_ppm_per_hr=trend, baseline_ppm=baseline,
        confidence=conf, sigma_ppm=sigma,
        excess_o2_pct=sc.excess_o2_pct, air_fuel_ratio=sc.air_fuel_ratio,
        flue_temp_c=sc.flue_temp_c, firing_rate_pct=sc.firing_rate_pct,
        load_pct=sc.load_pct, days_since_service=sc.days_since_service,
        ood_score=payload["diagnostics"]["oodScore"],
        thermal_contrast_k=payload["diagnostics"]["thermalContrastK"],
        limits_ppm=limits,
    )
    return signals, payload


@app.get("/api/advisory")
def advisory(
    device_id: int = Query(1), scenario: str = Query("nominal"),
    explain: bool = Query(False),
    user: dict = Depends(current_user),
) -> dict:
    signals, payload = _build_signals(device_id, scenario)
    findings = evaluate(signals)
    items = [with_citations(f) for f in findings]
    if explain and ANTHROPIC_API_KEY:
        items = [explain_with_llm(a, ANTHROPIC_API_KEY, ADVISORY_MODEL) for a in items]
    return {
        "deviceId": device_id,
        "scenario": payload["scenario"],
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "advisories": items,
        "signals": {
            "excessO2Pct": signals.excess_o2_pct,
            "airFuelRatio": signals.air_fuel_ratio,
            "flueTempC": signals.flue_temp_c,
            "loadPct": signals.load_pct,
            "daysSinceService": signals.days_since_service,
            "oodScore": signals.ood_score,
            "thermalContrastK": signals.thermal_contrast_k,
            "gasesPpm": signals.gases_ppm,
        },
        "llmAvailable": bool(ANTHROPIC_API_KEY),
        "disclaimer": (
            "Advisory only. This module does not issue control commands to plant "
            "equipment. Every recommendation is generated by an inspectable rule and "
            "cited to reference material; a human operator decides and acts."
        ),
    }


@app.post("/api/advisory/record")
def record_advisory(
    device_id: int = Body(...), rule_id: str = Body(...), title: str = Body(...),
    body_text: str = Body(...), severity: str = Body(...), confidence: float = Body(...),
    evidence: list = Body(default=[]), citations: list = Body(default=[]),
    user: dict = Depends(require_role("operator")),
) -> dict:
    aid = db.execute(
        "INSERT INTO advisories (device_id, created_at, severity, confidence, title,"
        " body, rule_id, evidence_json, citations_json, status)"
        " VALUES (?,?,?,?,?,?,?,?,?,'acknowledged')",
        (device_id, datetime.now(timezone.utc).isoformat(), severity, confidence,
         title, body_text, rule_id, json.dumps(evidence), json.dumps(citations)),
    )
    db.audit(user["email"], "advisory.acknowledge", f"advisory:{aid}", rule_id)
    return {"id": aid, "status": "acknowledged"}


@app.get("/api/advisory/history")
def advisory_history(user: dict = Depends(current_user)) -> list[dict]:
    rows = db.query("SELECT * FROM advisories ORDER BY created_at DESC LIMIT 50")
    for r in rows:
        r["evidence"] = json.loads(r.pop("evidence_json"))
        r["citations"] = json.loads(r.pop("citations_json"))
    return rows


# ==========================================================================
# Diagnostics, compliance, calibration
# ==========================================================================
@app.get("/api/diagnostics")
def diagnostics(device_id: int = Query(1), scenario: str = Query("nominal"),
                user: dict = Depends(current_user)) -> dict:
    payload = ENGINE.frame_payload(scenario)
    device = db.query_one("SELECT * FROM devices WHERE id = ?", (device_id,))
    if device is None:
        raise HTTPException(404, "Device not found")

    o2 = db.query_one(
        "SELECT ppm, confidence FROM readings WHERE device_id = ? AND gas = 'O2'"
        " ORDER BY ts DESC LIMIT 1", (device_id,),
    )
    last_nuc = datetime.fromisoformat(device["last_nuc"])
    hours_since_nuc = (datetime.now(timezone.utc) - last_nuc).total_seconds() / 3600.0

    try:
        report = _artifact("model_report.json")
        heldout = report["stages"][-1]["heldoutF1"]
        val = report["stages"][-1]["valF1"]
    except HTTPException:
        heldout = val = None

    return {
        "device": device,
        "modelVersion": payload["diagnostics"]["modelVersion"],
        "modelTrained": payload["diagnostics"]["trained"],
        "oodScore": payload["diagnostics"]["oodScore"],
        "thermalContrastK": payload["diagnostics"]["thermalContrastK"],
        "estimatedContrastK": payload["diagnostics"]["estimatedContrastK"],
        "perGas": payload["gases"],
        "fusedSensors": [{
            "name": "Oxygen (electrochemical)", "gas": "O2",
            "value": round((o2["ppm"] / 10000.0) if o2 else 0.0, 2), "unit": "% vol",
            "confidence": o2["confidence"] if o2 else 0.0,
            "note": ("O2 is IR-inactive — a homonuclear diatomic with no dipole-moment "
                     "change on vibration. It cannot be sensed optically at any "
                     "concentration, so it is measured by a separate point sensor and "
                     "fused here."),
        }],
        "calibration": {
            "lastNuc": device["last_nuc"],
            "hoursSinceNuc": round(hours_since_nuc, 1),
            "nucDue": hours_since_nuc > 24,
            "note": ("Uncooled microbolometers drift; non-uniformity correction against "
                     "a blackbody reference is scheduled, not on-demand."),
        },
        "generalisation": {"valF1": val, "heldoutF1": heldout},
    }


@app.get("/api/compliance/report")
def compliance_report(device_id: int = Query(1), days: int = Query(30, ge=1, le=90),
                      user: dict = Depends(current_user)) -> dict:
    since = (datetime.now(timezone.utc) - timedelta(days=days)).replace(microsecond=0)
    device = db.query_one(
        "SELECT d.*, s.name AS site_name, s.location, s.process, s.fuel, s.stack_h_m"
        " FROM devices d JOIN sites s ON s.id = d.site_id WHERE d.id = ?", (device_id,)
    )
    if device is None:
        raise HTTPException(404, "Device not found")

    stats = db.query(
        """
        SELECT gas, COUNT(*) n, AVG(ppm) mean, MAX(ppm) peak, AVG(confidence) conf
        FROM readings WHERE device_id = ? AND ts >= ? AND source = 'cnn'
        GROUP BY gas
        """,
        (device_id, since.isoformat()),
    )
    rules = {r["gas"]: r["threshold_ppm"] for r in db.query(
        "SELECT gas, threshold_ppm FROM alert_rules"
        " WHERE device_id = ? AND level = 'warning'", (device_id,))}

    rows = []
    for s in stats:
        thr = rules.get(s["gas"])
        exceed = db.query_one(
            "SELECT COUNT(*) c FROM readings WHERE device_id = ? AND gas = ?"
            " AND ts >= ? AND ppm > ?",
            (device_id, s["gas"], since.isoformat(), thr or 1e12),
        )["c"] if thr else 0
        rows.append({
            "gas": s["gas"], "samples": s["n"],
            "meanPpm": round(s["mean"], 2), "peakPpm": round(s["peak"], 2),
            "meanConfidence": round(s["conf"], 3),
            "thresholdPpm": thr,
            "exceedances": exceed,
            "exceedancePct": round(exceed / s["n"] * 100, 2) if s["n"] else 0.0,
        })

    events = db.query(
        "SELECT gas, level, COUNT(*) c FROM alert_events WHERE device_id = ?"
        " AND started_at >= ? GROUP BY gas, level", (device_id, since.isoformat()),
    )
    uptime = db.query_one(
        "SELECT COUNT(DISTINCT ts) c FROM readings WHERE device_id = ? AND ts >= ?",
        (device_id, since.isoformat()),
    )["c"]
    expected = days * 48

    db.audit(user["email"], "compliance.report", f"device:{device_id}", f"{days} days")
    return {
        "device": device, "periodDays": days,
        "periodStart": since.isoformat(),
        "periodEnd": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "rows": rows, "events": events,
        "dataAvailabilityPct": round(min(uptime / max(expected, 1), 1.0) * 100, 2),
        "generatedBy": user["email"],
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "caveat": (
            "This report summarises an optical monitoring and advisory system. Values are "
            "instantaneous concentrations from CNN inference, not oxygen-corrected mass "
            "concentrations averaged over a regulatory period, and the thresholds shown are "
            "operator-configured alarm levels rather than permit limits. It is not a "
            "substitute for a certified continuous emission monitoring system."
        ),
    }


@app.get("/api/calibration/runs")
def calibration_runs(user: dict = Depends(current_user)) -> list[dict]:
    rows = db.query("SELECT * FROM calibration_runs ORDER BY ran_at DESC")
    for r in rows:
        r["gases"] = json.loads(r.pop("gases_json"))
    return rows


class ChamberRequest(BaseModel):
    gases: dict[str, float] = Field(default_factory=dict)
    path_length_m: float = Field(1.0, ge=0.05, le=4.0)
    delta_t_k: float = Field(18.0, ge=-40.0, le=45.0)
    background: str = "painted_steel"
    water_vapour_ppm: float = Field(0.0, ge=0.0, le=60000.0)


@app.post("/api/calibration/simulate")
def simulate_chamber(body: ChamberRequest, user: dict = Depends(current_user)) -> dict:
    """Run one shot of the calibration rig and the model against it.

    This is the Phase 1/2 loop made interactive: set a mixture, a path length, a
    thermal contrast and a background coupon; the chamber is rendered, the camera
    model degrades it, preprocessing produces the difference image, and the trained
    CNN is asked what it sees. The true answer is known, so the error is real.
    """
    import base64
    from spectra.dataset import PRESENCE_THRESHOLD_PPM
    from spectra.scene import Camera, ChamberConditions, ChamberScene, optical_depth_from_frames
    from spectra.spectral import BACKGROUND_BY_KEY, CameraSpec, N_GASES

    if body.background not in BACKGROUND_BY_KEY:
        raise HTTPException(400, f"Unknown background '{body.background}'")
    unknown = set(body.gases) - set(GAS_KEYS)
    if unknown:
        raise HTTPException(
            400,
            f"Unknown or non-IR-active species: {sorted(unknown)}. "
            f"O2 and N2 cannot be sensed optically at any concentration."
        )

    res = 64
    conc = np.zeros(N_GASES, dtype=np.float32)
    for g, v in body.gases.items():
        conc[GAS_KEYS.index(g)] = max(float(v), 0.0)

    scene = ChamberScene(res)
    camera = Camera(CameraSpec(resolution=res), seed=7)
    common = dict(path_length_m=body.path_length_m, delta_t_k=body.delta_t_k,
                  background_key=body.background, seed=77, texture_seed=77)
    gas_scene = scene.render(ChamberConditions(
        concentrations_ppm=conc, water_vapour_ppm=body.water_vapour_ppm, **common))
    ref_scene = scene.render(ChamberConditions(
        concentrations_ppm=np.zeros(N_GASES, dtype=np.float32), **common))

    cap = camera.capture(gas_scene["radiance"])
    ref = camera.capture(ref_scene["radiance"])
    od = optical_depth_from_frames(cap["corrected"], ref["corrected"])
    pred = ENGINE.infer(od, body.path_length_m)

    def encode(frame: np.ndarray) -> dict:
        lo, hi = float(np.percentile(frame, 1)), float(np.percentile(frame, 99))
        img = np.clip((frame - lo) / max(hi - lo, 1e-6) * 255, 0, 255).astype(np.uint8)
        return {"data": base64.b64encode(img.tobytes()).decode("ascii"),
                "min": round(lo, 4), "max": round(hi, 4)}

    results = []
    for i, g in enumerate(GAS_KEYS):
        true_ppm = float(conc[i])
        est = float(pred["ppm"][i])
        results.append({
            "gas": g, "truePpm": round(true_ppm, 2), "predictedPpm": round(est, 2),
            "confidence": round(float(pred["prob"][i]), 3),
            "sigmaPpm": round(float(pred["sigma"][i]), 2),
            "errorPpm": round(est - true_ppm, 2),
            "errorPct": round((est - true_ppm) / true_ppm * 100, 1) if true_ppm > 1e-6 else None,
            "presentTruth": bool(true_ppm >= PRESENCE_THRESHOLD_PPM[i]),
            "presentPredicted": bool(pred["prob"][i] >= 0.5),
            "color": GAS_BY_KEY[g].color,
        })

    return {
        "resolution": res,
        "bands": [
            {"key": k, "raw": encode(cap["raw"][:, :, i]),
             "corrected": encode(cap["corrected"][:, :, i]),
             "opticalDepth": encode(od[:, :, i]),
             "meanOd": round(float(od[:, :, i].mean()), 5)}
            for i, k in enumerate(BAND_KEYS)
        ],
        "results": results,
        "conditions": body.model_dump(),
        "estimatedContrastK": round(float(np.mean(pred["delta_t"])), 2),
        "oodScore": round(pred["ood"], 3),
        "note": (
            "At zero thermal contrast the measurement is identically zero for any "
            "concentration — set delta-T to 0 to see the physics erase the gas."
        ),
    }


@app.get("/api/audit")
def audit_log(limit: int = Query(120, le=500),
              user: dict = Depends(require_role("admin"))) -> list[dict]:
    return db.query("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (limit,))


@app.get("/api/overview")
def overview(scenario: str = Query("nominal"), user: dict = Depends(current_user)) -> dict:
    devs = db.query("SELECT status, COUNT(*) c FROM devices GROUP BY status")
    open_alerts = db.query_one(
        "SELECT COUNT(*) c FROM alert_events WHERE acknowledged_at IS NULL"
    )["c"]
    crit = db.query_one(
        "SELECT COUNT(*) c FROM alert_events WHERE level = 'critical'"
        " AND started_at >= datetime('now','-7 days')"
    )["c"]
    total = db.query_one("SELECT COUNT(*) c FROM readings")["c"]
    payload = ENGINE.frame_payload(scenario)
    recent = db.query(
        "SELECT e.*, d.serial FROM alert_events e JOIN devices d ON d.id = e.device_id"
        " ORDER BY e.started_at DESC LIMIT 6"
    )
    return {
        "deviceStatus": {r["status"]: r["c"] for r in devs},
        "openAlerts": open_alerts, "criticalLast7d": crit, "totalReadings": total,
        "live": payload, "recentAlerts": recent,
        "calibrationRuns": db.query_one("SELECT COUNT(*) c FROM calibration_runs")["c"],
    }


# ==========================================================================
# Live WebSocket
# ==========================================================================
@app.websocket("/api/ws/live")
async def ws_live(ws: WebSocket, token: str = Query(...), scenario: str = Query("nominal")) -> None:
    """Live inference stream.

    The token arrives as a query parameter because the browser WebSocket API cannot
    set an Authorization header. It is validated exactly as a bearer token would be,
    and the connection is closed before any frame is sent if it does not check out.
    """
    try:
        payload = decode_token(token, "access")
        user = db.query_one("SELECT id, email, is_active FROM users WHERE id = ?",
                            (int(payload["sub"]),))
        if user is None or not user["is_active"]:
            raise HTTPException(401, "no user")
    except Exception:                                           # noqa: BLE001
        await ws.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await ws.accept()
    current = scenario if scenario in SCENARIO_BY_KEY else "nominal"
    interval = 1.0 / LIVE_HZ
    try:
        while True:
            t0 = time.perf_counter()
            # Inference is CPU-bound; run it off the event loop so the socket stays
            # responsive to scenario switches while a frame is being processed.
            frame = await asyncio.to_thread(ENGINE.frame_payload, current)
            await ws.send_text(json.dumps(frame))

            elapsed = time.perf_counter() - t0
            try:
                msg = await asyncio.wait_for(ws.receive_text(), timeout=max(interval - elapsed, 0.001))
                data = json.loads(msg)
                if data.get("scenario") in SCENARIO_BY_KEY:
                    current = data["scenario"]
            except asyncio.TimeoutError:
                pass
            except json.JSONDecodeError:
                pass
    except WebSocketDisconnect:
        return
    except Exception:                                           # noqa: BLE001
        try:
            await ws.close()
        except RuntimeError:
            pass


@app.get("/api/health")
def health() -> dict:
    return {
        "ok": True,
        "modelLoaded": ENGINE.trained,
        "modelVersion": ENGINE.model_version,
        "artifacts": sorted(p.name for p in ARTIFACTS.glob("*") if p.is_file()),
        "readings": db.query_one("SELECT COUNT(*) c FROM readings")["c"],
    }
