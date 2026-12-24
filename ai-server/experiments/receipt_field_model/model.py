"""글자마다 필드를 붙이는 BiLSTM+CRF. 외부 라이브러리 없이 PyTorch만 쓴다."""

import numpy as np
import torch
from torch import nn


def _logsumexp(x: np.ndarray, axis: int) -> np.ndarray:
    top = x.max(axis, keepdims=True)
    return np.squeeze(top, axis) + np.log(np.exp(x - top).sum(axis))


class _Negative(torch.autograd.Function):
    """CRF 음의 로그가능도(글자 수로 나눈 값). 글자마다 도는 반복을 자동 미분에 맡기면 CPU에서 느려서,
    앞뒤 알고리즘으로 구한 확률로 기울기를 바로 계산한다. test_model.py가 자동 미분 값과 같은지 확인한다."""

    @staticmethod
    def forward(ctx, scores, start, end, move, tags, mask):
        s, st, en, mv = (t.detach().double().numpy() for t in (scores, start, end, move))
        y, on = tags.numpy(), mask.numpy()
        batch, length, n = s.shape
        rows, last = np.arange(batch), on.sum(1) - 1
        before = np.empty_like(s)
        before[:, 0] = st + s[:, 0]
        for t in range(1, length):
            following = _logsumexp(before[:, t - 1, :, None] + mv, 1) + s[:, t]
            before[:, t] = np.where(on[:, t, None], following, before[:, t - 1])
        whole = _logsumexp(before[:, -1] + en, 1)
        after = np.empty_like(s)
        after[:, -1] = en
        for t in range(length - 2, -1, -1):
            step = _logsumexp(mv + (s[:, t + 1] + after[:, t + 1])[:, None], 2)
            after[:, t] = np.where(on[:, t + 1, None], step, en)
        gold = st[y[:, 0]] + en[y[rows, last]] + (np.take_along_axis(s, y[..., None], 2)[..., 0] * on).sum(1) + (mv[y[:, :-1], y[:, 1:]] * on[:, 1:]).sum(1)
        count = on.sum()
        d_scores = np.exp(before + after - whole[:, None, None]) * on[..., None]
        pair = before[:, :-1, :, None] + mv + (s[:, 1:] + after[:, 1:])[:, :, None] - whole[:, None, None, None]
        d_move = (np.exp(pair) * on[:, 1:, None, None]).sum((0, 1))
        np.add.at(d_move, (y[:, :-1][on[:, 1:]], y[:, 1:][on[:, 1:]]), -1)
        at_b, at_t = np.nonzero(on)
        d_scores[at_b, at_t, y[at_b, at_t]] -= 1
        d_start = d_scores[:, 0].sum(0)
        d_end = np.exp(before[:, -1] + en - whole[:, None]).sum(0)
        np.add.at(d_end, y[rows, last], -1)
        ctx.grads = [torch.from_numpy(g / count).to(scores.dtype) for g in (d_scores, d_start, d_end, d_move)]
        return scores.new_tensor((whole - gold).sum() / count)

    @staticmethod
    def backward(ctx, grad):
        return (*(grad * g for g in ctx.grads), None, None)


class CRF(nn.Module):
    """앞뒤 태그가 어울리는 정도를 함께 배운다. 가장 그럴듯한 태그 줄은 비터비로 찾는다."""

    def __init__(self, tags: int):
        super().__init__()
        self.start, self.end = nn.Parameter(torch.zeros(tags)), nn.Parameter(torch.zeros(tags))
        self.move = nn.Parameter(torch.zeros(tags, tags))

    def loss(self, scores: torch.Tensor, tags: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        return _Negative.apply(scores, self.start, self.end, self.move, tags, mask)

    @torch.no_grad()
    def decode(self, scores: torch.Tensor) -> list[int]:
        """영수증 한 장(길이, 태그 수)의 태그 줄."""
        scores, move = scores.numpy(), self.move.numpy()
        best, back = self.start.numpy() + scores[0], []
        columns = np.arange(len(best))
        for row in scores[1:]:
            value = best[:, None] + move
            index = value.argmax(0)
            best = value[index, columns] + row
            back.append(index)
        tag = int((best + self.end.numpy()).argmax())
        path = [tag]
        for index in reversed(back):
            tag = int(index[tag])
            path.append(tag)
        return path[::-1]


class FieldTagger(nn.Module):
    def __init__(self, vocab: int, tags: int, features: int = 10, hidden: int = 128, layers: int = 2, dropout: float = 0.3, use_layout: bool = True):
        super().__init__()
        self.use_layout = use_layout
        self.char = nn.Embedding(vocab, 48, padding_idx=0)
        self.kind = nn.Embedding(8, 8)
        self.layout = nn.Sequential(nn.Linear(features, 32), nn.Tanh())
        self.drop = nn.Dropout(dropout)
        self.lstm = nn.LSTM(48 + 8 + 32, hidden, layers, batch_first=True, bidirectional=True, dropout=dropout)
        self.out = nn.Linear(hidden * 2, tags)
        self.crf = CRF(tags)

    def forward(self, chars: torch.Tensor, kinds: torch.Tensor, feats: torch.Tensor, lengths: torch.Tensor) -> torch.Tensor:
        if not self.use_layout:  # 좌표와 신뢰도를 뺀 비교용. 상자와 줄의 시작 표시(6, 7번)만 남긴다
            keep = torch.zeros(feats.shape[-1])
            keep[6:8] = 1
            feats = feats * keep
        x = self.drop(torch.cat([self.char(chars), self.kind(kinds), self.layout(feats)], -1))
        packed = nn.utils.rnn.pack_padded_sequence(x, lengths, batch_first=True, enforce_sorted=False)
        x, _ = nn.utils.rnn.pad_packed_sequence(self.lstm(packed)[0], batch_first=True)
        return self.out(self.drop(x))
