/* Чистые функции для браузера и контрольных расчётов в Node.js. */
const Shelf = (() => {
  const total = (values) => values.reduce((a, b) => a + b, 0);
  const mean = (values) => total(values) / values.length;
  const methods = ['model', 'rate', 'gap'];

  function rank(rows, method, limit) {
    // Поля одной строки перечислены в docs/data.md. Последнее поле доступно только при оценке.
    function value(r) {
      if (method === 'model') return r[7];
      if (method === 'rate') return r[3] ? r[4] / r[3] : -1;
      return r[2];
    }
    return [...rows].sort((a, b) => value(b) - value(a) || a[0] - b[0]).slice(0, limit);
  }

  function evaluate(days, limit) {
    return methods.map((method) => {
      const byDay = Object.entries(days).map(([date, stores]) => {
        let checked = 0,
          hits = 0;
        for (const rows of Object.values(stores)) {
          const picked = rank(rows, method, limit);
          checked += picked.length;
          hits += total(picked.map((row) => row[8]));
        }
        return { date, checked, hits, precision: hits / checked };
      });
      const checked = total(byDay.map((day) => day.checked));
      const hits = total(byDay.map((day) => day.hits));
      return { method, byDay, checked, hits, precision: hits / checked };
    });
  }

  // Дневной шаг. Продажи идут из партии с ближайшим сроком годности.
  function trade(lots, day, demand) {
    let lost = demand,
      expired = 0;
    lots.sort((a, b) => a.until - b.until);
    for (const lot of lots) {
      const sold = Math.min(lot.qty, lost);
      lot.qty -= sold;
      lost -= sold;
      if (lot.until === day) {
        expired += lot.qty;
        lot.qty = 0;
      }
    }
    return { lost, expired, remain: lots.filter((lot) => lot.qty > 0) };
  }

  function quantile(values, q) {
    const ordered = [...values].sort((a, b) => a - b);
    const pos = q * (ordered.length - 1);
    const i = Math.floor(pos);
    return ordered[i] + (pos - i) * (ordered[Math.ceil(pos)] - ordered[i]);
  }

  function usableDays(product) {
    return Math.max(1, Math.round(product.life * mean(product.fresh)));
  }

  function target(sales, today, product, policy) {
    const { lead } = product;
    if (policy === 'base' || policy === 'life') {
      const life = usableDays(product);
      let factor = 1.5;
      if (policy === 'life') {
        if (life === 1) factor = 1;
        if (life === 2) factor = 1.3;
        if (life >= 5) factor = 2;
      }
      return Math.ceil(factor * mean(sales.slice(today - 27, today + 1)));
    }
    // Последние восемь таких же дней недели, что и день поставки.
    const samples = Array.from({ length: 8 }, (_, i) => sales[today + lead - 7 * (i + 1)]);
    return Math.ceil(quantile(samples, policy / 100));
  }

  function order(sales, today, product, policy, onHand, incoming) {
    const { lead, pack, minimum } = product;
    const goal = target(sales, today, product, policy);
    // Оцениваем остаток к поставке, включая уже заказанные партии.
    let projected = onHand.map((lot) => ({ ...lot }));
    for (let t = today + 1; t < today + lead; t++) {
      if (incoming[t]) projected.push({ ...incoming[t] });
      const expected = Math.round(mean(sales.slice(today - 27, today + 1)));
      projected = trade(projected, t, expected).remain;
    }
    const need = goal - total(projected.map((lot) => lot.qty));
    return need > 0 ? Math.ceil(Math.max(minimum, need) / pack) * pack : 0;
  }

  const policies = ['base', 'life', 70, 80, 90, 95, 100];
  const october = 273,
    november = 304;
  function replay(series, product, policy, start = november, end = 365, detail = false) {
    // Один и тот же срок и день поставки для всех правил. Сентябрь служит разогревом.
    const life = usableDays(product);
    const incoming = {};
    let opening = 0,
      lots = [],
      expired = 0,
      lost = 0,
      demand = 0,
      received = 0;
    const log = [];
    for (let t = 243; t < end; t++) {
      if (t === start) opening = total(lots.map((lot) => lot.qty));
      const delivery = incoming[t]?.qty || 0;
      if (delivery) lots.push(incoming[t]);
      const result = trade(lots, t, series.demand[t]);
      lots = result.remain;
      const qty = order(series.sales, t, product, policy, lots, incoming);
      const due = t + product.lead;
      if (qty) incoming[due] = { qty, until: due + life - 1 };
      if (t < start) continue;
      demand += series.demand[t];
      expired += result.expired;
      lost += result.lost;
      received += delivery;
      if (detail)
        log.push({
          date: new Date(Date.UTC(2025, 0, t + 1)).toISOString().slice(0, 10),
          delivery,
          sold: series.demand[t] - result.lost,
          lost: result.lost,
          expired: result.expired,
          balance: total(lots.map((lot) => lot.qty)),
          order: qty,
        });
    }
    const cost = expired * product.cost + lost * (product.price - product.cost);
    return {
      expired,
      lost,
      demand,
      received,
      cost,
      opening,
      closing: total(lots.map((lot) => lot.qty)),
      log,
    };
  }

  function aggregate(rows) {
    const sums = {};
    for (const field of ['expired', 'lost', 'demand', 'received', 'cost', 'opening', 'closing']) {
      sums[field] = total(rows.map((r) => r[field]));
    }
    sums.fill = sums.demand ? 1 - sums.lost / sums.demand : 1;
    return sums;
  }

  function compare(data, seed, policy, store = '', category = '', start = november, end = 365) {
    const rows = [];
    for (const [key, series] of Object.entries(data.worlds[seed])) {
      const [shop, sku] = key.split('/');
      const product = data.products[sku];
      if ((store && store !== shop) || (category && product.category !== category)) continue;
      const result = replay(series, product, policy, start, end);
      rows.push({ key, shop, sku, ...result });
    }
    return { rows, ...aggregate(rows) };
  }

  // История списаний выбранного товара. Для планирования используются только продажи.
  function readHistory(text) {
    const lines = text
      .replace(/^\uFEFF/, '')
      .trim()
      .split(/\r?\n/);
    const separator = lines[0].includes(';') ? ';' : ',';
    if (lines[0].trim() !== ['date', 'sold', 'expired'].join(separator))
      throw Error('Ожидаются столбцы date, sold, expired в этом порядке.');
    if (lines.length < 15 || lines.length > 367)
      throw Error('Нужно от 14 до 366 дней продаж одного товара.');
    let last = null;
    return lines.slice(1).map((line, i) => {
      const cols = line.split(separator).map((x) => x.trim());
      const [date, sold, expired] = cols;
      const t = Date.parse(date + 'T00:00:00Z');
      if (
        cols.length !== 3 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(t) ||
        new Date(t).toISOString().slice(0, 10) !== date ||
        (last !== null && t !== last + 86400000)
      )
        throw Error('Проверьте дату и непрерывность ряда в строке ' + (i + 2) + '.');
      if (![sold, expired].every((v) => /^\d{1,5}$/.test(v)))
        throw Error('Продажи и списания должны быть целыми от 0 до 99999. Строка ' + (i + 2) + '.');
      last = t;
      return { date, sold: Number(sold), expired: Number(expired) };
    });
  }

  // Разовая поставка утром. Без новых поставок до конца срока годности.
  function plan(history, { stock, left, life, pack, cost, price, proposed }) {
    const windows = [];
    for (let i = 0; i + life <= history.length; i++) {
      let old = stock,
        extraDemand = 0;
      for (let j = 0; j < life; j++) {
        const demand = history[i + j].sold;
        const fromStock = j < left ? Math.min(demand, old) : 0;
        old -= fromStock;
        extraDemand += demand - fromStock;
      }
      windows.push({ expired: old, need: extraDemand });
    }
    const outcome = (qty) => {
      const expired = mean(windows.map((w) => w.expired + Math.max(qty - w.need, 0)));
      const lost = mean(windows.map((w) => Math.max(w.need - qty, 0)));
      return { qty, expired, lost, cost: expired * cost + lost * (price - cost) };
    };
    // Выпуклая кусочно-линейная функция. Проверяем соседние кратности у точек излома.
    const quantities = new Set([0]);
    for (const w of windows) {
      quantities.add(Math.floor(w.need / pack) * pack);
      quantities.add(Math.ceil(w.need / pack) * pack);
    }
    const options = [...quantities].sort((a, b) => a - b).map(outcome);
    const best = options.reduce((a, b) => (b.cost < a.cost - 1e-8 ? b : a));
    return { best, proposed: outcome(proposed), count: windows.length };
  }

  return {
    rank,
    evaluate,
    trade,
    usableDays,
    target,
    order,
    replay,
    compare,
    aggregate,
    readHistory,
    plan,
    policies,
    october,
    november,
    total,
  };
})();
if (typeof module !== 'undefined') module.exports = Shelf;
