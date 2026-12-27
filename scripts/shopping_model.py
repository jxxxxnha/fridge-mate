"""식약처 레시피의 필수 재료로 장보기 추천용 Mult-VAE를 학습한다."""
import csv
import json
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "supabase/seed-data"
# recipe-recommendation-data.ts에서 보유 비율 계산에서 빼는 추가 양념
SEASONINGS = {"우스터소스", "쌈장", "두반장", "육수", "버섯마늘소금"}
MIN_RECIPES = 3


def rows(filename):
    with (DATA / filename).open(encoding="utf-8-sig", newline="") as source:
        return list(csv.DictReader(source))


def normalize(name):
    return "".join(name.split()).casefold()


def load_recipes(min_recipes=MIN_RECIPES):
    # build_seed.py의 standard_name과 같은 우선순위. 사람이 미연결로 정한 것은 다시 잇지 않는다.
    ingredients = {r["name"]: r for r in rows("ingredients.csv")}
    names = {normalize(name): name for name in ingredients}
    names.update({normalize(r["alias"]): r["ingredient_name"] for r in rows("aliases.csv")})
    mapping = {r["recipe_name"]: r["ingredient_name"] for r in rows("recipe-ingredient-map.csv")}
    for row in rows("recipe-ingredient-embedding-decisions.csv"):
        if row["decision"] in ("connect", "unmatched"):
            mapping[row["recipe_name"]] = row["ingredient_name"] if row["decision"] == "connect" else None

    allowed = {name for name, r in ingredients.items()
               if r["is_basic_seasoning"] == r["is_always_available"] == "false"
               and r["category"] != "sauce" and name not in SEASONINGS}
    excluded = {r["source_id"] for r in rows("recipe-recommendation-exclusions.csv")}
    recipes = []
    for recipe in json.loads((DATA / "all-recipe-ingredients.json").read_text(encoding="utf-8")):
        if str(recipe["source_id"]) in excluded:
            continue
        required = {i["ingredient_name"] for i in recipe["ingredients"] if not i["is_optional"]}
        recipes.append({mapping.get(n, names.get(normalize(n))) for n in required} & allowed)

    counts = Counter(n for recipe in recipes for n in recipe)
    vocab = sorted(n for n, count in counts.items() if count >= min_recipes)
    ids = {name: i for i, name in enumerate(vocab)}
    matrix = np.zeros((len(recipes), len(ids)), np.float32)
    for i, recipe in enumerate(recipes):
        matrix[i, [ids[n] for n in recipe if n in ids]] = 1
    return vocab, matrix[matrix.any(axis=1)]


class MultVAE(nn.Module):
    def __init__(self, size, hidden, latent, drop):
        super().__init__()
        self.enc = nn.Linear(size, hidden)
        self.stat = nn.Linear(hidden, latent * 2)
        self.dec = nn.Linear(latent, hidden)
        self.out = nn.Linear(hidden, size)
        self.drop = nn.Dropout(drop)
        for layer in (self.enc, self.stat, self.dec, self.out):
            nn.init.xavier_normal_(layer.weight)
            nn.init.zeros_(layer.bias)

    def forward(self, x):
        h = torch.tanh(self.enc(self.drop(F.normalize(x, dim=1))))
        mu, logvar = self.stat(h).chunk(2, dim=1)
        z = mu + torch.randn_like(mu) * torch.exp(0.5 * logvar) if self.training else mu
        return self.out(torch.tanh(self.dec(z))), mu, logvar


def train(matrix, seed, *, hidden=128, latent=32, drop=0.3, beta=0.5, epochs=80, noise=5):
    torch.manual_seed(seed)
    data = torch.tensor(matrix)
    frequency = data.mean(0) + 1e-6
    net = MultVAE(data.shape[1], hidden, latent, drop)
    optimizer = torch.optim.Adam(net.parameters(), lr=0.003, weight_decay=1e-4)
    step = 0
    warmup = 20 * (len(data) // 64 + 1)
    for _ in range(epochs):
        for batch in torch.randperm(len(data)).split(64):
            target = data[batch]
            # 입력에만 무관한 재료를 섞고 원래 레시피를 복원한다.
            x = target
            k = torch.randint(0, noise + 1, (1,)).item() if noise else 0
            if k:
                extra = torch.multinomial(frequency * (1 - target), k)
                x = target.scatter(1, extra, 1.0)
            logits, mu, logvar = net(x)
            reconstruction = -(F.log_softmax(logits, 1) * target).sum(1).mean()
            kl = -0.5 * (1 + logvar - mu ** 2 - logvar.exp()).sum(1).mean()
            step += 1
            loss = reconstruction + min(beta, beta * step / warmup) * kl
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
    return net.eval()


@torch.no_grad()
def predict(nets, inputs):
    # 저장하는 가중치는 float32이지만 웹에서는 Number로 곱하고 더한다.
    x = torch.as_tensor(inputs, dtype=torch.float64)
    return np.mean([torch.softmax(net(x)[0], 1).numpy() for net in nets], axis=0)

# 입력 일부를 가리고 무관한 재료를 최대 3개 섞는다. 초기값이 다른 모델 3개의 확률을 평균 낸다.
CONFIG = dict(drop=0.5, noise=3, epochs=120)
ALPHA = 0.6


def fit_ensemble(matrix, config):
    return [train(matrix, seed, **config).double() for seed in range(3)]


def fit_ease(matrix):
    # EASE. 자기 자신을 복원하는 항은 뺀다.
    precision = np.linalg.inv(matrix.T @ matrix + 25 * np.eye(matrix.shape[1]))
    ease = -precision / np.diag(precision)
    np.fill_diagonal(ease, 0)
    return ease


def corrections(matrix, ease):
    frequency = (matrix.sum(0) + 1) / len(matrix)
    return ALPHA * np.log(frequency), (ease / frequency ** 0.6).astype(np.float32)


def scores(probabilities, inputs, penalty, ease):
    return np.log(probabilities + 1e-12) - penalty + inputs.astype(np.float64, copy=False) @ ease


def top_five(result, inputs):
    # 웹과 같이 동점은 모델의 재료 순서로 결정한다.
    return np.argsort(-np.where(inputs > 0, -np.inf, result), axis=1, kind="stable")[:, :5]


def export():
    import base64

    def encode(array):
        return base64.b64encode(np.asarray(array, dtype="<f4").tobytes()).decode("ascii")

    def layer(linear, rows=None):
        return {"weights": encode(linear.weight.detach().numpy()[:rows]),
                "bias": linear.bias.detach().numpy()[:rows].tolist()}

    torch.set_num_threads(1)
    vocab, matrix = load_recipes()
    nets = fit_ensemble(matrix, CONFIG)
    penalty, ease = corrections(matrix, fit_ease(matrix))
    # 추론 때는 잠재 분포의 평균만 쓴다. 분산을 구하는 나머지 행은 내보내지 않는다.
    model = {
        "names": vocab, "penalty": penalty.tolist(), "ease": encode(ease),
        "nets": [[layer(m.enc), layer(m.stat, m.dec.in_features), layer(m.dec), layer(m.out)] for m in nets],
    }
    web = ROOT / "web"
    path = web / "src/lib/shopping-model.json"
    path.write_text(json.dumps(model, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    print(matrix.shape, path.stat().st_size)

    examples = [
        ["두부", "김치", "돼지고기", "대파"],
        ["토마토", "생크림", "양파", "버터"],
        ["오이", "파프리카", "토마토", "닭가슴살"],
        ["달걀"],
        ["달걀", "두부", "애호박", "감자", "사과", "우유", "소고기", "당근", "양파"],
        # float32로 계산하면 5위 사과와 6위 양파가 동점이 된 사례.
        ["고구마", "고추", "방울토마토", "연어", "우유", "치커리"],
    ]
    cases = []
    for items in examples:
        x = np.array([[name in items for name in vocab]], np.float32)
        if not x.any():
            continue
        result = scores(predict(nets, x), x, penalty, ease)
        order = top_five(result, x)[0]
        cases.append(dict(items=items, expected=[vocab[i] for i in order]))
    (web / "tests/shopping-cases.json").write_text(
        json.dumps(cases, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    export()
