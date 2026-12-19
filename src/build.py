"""Сборка автономных витрин для браузера. Все пути задаются относительно проекта."""

import argparse
import csv
import hashlib
import io
import json
import shutil
import tempfile
import urllib.request
from datetime import date
from pathlib import Path
from zipfile import ZipFile

import duckdb

SRC = Path(__file__).resolve().parent
ROOT = SRC.parent
HF = "https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K/resolve/main/data/"
KAGGLE = (
    "https://www.kaggle.com/api/v1/datasets/download/divijverma/dark-store-perishables-synthetic"
)
SOURCES = {
    "train.parquet": (
        HF + "train.parquet",
        "6706832db892bbae4969c19d87e07975d2543d2ba7d7d4756360654785de5a3d",
    ),
    "eval.parquet": (
        HF + "eval.parquet",
        "1b118840664280c6b88bffc84c80ee1f54c05d911e354b7599e5da10995e960e",
    ),
    "perishable.zip": (KAGGLE, "c609fbbb12d3ac7a1af6d81d84aa247a6389092df940eae28760a80910f45978"),
}


def checksum(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def get_sources(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, (url, digest) in SOURCES.items():
        path = folder / name
        if not path.exists():
            print("Загрузка", name, flush=True)
            partial = path.with_suffix(".part")
            request = urllib.request.Request(url, headers={"User-Agent": "ShelfSense/1.0"})
            with urllib.request.urlopen(request, timeout=180) as src, partial.open("wb") as dst:
                shutil.copyfileobj(src, dst)
            if checksum(partial) != digest:
                raise ValueError(f"{name}: изменился файл источника. Сверьте версию и SHA-256.")
            partial.replace(path)
        elif checksum(path) != digest:
            raise ValueError(f"{name}: контрольная сумма не совпадает. См. docs/data.md.")


def read_sql(name):
    return (SRC / name).read_text(encoding="utf-8")


def split(db, start, end):
    db.execute("SET VARIABLE start_day = ?", [date.fromisoformat(start)])
    db.execute("SET VARIABLE end_day = ?", [date.fromisoformat(end)])
    db.execute(read_sql("ranking.sql"))


def fit_weight(db):
    split(db, "2024-06-12", "2024-06-25")
    rows = db.execute("""
        WITH choices AS (
            SELECT weight, target, row_number() OVER (
                PARTITION BY weight, store_id, day
                ORDER BY risk(hb, nb, base, prior, weight) DESC, product_id
            ) AS priority
            FROM estimates CROSS JOIN (VALUES (1), (3), (10), (30)) AS grid(weight)
        )
        SELECT weight, count(*), sum(target)
        FROM choices WHERE priority <= 5 GROUP BY weight ORDER BY weight
    """).fetchall()
    return max(rows, key=lambda row: row[2])[0], rows


def fresh(db, folder):
    report = {}
    for name, count, first, last in [
        ("train", 4500000, "2024-03-28", "2024-06-25"),
        ("eval", 350000, "2024-06-26", "2024-07-02"),
    ]:
        db.read_parquet(str(folder / f"{name}.parquet")).create_view(name + "_raw")
        # Проверяем ключи до любого соединения таблиц.
        check = db.execute(f"""
            SELECT count(*), count(DISTINCT (store_id, product_id, dt)),
                min(dt), max(dt), count(DISTINCT store_id), count(DISTINCT (store_id, product_id)),
                count(*) FILTER (WHERE NOT coalesce(
                    list_count(hours_sale) = 24 AND list_count(hours_stock_status) = 24
                    AND len(hours_sale) = 24 AND len(hours_stock_status) = 24
                    AND list_min(hours_sale) >= 0 AND list_min(hours_stock_status) >= 0
                    AND list_max(hours_stock_status) <= 1 AND store_id IS NOT NULL
                    AND product_id IS NOT NULL AND dt IS NOT NULL, false))
            FROM {name}_raw
        """).fetchone()
        if check != (count, count, first, last, 898, 50000, 0):
            raise ValueError(f"Ошибка проверки {name}: {check}")
        report[name] = {"rows": count, "hours": count * 24, "start": first, "end": last}
    db.execute("""
        CREATE TEMP VIEW panel AS
        SELECT *, CAST(dt AS DATE) AS day FROM train_raw
        UNION ALL BY NAME
        SELECT *, CAST(dt AS DATE) AS day FROM eval_raw
    """)
    db.execute(read_sql("features.sql"))
    weight, report["validation"] = fit_weight(db)
    report["weight"] = weight
    split(db, "2024-06-26", "2024-07-02")
    db.execute(f"""
        CREATE TEMP TABLE scored AS
        SELECT *, round(risk(hb, nb, base, prior, {weight}) * 1000000)::INTEGER AS score
        FROM estimates
    """)
    report["available"] = db.execute("""
        SELECT dt, count(*), sum(hours_stock_status[17])
        FROM eval_raw GROUP BY dt ORDER BY dt
    """).fetchall()
    report["candidates"] = db.execute("SELECT count(*), sum(target) FROM scored").fetchone()
    report["methods"] = {}
    for name, criterion in [("gap", "gap"), ("rate", "base"), ("model", "score")]:
        report["methods"][name] = db.execute(f"""
            WITH ranked AS (
                SELECT day, target, row_number() OVER (
                    PARTITION BY store_id, day ORDER BY {criterion} DESC NULLS LAST, product_id
                ) AS priority FROM scored
            )
            SELECT day::VARCHAR, count(*), sum(target)
            FROM ranked WHERE priority <= 5 GROUP BY day ORDER BY day
        """).fetchall()
    # Одна запись на магазин и дату. Числа вместо повторяющихся имён полей.
    rows = db.execute("""
        SELECT day::VARCHAR, store_id,
               list([product_id, category_id, gap, n, hits, nb, hb, score, target] ORDER BY product_id)
        FROM scored GROUP BY day, store_id ORDER BY day, store_id
    """).fetchall()
    groups = {item[0]: {} for item in report["available"]}
    for day, store, items in rows:
        groups[day][store] = items
    return {"days": groups, "audit": report}


def inventory(path):
    """Выгружаем истории продаж отдельно от скрытого спроса для оценки."""
    with ZipFile(path) as archive:

        def records(name):
            with archive.open(name) as stream:
                yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))

        products = {}
        for row in records("skus.csv"):
            products[row["sku_id"]] = {
                "name": row["name"],
                "category": row["category"],
                "cost": float(row["unit_cost"]),
                "price": float(row["mrp"]),
                "pack": int(row["case_pack"]),
                "minimum": int(row["moq"]),
                "lead": int(row["lead_time_days"]),
                "life": int(row["shelf_life_days"]),
                "fresh": [float(row[f"freshness_at_receipt_{side}"]) for side in ("lo", "hi")],
            }
        worlds = {}
        for seed in [42, 1, 2, 3, 4]:
            items = {}
            for row in records(f"world_{seed}/daily_panel.csv"):
                day = date.fromisoformat(row["date"])
                key = row["store_id"] + "/" + row["sku_id"]
                series = items.setdefault(key, {"sales": [], "demand": [], "expired": 0})
                sold, demand = int(row["units_sold"]), int(row["true_demand"])
                if (
                    (day - date(2025, 1, 1)).days != len(series["sales"])
                    or not 0 <= sold <= demand
                    or row["sku_id"] not in products
                ):
                    raise ValueError(f"Ошибка ряда {key}, {day}")
                series["sales"].append(sold)
                series["demand"].append(demand)
                if day.month >= 11:
                    series["expired"] += int(row["units_expired"])
            if len(items) != 160 or any(len(s["sales"]) != 365 for s in items.values()):
                raise ValueError(f"Неполный сценарий {seed}")
            worlds[seed] = items
    return {"products": products, "worlds": worlds}


def write_js(path, key, data):
    with path.open("w", encoding="utf-8") as file:
        file.write(f"const {key} = ")
        json.dump(data, file, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        file.write(";\n")


def build(folder, target, threads):
    get_sources(folder)
    target.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target) as tmp:
        staging = Path(tmp)
        print("Проверка панелей и расчёт риска", flush=True)
        with duckdb.connect(
            config={
                "threads": threads,
                "memory_limit": "2GB",
                "temp_directory": str(staging / "cache"),
            }
        ) as db:
            data = fresh(db, folder)
        write_js(staging / "fresh.js", "FRESH", data)
        print("Подготовка пяти сценариев закупки", flush=True)
        write_js(staging / "supply.js", "SUPPLY", inventory(folder / "perishable.zip"))
        report = json.dumps(data["audit"], ensure_ascii=False, indent=2)
        (staging / "audit.json").write_text(report + "\n", encoding="utf-8")
        for name in ("fresh.js", "supply.js", "audit.json"):
            (staging / name).replace(target / name)
        print("Готово.", target)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--raw", type=Path, default=ROOT / "raw")
    cli.add_argument("--output", type=Path, default=ROOT / "data")
    cli.add_argument("--threads", type=int, default=2)
    args = cli.parse_args()
    build(args.raw, args.output, args.threads)
