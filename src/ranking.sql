-- Исторические частоты считаем строго до первого дня проверки.
CREATE OR REPLACE TEMP TABLE history AS
SELECT * FROM candidates WHERE day < getvariable('start_day');

CREATE OR REPLACE TEMP TABLE estimates AS
WITH local_rate AS (
    SELECT store_id, product_id, count(*) AS n, sum(target) AS hits
    FROM history GROUP BY ALL
), local_band AS (
    SELECT store_id, product_id, band, count(*) AS nb, sum(target) AS hb
    FROM history GROUP BY ALL
), chain_band AS (
    SELECT product_id, band, avg(target) AS product_risk
    FROM history GROUP BY ALL
), chain AS (
    SELECT avg(target) AS background FROM history
)
SELECT c.day, c.store_id, c.product_id, c.category_id, c.gap, c.target,
       coalesce(l.n, 0) AS n, coalesce(l.hits, 0) AS hits,
       coalesce(b.nb, 0) AS nb, coalesce(b.hb, 0) AS hb,
       coalesce(p.product_risk, background) AS prior,
       l.hits / l.n AS base
FROM candidates c
CROSS JOIN chain
LEFT JOIN local_rate l USING (store_id, product_id)
LEFT JOIN local_band b USING (store_id, product_id, band)
LEFT JOIN chain_band p USING (product_id, band)
WHERE c.day BETWEEN getvariable('start_day') AND getvariable('end_day');

-- При редких паузах учитываем все паузы товара в магазине и ту же группу по сети.
CREATE OR REPLACE TEMP MACRO risk(hb, nb, base, prior, weight) AS
    (hb + weight * (coalesce(base, prior) + prior) / 2) / (nb + weight);
