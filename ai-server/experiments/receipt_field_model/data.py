"""글자 상자(PaddleOCR)와 KORIE 상자 라벨을 글자 단위로 이어 학습 자료를 만든다 (#253).

글자마다 라벨을 하나 붙인다. 글자의 위치는 상자 안에서 폭 비율로 어림한다(한글 2, 나머지 1).
KORIE에는 할인 라벨이 없다. 할인(DISCOUNT)은 품목 사이에서 할인 말이나 뺀 금액이 있는 줄의 숫자에 규칙으로 붙인 약한 라벨이다.
"""

import json
import re
import statistics
from collections.abc import Iterator
from pathlib import Path

# KORIE YOLO 라벨 번호 → 필드. 번호 뜻은 배포 자료에 없어서 사진과 대조해 확인했다. 나머지 번호는 필드가 아닌 글자(O)로 둔다
FIELDS = {0: "NAME", 3: "UNIT_PRICE", 1: "QTY", 2: "AMOUNT", 5: "STORE", 6: "TOTAL", 9: "DATE"}
TYPES = ["NAME", "UNIT_PRICE", "QTY", "AMOUNT", "DISCOUNT", "STORE", "TOTAL", "DATE"]
TAGS = ["O"] + [f"{p}-{t}" for t in TYPES for p in ("B", "I")]
TAG_ID = {t: i for i, t in enumerate(TAGS)}
SAME_LINE = 0.5  # app/ocr.py의 group_lines와 같다
_DISCOUNT = re.compile(r"할\s?인|에누리|쿠\s?폰|행\s?사|D/?C|세일|[-–—]\s?\d{1,3}(?:[,.]\d{3})+\s*$")
_NOT_DISCOUNT = re.compile(r"할\s?인\s?(금\s?액|합\s?계|총\s?액)|총\s?할\s?인|합\s?계|과\s?세|면\s?세|부\s?가")


def _bounds(box: dict) -> tuple[float, float, float, float]:
    xs, ys = [p[0] for p in box["box"]], [p[1] for p in box["box"]]
    return min(xs), min(ys), max(xs), max(ys)


def char_type(c: str) -> int:
    if c.isdigit():
        return 1
    if "가" <= c <= "힣":
        return 2
    if c.isascii() and c.isalpha():
        return 3
    if c in ",.":
        return 4
    if c in "-–—":
        return 5
    return 6 if c.isspace() else 7


def read_page(page: dict) -> list[dict]:
    """글자를 읽는 차례(줄 → 왼쪽부터)로 늘어놓는다. 각 글자: c, x, y(원본 좌표), box, line, feats(정규화한 숫자 특징)."""
    boxes = [(b, *_bounds(b)) for b in page["boxes"] if b["text"].strip()]
    if not boxes:
        return []
    height = statistics.median(y1 - y0 for _, _, y0, _, y1 in boxes) or 1
    left, right = min(b[1] for b in boxes), max(b[3] for b in boxes)
    top, bottom = min(b[2] for b in boxes), max(b[4] for b in boxes)
    rows: list[list] = []
    row_y = 0.0
    for b in sorted(boxes, key=lambda b: (b[2] + b[4]) / 2):
        y = (b[2] + b[4]) / 2
        if not rows or abs(y - row_y) > height * SAME_LINE:
            rows.append([])
            row_y = y
        rows[-1].append(b)
    chars, previous_y = [], None
    for line, row in enumerate(rows):
        row.sort(key=lambda b: b[1])
        y_line = statistics.mean((b[2] + b[4]) / 2 for b in row)
        gap = 0.0 if previous_y is None else min((y_line - previous_y) / height, 6) / 6
        previous_y = y_line
        for order, (b, x0, y0, x1, y1) in enumerate(row):
            text, widths = b["text"], [2 if ord(c) > 0x2E80 else 1 for c in b["text"]]
            total, at = sum(widths), 0
            for i, (c, w) in enumerate(zip(text, widths)):
                x = x0 + (x1 - x0) * (at + w / 2) / total
                at += w
                span = (right - left) or 1
                chars.append({
                    "c": c, "x": x, "y": (y0 + y1) / 2, "box": id(b), "line": line,
                    "feats": [(x - left) / span, ((y0 + y1) / 2 - top) / ((bottom - top) or 1), (x0 - left) / span, (x1 - left) / span,
                              min((y1 - y0) / height, 3) / 3, b["score"], float(i == 0), float(i == 0 and order == 0), gap, min(len(row), 6) / 6]})
    return chars


def label_chars(chars: list[dict], size: list[int], label_text: str) -> list[int]:
    """KORIE 라벨 상자를 글자에 붙인다. 묶음(4)과 줄 번호 칸(15)은 다른 칸을 덮어서 뺀다."""
    width, high = size
    labels = []
    for row in label_text.splitlines():
        v = row.split()
        if len(v) >= 5 and int(float(v[0])) not in (4, 15):
            x, y, w, h = (float(n) for n in v[1:5])
            labels.append((int(float(v[0])), (x - w / 2) * width, (y - h / 2) * high, (x + w / 2) * width, (y + h / 2) * high))
    owner = []
    for ch in chars:
        hits = [(abs(ch["y"] - (l[2] + l[4]) / 2), i) for i, l in enumerate(labels) if l[1] - 6 <= ch["x"] <= l[3] + 6 and l[2] - 4 <= ch["y"] <= l[4] + 4]
        owner.append(min(hits)[1] if hits else -1)
    # 라벨 상자 끝에 걸려 빠진 글자를 되살린다
    start = 0
    while start < len(chars):
        end = start
        while end < len(chars) and chars[end]["box"] == chars[start]["box"]:
            end += 1
        part = owner[start:end]
        found, missing = {o for o in part if o >= 0}, sum(o < 0 for o in part)
        if len(found) == 1 and missing <= max(3, len(part) * 0.34):
            part = [found.pop()] * len(part)
        elif found:
            for _ in range(2):
                part = [o if o >= 0 or chars[start + i]["c"].isspace() else next((part[j] for j in (i - 1, i + 1) if 0 <= j < len(part) and part[j] >= 0), -1) for i, o in enumerate(part)]
        owner[start:end] = part
        start = end
    tags, previous = [], None
    for o in owner:
        field = FIELDS.get(labels[o][0]) if o >= 0 else None
        tags.append(0 if field is None else TAG_ID[("I-" if o == previous else "B-") + field])
        previous = o if field else None
    _weak_discounts(chars, tags, owner, labels)
    return tags


def _weak_discounts(chars: list[dict], tags: list[int], owner: list[int], labels: list[tuple]) -> None:
    item_y = [l[2] for l in labels if l[0] == 0]
    if not item_y:
        return
    end_y = min((l[2] for l in labels if l[0] in (6, 7, 8)), default=float("inf"))
    for line in range(chars[-1]["line"] + 1):
        at = [i for i, ch in enumerate(chars) if ch["line"] == line]
        if any(owner[i] >= 0 and labels[owner[i]][0] in (0, 1, 2, 3) for i in at) or not min(item_y) < chars[at[0]]["y"] < end_y - 4:
            continue
        text = "".join(chars[i]["c"] for i in at)
        if not _DISCOUNT.search(text) or _NOT_DISCOUNT.search(text):
            continue
        amounts = list(re.finditer(r"\d{1,3}(?:[,.]\s?\d{3})+|(?<=[-–—])\s?\d{2,3}(?!\d)", text))
        if amounts:
            for k in range(*amounts[-1].span()):
                tags[at[k]] = TAG_ID["B-DISCOUNT" if k == amounts[-1].start() else "I-DISCOUNT"]


def spans(tags: list[int]) -> set[tuple[int, int, str]]:
    """태그 줄에서 (시작, 끝, 필드)를 뽑는다. 앞이 다른 필드인 I-는 새 덩어리의 시작으로 본다."""
    out, start, kind = set(), 0, None
    for i, tag in enumerate([*tags, 0]):
        name = TAGS[tag]
        if kind and (name[:2] != "I-" or name[2:] != kind):
            out.add((start, i, kind))
            kind = None
        if name != "O" and kind is None:
            start, kind = i, name[2:]
    return out


def load_split(boxes: Path, labels: Path | None) -> Iterator[tuple[str, list[dict], list[int] | None]]:
    for path in sorted(boxes.glob("*.json")):
        page = json.loads(path.read_text(encoding="utf-8"))
        chars = read_page(page)
        name = labels / f"{path.stem.replace('RK', 'IMG')}.txt" if labels else None
        yield path.stem, chars, label_chars(chars, page["size"], name.read_text()) if name and chars else None
