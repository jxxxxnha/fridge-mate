import itertools
import unittest

import torch
from data import TAG_ID, spans
from model import CRF


def by_hand(crf, scores, tags):
    return crf.start[tags[0]] + sum(scores[i, t] for i, t in enumerate(tags)) + sum(crf.move[a, b] for a, b in itertools.pairwise(tags)) + crf.end[tags[-1]]


class CrfTest(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(0)
        self.crf = CRF(3).double()
        for p in self.crf.parameters():
            torch.nn.init.normal_(p)

    def test_손실과_기울기가_모든_경우를_센_값과_같다(self):
        lengths, tags = [5, 3], torch.tensor([[0, 2, 1, 1, 0], [2, 0, 1, 0, 0]])
        scores = torch.randn(2, 5, 3, dtype=torch.double, requires_grad=True)
        mask = torch.arange(5)[None] < torch.tensor(lengths)[:, None]
        inputs = [scores, *self.crf.parameters()]
        ours = self.crf.loss(scores, tags, mask)
        slow = sum(torch.logsumexp(torch.stack([by_hand(self.crf, scores[b], p) for p in itertools.product(range(3), repeat=n)]), 0) - by_hand(self.crf, scores[b], tags[b, :n].tolist()) for b, n in enumerate(lengths)) / 8
        self.assertAlmostEqual(float(ours), float(slow), places=9)
        for a, b in zip(torch.autograd.grad(ours, inputs), torch.autograd.grad(slow, inputs)):
            self.assertTrue(torch.allclose(a, b, atol=1e-9))

    def test_비터비가_가장_높은_점수의_줄을_찾는다(self):
        scores = torch.randn(6, 3, dtype=torch.double)
        best = max(itertools.product(range(3), repeat=6), key=lambda p: float(by_hand(self.crf, scores, p)))
        self.assertEqual(self.crf.decode(scores), list(best))


class SpanTest(unittest.TestCase):
    def test_붙어_있는_같은_필드는_B로_나뉜다(self):
        t = TAG_ID
        self.assertEqual(spans([t["B-NAME"], t["I-NAME"], t["B-NAME"], 0, t["I-QTY"]]), {(0, 2, "NAME"), (2, 3, "NAME"), (4, 5, "QTY")})


if __name__ == "__main__":
    unittest.main()
