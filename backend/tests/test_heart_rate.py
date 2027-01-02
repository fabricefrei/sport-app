"""The max heart rate and the zones that come from it (services/heart_rate.py)."""
import json

from sqlalchemy import select

from app.db import SessionLocal
from app.models import User
from app.services import garmin_sync
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)


def zones_for_recordings():
    with SessionLocal() as db:
        return garmin_sync.saved_hr_zones(db.scalar(select(User).where(User.username == "alex")))


def test_max_heart_rate_by_hand_by_age_and_from_garmin(demo):  # noqa: F811
    c = demo
    assert c.get("/api/heart-rate").json() == {"zones": [], "max": None, "from": ""}
    assert c.put("/api/heart-rate", json={"max": 190}).json() == {"zones": [95, 114, 133, 152, 171], "max": 190, "from": "you"}
    assert zones_for_recordings() == [95, 114, 133, 152, 171]
    # An estimate shows where a zone lies, but no recording is measured against it. The age is not stored.
    assert c.put("/api/heart-rate", json={"age": 40}).json() == {"zones": [90, 108, 126, 144, 162], "max": 180, "from": "age"}
    assert zones_for_recordings() is None
    with SessionLocal() as db:
        folder = garmin_sync.user_dir(db.scalar(select(User).where(User.username == "alex")).id)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "hr-zones.json").write_text(json.dumps([100, 120, 140, 160, 175]))
    assert c.get("/api/heart-rate").json() == {"zones": [100, 120, 140, 160, 175], "max": 180, "from": "garmin"}
    (folder / "hr-zones.json").unlink()
    assert c.put("/api/heart-rate", json={}).json()["from"] == ""
    assert c.put("/api/heart-rate", json={"max": 300}).status_code == 422
