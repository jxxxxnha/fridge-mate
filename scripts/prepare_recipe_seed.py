"""Build the DATA-2 review file from the downloaded Food Safety Korea recipes."""

import glob
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts/output/recipes"
DEST = ROOT / "supabase/seed-data"
IDS = [807, 813, 1088, 1090, 2952, 2957, 2958, 2975, 2960, 3009,
       3090, 3094, 3182, 3227, 3007, 2962, 137, 644, 663, 673,
       674, 579, 127, 646, 715, 720, 721, 722, 2964, 3062,
       2967, 2973, 3065, 2978, 3067, 2986, 2987, 3181, 974, 2992,
       993, 743, 768, 1039, 1047, 1060, 1065, 787, 1073, 624]

ALIASES = {
    "계란": "달걀", "쇠고기": "소고기", "쇠고기안심": "소고기",
    "돼지고기살코기": "돼지고기", "소고기우둔살": "소고기",
    "저염간장": "간장", "진간장": "간장", "국간장": "간장",
    "천일염": "소금",
    "건미역": "미역", "미역마른것": "미역", "건다시마": "다시마",
    "다시멸치": "멸치", "국멸치": "멸치", "파": "대파",
    "다진 마늘": "마늘", "다진마늘": "마늘", "마늘다진것": "마늘",
    "통마늘": "마늘", "다진 파": "대파", "다진 생강": "생강",
    "거피들깨가루": "들깨가루", "깐들깨가루": "들깨가루",
    "올리브유": "올리브오일", "대두유": "식용유", "현미유": "식용유",
    "식물성기름": "식용유",
    "캔참치": "참치", "참깨": "깨", "통깨": "깨",
    "후추": "후춧가루", "청피망": "피망", "적파프리카": "파프리카",
    "황파프리카": "파프리카", "홍고추": "고추", "청고추": "고추",
    "풋고추": "고추", "말린 청양고추": "청양고추",
    "바지락살": "바지락", "찬밥": "밥", "쌀밥": "밥",
    "배추김치": "김치", "묵은지": "김치", "미소된장": "된장",
    "물전분": "전분", "참취": "취나물",
    "삶은 달걀": "달걀", "다진 쇠고기 등심": "소고기",
    "레몬주스": "레몬즙",
    "와사비": "고추냉이", "가츠오부시": "가다랑어포",
    "메밀면": "메밀국수", "스파게티": "스파게티면",
    "조랭이 떡": "조랭이떡", "저염버터": "버터",
}


def split_parts(value):
    parts, start, depth = [], 0, 0
    for index, char in enumerate(value):
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        elif char == "," and depth == 0:
            parts.append(value[start:index].strip())
            start = index + 1
    parts.append(value[start:].strip())
    assert depth == 0
    return parts


def quantity(value):
    fractions = {"½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125}
    for symbol, number in fractions.items():
        if value.endswith(symbol) and value != symbol:
            return float(value[:-1]) + number
    for symbol, number in fractions.items():
        value = value.replace(symbol, str(number))
    if "/" in value:
        left, right = value.split("/", 1)
        return float(left) / float(right)
    return float(value)


def parse_part(raw):
    raw = raw.strip()
    # Prefer the first amount; amounts in later parentheses are alternate measures.
    match = re.match(r"^(.*?)\s*\(?\s*(\d+[½¼¾⅓⅔⅛]|\d+/\d+|\d+(?:\.\d+)?|[½¼¾⅓⅔⅛])\s*(kg|g|ml|L|개|장|마리|쪽|대|모|큰술|작은술|컵|Ts|ts|알)\b", raw)
    if match:
        name = match.group(1).strip()
        amount = quantity(match.group(2))
        unit = match.group(3)
        if unit == "kg":
            amount, unit = amount * 1000, "g"
        elif unit == "L":
            amount, unit = amount * 1000, "ml"
        elif unit == "Ts":
            unit = "큰술"
        elif unit == "ts":
            unit = "작은술"
    else:
        name = re.sub(r"\s*(?:약간|적당량)$", "", raw).strip()
        amount, unit = None, None
    name = re.sub(r"\([^)]*\)?", "", name).strip()
    if raw.startswith("게살(크래미)"):
        name = "게맛살"
    name = ALIASES.get(name, name)
    if re.search(r"\d", name):
        raise ValueError(f"재료 이름에 숫자가 남았습니다: {raw!r} -> {name!r}")
    return {"raw_text": raw, "ingredient_name": name,
            "quantity": amount, "unit": unit, "is_optional": bool(re.search(r"선택|기호에 따라", raw))}


def merge_repeated_ingredients(parts):
    merged = []
    by_name = {}
    for part in parts:
        name = part["ingredient_name"]
        if name not in by_name:
            by_name[name] = part
            merged.append(part)
            continue
        existing = by_name[name]
        if existing["unit"] != part["unit"] or existing["quantity"] is None or part["quantity"] is None or existing["is_optional"] != part["is_optional"]:
            raise ValueError(f"같은 재료를 합칠 수 없습니다: {existing!r}, {part!r}")
        existing["raw_text"] += ", " + part["raw_text"]
        # Round to avoid float artifacts such as 0.1 + 0.2 == 0.30000000000000004.
        existing["quantity"] = round(existing["quantity"] + part["quantity"], 3)
    return merged


def main():
    rows = [row for path in glob.glob(str(SOURCE / "*.json"))
            for row in json.loads(Path(path).read_text(encoding="utf-8"))["COOKRCP01"]["row"]]
    by_id = {int(row["RCP_SEQ"]): row for row in rows}
    assert len(IDS) == len(set(IDS)) == 50 and set(IDS) <= by_id.keys()
    recipes = []
    for source_id in IDS:
        row = by_id[source_id]
        steps = [re.sub(r"\s*\n\s*", " ", re.sub(r"^\d+\.\s*", "", row[f"MANUAL{i:02d}"].strip()))
                 for i in range(1, 21) if row.get(f"MANUAL{i:02d}", "").strip()]
        recipe = {
            "title": row["RCP_NM"], "description": None, "steps": steps,
            "recipe_type": row["RCP_PAT2"] or None,
            "cook_method": row["RCP_WAY2"] or None,
            "servings": None, "cook_time_min": None,
            "image_url": row["ATT_FILE_NO_MAIN"].replace("http://", "https://", 1) or None,
            "source": "식품안전나라", "source_id": str(source_id),
            "ingredients": merge_repeated_ingredients(
                [parse_part(part) for part in split_parts(row["RCP_PARTS_DTLS"])]),
        }
        recipes.append(recipe)
    DEST.mkdir(parents=True, exist_ok=True)
    (DEST / "recipes.json").write_text(json.dumps(recipes, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    names = sorted({part["ingredient_name"] for recipe in recipes for part in recipe["ingredients"]})
    (DEST / "recipe-ingredient-names.json").write_text(json.dumps(names, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
