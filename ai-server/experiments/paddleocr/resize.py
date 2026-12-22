"""긴 변을 줄인 사본을 만든다. 컨테이너 안에서 돌려서 내 컴퓨터에 Pillow를 따로 깔지 않는다.

    python resize.py <원본 폴더> <저장 폴더> <긴 변 px>

EXIF(촬영 위치 등)는 지우고 저장한다.
"""

import sys
from pathlib import Path

from PIL import Image, ImageOps

src, dst, long_side = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
dst.mkdir(parents=True, exist_ok=True)

for path in sorted(src.glob("*.jp*g")):
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((long_side, long_side), Image.LANCZOS)
        out = dst / path.name
        im.save(out, "JPEG", quality=90)
    print(f"{path.name} -> {im.size[0]}x{im.size[1]}, {out.stat().st_size // 1024} KB")
