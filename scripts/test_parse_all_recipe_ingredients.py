"""Regression checks for full recipe ingredient validation."""

import unittest

from parse_all_recipe_ingredients import validate


def ingredient(raw, name, quantity=None, unit=None, optional=False):
    return {"raw_text": raw, "ingredient_name": name, "quantity": quantity,
            "unit": unit, "is_optional": optional}


class ValidationTests(unittest.TestCase):
    def test_rejects_two_ingredients_in_one_raw_text(self):
        text = "양파 5g 고추장 9g"
        with self.assertRaisesRegex(ValueError, "수량이 두 번"):
            validate("717", text, [ingredient(text, "양파", 5, "g")])
        with self.assertRaisesRegex(ValueError, "괄호 뒤의 재료"):
            validate("268", "다시마(3g) 대파(10g)",
                     [ingredient("다시마(3g) 대파(10g)", "다시마", 3, "g")])

    def test_rejects_uncovered_quantity(self):
        with self.assertRaisesRegex(ValueError, "어떤 raw_text에도 없습니다"):
            validate("817", "파슬리 약간, 식초 15g",
                     [ingredient("파슬리 약간", "파슬리")])

    def test_rejects_uncovered_amountless_ingredient(self):
        with self.assertRaisesRegex(ValueError, "원문 조각"):
            validate("1058", "황설탕(7g), 검정깨, 땅콩",
                     [ingredient("황설탕(7g)", "황설탕", 7, "g"),
                      ingredient("땅콩", "땅콩")])

    def test_rejects_broken_name_and_non_mass_priority(self):
        with self.assertRaisesRegex(ValueError, "잘린 괄호"):
            validate("1058", "호두(각 2g)", [ingredient("호두(각 2g)", "호두(각", 2, "g")])
        with self.assertRaisesRegex(ValueError, "g·ml 수량"):
            validate("376", "알배추 8장(200g)",
                     [ingredient("알배추 8장(200g)", "알배추", 8, "장")])
        with self.assertRaisesRegex(ValueError, "원문 표기"):
            validate("5", "올리브유 10g", [ingredient("올리브유 10g", "올리브오일", 10, "g")])
        with self.assertRaisesRegex(ValueError, "수량·단위가 raw_text에 없습니다"):
            validate("6", "식초 15g", [ingredient("식초 15g", "식초", 5, "g")])
        with self.assertRaisesRegex(ValueError, "선택 재료"):
            validate("861", "*선택:황설탕 1g", [ingredient("황설탕 1g", "황설탕", 1, "g")])

    def test_accepts_separate_items_and_equivalent_amount(self):
        validate("717", "양파 5g 고추장 9g",
                 [ingredient("양파 5g", "양파", 5, "g"),
                  ingredient("고추장 9g", "고추장", 9, "g")])
        validate("376", "알배추 8장(200g)",
                 [ingredient("알배추 8장(200g)", "알배추", 200, "g")])


if __name__ == "__main__":
    unittest.main()
