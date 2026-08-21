"""Authentication, authorisation, rate limiting.

Design notes:

* Passwords are hashed with bcrypt directly rather than through passlib — passlib
  1.7.4 reads ``bcrypt.__about__``, which bcrypt 5.x removed, so that combination
  raises on first use.
* Access tokens are short-lived bearer JWTs; refresh tokens are opaque-to-the-client
  JWTs bound to a server-side ``jti`` row so they can actually be revoked. A JWT you
  cannot revoke is not a session, it is a bearer credential with a long fuse.
* Roles are ordered, so a route requiring ``operator`` also admits engineers and admins.
"""
from __future__ import annotations

import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from . import db
from .config import (
    ACCESS_TTL_MIN, JWT_ALG, JWT_SECRET, LOCKOUT_SEC,
    LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_SEC, REFRESH_TTL_DAYS,
)

ROLE_ORDER = {"viewer": 0, "operator": 1, "engineer": 2, "admin": 3}
bearer = HTTPBearer(auto_error=False)


def hash_password(plain: str) -> bytes:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt(rounds=12))


def verify_password(plain: str, hashed: bytes) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed)
    except (ValueError, TypeError):
        return False


def _now() -> datetime:
    return datetime.now(timezone.utc)


def make_access_token(user: dict) -> str:
    now = _now()
    return jwt.encode(
        {
            "sub": str(user["id"]), "email": user["email"], "role": user["role"],
            "name": user["name"], "type": "access",
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(minutes=ACCESS_TTL_MIN)).timestamp()),
        },
        JWT_SECRET, algorithm=JWT_ALG,
    )


def make_refresh_token(user_id: int) -> tuple[str, datetime]:
    now = _now()
    expires = now + timedelta(days=REFRESH_TTL_DAYS)
    jti = uuid.uuid4().hex
    db.execute(
        "INSERT INTO refresh_tokens (jti, user_id, issued_at, expires_at) VALUES (?,?,?,?)",
        (jti, user_id, now.isoformat(), expires.isoformat()),
    )
    token = jwt.encode(
        {"sub": str(user_id), "jti": jti, "type": "refresh",
         "iat": int(now.timestamp()), "exp": int(expires.timestamp())},
        JWT_SECRET, algorithm=JWT_ALG,
    )
    return token, expires


def decode_token(token: str, expected_type: str) -> dict:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
    if payload.get("type") != expected_type:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong token type")
    return payload


def revoke_refresh(jti: str) -> None:
    db.execute("UPDATE refresh_tokens SET revoked = 1 WHERE jti = ?", (jti,))


def refresh_is_valid(jti: str) -> bool:
    row = db.query_one("SELECT revoked, expires_at FROM refresh_tokens WHERE jti = ?", (jti,))
    if row is None or row["revoked"]:
        return False
    return datetime.fromisoformat(row["expires_at"]) > _now()


# --------------------------------------------------------------------------
# Rate limiting — per (identifier, client IP)
# --------------------------------------------------------------------------
def record_attempt(key: str, success: bool) -> None:
    db.execute("INSERT INTO login_attempts (key, ts, success) VALUES (?,?,?)",
               (key, time.time(), 1 if success else 0))


def is_locked_out(key: str) -> tuple[bool, int]:
    """Return ``(locked, seconds_remaining)`` based on recent failures."""
    cutoff = time.time() - LOGIN_WINDOW_SEC
    rows = db.query(
        "SELECT ts, success FROM login_attempts WHERE key = ? AND ts > ? ORDER BY ts DESC",
        (key, cutoff),
    )
    failures = 0
    for r in rows:
        if r["success"]:
            break          # a success since then clears the streak
        failures += 1
    if failures < LOGIN_MAX_ATTEMPTS:
        return False, 0
    newest_failure = rows[0]["ts"]
    remaining = int(LOCKOUT_SEC - (time.time() - newest_failure))
    return (True, remaining) if remaining > 0 else (False, 0)


def prune_attempts() -> None:
    db.execute("DELETE FROM login_attempts WHERE ts < ?", (time.time() - 86400,))


# --------------------------------------------------------------------------
# Dependencies
# --------------------------------------------------------------------------
def current_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
) -> dict:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    payload = decode_token(creds.credentials, "access")
    user = db.query_one(
        "SELECT id, email, name, role, job_title, is_active FROM users WHERE id = ?",
        (int(payload["sub"]),),
    )
    if user is None or not user["is_active"]:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account unavailable")
    return user


def require_role(minimum: str):
    """Dependency factory enforcing the ordered role hierarchy."""
    threshold = ROLE_ORDER[minimum]

    def dependency(user: dict = Depends(current_user)) -> dict:
        if ROLE_ORDER.get(user["role"], -1) < threshold:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                f"Requires {minimum} role or higher; you have {user['role']}.",
            )
        return user

    return dependency


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"
