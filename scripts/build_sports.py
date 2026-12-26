"""Writes the web app's part of the sports list: data/seed/sports.json -> frontend/js/utils/sports-list.js.

Run it after a change of the list:  python scripts/build_sports.py
(backend/tests/test_sports.py fails when the two differ.)
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend" / "js" / "utils" / "sports-list.js"
FIELDS = ("key", "name", "de", "group", "kind", "icon", "part", "common", "words")


def text() -> str:
    sports = json.loads((ROOT / "data" / "seed" / "sports.json").read_text(encoding="utf-8"))["sports"]
    rows = ",\n".join("  " + json.dumps({k: s[k] for k in FIELDS if k in s}, ensure_ascii=False) for s in sports)
    return f"// Written by scripts/build_sports.py from data/seed/sports.json: change that file, never this one.\nexport const SPORTS = [\n{rows},\n];\n"


if __name__ == "__main__":
    OUT.write_text(text(), encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)} written")
