"""AI 서버 안의 식재료 사전이 원본과 같은지 시험 (AI-10, #128). 별명도 같이 본다 (#282).

실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import unittest
from pathlib import Path

from app.ingredients import ALIASES_PATH, DATA_PATH, aliases, categories, default_units

ORIGINAL = Path(__file__).resolve().parents[2] / "supabase" / "seed-data" / "ingredients.csv"
ORIGINAL_ALIASES = ORIGINAL.with_name("aliases.csv")


class IngredientsTest(unittest.TestCase):
    # Docker 이미지에는 ai-server 폴더만 있어서 원본이 없다. 저장소에서 돌릴 때만 견준다
    @unittest.skipUnless(ORIGINAL.exists(), "원본 사전이 없다 (저장소에서 돌릴 때만 견준다)")
    def test_same_as_original(self):
        self.assertEqual(
            DATA_PATH.read_text(encoding="utf-8"),
            ORIGINAL.read_text(encoding="utf-8"),
            "원본 사전이 바뀌었다. supabase/seed-data/ingredients.csv를 ai-server/app/ingredients.csv로 복사한다",
        )

    @unittest.skipUnless(ORIGINAL_ALIASES.exists(), "원본 별명이 없다 (저장소에서 돌릴 때만 견준다)")
    def test_aliases_same_as_original(self):
        self.assertEqual(
            ALIASES_PATH.read_text(encoding="utf-8"),
            ORIGINAL_ALIASES.read_text(encoding="utf-8"),
            "원본 별명이 바뀌었다. supabase/seed-data/aliases.csv를 ai-server/app/aliases.csv로 복사한다",
        )

    def test_aliases_and_categories_use_dictionary_names(self):
        self.assertEqual(aliases()["계란"], "달걀")
        self.assertEqual(set(aliases().values()) - set(default_units()), set())
        self.assertEqual(categories()["양파"], "vegetable")
        self.assertEqual(set(categories()), set(default_units()))

    def test_reads_names_and_units(self):
        units = default_units()
        self.assertGreater(len(units), 200)
        self.assertEqual(units["달걀"], "개")
        self.assertEqual(units["우유"], "ml")
        self.assertTrue(all(name and unit for name, unit in units.items()))


if __name__ == "__main__":
    unittest.main()
