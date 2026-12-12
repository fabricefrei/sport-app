"""Garmin Connect Personal API: read-only access to the user's own Garmin data.

The user creates a personal API key in Garmin Connect (web: Settings > Personal API token). The key is
exchanged for a bearer token (a JWT, valid 24 hours) that every other call sends. No refresh tokens.
Paths follow Garmin's official client (github.com/garmin/connect-personal-api-python). Stdlib only.

The key itself lives in a file on the Docker volume (see `key_path`), never in the database or the repo.
"""

from __future__ import annotations

import base64
import datetime as dt
import json
import logging
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

BASE_URL = "https://personal.connectapi.garmin.com"
TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
TIMEOUT_S = 30.0
log = logging.getLogger(__name__)
PAUSE_S = 0.5  # between calls; Garmin publishes no rate limit and may throttle without notice
# urllib's default "Python-urllib/3.x" is refused by many bot filters in front of web APIs; name the app instead.
USER_AGENT = "sport-app/1.0 (self-hosted training planner; Garmin Personal API)"


class GarminError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class GarminAuthError(GarminError):
    """The key was refused (expired, revoked or wrong)."""


def clean_key(raw: str) -> str:
    """The key as pasted: drop whitespace, line breaks, quotes and a copied "ApiKey " prefix."""
    parts = (raw or "").split()
    if len(parts) > 1 and parts[0].lower() == "apikey":
        parts = parts[1:]
    return "".join(parts).strip("\"'")


def _body_hint(exc: urllib.error.HTTPError) -> str:
    """A short, single-line excerpt of Garmin's error answer for the log and the Settings card."""
    try:
        text = (exc.read() or b"").decode("utf-8", "replace")
    except Exception:  # the body is optional
        return ""
    text = " ".join(text.split())
    if text.lower().startswith(("<!doctype", "<html")):
        return "an HTML page (a firewall or bot filter, not the API)"
    return text[:200]


def key_path(data_dir: str | Path, user_id: int) -> Path:
    return Path(data_dir) / str(user_id) / "api-key"


def read_key(data_dir: str | Path, user_id: int) -> str | None:
    try:
        return key_path(data_dir, user_id).read_text(encoding="utf-8").strip() or None
    except FileNotFoundError:
        return None


def write_key(data_dir: str | Path, user_id: int, key: str) -> None:
    path = key_path(data_dir, user_id)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(key.strip())


def delete_key(data_dir: str | Path, user_id: int) -> None:
    key_path(data_dir, user_id).unlink(missing_ok=True)


def _jwt_exp(token: str) -> float:
    try:
        part = token.split(".")[1]
        return float(json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))["exp"])
    except (IndexError, KeyError, TypeError, ValueError) as exc:
        raise GarminError("Garmin returned an unexpected token") from exc


class GarminClient:
    """One client per user and sync run. `opener` is replaceable for tests."""

    def __init__(self, api_key: str, *, base_url: str = BASE_URL, opener=None, pause_s: float = PAUSE_S):
        self._key = clean_key(api_key)
        self.base_url = base_url.rstrip("/")
        self._open = opener or urllib.request.urlopen
        self._pause = pause_s
        self._token: str | None = None
        self._exp = 0.0

    def _request(self, method: str, path: str, headers: dict[str, str], params: dict | None = None) -> bytes:
        url = f"{self.base_url}{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params, doseq=True)
        req = urllib.request.Request(url, method=method, headers={"User-Agent": USER_AGENT, **headers})
        for attempt in range(3):
            try:
                with self._open(req, timeout=TIMEOUT_S) as resp:
                    body = resp.read()
                if self._pause:
                    time.sleep(self._pause)
                return body
            except urllib.error.HTTPError as exc:
                if exc.code == 429 and attempt < 2:
                    time.sleep(30 * (attempt + 1))
                    continue
                hint = _body_hint(exc)
                detail = f"Garmin answered {exc.code} for {path.split('?')[0]}" + (f": {hint}" if hint else "")
                log.warning(detail)
                if exc.code == 401 or (exc.code == 403 and not hint.startswith("an HTML page")):
                    raise GarminAuthError(f"Garmin refused the API key ({detail})", exc.code) from exc
                raise GarminError(detail, exc.code) from exc
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                if attempt < 2:
                    time.sleep(5)
                    continue
                raise GarminError(f"Garmin could not be reached: {exc}") from exc
        raise GarminError("Garmin kept rate-limiting the requests", 429)

    def token(self) -> str:
        if self._token is None or self._exp - time.time() < 3600:
            body = self._request("POST", TOKEN_PATH, {"Accept": "*/*", "Authorization": f"ApiKey {self._key}"})
            self._token = body.decode().strip().strip('"')
            self._exp = _jwt_exp(self._token)
        return self._token

    def get(self, path: str, params: dict | None = None) -> Any:
        body = self._request("GET", path, {"Accept": "application/json",
                                           "Authorization": f"Bearer {self.token()}"}, params)
        return json.loads(body) if body else None

    # --- the calls the sync uses ---

    def search_activities(self, start_date: dt.date, end_date: dt.date, *, start: int = 0, limit: int = 50) -> list:
        out = self.get("/activitylist-service/activities/search/activities",
                       {"start": start, "limit": limit, "startDate": start_date.isoformat(),
                        "endDate": end_date.isoformat()})
        if isinstance(out, dict):  # tolerate a wrapped list
            out = next((v for k in ("activityList", "activities", "data") if isinstance(v := out.get(k), list)), [])
        return out if isinstance(out, list) else []

    def download_activity(self, activity_id: int | str) -> bytes:
        """The original recording (a ZIP with the FIT file)."""
        return self._request("GET", f"/download-service/files/activity/{int(activity_id)}",
                             {"Accept": "application/zip, application/octet-stream",
                              "Authorization": f"Bearer {self.token()}"})

    def vo2max(self, start: dt.date, end: dt.date) -> Any:
        return self.get(f"/metrics-service/metrics/maxmet/daily/{start}/{end}")

    def sleep_summaries(self, start: dt.date, end: dt.date) -> Any:
        return self.get("/sleep-service/sleep/dailySleepSummariesByDate",
                        {"startDate": start.isoformat(), "endDate": end.isoformat()})

    def hrv_summaries(self, start: dt.date, end: dt.date) -> Any:
        return self.get(f"/hrv-service/hrv/daily/{start}/{end}")

    def daily_summaries(self, start: dt.date, end: dt.date) -> Any:
        return self.get("/usersummary-service/v2/dailysummaries",
                        {"startDate": start.isoformat(), "endDate": end.isoformat()})

    def heart_rate_zones(self) -> Any:
        return self.get("/biometric-service/heartRateZones/v2")
