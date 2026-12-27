"""저장소 루트에서 python scripts/test_shopping_model.py로 실행한다."""
import unittest

import numpy as np

from evaluate_shopping import split_recipes
from shopping_model import MIN_RECIPES, load_recipes, top_five


class ShoppingTest(unittest.TestCase):
    def test_fold_vocabulary(self):
        _, raw = load_recipes(min_recipes=1)
        for seed in (0, 17):
            for fold in range(5):
                train, test = split_recipes(raw, seed, fold)
                self.assertEqual(train.shape[1], test.shape[1])
                self.assertTrue((train.sum(0) >= MIN_RECIPES).all())
                self.assertTrue((train.sum(1) > 0).all())
                self.assertTrue((test.sum(1) >= 3).all())
                self.assertTrue(set(map(bytes, train)).isdisjoint(map(bytes, test)))

    def test_ties_follow_vocabulary_order(self):
        stock = np.array([[0, 1, 0, 0, 0, 0, 0]])
        result = top_five(np.zeros_like(stock), stock)
        self.assertEqual(result.tolist(), [[0, 2, 3, 4, 5]])


if __name__ == "__main__":
    unittest.main()
