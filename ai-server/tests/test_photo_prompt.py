"""식재료 사진 프롬프트와 답 정리(#124, #129) 시험. VLM은 부르지 않는다. 예시는 모두 지어낸 값이다.

실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import json
import unittest

from app.photo_prompt import ANSWER_SCHEMA, build_prompt, parse_answer
from app.receipt_prompt import AnswerError

UNITS = {"양파": "개", "두유": "ml", "딸기": "g"}


def item(**changes):
    base = {
        "raw_name": "고소한 두유 950ml", "is_food": True, "name": "두유", "quantity": 1, "unit": "팩",
        "package_amount": 950, "amount_unit": "ml", "date_text": "2099.03.05까지", "date_kind": "expiry",
        "expires_at": "2099-03-05", "needs_review": False,
    }
    return {**base, **changes}


def parse(*items):
    return parse_answer(json.dumps({"items": list(items)}, ensure_ascii=False), UNITS)


class PhotoPromptTest(unittest.TestCase):
    def test_prompt_is_filled(self):
        prompt = build_prompt(["양파", "두유"])
        self.assertIn("양파, 두유", prompt)
        self.assertNotIn("{{", prompt)

    def test_item_fields_all_required(self):
        schema = ANSWER_SCHEMA["properties"]["items"]["items"]
        self.assertEqual(set(schema["required"]), set(schema["properties"]))

    def test_normal(self):
        parsed = parse(item())
        self.assertEqual(parsed.problems, [])
        self.assertEqual(parsed.result.source_type, "photo")
        got = parsed.result.items[0]
        self.assertEqual((got.name, got.quantity, got.unit, got.package_amount), ("두유", 1, "팩", 950))
        self.assertEqual(got.expires_at, "2099-03-05")
        self.assertIsNone(got.price)
        self.assertFalse(got.needs_review)

    def test_unknown_name_becomes_unmatched(self):
        got = parse(item(name="귀리음료")).result.items[0]
        self.assertEqual((got.name, got.unmatched, got.needs_review), (None, True, True))

    def test_bad_date_is_blanked_but_item_stays(self):
        for value in ("2099.03.05", "2026-02-30", "03-05"):
            with self.subTest(value):
                got = parse(item(expires_at=value)).result.items[0]
                self.assertEqual((got.name, got.expires_at, got.needs_review), ("두유", None, True))

    def test_date_that_is_not_an_expiry_is_blanked(self):
        # 제조일은 소비기한이 아니니 비우기만 하고, 글자와 다른 날짜는 사람이 보게 한다
        for changes, review in (
            ({"date_text": "제조 2099.03.05", "date_kind": "made"}, False),
            ({"date_text": "03.05까지"}, True),
            ({"date_text": None, "date_kind": None}, True),
        ):
            with self.subTest(changes):
                parsed = parse(item(**changes))
                got = parsed.result.items[0]
                self.assertEqual((got.name, got.expires_at, got.needs_review), ("두유", None, review))
                self.assertEqual(len(parsed.problems), 1)
                self.assertNotIn("03.05", parsed.problems[0])

    def test_unit_defaults(self):
        self.assertEqual(parse(item(name="양파", unit=None)).result.items[0].unit, "개")
        # 무게로 세는 재료를 "1 g"으로 두지 않는다
        self.assertEqual(parse(item(name="딸기", unit=None)).result.items[0].unit, "팩")
        got = parse(item(unit="병")).result.items[0]
        self.assertEqual((got.unit, got.needs_review), ("팩", True))

    def test_unknown_quantity_needs_review(self):
        self.assertTrue(parse(item(quantity=None)).result.items[0].needs_review)

    def test_nonfood(self):
        got = parse(item(raw_name="주방세제", is_food=False, name=None)).result.items[0]
        self.assertEqual((got.is_food, got.unmatched, got.expires_at, got.package_amount), (False, False, None, None))

    def test_empty_and_broken_answers(self):
        self.assertEqual(parse().result.items, [])
        parsed = parse(item(raw_name=" "), "양파", item())
        self.assertEqual((len(parsed.result.items), len(parsed.problems)), (1, 2))
        for text in ("모르겠습니다", "[]", '{"items": null}'):
            with self.subTest(text), self.assertRaises(AnswerError):
                parse_answer(text, UNITS)


if __name__ == "__main__":
    unittest.main()
