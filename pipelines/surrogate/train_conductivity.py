"""Fit the dry-conductivity surrogate from the seed records and write it as JSON for the TypeScript runner.

Model: bootstrap ensemble of ridge fits, ln(k) = w . [1, x, x^2, y], x = z(ln density), y = z(ln specific heat).
Interval: 90% split-free conformal band from cross-validated absolute residuals in ln(k). Folds group rows that share
density and specific heat, so thickness variants of one product never sit on both sides of a split.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

SOURCE = Path("apps/web/public/data/materials.json")
TARGET = Path("packages/models/src/data/conductivity-surrogate.json")
MAX_CONDUCTIVITY = 10.0  # metals conduct by a different mechanism and are outside this model's scope


def features(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    return np.stack([np.ones_like(x), x, x**2, y], axis=1)


def ridge(a: np.ndarray, t: np.ndarray, lam: float = 1e-2) -> np.ndarray:
    penalty = lam * np.eye(a.shape[1])
    penalty[0, 0] = 0
    return np.linalg.solve(a.T @ a + penalty, a.T @ t)


def main() -> None:
    rows = {}
    for r in json.loads(SOURCE.read_text()):
        h = r.get("hygrothermal_voc", {})
        k, rho, cp = (h.get(n) for n in ("thermal_conductivity_w_mk", "density_kg_m3", "specific_heat_j_kgk"))
        if r["provenance"]["source_id"] == "eplus-ashrae2005" and k and rho and cp and k <= MAX_CONDUCTIVITY:
            rows[(rho, cp, k)] = True  # drop exact repeats
    data = np.array(sorted(rows))
    rho, cp, k = data.T
    lr, lc, t = np.log(rho), np.log(cp), np.log(k)
    mean, std = np.array([lr.mean(), lc.mean()]), np.array([lr.std(), lc.std()])
    x, y = (lr - mean[0]) / std[0], (lc - mean[1]) / std[1]
    a = features(x, y)
    rng = np.random.default_rng(20250101)

    _, groups = np.unique(data[:, :2], axis=0, return_inverse=True)
    fold = rng.permutation(np.arange(groups.max() + 1) % 10)[groups]
    residual = np.empty_like(t)
    for f in range(10):
        test = fold == f
        residual[test] = t[test] - a[test] @ ridge(a[~test], t[~test])
    level = min(1.0, math.ceil(0.9 * (len(t) + 1)) / len(t))
    band = float(np.quantile(np.abs(residual), level, method="higher"))
    ensemble = [ridge(a[i], t[i]).round(6).tolist() for i in (rng.integers(0, len(t), len(t)) for _ in range(40))]
    cov = np.cov(np.stack([x, y]))
    distance = np.sqrt(np.einsum("ij,jk,ik->i", np.stack([x, y], 1), np.linalg.inv(cov), np.stack([x, y], 1)))
    model = {
        "model_id": "dry-conductivity-from-density", "version": "1.0.0", "target": "thermal_conductivity_w_mk",
        "training_source": "eplus-ashrae2005 seed records, conductivity up to 10 W/(m K)", "n_training": len(t),
        "feature_mean": mean.round(6).tolist(), "feature_std": std.round(6).tolist(), "ensemble": ensemble,
        "conformal_band_ln": round(band, 6), "nominal_coverage": 0.9,
        "cv": {"scheme": "10-fold, grouped by density and specific heat",
               "r2_ln": round(float(1 - (residual**2).sum() / ((t - t.mean()) ** 2).sum()), 4),
               "median_abs_pct_error": round(float(np.median(np.abs(np.expm1(-residual)))) * 100, 1)},
        "domain": {"density_kg_m3": [float(rho.min()), float(rho.max())],
                   "specific_heat_j_kgk": [float(cp.min()), float(cp.max())],
                   "max_mahalanobis": round(float(np.quantile(distance, 0.98)), 4),
                   "inverse_covariance": np.linalg.inv(cov).round(6).tolist()},
    }
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(json.dumps(model, indent=1) + "\n")
    print(json.dumps({k: model[k] for k in ("n_training", "cv", "conformal_band_ln", "domain")}, indent=1))


if __name__ == "__main__":
    main()
