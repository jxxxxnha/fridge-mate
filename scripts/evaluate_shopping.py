"""장보기 후보 비교. 기본값은 #335의 분할과 문제, --seed 17은 다른 분할로 재검사한다."""
import argparse
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import torch

from shopping_model import CONFIG, corrections, fit_ease, fit_ensemble, load_recipes, predict, scores

# 탐색한 Mult-VAE 설정. 기본값은 은닉 128, 잠재 32, dropout 0.3, beta 0.5, 80회, 잡음 최대 5개.
EXTRA = [
    dict(beta=0.2), dict(beta=0.2, drop=0.5),
    dict(beta=0.3, drop=0.4, noise=3, epochs=120),
    dict(beta=0.4, drop=0.4, hidden=64, latent=16, epochs=140),
    dict(noise=0), dict(beta=0.3, drop=0.5, hidden=256, latent=64, epochs=60),
]


def cases(test, frequency, noise, seed):
    rng = np.random.default_rng(seed)
    owner, target = np.where(test)
    inputs = test[owner].copy()
    inputs[np.arange(len(inputs)), target] = 0
    if noise:
        for row, recipe in zip(inputs, owner):
            p = (frequency + 1e-6) * (1 - test[recipe])
            row[rng.choice(len(p), noise, replace=False, p=p / p.sum())] = 1
    return inputs, owner, target


def run(job):
    seed, fold, sweep = job
    torch.set_num_threads(1)
    _, matrix = load_recipes()
    _, group = np.unique(matrix, axis=0, return_inverse=True)
    folds = np.random.default_rng(seed).permutation(group.max() + 1)[group.ravel()] % 5
    train, test = matrix[folds != fold], matrix[folds == fold]
    # 첫 실험과 같은 가짜 냉장고를 만들 때만 원래 방식(시험 묶음의 빈도)을 쓴다.
    frequency = (train if seed else test).mean(0)
    test = test[test.sum(1) >= 3]
    common = np.argsort(-matrix.sum(0))[:10]
    raw_ease = fit_ease(train)
    penalty, ease = corrections(train, raw_ease)
    baseline = fit_ensemble(train, {})
    tuned = fit_ensemble(train, CONFIG)
    extra = [(config, fit_ensemble(train, config)) for config in EXTRA] if sweep else []
    for_noise = []
    for noise in (0, 5):
        x, owner, target = cases(test, frequency, noise, 200 + seed + fold)
        prob = predict(tuned, x)
        methods = {
            "인기순": np.broadcast_to(train.mean(0), x.shape),
            "EASE": x @ raw_ease,
            "기존 고정 설정": np.log(predict(baseline, x) + 1e-12) - penalty,
            "변경한 Mult-VAE": np.log(prob + 1e-12) - penalty,
            "빈도 보정 EASE": x @ ease,
            "결합": scores(prob, x, penalty, ease),
        }
        for config, nets in extra:
            prob = predict(nets, x)
            methods[f"Mult-VAE {config}"] = np.log(prob + 1e-12) - penalty
            methods[f"결합 {config}"] = scores(prob, x, penalty, ease)
        result = {}
        for name, score in methods.items():
            ranked = np.where(x > 0, -np.inf, score)
            top = np.argsort(-ranked, axis=1)[:, :5]
            # 기존 실험과 같이 동점은 가장 낮은 순위로 센다.
            hit = (ranked >= ranked[np.arange(len(x)), target, None]).sum(1) <= 5

            def per_recipe(mask):
                count = np.bincount(owner[mask])
                total = np.bincount(owner[mask], weights=hit[mask])
                return total[count > 0] / count[count > 0]

            result[name] = (per_recipe(target >= 0), per_recipe(~np.isin(target, common)),
                            np.isin(top, common).ravel())
        for_noise.append(result)
    return for_noise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--sweep", action="store_true", help="추가 학습 설정 여섯 가지도 비교")
    args = parser.parse_args()
    with ProcessPoolExecutor(args.workers) as pool:
        results = list(pool.map(run, [(args.seed, fold, args.sweep) for fold in range(5)]))
    for noise, folds in zip((0, 5), zip(*results)):
        print(f"추가 재료 {noise}개 | Hit@5 / 상위 10종 외 Hit@5 / 추천 중 상위 10종 비율")
        hits = {}
        for name in folds[0]:
            values = [np.concatenate(column) for column in zip(*(fold[name] for fold in folds))]
            hits[name] = values[0]
            print(name, *(f"{v.mean():.2%}" for v in values))
        diff = hits["결합"] - hits["기존 고정 설정"]
        samples = np.random.default_rng(0).choice(diff, (2000, len(diff))).mean(1)
        lo, hi = np.percentile(samples, [2.5, 97.5])
        print(f"레시피 {len(diff)}개, 문제 {len(values[2]) // 5}개, 차이(%p) {diff.mean()*100:.2f} "
              f"(레시피 단위 부트스트랩 95% 구간 {lo*100:.2f} ~ {hi*100:.2f})")


if __name__ == "__main__":
    main()
