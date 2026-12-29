"""The second half of build_widget_animations.mjs: folders of PNG pictures become animated WebP files and the drawables
that play them. Usage: encode_widget_animations.py <folder with frames> <android res folder> [all | some].
With "some", what is not among the frames stays as it is."""
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image

LOOP = """<?xml version="1.0" encoding="utf-8"?>
<!-- Built by scripts/build_widget_animations.mjs. Android plays it only while it is on the screen. -->
<animated-image xmlns:android="http://schemas.android.com/apk/res/android"
    android:autoStart="true"
    android:repeatCount="infinite"
    android:src="@drawable/{name}_loop" />
"""


def encode(folder: Path, res: Path) -> str:
    name, fps = folder.name.rsplit("-", 1)
    pictures = [Image.open(file).convert("RGBA") for file in sorted(folder.glob("*.png"))]
    moves = len({picture.tobytes() for picture in pictures}) > 1
    # How long each picture stands; one of them may stand longer (stands.json).
    times = [round(1000 / int(fps))] * len(pictures)
    if (stands := folder / "stands.json").exists():
        longer = json.loads(stands.read_text())
        times[longer["picture"]] = longer["ms"]
    # Android refuses an <animated-image> of a single picture: what stands still is a plain drawable of the same name.
    file = res / "drawable-nodpi" / (f"{name}_loop.webp" if moves else f"{name}.webp")
    more = {"save_all": True, "append_images": pictures[1:], "duration": times, "loop": 0} if moves else {}
    pictures[0].save(file, quality=60, alpha_quality=60, method=4, **more)
    if moves:
        (res / "drawable-v28" / f"{name}.xml").write_text(LOOP.format(name=name))
    return f"{name}: {len(pictures) if moves else 1} pictures, {file.stat().st_size // 1024} KB"


def main() -> None:
    frames, res = Path(sys.argv[1]), Path(sys.argv[2])
    if sys.argv[3:] != ["some"]:
        for old in [*res.glob("drawable-nodpi/move_*"), *res.glob("drawable-v28/move_*")]:
            old.unlink()
    (res / "drawable-v28").mkdir(exist_ok=True)
    folders = sorted(path for path in frames.iterdir() if path.is_dir())
    with ProcessPoolExecutor() as pool:
        for line in pool.map(encode, folders, [res] * len(folders)):
            print(line)


if __name__ == "__main__":
    main()
