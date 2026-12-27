"""SNS 레시피 검사와 SQL 만들기를 지어낸 데이터로 시험한다. DB에는 연결하지 않는다."""

import contextlib
import io
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import apply_seed
import sns_import
from sns_import import audit, base_unit, join, load_dictionary, main, read_files, read_units, sql_for


DICTIONARY = {
    "ingredients": {
        "두부": {"default_unit": "g", "category": "tofu_bean", "is_always_available": "false"},
        "마늘": {"default_unit": "g", "category": "vegetable", "is_always_available": "false"},
        "달걀": {"default_unit": "개", "category": "egg_dairy", "is_always_available": "false"},
        "간장": {"default_unit": "ml", "category": "sauce", "is_always_available": "false"},
        "물": {"default_unit": "ml", "category": "beverage", "is_always_available": "true"},
    },
    "aliases": {"계란": "달걀"},
    "conversions": {("두부", "모"): "g", ("마늘", "쪽"): "g"},
    "titles": ["원래 있던 레시피"],
    "units": ["개", "g", "ml", "kg", "L", "큰술", "모", "쪽"],
    "fixed": {"kg": "g", "L": "ml", "큰술": "ml"},
}


def item(**change):
    return {"ingredient_name": "두부", "raw_text": "두부 반 모", "quantity": 0.5, "unit": "모",
            "is_optional": False, **change}


def entry(source="YouTube", source_id="test", items=None, recipe=None, meta=None):
    urls = {"YouTube": f"https://www.youtube.com/watch?v={source_id}",
            "Instagram": f"https://www.instagram.com/reel/{source_id}/"}
    return (
        {"source": source, "source_id": source_id, "title": f"{source} {source_id} 두부", "description": None,
         "steps": ["자른다"], "recipe_type": "후식", "cook_method": "기타", "servings": None,
         "cook_time_min": None, "image_url": None, **(recipe or {})},
        [item()] if items is None else items,
        {"source": source, "source_id": source_id, "video_url": urls.get(source), "video_title": "두부 영상",
         "channel_name": "두부 채널", "published_at": "2026-12-01", "reviewed_at": "2026-12-26",
         "review_status": "approved", "is_active": True, "ai_disclosed": False, "inventory_review": [],
         **(meta or {})},
    )


def files(*entries):
    """join이 받는 세 파일 내용으로 바꾼다."""
    return ([recipe for recipe, _, _ in entries],
            [{"source": meta["source"], "source_id": meta["source_id"], "ingredients": items}
             for _, items, meta in entries],
            [meta for _, _, meta in entries])


def verdict(*entries, excluded=()):
    return [(row[3], row[4]) for row in audit(list(entries), DICTIONARY, set(excluded))]


class JudgeTest(unittest.TestCase):
    def assert_held(self, reason, **change):
        [(result, issues)] = verdict(entry(**change))
        self.assertEqual(result, "보류", change)
        self.assertTrue(any(reason in issue for issue in issues), f"{reason!r} not in {issues}")

    def test_approved(self):
        self.assertEqual(verdict(entry()), [("승인", [])])

    def test_every_approval_condition_is_required(self):
        self.assert_held("pending_full_video_review", meta={"review_status": "pending_full_video_review"})
        self.assert_held("is_active", meta={"is_active": False})
        self.assert_held("is_active", meta={"is_active": "true"})
        self.assert_held("빠진 재료 확인", meta={"inventory_review": ["빠진 재료 확인"]})
        self.assert_held("확인할 것이 남음", meta={"inventory_review": None})

    def test_five_pending_candidates_load_nothing(self):
        pending = {"review_status": "pending_full_video_review", "is_active": False}
        batch = [entry(source_id=f"video{n}", meta=pending) for n in range(4)]
        batch.append(entry(source="Instagram", source_id="reel", meta=pending))
        results = audit(join(*files(*batch)), DICTIONARY, set())
        self.assertEqual([row[3] for row in results], ["보류"] * 5)
        with self.assertRaisesRegex(ValueError, "승인된 레시피가 없어"):
            sql_for(results)

    def test_ai_video_is_excluded_even_if_approved(self):
        self.assertEqual(verdict(entry(meta={"ai_disclosed": True}))[0][0], "제외")
        self.assertEqual(verdict(entry(), excluded=[("YouTube", "test")])[0][0], "제외")
        self.assertEqual(verdict(entry(), excluded=[("Instagram", "test")])[0][0], "승인")

    def test_unchecked_ai_disclosure_is_held(self):
        for value in (None, "false", 0):
            self.assert_held("AI 제작 표시", meta={"ai_disclosed": value})

    def test_unknown_ingredient_is_held_even_if_optional(self):
        self.assert_held("없는재료: 재료 사전에 없음", items=[item(ingredient_name="없는재료")])
        self.assert_held("없는재료: 재료 사전에 없음",
                         items=[item(), item(ingredient_name="없는재료", is_optional=True)])

    def test_alias_becomes_standard_name(self):
        [(_, mapped, _, result, _)] = audit(
            [entry(items=[item(ingredient_name="계란", raw_text="계란 1개", quantity=1, unit="개")])], DICTIONARY, set())
        self.assertEqual((result, mapped[0]["ingredient_name"], mapped[0]["raw_text"]), ("승인", "달걀", "계란 1개"))
        self.assertEqual(mapped[0]["recipe_name"], "계란")  # 원래 이름도 남긴다

    def test_incomparable_amount_is_approved_with_note(self):
        for change, reason in (({"ingredient_name": "마늘", "quantity": 1, "unit": "큰술"}, "비교할 수 없음"),
                               ({"quantity": 1, "unit": "스푼"}, "비교할 수 없음"),
                               ({"quantity": 1, "unit": "쪽"}, "비교할 수 없음"),
                               ({"quantity": None, "unit": None}, "분량이 없음")):
            [(_, mapped, _, result, notes)] = audit([entry(items=[item(**change)])], DICTIONARY, set())
            self.assertEqual((result, len(notes)), ("승인", 1), change)
            self.assertTrue(notes[0].startswith("참고: ") and reason in notes[0], notes)
            # 분량은 바꾸지 않고 적힌 그대로 넣는다.
            self.assertEqual((mapped[0]["quantity"], mapped[0]["unit"]), (change["quantity"], change["unit"]))
        for quantity, unit in ((150, "g"), (0.15, "kg"), (1, "모")):
            self.assertEqual(verdict(entry(items=[item(quantity=quantity, unit=unit)])), [("승인", [])])

    def test_note_does_not_hide_other_problems(self):
        spoon = item(quantity=1, unit="스푼")
        self.assert_held("is_active", items=[spoon], meta={"is_active": False})
        self.assert_held("없는재료: 재료 사전에 없음", items=[spoon, item(ingredient_name="없는재료")])
        self.assertEqual(verdict(entry(items=[spoon], meta={"ai_disclosed": True})), [("제외", ["AI 제작 표시가 있음"])])

    def test_units_are_ignored_when_not_deducted(self):
        for extra in (item(is_optional=True, quantity=1, unit="스푼"),
                      item(ingredient_name="간장", quantity=2, unit="스푼"),
                      item(ingredient_name="간장", quantity=None, unit=None),
                      item(ingredient_name="물", quantity=None, unit=None)):
            self.assertEqual(verdict(entry(items=[item(), extra])), [("승인", [])], extra)

    def test_bad_items(self):
        for change in ({"quantity": -1}, {"quantity": 0}, {"quantity": True}, {"quantity": "1"},
                       {"quantity": float("nan")}, {"quantity": float("inf")}, {"quantity": 10 ** 400}, {"unit": None}, {"quantity": None}):
            self.assert_held("수량이나 단위 형식", items=[item(**change)])
        self.assert_held("raw_text나 is_optional", items=[item(raw_text=" ")])
        self.assert_held("raw_text나 is_optional", items=[item(is_optional=None)])
        self.assert_held("재료 이름 없음", items=[item(ingredient_name=None)])
        self.assert_held("필수 재료 없음", items=[item(is_optional=True)])
        self.assert_held("필수 재료 없음", items=[])

    def test_bad_recipe(self):
        self.assert_held("같은 제목", recipe={"title": "원래있던 레시피"})
        self.assert_held("제목 없음", recipe={"title": None})
        self.assert_held("조리 단계", recipe={"steps": []})
        self.assert_held("조리 단계", recipe={"steps": ["자른다", " "]})
        self.assert_held("servings", recipe={"servings": 0})
        self.assert_held("cook_time_min", recipe={"cook_time_min": 1.5})
        self.assert_held("description", recipe={"description": ["설명"]})

    def test_same_title_in_one_batch(self):
        same = {"title": "두부칩"}
        first, second = entry(recipe=same), entry(source_id="other", recipe=same)
        self.assertEqual([result for result, _ in verdict(first, second)], ["보류", "보류"])
        # 넣지 않을 AI 영상의 제목은 겹치는 것으로 치지 않는다.
        self.assertEqual([result for result, _ in verdict(first, second, excluded=[("YouTube", "other")])],
                         ["승인", "제외"])

    def test_bad_video_information(self):
        for url in (None, "http://www.youtube.com/watch?v=test", "https://www.youtube.com/watch?v=test2",
                    "https://example.com/watch?v=test", "https://www.instagram.com/reel/test/",
                    "https://www.youtube.com/watch?v=test\n", "https://www.youtube.com/test?v=other"):
            self.assert_held("video_url", meta={"video_url": url})
        for url in ("https://youtu.be/test", "https://www.youtube.com/shorts/test?feature=share"):
            self.assertEqual(verdict(entry(meta={"video_url": url}))[0][0], "승인")
        self.assert_held("video_title", meta={"video_title": None})
        self.assert_held("channel_name", meta={"channel_name": ""})
        for value in (None, "2026-12", "20261226", "2026-02-30"):
            self.assert_held("reviewed_at", meta={"reviewed_at": value})
        self.assert_held("published_at", meta={"published_at": "어제"})
        self.assertEqual(verdict(entry(meta={"published_at": None}))[0][0], "승인")


class JoinTest(unittest.TestCase):
    def test_same_id_on_two_platforms_stays_separate(self):
        recipes, groups, metadata = files(entry(), entry(source="Instagram", items=[item(quantity=2)]))
        joined = join(recipes, groups[::-1], metadata[::-1])
        self.assertEqual([(recipe["source"], items[0]["quantity"], meta["source"]) for recipe, items, meta in joined],
                         [("YouTube", 0.5, "YouTube"), ("Instagram", 2, "Instagram")])

    def test_duplicate_key(self):
        for position in range(3):
            data = files(entry())
            data[position].append(data[position][0])
            with self.assertRaisesRegex(ValueError, "두 번"):
                join(*data)

    def test_ids_must_match(self):
        for position in range(3):
            data = files(entry(), entry(source_id="other"))
            data[position].pop()
            with self.assertRaisesRegex(ValueError, "영상이 다릅니다: YouTube other"):
                join(*data)

    def test_missing_source_is_filled_only_for_one_platform(self):
        recipes, groups, metadata = files(entry(), entry(source_id="other"))
        for group in groups:
            del group["source"]
        self.assertEqual(len(join(recipes, groups, metadata)), 2)
        recipes, groups, metadata = files(entry(), entry(source="Instagram", source_id="reel"))
        del groups[1]["source"]
        with self.assertRaisesRegex(ValueError, "source가 없거나"):
            join(recipes, groups, metadata)

    def test_bad_key_stops_with_reason(self):
        for source_id in (None, "", " test", 7):
            with self.assertRaisesRegex(ValueError, "source_id가 없거나"):
                join(*files(entry(source_id=source_id)))
        for source in ("식품안전나라", ["YouTube"]):
            recipes, groups, metadata = files(entry())
            recipes[0]["source"] = source
            with self.assertRaisesRegex(ValueError, "source가 없거나"):
                join(recipes, groups, metadata)
        with self.assertRaisesRegex(ValueError, "레시피가 없습니다"):
            join([], [], [])


class SqlTest(unittest.TestCase):
    def test_only_approved_recipe_is_written(self):
        sql = sql_for(audit([entry(), entry(source_id="held", meta={"is_active": False}),
                             entry(source_id="ai", meta={"ai_disclosed": True})], DICTIONARY, set()))
        self.assertEqual(sql.count("insert into public.recipes "), 1)
        self.assertEqual(sql.count("insert into public.recipe_ingredients "), 1)
        self.assertEqual(sql.count("insert into public.recipe_social_metadata "), 1)
        self.assertNotIn("YouTube held", sql)
        self.assertNotIn("YouTube ai", sql)
        self.assertEqual((sql.count("\nbegin;"), sql.count("\ncommit;")), (1, 1))
        self.assertTrue(sql.endswith("commit;\n"))
        self.assertIn("on conflict (source, source_id) do nothing", sql)
        # 인기 표시는 끄고, 영상 링크와 추천은 켠다.
        self.assertIn("'2026-12-01'::date, '2026-12-26'::date, false, true, true", sql)
        # 사용자가 추가한 같은 이름의 재료에 잇지 않는다 (#303).
        self.assertIn("where name = wanted and owner_id is null;", sql)

    def test_text_is_escaped(self):
        sql = sql_for(audit([entry(recipe={"title": "엄마's 두부", "steps": ["'); drop table recipes; --"]},
                                   items=[item(raw_text="두부 '반' 모")], meta={"video_title": "it's"})],
                            DICTIONARY, set()))
        self.assertIn("'엄마''s 두부'", sql)
        self.assertIn("""'["''); drop table recipes; --"]'::jsonb""", sql)
        self.assertIn("두부 ''반'' 모", sql)
        self.assertIn("'it''s'", sql)


class CommandTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.sql = self.folder / "out/sns.sql"
        self.excluded = self.folder / "excluded-ai.json"
        self.excluded.write_text("[]", encoding="utf-8")

    def write(self, *entries):
        for name, content in zip(sns_import.FILES, files(*entries)):
            (self.folder / name).write_text(json.dumps(content), encoding="utf-8")

    def run_main(self, *arguments):
        output = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        with contextlib.redirect_stdout(output):
            main([str(self.folder), "--excluded", str(self.excluded), *map(str, arguments)])
        output.flush()
        return output.buffer.getvalue().decode("utf-8")

    def test_default_run_only_prints(self):
        self.write(entry(recipe={"title": "지어낸 두부 요리"}), entry(source_id="held", meta={"is_active": False}),
                   entry(source_id="ai", meta={"ai_disclosed": True}))
        before = sorted(self.folder.rglob("*"))
        output = self.run_main()
        self.assertIn("승인 1건, 보류 1건, 제외 1건, 합계 3건", output)
        self.assertIn("[보류] YouTube held", output)
        self.assertIn("is_active가 true가 아님", output)
        self.assertEqual(sorted(self.folder.rglob("*")), before)

    def test_sql_option_writes_new_file_once(self):
        self.write(entry(recipe={"title": "지어낸 두부 요리"}))
        self.run_main("--sql", self.sql)
        written = self.sql.read_bytes()
        self.assertIn("지어낸 두부 요리", written.decode("utf-8"))
        self.assertNotIn(b"\r\n", written)
        with self.assertRaisesRegex(SystemExit, "이미 있는 파일"):
            self.run_main("--sql", self.sql)
        self.assertEqual(self.sql.read_bytes(), written)

    def test_nothing_is_written_without_approval_or_on_error(self):
        self.write(entry(meta={"is_active": False}))
        with self.assertRaisesRegex(SystemExit, "승인된 레시피가 없어"):
            self.run_main("--sql", self.sql)
        self.write(entry(source_id=None))
        with self.assertRaisesRegex(SystemExit, "source_id가 없거나"):
            self.run_main("--sql", self.sql)
        self.write(entry(recipe={"title": "깨진 글자 \ud800"}))
        with self.assertRaisesRegex(SystemExit, "멈춤"):
            self.run_main("--sql", self.sql)
        self.excluded.unlink()
        self.write(entry())
        with self.assertRaisesRegex(SystemExit, "제외 목록이 없습니다"):
            self.run_main("--sql", self.sql)
        self.assertFalse(self.sql.exists())

    def test_zip_input(self):
        self.write(entry())
        path = self.folder / "review.zip"
        with ZipFile(path, "w") as archive:
            for name in sns_import.FILES:
                archive.write(self.folder / name, name)
        self.assertEqual(read_files(path), read_files(self.folder))
        with ZipFile(path, "w") as archive:
            archive.write(self.folder / sns_import.FILES[0], sns_import.FILES[0])
        with self.assertRaisesRegex(ValueError, "한 개 있어야"):
            read_files(path)


class UnitsTest(unittest.TestCase):
    def test_changed_units_file_stops(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "units.ts"
            path.write_text("export const UNITS = {};", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "단위 목록을 읽지 못했습니다"):
                read_units(path)

    def test_same_result_as_web_convert_to_base(self):
        """실제 사전의 모든 재료와 단위에서 units.ts의 convertToBase와 답이 같아야 한다."""
        node = shutil.which("node")
        supported = node and subprocess.run([node, "-p", "Boolean(process.features.typescript)"],
                                            capture_output=True, text=True).stdout.strip() == "true"
        if not supported:
            self.skipTest("TypeScript를 바로 실행하는 Node.js가 필요하다")
        dictionary = load_dictionary()
        names = list(dictionary["ingredients"])
        units = dictionary["units"] + ["스푼"]
        rows = [{"ingredient_id": names.index(name), "unit": unit, "amount": 1, "base_unit": base}
                for (name, unit), base in dictionary["conversions"].items()]
        script = """
import { readFileSync } from "node:fs";
const { url, count, units, rows } = JSON.parse(readFileSync(0, "utf8"));
const { convertToBase } = await import(url);
const result = [];
for (let id = 0; id < count; id += 1) for (const unit of units) {
  const base = convertToBase({ ingredientId: id, quantity: 1, unit }, rows);
  result.push(base.status === "converted" ? base.unit : null);
}
console.log(JSON.stringify(result));
"""
        result = subprocess.run(
            [node, "--input-type=module", "-e", script], capture_output=True, encoding="utf-8",
            input=json.dumps({"url": sns_import.UNITS_TS.as_uri(), "count": len(names), "units": units, "rows": rows}))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([base_unit(name, unit, dictionary) for name in names for unit in units],
                         json.loads(result.stdout))


class SeedCountTest(unittest.TestCase):
    def test_apply_seed_counts_only_food_safety_and_team_recipes(self):
        sources = {row["source"] for row in
                   json.loads((apply_seed.DATA / "all-recipes.json").read_text(encoding="utf-8"))}
        team_sources = {row["source"] for row in
                        json.loads((apply_seed.DATA / "team-recipes.json").read_text(encoding="utf-8"))}
        self.assertEqual(sources, {"식품안전나라"})
        self.assertEqual(team_sources, {"team"})
        self.assertEqual(apply_seed.COUNTS_SQL.count("source in ('식품안전나라', 'team')"), 2)
        self.assertNotIn("sns", apply_seed.COUNTS_SQL.lower())


if __name__ == "__main__":
    unittest.main()
