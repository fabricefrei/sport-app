import io
import zipfile
from datetime import UTC, datetime, timedelta

import pytest
from app.integrations.fit import FitError, decode, decode_zip

from tests.integrations.fit_builder import FitBuilder, fit_seconds

T0 = datetime(2026, 5, 1, 8, 0, 8, tzinfo=UTC)  # 8 s past the minute: low 5 bits of the FIT time matter
T0S = fit_seconds(T0)
T1S = (T0S + 2) // 32 * 32 + 32 + 3  # 5-bit counter wraps between the two
T1 = T0 + timedelta(seconds=T1S - T0S)


def build(header_size=14) -> bytes:
    b = FitBuilder()
    b.define(0, 0, [(1, 4), (2, 4), (4, 6)])  # file_id: manufacturer, product (uint16), time_created
    b.data(0, [1, 3122, T0S])
    # record: timestamp, hr, altitude, speed, power, cadence, lat, lon (ignored), unknown 99
    b.define(1, 20, [(253, 6), (3, 2), (2, 4), (6, 4), (7, 4), (4, 2), (0, 5), (1, 5)],
             dev_fields=[(0, 3, 0)])
    b.data(1, [T0S, 140, (100 + 500) * 5, 7500, 200, None, 123456, 654321], dev=b"\x01\x02\x03")
    b.data(1, [T0S + 1, 141, None, None, 210, 90, 1, 2], dev=b"abc")
    # compressed headers use no timestamp field: define a local type without 253
    b.define(2, 20, [(3, 2), (7, 4)])
    b.data(2, [150, 250], compressed_offset=(T0S + 2) & 0x1F)
    b.data(2, [151, 260], compressed_offset=(T1S & 0x1F))  # rollover of the 5-bit counter
    # big-endian lap
    b.define(3, 19, [(253, 6), (7, 6), (23, 2), (15, 2), (20, 4)], big=True)
    b.data(3, [T1S, 40000, 0, 150, None])
    b.define(4, 18, [(5, 2), (8, 6), (9, 6), (35, 4), (17, 2)])
    b.data(4, [2, 40500, 123456, 1000, None])
    return b.build(header_size)


@pytest.mark.parametrize("header_size", [12, 14])
def test_decode(header_size):
    fit = decode(build(header_size))
    assert fit.device["manufacturer"] == "garmin" and fit.device["garmin_product"] == 3122
    assert fit.device["time_created"] == T0
    r = fit.records
    assert len(r) == 4
    assert r[0]["timestamp"] == T0 and r[0]["heart_rate"] == 140
    assert r[0]["altitude"] == pytest.approx(100.0) and r[0]["speed"] == pytest.approx(7.5)
    assert "cadence" not in r[0] and r[1]["cadence"] == 90  # invalid -> missing
    assert "altitude" not in r[1] and "speed" not in r[1]
    assert not any(k in r[0] for k in ("lat", "position_lat", "latitude"))
    assert r[2]["timestamp"] == T0 + timedelta(seconds=2) and r[2]["power"] == 250
    assert r[3]["timestamp"] == T1  # rolled over
    lap = fit.laps[0]
    assert lap["total_elapsed_time"] == 40 and lap["intensity"] == 0 and lap["avg_heart_rate"] == 150
    assert "max_power" not in lap and "avg_power" not in lap
    s = fit.sessions[0]
    assert s["sport"] == "cycling" and s["total_timer_time"] == 40.5
    assert s["total_distance"] == pytest.approx(1234.56) and s["training_stress_score"] == 100
    assert "max_heart_rate" not in s and fit.sport == "cycling"


def test_decode_zip_and_raw():
    raw = build()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("123_ACTIVITY.fit", raw)
    assert len(decode_zip(buf.getvalue()).records) == 4
    assert len(decode_zip(raw).records) == 4


def test_garbage():
    for bad in (b"", b"hello world, not a fit file", b"PK\x03\x04garbage"):
        with pytest.raises(FitError):
            decode_zip(bad)
    with pytest.raises(FitError):
        decode(build()[:40])
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("readme.txt", "x")
    with pytest.raises(FitError):
        decode_zip(buf.getvalue())
