-- В DuckDB первый элемент массива имеет индекс 1. Элемент 17 описывает 16:00–17:00.
-- Отбираем позиции без продаж с 14:00 до 16:00. Утром магазин открывается условно в 06:00.
CREATE TEMP TABLE candidates AS
WITH intervals AS (
    SELECT day, store_id, product_id, third_category_id AS category_id,
           hours_stock_status[17] AS target,
           coalesce(list_position(
              list_transform(list_reverse(hours_sale[7:16]), lambda x: x > 0), true
           ) - 1, 10) AS gap
    FROM panel
    WHERE hours_sale[15] = 0 AND hours_sale[16] = 0
)
SELECT *,
       CASE WHEN gap < 4 THEN 0
            WHEN gap < 6 THEN 1
            WHEN gap < 10 THEN 2
            ELSE 3 END AS band
FROM intervals;
