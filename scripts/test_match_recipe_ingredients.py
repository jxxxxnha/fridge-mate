"""Regression checks for completed `new` decisions after dictionary updates."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import match_recipe_ingredients as matcher


class CompletedNewDecisionTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "decisions.csv"
        self.path.write_text(
            "recipe_name,decision,ingredient_name,decision_source\n"
            "흰앙금,new,흰앙금,human\n"
            "단팥소,new,팥앙금,human\n",
            encoding="utf-8",
        )
        self.patch = patch.object(matcher, "DECISIONS", self.path)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def test_added_names_are_accepted_and_preserved_on_rewrite(self):
        decisions = matcher.load_decisions(["단팥소"], {"흰앙금", "팥앙금"}, {})
        matcher.write_decisions(["단팥소"], decisions)
        self.assertEqual(
            matcher.load_decisions(["단팥소"], {"흰앙금", "팥앙금"}, {}),
            decisions,
        )
        self.assertIn("흰앙금,new,흰앙금,human", self.path.read_text(encoding="utf-8"))

    def test_completed_mapping_to_new_name_is_accepted(self):
        decisions = matcher.load_decisions([], {"흰앙금", "팥앙금"}, {"단팥소": "팥앙금"})
        self.assertEqual(decisions["단팥소"]["decision"], "new")

    def test_unrelated_mapping_still_fails(self):
        with self.assertRaisesRegex(ValueError, "더 이상 미연결"):
            matcher.load_decisions([], {"흰앙금", "팥앙금"}, {"단팥소": "다른재료"})

    def test_other_resolved_decisions_still_fail(self):
        self.path.write_text(
            "recipe_name,decision,ingredient_name,decision_source\n"
            "흰앙금,connect,흰앙금,human\n",
            encoding="utf-8",
        )
        with self.assertRaisesRegex(ValueError, "더 이상 미연결"):
            matcher.load_decisions([], {"흰앙금"}, {})


if __name__ == "__main__":
    unittest.main()
