"""Runtime configuration."""
from __future__ import annotations

import os
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts"

# The database lives outside the OneDrive tree on purpose: OneDrive syncs files
# mid-write, and a live SQLite file with an open WAL is exactly the case that
# corrupts. Overridable for deployment.
DATA_DIR = Path(os.environ.get("SPECTRA_DATA_DIR", r"C:\devstore\spectra-data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "spectra.db"

# Generated per boot when unset. A demo that silently ships a hardcoded signing key
# is how a demo becomes a production incident.
JWT_SECRET = os.environ.get("SPECTRA_JWT_SECRET") or secrets.token_urlsafe(48)
JWT_ALG = "HS256"
ACCESS_TTL_MIN = 30
REFRESH_TTL_DAYS = 7

LOGIN_MAX_ATTEMPTS = 6
LOGIN_WINDOW_SEC = 900
LOCKOUT_SEC = 300

CORS_ORIGINS = [
    "http://localhost:5173", "http://127.0.0.1:5173",
    "http://localhost:4173", "http://127.0.0.1:4173",
]

LIVE_HZ = 8.0
FRAME_RES = 96          # display resolution for the live overlay
OVERLAY_RES = 48        # per-gas concentration map resolution sent to the client

ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
ADVISORY_MODEL = "claude-sonnet-5"
