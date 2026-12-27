"""검수한 SNS 레시피 파일을 검사하고, 승인한 것만 넣는 SQL을 만든다. DB에는 연결하지 않는다 (#290)."""

import argparse
import csv
import json
import re
import sys
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zipfile import BadZipFile, ZipFile

from build_seed import DATA, ROOT, literal


UNITS_TS = ROOT / "web/src/lib/units.ts"
EXCLUDED_AI = DATA / "sns/excluded-ai.json"
FILES = ("sns-recipes.json", "sns-recipe-ingredients.json", "review-metadata.json")
MAX_FILE_BYTES = 10_000_000
MAX_QUANTITY = 1_000_000
VIDEO_HOSTS = {
    "YouTube": ("youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"),
    "Instagram": ("instagram.com", "www.instagram.com"),
}
RECIPE_COLUMNS = ("title", "description", "steps", "recipe_type", "cook_method", "servings",
                  "cook_time_min", "image_url", "source", "source_id")
ITEM_COLUMNS = ("ingredient_name", "raw_text", "quantity", "unit", "is_optional")


def text(value):
    return isinstance(value, str) and bool(value.strip()) and "\x00" not in value


def iso_date(value):
    try:
        return date.fromisoformat(value).isoformat() == value
    except (TypeError, ValueError):
        return False


def read_files(path):
    """폴더나 ZIP의 맨 위에서 검수 파일 세 개를 읽는다."""
    def parse(name, raw):
        if len(raw) > MAX_FILE_BYTES:
            raise ValueError(f"{name}: 파일이 너무 큽니다")
        try:
            return json.loads(raw)
        except ValueError as error:
            raise ValueError(f"{name}: JSON을 읽지 못했습니다 ({error})") from error

    if path.is_dir():
        missing = [name for name in FILES if not (path / name).is_file()]
        if missing:
            raise ValueError(f"검수 파일이 없습니다: {', '.join(missing)}")
        return [parse(name, (path / name).read_bytes()) for name in FILES]
    with ZipFile(path) as archive:
        for name in FILES:
            if archive.namelist().count(name) != 1:
                raise ValueError(f"ZIP 맨 위에 {name}이 한 개 있어야 합니다")
            if archive.getinfo(name).file_size > MAX_FILE_BYTES:
                raise ValueError(f"{name}: 파일이 너무 큽니다")
        return [parse(name, archive.read(name)) for name in FILES]


def join(recipes, groups, metadata):
    """세 파일을 source와 source_id를 합친 값으로 잇는다. 하나라도 어긋나면 멈춘다."""
    def index(filename, rows, fallback=None):
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ValueError(f"{filename}: 객체의 배열이어야 합니다")
        result = {}
        for row in rows:
            source, source_id = row.get("source", fallback), row.get("source_id")
            label = row.get("title") or row.get("video_title") or ""
            if not isinstance(source, str) or source not in VIDEO_HOSTS:
                raise ValueError(f"{filename}: source가 없거나 잘못됐습니다: {source!r} {source_id!r} {label}")
            if not text(source_id) or source_id != source_id.strip():
                raise ValueError(f"{filename}: source_id가 없거나 잘못돼 세 파일을 이을 수 없습니다: "
                                 f"{source} {source_id!r} {label}")
            if (source, source_id) in result:
                raise ValueError(f"{filename}: 같은 영상이 두 번 있습니다: {source} {source_id}")
            result[source, source_id] = row
        return result

    recipes = index(FILES[0], recipes)
    platforms = {source for source, _ in recipes}
    # 예전 검수 파일의 재료에는 source가 없다. 플랫폼이 하나일 때만 채워 준다.
    groups = index(FILES[1], groups, platforms.pop() if len(platforms) == 1 else None)
    metadata = index(FILES[2], metadata)
    if not recipes:
        raise ValueError(f"{FILES[0]}: 레시피가 없습니다")
    for filename, rows in ((FILES[1], groups), (FILES[2], metadata)):
        different = sorted(recipes.keys() ^ rows.keys())
        if different:
            raise ValueError(f"{FILES[0]}과 {filename}의 영상이 다릅니다: "
                             + ", ".join(" ".join(key) for key in different))
    for key, group in groups.items():
        items = group.get("ingredients")
        if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
            raise ValueError(f"{FILES[1]}: ingredients가 배열이 아닙니다: {' '.join(key)}")
    return [(recipe, groups[key]["ingredients"], metadata[key]) for key, recipe in recipes.items()]


def read_units(path=UNITS_TS):
    """단위 목록과 고정 환산을 web 코드에서 그대로 읽는다. 여기에 따로 베껴 두지 않는다."""
    source = path.read_text(encoding="utf-8")
    units = re.search(r"export const UNITS = \[(.*?)\] as const;", source, re.DOTALL)
    fixed = re.search(r"const FIXED_CONVERSIONS\b[^=]*= \{(.*?)\n\};", source, re.DOTALL)
    names = re.findall(r'"([^"]+)"', units[1]) if units else []
    bases = dict(re.findall(r'"?([^\s":]+)"?: \{ factor: [\d.]+, unit: "([^"]+)" \}', fixed[1])) if fixed else {}
    if not names or not bases or len(bases) != fixed[1].count("factor:") or not bases.keys() <= set(names):
        raise ValueError(f"{path}: 단위 목록을 읽지 못했습니다. units.ts의 모양이 바뀌었는지 확인하세요")
    return names, bases


def load_dictionary(data=DATA, units_path=UNITS_TS):
    def rows(filename):
        with (data / filename).open(encoding="utf-8-sig", newline="") as source:
            return list(csv.DictReader(source))

    units, fixed = read_units(units_path)
    return {
        "ingredients": {row["name"]: row for row in rows("ingredients.csv")},
        "aliases": {row["alias"]: row["ingredient_name"] for row in rows("aliases.csv")},
        "conversions": {(row["ingredient_name"], row["unit"]): row["base_unit"]
                        for row in rows("unit_conversions.csv") if float(row["amount"]) > 0},
        "titles": [row["title"] for row in json.loads((data / "all-recipes.json").read_bytes())],
        "units": units,
        "fixed": fixed,
    }


def load_excluded(path=EXCLUDED_AI):
    if not path.is_file():
        raise ValueError(f"AI 제작 영상 제외 목록이 없습니다: {path}")
    return {(row["source"], row["source_id"]) for row in json.loads(path.read_bytes())}


def base_unit(name, unit, dictionary):
    """units.ts의 convertToBase가 바꿔 주는 기준 단위. 바꿀 수 없으면 None."""
    if unit not in dictionary["units"]:
        return None
    if unit in ("g", "ml"):
        return unit
    if unit in dictionary["fixed"]:
        return dictionary["fixed"][unit]
    return dictionary["conversions"].get((name, unit), "개" if unit == "개" else None)


def normalize(title):
    return "".join(str(title).split()).casefold()


def video_url_matches(source, source_id, url):
    if not text(url) or url != url.strip():
        return False
    try:
        parts = urlparse(url)
    except ValueError:
        return False
    ids = parse_qs(parts.query).get("v") or parts.path.split("/")
    return url.startswith("https://") and parts.netloc in VIDEO_HOSTS[source] and source_id in ids


def check_recipe(recipe, repeated_titles):
    issues = []
    if not text(recipe.get("title")):
        issues.append("제목 없음")
    elif normalize(recipe["title"]) in repeated_titles:
        issues.append("같은 제목의 레시피가 이미 있음")
    steps = recipe.get("steps")
    if not isinstance(steps, list) or not steps or not all(map(text, steps)):
        issues.append("조리 단계가 없거나 형식이 잘못됨")
    for column in ("servings", "cook_time_min"):
        value = recipe.get(column)
        if value is not None and (type(value) is not int or value <= 0):
            issues.append(f"{column}은 1 이상의 정수나 null이어야 함")
    for column in ("description", "recipe_type", "cook_method", "image_url"):
        if recipe.get(column) is not None and not text(recipe[column]):
            issues.append(f"{column}은 글자나 null이어야 함")
    return issues


def check_metadata(meta):
    issues = []
    if meta.get("ai_disclosed") is not False:
        issues.append("AI 제작 표시를 아직 확인하지 않음")
    if meta.get("review_status") != "approved":
        issues.append(f"검수 상태가 approved가 아님 ({meta.get('review_status')})")
    if meta.get("is_active") is not True:
        issues.append("is_active가 true가 아님")
    review = meta.get("inventory_review")
    if review != []:
        issues.append("확인할 것이 남음 ("
                      + (", ".join(map(str, review)) if isinstance(review, list) else repr(review)) + ")")
    if not video_url_matches(meta["source"], meta["source_id"], meta.get("video_url")):
        issues.append("video_url이 이 영상의 https 주소가 아님")
    for column in ("video_title", "channel_name"):
        if not text(meta.get(column)):
            issues.append(f"{column} 없음")
    if not iso_date(meta.get("reviewed_at")):
        issues.append("reviewed_at은 YYYY-MM-DD 날짜여야 함")
    if meta.get("published_at") is not None and not iso_date(meta["published_at"]):
        issues.append("published_at은 YYYY-MM-DD 날짜나 null이어야 함")
    return issues


def check_items(items, dictionary):
    """재료를 사전 이름으로 바꾸고 형식을 검사한다.

    차감할 재료의 분량을 냉장고 단위와 비교할 수 없어도 막지 않고 참고로만 알린다.
    식약처 레시피처럼 앱이 있는지만 보고, 요리 완료 때는 다 썼는지만 묻는다.
    """
    issues, notes, mapped = [], [], []
    ingredients = dictionary["ingredients"]
    for item in items:
        original = item.get("ingredient_name")
        if not text(original):
            issues.append(f"재료 이름 없음 ({item.get('raw_text')})")
            continue
        name = original if original in ingredients else dictionary["aliases"].get(original, original)
        if name not in ingredients:
            issues.append(f"{name}: 재료 사전에 없음")
            continue
        quantity, unit = item.get("quantity"), item.get("unit")
        if type(item.get("is_optional")) is not bool or not text(item.get("raw_text")):
            issues.append(f"{name}: raw_text나 is_optional 형식이 잘못됨")
            continue
        if (quantity is None) != (unit is None) or quantity is not None and (
                type(quantity) not in (int, float) or not 0 < quantity <= MAX_QUANTITY or not text(unit)):
            issues.append(f"{name}: 수량이나 단위 형식이 잘못됨")
            continue
        # recipe_name은 검수 파일에 적힌 원래 이름이다. build_seed.py가 식약처 레시피에 넣는 값과 같은 뜻이다.
        mapped.append({**{column: item.get(column) for column in ITEM_COLUMNS},
                       "ingredient_name": name, "recipe_name": original})
        # recipe-detail-data.ts처럼 선택 재료, 양념·소스, 물은 차감하지 않아서 단위를 보지 않는다.
        info = ingredients[name]
        if item["is_optional"] or info["category"] == "sauce" or info["is_always_available"] == "true":
            continue
        if quantity is None:
            notes.append(f"참고: 있는지만 봄 ({name}: 분량이 없음)")
            continue
        needed = base_unit(name, unit, dictionary)
        if needed is None or needed != base_unit(name, info["default_unit"], dictionary):
            notes.append(f"참고: 있는지만 봄 ({name}: 레시피 단위 {unit}, 사전 단위 {info['default_unit']}를 비교할 수 없음)")
    if not any(item.get("is_optional") is False for item in items):
        issues.append("필수 재료 없음")
    return mapped, issues, notes


def audit(batch, dictionary, excluded):
    """레시피마다 (레시피, 사전에 연결한 재료, 영상 정보, 판정, 이유와 참고)를 돌려준다. 참고는 판정에 영향이 없다."""
    def is_ai(meta):
        return (meta["source"], meta["source_id"]) in excluded or meta.get("ai_disclosed") is True

    titles = Counter(map(normalize, dictionary["titles"]))
    titles.update(normalize(recipe.get("title")) for recipe, _, meta in batch if not is_ai(meta))
    repeated = {title for title, count in titles.items() if count > 1}
    results = []
    for recipe, items, meta in batch:
        mapped, issues, notes = check_items(items, dictionary)
        if is_ai(meta):
            results.append((recipe, mapped, meta, "제외", ["AI 제작 표시가 있음"]))
            continue
        issues = check_metadata(meta) + check_recipe(recipe, repeated) + issues
        results.append((recipe, mapped, meta, "보류" if issues else "승인", issues + notes))
    return results


def sql_for(results):
    """승인한 새 영상만 넣는다. 이미 있는 영상의 레시피, 재료, 영상 정보는 건드리지 않는다."""
    approved = [row for row in results if row[3] == "승인"]
    if not approved:
        raise ValueError("승인된 레시피가 없어 SQL을 만들지 않았습니다")
    commands = ["""-- Generated by scripts/sns_import.py. 검수 파일을 고친 뒤 다시 만든다.
begin;
set local standard_conforming_strings = on;
create function pg_temp.sns_ingredient_id(wanted text) returns bigint
language plpgsql as $fn$
declare found_id bigint;
begin
  -- 사용자가 추가한 같은 이름의 재료(owner_id가 있는 행)는 보지 않는다.
  select id into found_id from public.ingredients where name = wanted and owner_id is null;
  if found_id is null then
    raise exception '재료 사전에 없는 이름: %', wanted;
  end if;
  return found_id;
end;
$fn$;"""]
    for recipe, items, meta, _, _ in approved:
        values = [literal(json.dumps(recipe["steps"], ensure_ascii=False)) + "::jsonb" if column == "steps"
                  else literal(recipe.get(column)) for column in RECIPE_COLUMNS]
        # is_video_active: 승인은 영상을 열어 끝까지 본 뒤에만 하므로 true로 넣는다. 검수 파일의 is_active를 옮긴 값이 아니다.
        # is_trending은 #291 기준으로 따로 켠다.
        commands.append(f"""with added as (
  insert into public.recipes ({', '.join(RECIPE_COLUMNS)})
  values ({', '.join(values)})
  on conflict (source, source_id) do nothing
  returning id
), added_ingredients as (
  insert into public.recipe_ingredients (recipe_id, ingredient_id, raw_text, quantity, unit, is_optional, recipe_name)
  select added.id, pg_temp.sns_ingredient_id(x.ingredient_name), x.raw_text, x.quantity, x.unit, x.is_optional, x.recipe_name
  from added cross join jsonb_to_recordset({literal(json.dumps(items, ensure_ascii=False))}::jsonb)
    as x(ingredient_name text, raw_text text, quantity numeric, unit text, is_optional boolean, recipe_name text)
)
insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name,
  published_at, reviewed_at, is_trending, is_video_active, is_recommendable)
select added.id, {literal(meta['video_url'])}, {literal(meta['video_title'])}, {literal(meta['channel_name'])},
  {literal(meta.get('published_at'))}::date, {literal(meta['reviewed_at'])}::date, false, true, true
from added;""")
    return "\n\n".join(commands + ["drop function pg_temp.sns_ingredient_id(text);", "commit;"]) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("review", type=Path, help=f"{', '.join(FILES)}이 든 폴더나 ZIP")
    parser.add_argument("--sql", type=Path, help="승인한 레시피를 넣는 SQL을 새 파일로 쓴다. 있는 파일은 덮어쓰지 않는다")
    parser.add_argument("--excluded", type=Path, default=EXCLUDED_AI,
                        help="AI 제작 영상 제외 목록 (기본: supabase/seed-data/sns/excluded-ai.json)")
    args = parser.parse_args(argv)
    # Windows 콘솔이 못 쓰는 글자가 영상 제목에 있어도 멈추지 않게 한다.
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="replace")
    try:
        results = audit(join(*read_files(args.review)), load_dictionary(), load_excluded(args.excluded))
        for recipe, items, meta, verdict, issues in results:
            print(f"[{verdict}] {meta['source']} {meta['source_id']} {recipe.get('title')} (재료 {len(items)}개 연결)")
            for issue in issues:
                print(f"  - {issue}")
        counts = Counter(row[3] for row in results)
        print(f"승인 {counts['승인']}건, 보류 {counts['보류']}건, 제외 {counts['제외']}건, 합계 {len(results)}건")
        if args.sql:
            sql = sql_for(results).encode("utf-8")
            args.sql.parent.mkdir(parents=True, exist_ok=True)
            with args.sql.open("xb") as output:
                output.write(sql)
            print(f"SQL 파일을 만들었습니다: {args.sql}")
    except FileExistsError:
        sys.exit(f"멈춤: 이미 있는 파일입니다: {args.sql}")
    except (ValueError, OSError, BadZipFile) as error:
        sys.exit(f"멈춤: {error}")


if __name__ == "__main__":
    main()
