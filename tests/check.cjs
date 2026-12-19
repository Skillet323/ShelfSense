const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const S = require('../assets/logic.js');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const data = (file) =>
  JSON.parse(
    read('data/' + file + '.js')
      .trim()
      .split(' = ')[1]
      .slice(0, -1),
  );
const fresh = data('fresh'),
  supply = data('supply');
const report = JSON.parse(read('reports/experiment.json'));

test('Результат по всем дням совпадает с независимым ранжированием в SQL', () => {
  for (const result of S.evaluate(fresh.days, 5)) {
    assert.deepEqual(
      result.byDay.map((d) => [d.date, d.checked, d.hits]),
      fresh.audit.methods[result.method],
    );
  }
});

test('Метки тестовой недели не влияют на порядок позиций', () => {
  const rows = fresh.days['2024-06-26'][12];
  const flipped = rows.map((r) => [...r.slice(0, -1), 1 - r[8]]);
  for (const method of ['gap', 'model', 'rate']) {
    const ids = (data) => S.rank(data, method, 5).map((r) => r[0]);
    assert.deepEqual(ids(rows), ids(flipped));
  }
  assert.equal(S.rank([], 'gap', 3).length, 0);
});

test('Сначала продаётся товар, который раньше испортится', () => {
  const lots = [
    { qty: 8, until: 6 },
    { qty: 5, until: 4 },
  ];
  const today = S.trade(lots, 4, 3);
  assert.deepEqual(today, { lost: 0, expired: 2, remain: [{ qty: 8, until: 6 }] });
  assert.deepEqual(S.trade(today.remain, 5, 11), { lost: 3, expired: 0, remain: [] });
});

test('Ни прогноз, ни сделанный заказ не используют будущие наблюдения', () => {
  const series = supply.worlds[42]['DS-01/SKU-018'];
  const p = supply.products['SKU-018'];
  const changed = { sales: series.sales.slice(), demand: series.demand.slice() };
  changed.sales.fill(5000, 312);
  changed.demand.fill(10000, 312);
  for (const mode of S.policies) {
    const logs = (s) => S.replay(s, p, mode, 304, 320, true).log.slice(0, 8);
    assert.deepEqual(logs(series), logs(changed));
  }
});

test('Баланс, срок поставки, размер упаковки и сводные показатели во всех сценариях', () => {
  for (const row of report.tests) {
    const r = S.compare(supply, row.seed, row.policy);
    for (const key of ['expired', 'demand', 'received', 'lost', 'cost', 'closing', 'opening', 'fill'])
      assert.equal(r[key], row[key]);
    for (const item of r.rows) {
      assert.equal(item.opening + item.received, item.closing + item.expired + item.demand - item.lost);
      assert.ok(item.expired >= 0 && item.lost >= 0 && item.demand >= item.lost);
    }
  }
  for (const [key, series] of Object.entries(supply.worlds[42])) {
    const p = supply.products[key.split('/')[1]];
    const { log } = S.replay(series, p, 'life', 304, 365, true);
    for (let i = 0; i < log.length; i++) {
      const row = log[i];
      assert.equal(row.order % p.pack, 0);
      assert.ok(row.order === 0 || row.order >= p.minimum);
      if (i >= p.lead) assert.equal(row.delivery, log[i - p.lead].order);
    }
  }
});

test('Октябрьский выбор и полные результаты воспроизводимы', () => {
  const options = report.validations.filter((x) => x.fill >= 0.97).sort((a, b) => a.cost - b.cost);
  assert.equal(options[0].policy, data('selection'));
  for (const expected of report.validations) {
    const result = S.aggregate(
      Object.keys(supply.worlds).map((seed) =>
        S.compare(supply, seed, expected.policy, '', '', 273, 304),
      ),
    );
    assert.deepEqual({ policy: expected.policy, ...result }, expected);
  }
});

test('Парсер отклоняет пропуски дат и отрицательные количества', () => {
  const text = read('examples/history.csv');
  assert.equal(text, data('example'));
  assert.equal(S.readHistory(text.replaceAll(',', ';')).length, 28);
  assert.throws(() => S.readHistory(text.replace('11-02', '11-01')));
  assert.throws(() => S.readHistory(text.replace(',24,', ',-1,')));
  assert.throws(() => S.readHistory('date,sold,expired\n2025-11-02,0,1'));
});

test('Оптимальный заказ совпадает с полным перебором на короткой истории', () => {
  const history = S.readHistory(data('example'));
  for (const pack of [1, 6, 12]) {
    const p = { stock: 12, left: 1, life: 3, pack, cost: 45, price: 90, proposed: 84 };
    const result = S.plan(history, p);
    let minimum = Infinity;
    for (let q = 0; q <= 150; q += pack) {
      let sum = 0;
      for (let i = 0; i + 3 <= history.length; i++) {
        const first = history[i].sold;
        const need = Math.max(0, first - p.stock) + history[i + 1].sold + history[i + 2].sold;
        sum += (Math.max(0, p.stock - first) + Math.abs(q - need)) * 45;
      }
      minimum = Math.min(sum / 26, minimum);
    }
    assert.ok(Math.abs(minimum - result.best.cost) < 1e-8);
  }
  const empty = history.map((r) => ({ ...r, sold: 0 }));
  const r = S.plan(empty, { stock: 3, left: 1, life: 1, pack: 6, cost: 15, price: 20, proposed: 12 });
  assert.equal(r.best.qty, 0);
  assert.equal(r.best.expired, 3);
});
