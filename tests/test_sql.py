"""Маленькая фикстура проверяет часовые индексы и границу между историей и тестом."""

import unittest
from datetime import date
from pathlib import Path

import duckdb

SQL = Path(__file__).resolve().parents[1] / "src"


class Features(unittest.TestCase):
    def setUp(self):
        self.db = duckdb.connect()
        self.db.execute("""
            CREATE TABLE panel(day DATE, store_id INT, product_id INT,
                third_category_id INT, hours_sale DOUBLE[], hours_stock_status INT[])
        """)

    def tearDown(self):
        self.db.close()

    def insert(self, day, last_sale, target):
        sales = [0] * 24
        flags = [0] * 24
        if last_sale is not None:
            sales[last_sale] = 2
        flags[16] = target
        self.db.execute(
            "INSERT INTO panel VALUES (?, 1, 2, 3, ?, ?)", [date(2024, 6, day), sales, flags]
        )

    def run_sql(self, file):
        self.db.execute((SQL / file).read_text(encoding="utf-8"))

    def test_hours(self):
        for day, hour in enumerate((5, 6, 13, 14, 15, 16, None), 1):
            self.insert(day, hour, day % 2)
        self.run_sql("features.sql")
        rows = self.db.execute(
            "SELECT day(day), gap, target FROM candidates ORDER BY day"
        ).fetchall()
        self.assertEqual(rows, [(1, 10, 1), (2, 9, 0), (3, 2, 1), (6, 10, 0), (7, 10, 1)])

    def test_frozen_history(self):
        self.insert(24, 13, 0)
        self.insert(25, 13, 1)
        self.insert(26, 13, 1)
        self.insert(27, 13, 1)
        self.run_sql("features.sql")
        self.db.execute("SET VARIABLE start_day = DATE '2024-06-26'")
        self.db.execute("SET VARIABLE end_day = DATE '2024-06-27'")
        self.run_sql("ranking.sql")
        rows = self.db.execute(
            "SELECT n, hits, risk(hb,nb,base,prior,30) FROM estimates"
        ).fetchall()
        self.assertEqual(rows, [(2, 1, 0.5), (2, 1, 0.5)])


if __name__ == "__main__":
    unittest.main()
