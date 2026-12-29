"""Bring the prerendered exercise videos from the Blender work folder into the app (run by hand when renders change).

    python3 scripts/import_exercise_videos.py <blender folder>

The folder holds `uebungen.json` (one entry per exercise: name, muscles, sides, one video per body) and the
videos in `renders/`. Each video is one repetition as a seamless loop (red main muscles, orange helpers, grey
rest), rendered once and never changed by the app.

What it does:
- copies every listed video to frontend/assets/videos/<id>-male.mp4 / <id>-female.mp4, with the index moved
  to the front of the file (ffmpeg -movflags +faststart, no re-encoding) so a phone starts playing at once;
- writes the first frame of each as frontend/assets/video-stills/<id>-<body>.jpg, shown in lists and until the
  video plays;
- writes data/seed/exercise_videos.json: per video entry the library exercises (`slugs`) it shows, the files,
  the loop length, whether it is done per side and
  whether it is a hold.

Which library exercises an entry shows is kept from the existing seed file (mapped by hand). A new entry is
matched by its English name against the library names; one that matches nothing is listed and left out until
its `slugs` are filled in by hand.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / "data" / "seed" / "exercise_videos.json"
LIBRARY = ROOT / "data" / "seed" / "exercises.json"
OUT = ROOT / "frontend" / "assets" / "videos"
STILLS = ROOT / "frontend" / "assets" / "video-stills"
BODY = {"mann": "male", "frau": "female"}
SIDES = {"je_seite": "each", "abwechselnd": "alternating"}
ABOUT = ("Prerendered exercise videos (Blender, one repetition looped; red main muscles, orange helpers, grey "
         "rest). Written by scripts/import_exercise_videos.py; `slugs` are the library exercises a video shows, "
         "mapped by hand. Files are in frontend/assets/videos/.")


def copy_video(src: Path, dest: Path) -> None:
    if shutil.which("ffmpeg"):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-c", "copy", "-an",
                        "-movflags", "+faststart", str(dest)], check=True)
    else:
        shutil.copyfile(src, dest)


def write_still(video: Path) -> None:
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg is needed for the still pictures of the videos")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(video), "-frames:v", "1", "-vf", "scale=480:-2",
                    "-q:v", "5", str(STILLS / f"{video.stem}.jpg")], check=True)


def main(folder: Path) -> int:
    source = json.loads((folder / "uebungen.json").read_text(encoding="utf-8"))
    old = json.loads(SEED.read_text(encoding="utf-8"))["videos"] if SEED.exists() else {}
    by_name = {r["name"].lower(): r["slug"] for r in json.loads(LIBRARY.read_text(encoding="utf-8"))}
    OUT.mkdir(parents=True, exist_ok=True)
    STILLS.mkdir(parents=True, exist_ok=True)
    videos, unmatched = {}, []
    for entry in source["uebungen"]:
        vid = entry["id"]
        slugs = old.get(vid, {}).get("slugs") or ([by_name[entry["name_en"].lower()]]
                                                  if entry.get("name_en", "").lower() in by_name else [])
        if not slugs:
            unmatched.append(f"{vid} ({entry.get('name_en') or entry['name']})")
            continue
        row = {"slugs": slugs, "name": entry.get("name_en") or entry["name"]}
        for body_de, body in BODY.items():
            v = entry["videos"].get(body_de)
            if not v:
                continue
            file = f"{vid}-{body}.mp4"
            copy_video(folder / "renders" / v["datei"], OUT / file)
            write_still(OUT / file)
            row[body] = file
            row["seconds"] = v["sekunden"]
        row["sides"] = SIDES.get(entry.get("seiten") or "", None)
        row["hold"] = entry.get("art") == "halten"  # a held position, not repetitions
        if old.get(vid, {}).get("side"):  # left or right: the side it shows, set by hand like `slugs`
            row["side"] = old[vid]["side"]
        videos[vid] = row
    SEED.write_text(json.dumps({"_about": ABOUT, "videos": videos}, ensure_ascii=False, indent=1) + "\n",
                    encoding="utf-8")
    print(f"{len(videos)} videos written to {SEED.relative_to(ROOT)}")
    for u in unmatched:
        print(f"not in the library, add its slugs by hand: {u}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(Path(sys.argv[1])))
