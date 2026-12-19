"""Парный бутстрэп по магазинам. Все семь дней магазина попадают в выборку вместе."""

import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def store_counts(days):
    counts = {}
    for stores in days.values():
        for shop, rows in stores.items():
            totals = counts.setdefault(shop, [0, 0, 0, 0])
            totals[0] += min(5, len(rows))
            scores = (
                lambda r: r[7],
                lambda r: r[4] / r[3] if r[3] else -1,
                lambda r: r[2],
            )
            for field, score in enumerate(scores, 1):
                top = sorted(rows, key=lambda r: (-score(r), r[0]))[:5]
                totals[field] += sum(r[8] for r in top)
    return list(counts.values())


def intervals(counts, n=2000):
    rng = random.Random(2026)
    diffs = {"rate": [], "gap": []}
    for _ in range(n):
        sample = rng.choices(counts, k=len(counts))
        checks, model, history, pause = map(sum, zip(*sample))
        diffs["rate"].append(100 * (model - history) / checks)
        diffs["gap"].append(100 * (model - pause) / checks)
    result = {}
    for name, values in diffs.items():
        values.sort()
        result[name] = [round(values[int(p * n)], 3) for p in (0.025, 0.975)]
    return result


if __name__ == "__main__":
    text = (ROOT / "data/fresh.js").read_text(encoding="utf-8")
    data = json.loads(text.split(" = ", 1)[1].strip().removesuffix(";"))
    counts = store_counts(data["days"])
    results = {
        "stores": len(counts),
        "totals": list(map(sum, zip(*counts))),
        "precision_difference_pp": intervals(counts),
    }
    print(results)
    (ROOT / "reports/bootstrap.json").write_text(
        json.dumps(results, indent=2) + "\n", encoding="utf-8"
    )
