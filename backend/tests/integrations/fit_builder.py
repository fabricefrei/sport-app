"""Tiny FIT encoder for tests: definition + data messages, compressed timestamps."""

import struct
from datetime import UTC, datetime

FIT_EPOCH = datetime(1989, 12, 31, tzinfo=UTC)
# base type number -> (struct char, invalid value)
TYPES = {0: ("B", 0xFF), 2: ("B", 0xFF), 3: ("h", 0x7FFF), 4: ("H", 0xFFFF),
         5: ("i", 0x7FFFFFFF), 6: ("I", 0xFFFFFFFF)}


def fit_seconds(dt: datetime) -> int:
    return int((dt - FIT_EPOCH).total_seconds())


def crc16(data: bytes) -> int:
    table = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
             0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400]
    crc = 0
    for b in data:
        for nib in (b & 0xF, b >> 4):
            crc = (crc >> 4) ^ table[crc & 0xF] ^ table[nib]
    return crc


class FitBuilder:
    def __init__(self):
        self.body = b""
        self.defs: dict[int, tuple[str, list[tuple[int, int]]]] = {}

    def define(self, local, global_num, fields, *, big=False, dev_fields=()):
        """fields: [(field_num, base_type)], dev_fields: [(field_num, size, dev_index)]."""
        e = ">" if big else "<"
        header = 0x40 | local | (0x20 if dev_fields else 0)
        out = struct.pack(e + "BBBHB", header, 0, 1 if big else 0, global_num, len(fields))
        for num, base in fields:
            out += bytes([num, struct.calcsize(TYPES[base][0]), base])
        if dev_fields:
            out += bytes([len(dev_fields)])
            for num, size, idx in dev_fields:
                out += bytes([num, size, idx])
        self.body += out
        self.defs[local] = (e, list(fields))
        return self

    def data(self, local, values, *, dev=b"", compressed_offset=None):
        """values: one per defined field; None encodes the invalid value."""
        e, fields = self.defs[local]
        header = bytes([local]) if compressed_offset is None else bytes(
            [0x80 | (local << 5) | compressed_offset])
        out = b""
        for (_, base), v in zip(fields, values):
            char, invalid = TYPES[base]
            out += struct.pack(e + char, invalid if v is None else v)
        self.body += header + out + dev
        return self

    def build(self, header_size=14) -> bytes:
        head = struct.pack("<BBHI4s", header_size, 0x20, 2000, len(self.body), b".FIT")
        if header_size == 14:
            head += struct.pack("<H", crc16(head))
        return head + self.body + struct.pack("<H", crc16(head + self.body))
