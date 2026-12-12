"""Minimal Garmin FIT decoder (stdlib only).

Decodes only what the planner needs: record, lap, session, file_id and
device_info messages. GPS positions are never decoded.
"""

import io
import struct
import zipfile
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

FIT_EPOCH = datetime(1989, 12, 31, tzinfo=UTC)


class FitError(ValueError):
    """The bytes are not a readable FIT file."""


@dataclass
class FitFile:
    records: list[dict] = field(default_factory=list)
    laps: list[dict] = field(default_factory=list)
    sessions: list[dict] = field(default_factory=list)
    device: dict = field(default_factory=dict)
    sport: str | None = None


# base type number -> (struct char, size, invalid value)
_BASE = {
    0: ("B", 1, 0xFF), 1: ("b", 1, 0x7F), 2: ("B", 1, 0xFF), 3: ("h", 2, 0x7FFF),
    4: ("H", 2, 0xFFFF), 5: ("i", 4, 0x7FFFFFFF), 6: ("I", 4, 0xFFFFFFFF),
    7: ("s", 1, None), 8: ("f", 4, None), 9: ("d", 8, None), 10: ("B", 1, 0),
    11: ("H", 2, 0), 12: ("I", 4, 0), 13: ("B", 1, 0xFF), 14: ("q", 8, 0x7FFFFFFFFFFFFFFF),
    15: ("Q", 8, 0xFFFFFFFFFFFFFFFF), 16: ("Q", 8, 0),
}

# field number -> (name, scale, offset). Later entries win (enhanced_* after plain).
_RECORD = {253: ("timestamp", 1, 0), 2: ("altitude", 5, 500), 78: ("altitude", 5, 500),
           3: ("heart_rate", 1, 0), 4: ("cadence", 1, 0), 5: ("distance", 100, 0),
           6: ("speed", 1000, 0), 73: ("speed", 1000, 0), 7: ("power", 1, 0),
           13: ("temperature", 1, 0)}
_LAP = {253: ("timestamp", 1, 0), 2: ("start_time", 1, 0), 7: ("total_elapsed_time", 1000, 0),
        8: ("total_timer_time", 1000, 0), 9: ("total_distance", 100, 0),
        15: ("avg_heart_rate", 1, 0), 16: ("max_heart_rate", 1, 0), 19: ("avg_power", 1, 0),
        20: ("max_power", 1, 0), 13: ("avg_speed", 1000, 0), 110: ("avg_speed", 1000, 0),
        23: ("intensity", 1, 0), 24: ("lap_trigger", 1, 0), 33: ("normalized_power", 1, 0)}
_SESSION = {2: ("start_time", 1, 0), 7: ("total_elapsed_time", 1000, 0),
            8: ("total_timer_time", 1000, 0), 9: ("total_distance", 100, 0), 5: ("sport", 1, 0),
            6: ("sub_sport", 1, 0), 16: ("avg_heart_rate", 1, 0), 17: ("max_heart_rate", 1, 0),
            20: ("avg_power", 1, 0), 21: ("max_power", 1, 0), 34: ("normalized_power", 1, 0),
            35: ("training_stress_score", 10, 0), 45: ("threshold_power", 1, 0),
            11: ("total_calories", 1, 0)}
_FILE_ID = {1: ("manufacturer", 1, 0), 2: ("product", 1, 0), 4: ("time_created", 1, 0)}
_DEVICE_INFO = {0: ("device_index", 1, 0), 2: ("manufacturer", 1, 0), 4: ("product", 1, 0)}
_SPECS = {0: _FILE_ID, 18: _SESSION, 19: _LAP, 20: _RECORD, 23: _DEVICE_INFO}
_TIME_FIELDS = {"timestamp", "start_time", "time_created"}
_SPORTS = {0: "generic", 1: "running", 2: "cycling", 4: "fitness_equipment", 5: "swimming",
           10: "training", 11: "walking", 17: "hiking"}
_MANUFACTURERS = {1: "garmin", 23: "suunto", 32: "wahoo_fitness", 260: "zwift"}


def _to_time(seconds: int) -> datetime:
    return FIT_EPOCH + timedelta(seconds=seconds)


@dataclass
class _Def:
    endian: str
    global_num: int
    fields: list[tuple[int, int, int]]  # (field number, size, base type number)
    dev_size: int

    @property
    def size(self) -> int:
        return sum(s for _, s, _ in self.fields) + self.dev_size


def _read_value(buf: bytes, endian: str, size: int, base: int):
    """One field value, or None when invalid/unsupported (arrays, unknown types)."""
    char, bsize, invalid = _BASE.get(base, ("B", 1, 0xFF))
    if char == "s":
        text = buf.split(b"\0", 1)[0].decode("utf-8", "replace")
        return text or None
    if size != bsize:  # arrays are not needed
        return None
    (value,) = struct.unpack(endian + char, buf)
    return None if value == invalid or value != value else value


def _convert(raw: dict, spec: dict) -> dict:
    out = {}
    for num, (name, scale, offset) in spec.items():  # spec order: plain before enhanced
        value = raw.get(num)
        if value is None:
            continue
        if name in _TIME_FIELDS:
            value = _to_time(value)
        elif scale != 1 or offset:
            value = value / scale - offset
        out[name] = value
    return out


def _decode_chunk(data: bytes, pos: int, end: int, fit: FitFile) -> None:
    defs: dict[int, _Def] = {}
    last_ts = 0
    while pos < end:
        header = data[pos]
        pos += 1
        offset = None
        if header & 0x80:  # compressed timestamp header
            local, offset = (header >> 5) & 3, header & 0x1F
        else:
            local = header & 0x0F
            if header & 0x40:  # definition message
                endian = ">" if data[pos + 1] else "<"
                global_num, count = struct.unpack_from(endian + "HB", data, pos + 2)
                pos += 5
                fields = [(data[pos + 3 * i], data[pos + 3 * i + 1], data[pos + 3 * i + 2] & 0x1F)
                          for i in range(count)]
                pos += 3 * count
                dev_size = 0
                if header & 0x20:  # developer data fields: only their sizes matter
                    dev_count = data[pos]
                    dev_size = sum(data[pos + 2 + 3 * i] for i in range(dev_count))
                    pos += 1 + 3 * dev_count
                defs[local] = _Def(endian, global_num, fields, dev_size)
                continue
        d = defs.get(local)
        if d is None:
            raise FitError(f"data message for undefined local type {local}")
        if pos + d.size > end:
            raise FitError("truncated data message")
        spec = _SPECS.get(d.global_num)
        if spec is not None:
            raw, p = {}, pos
            for num, size, base in d.fields:
                if num in spec:
                    raw[num] = _read_value(data[p:p + size], d.endian, size, base)
                p += size
            if offset is not None:
                ts = (last_ts & ~0x1F) | offset
                raw[253] = ts + 32 if offset < (last_ts & 0x1F) else ts
            if raw.get(253) is not None:
                last_ts = raw[253]
            _store(fit, d.global_num, _convert(raw, spec))
        elif offset is not None:
            ts = (last_ts & ~0x1F) | offset
            last_ts = ts + 32 if offset < (last_ts & 0x1F) else ts
        else:  # still track full timestamps of skipped messages
            p = pos
            for num, size, base in d.fields:
                if num == 253 and size == 4:
                    last_ts = _read_value(data[p:p + 4], d.endian, 4, base) or last_ts
                p += size
        pos += d.size


def _store(fit: FitFile, global_num: int, msg: dict) -> None:
    if global_num == 20:
        fit.records.append(msg)
    elif global_num == 19:
        fit.laps.append(msg)
    elif global_num == 18:
        if "sport" in msg:
            msg["sport"] = _SPORTS.get(msg["sport"], str(msg["sport"]))
        fit.sessions.append(msg)
    elif global_num == 0:
        manufacturer = msg.get("manufacturer")
        if manufacturer is not None:
            msg["manufacturer"] = _MANUFACTURERS.get(manufacturer, str(manufacturer))
            if manufacturer == 1 and "product" in msg:
                msg["garmin_product"] = msg["product"]
        fit.device.update(msg)
    elif global_num == 23:
        fit.device.setdefault("devices", []).append(msg)


def decode(data: bytes) -> FitFile:
    fit = FitFile()
    pos = 0
    if len(data) < 12:
        raise FitError("not a FIT file")
    try:
        while pos < len(data):
            size = data[pos]
            if size not in (12, 14) or data[pos + 8:pos + 12] != b".FIT":
                raise FitError("not a FIT file")
            data_size = struct.unpack_from("<I", data, pos + 4)[0]
            start = pos + size
            end = min(start + data_size, len(data))
            _decode_chunk(data, start, end, fit)
            pos = end + 2  # skip trailing CRC; a further FIT file may be chained
            if len(data) - pos < 12:
                break
    except (struct.error, IndexError) as exc:
        raise FitError(f"corrupt FIT data: {exc}") from exc
    if fit.sessions:
        fit.sport = fit.sessions[0].get("sport")
    return fit


def unzip(data: bytes) -> bytes:
    """The FIT file itself: taken out of a Garmin download (ZIP with one .fit file), or the data as it is."""
    if data[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                names = [n for n in zf.namelist() if n.lower().endswith(".fit")]
                if not names:
                    raise FitError("zip contains no .fit file")
                return zf.read(names[0])
        except zipfile.BadZipFile as exc:
            raise FitError("bad zip file") from exc
    return data


def decode_zip(data: bytes) -> FitFile:
    """Decode a Garmin download (ZIP with one .fit file) or a raw FIT file."""
    return decode(unzip(data))
