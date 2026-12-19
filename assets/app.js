'use strict';

const $ = (id) => document.getElementById(id);
const num = (x, places = 0) =>
  x.toLocaleString('ru-RU', {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });
const pct = (x, places = 1) => num(x * 100, places) + '%';
const delta = (x) => (x > 0 ? '+' : '') + num(x);
const short = (date) => date.slice(8) + '.' + date.slice(5, 7);
const names = { model: 'С учётом паузы', rate: 'По истории', gap: 'По длине паузы' };
const palette = ['#108460', '#536ab9', '#d48530'];
const weeks = Object.keys(FRESH.days);
const categories = {
  dairy: 'Молочные продукты',
  bakery: 'Выпечка',
  eggs_protein: 'Яйца и тофу',
  fruits: 'Фрукты',
  vegetables: 'Овощи',
};
const methods = { base: 'Среднее × 1,5', life: 'По сроку годности' };
const label = (policy) => methods[policy] || 'Квантиль ' + policy + '%';

function addOptions(id, values, describe = String) {
  for (const value of values) $(id).add(new Option(describe(value), value));
}

function table(headers, rows) {
  const cells = (line, tag) =>
    '<tr>' + line.map((s) => '<' + tag + '>' + s + '</' + tag + '>').join('') + '</tr>';
  return (
    '<div class="table"><table><thead>' +
    cells(headers, 'th') +
    '</thead><tbody>' +
    rows.map((row) => cells(row, 'td')).join('') +
    '</tbody></table></div>'
  );
}

function metrics(id, values) {
  $(id).innerHTML = values
    .map(
      ([name, value, note]) =>
        `<div class="metric"><span>${name}</span><strong>${value}</strong><p>${note}</p></div>`,
    )
    .join('');
}

function save(file, content) {
  const blob = new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

function csv(name, headers, rows) {
  save(name + '.csv', [headers, ...rows].map((row) => row.join(';')).join('\r\n') + '\r\n');
}

function drawWeek(series) {
  const values = series.flatMap((s) => s.byDay.map((d) => d.precision));
  const lo = Math.floor(Math.min(...values) * 10) / 10;
  const hi = Math.ceil(Math.max(...values) * 10) / 10;
  const x = (i) => 45 + 92 * i;
  const y = (v) => 12 + (148 * (hi - v)) / (hi - lo);
  let svg = '';
  for (let i = 0; i <= 4; i++) {
    const pos = 12 + i * 37;
    svg += `<text x="0" y="${pos + 4}">${pct(hi - (i * (hi - lo)) / 4, 0)}</text>
      <path d="M45 ${pos}H597" stroke="#e1e9e4"/>`;
  }
  series.forEach((s, j) => {
    const coords = s.byDay.map((d, i) => x(i) + ',' + y(d.precision)).join(' ');
    svg += `<polyline points="${coords}" fill="none" stroke="${palette[j]}"
      stroke-width="${j ? 2 : 3.5}" stroke-linejoin="round"/>`;
  });
  weeks.forEach((date, i) => {
    svg += `<g class="point" data-index="${i}" tabindex="0" role="button"
        aria-label="Выбрать ${short(date)}">
      <text x="${x(i)}" y="188" text-anchor="middle">${short(date)}</text>
      <rect x="${x(i) - 38}" y="0" width="76" height="172" fill="transparent"/>`;
    series.forEach((s, j) => {
      svg += `<circle cx="${x(i)}" cy="${y(s.byDay[i].precision)}" r="4.4"
          fill="${palette[j]}" stroke="white" stroke-width="1.5"/>`;
    });
    svg += '</g>';
  });
  $('legend').innerHTML = series
    .map((s, i) => `<span><i style="background:${palette[i]}"></i>${names[s.method]}</span>`)
    .join('');
  $('chart').innerHTML = `<svg viewBox="0 0 624 196" aria-label="Точность по дням">${svg}</svg>`;
  $('hover').textContent = 'Выберите день на графике, чтобы открыть его список проверок.';
  for (const point of document.querySelectorAll('.point')) {
    const i = Number(point.dataset.index);
    point.onfocus = point.onmouseenter = () => {
      $('hover').textContent =
        short(weeks[i]) +
        '   ·   ' +
        series.map((s) => names[s.method] + ' ' + pct(s.byDay[i].precision)).join('   /   ');
    };
    point.onclick = () => {
      $('day').value = weeks[i];
      updateQueue();
      $('queue').scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    point.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') point.onclick();
    };
  }
}

function updateRisk() {
  const k = Number($('limit').value);
  const series = Shelf.evaluate(FRESH.days, k);
  const [main, history, simple] = series;
  const cases = Shelf.total(FRESH.audit.available.map((row) => row[2]));
  metrics('metrics', [
    ['Точность отбора', pct(main.precision), 'С учётом паузы в продажах'],
    ['Подтверждено', num(main.hits), 'из ' + num(main.checked) + ' проверок'],
    ['Дополнительно', delta(main.hits - simple.hits), 'к отбору по длине паузы'],
    ['Полнота', pct(main.hits / cases), 'из ' + num(cases) + ' случаев по сети'],
  ]);
  drawWeek(series);
  $('method-bars').innerHTML = series
    .map(
      (s, i) =>
        `<div class="key">${names[s.method]}<b>${pct(s.precision)}</b></div>
     <div class="track"><i style="width:${100 * s.precision}%;background:${palette[i]}"></i></div>`,
    )
    .join('');
  $('compare').textContent =
    `При одинаковом лимите метод с учётом паузы нашёл на ${num(main.hits - history.hits)} случаев больше, чем отбор по истории товара.`;
  $('export-week').onclick = () =>
    csv(
      'week',
      ['Дата', 'Лимит', 'Метод', 'Проверок', 'Подтверждено'],
      series.flatMap((s) => s.byDay.map((d) => [d.date, k, names[s.method], d.checked, d.hits])),
    );
  updateQueue();
}

let revealed = false;
function updateQueue(reset = true) {
  if (reset) revealed = false;
  const day = $('day').value,
    shop = $('shop').value,
    method = $('method').value;
  const all = FRESH.days[day][shop] || [];
  const selected = Shelf.rank(all, method, Number($('limit').value));
  const header = ['Товар', 'Категория', 'Без продаж', 'Дефицит после паузы¹', 'Оценка риска'];
  if (revealed) header.push('Факт с 16:00');
  const rows = selected.map(([id, cat, gap, n, hits, nb, hb, score, fact]) => {
    const row = [
      `<b>№ ${id}</b>`,
      cat,
      gap + ' ч',
      n ? hits + ' из ' + n : 'нет истории',
      pct(score / 1e6),
    ];
    if (revealed) row.push(fact ? '<b>Нет в наличии</b>' : 'В наличии');
    return row;
  });
  $('reveal').textContent = revealed ? 'Скрыть факт' : 'Показать факт';
  $('queue').innerHTML = rows.length
    ? table(header, rows) +
      '<p class="note">¹ Число случаев отсутствия товара за 90 дней среди дней без продаж с 14:00 до 16:00. Кандидатов за выбранный день — ' +
      all.length +
      '.</p>'
    : '<p class="hint">В этот день нет товаров с двухчасовой паузой в продажах.</p>';
  $('export-risk').disabled = !rows.length;
  $('export-risk').onclick = () =>
    csv(
      'check-' + shop + '-' + day,
      [
        'Дата',
        'Магазин',
        'Метод',
        'Товар',
        'Категория',
        'Пауза, ч',
        'Дней с паузой',
        'Случаи',
        'Риск, %',
        ...(revealed ? ['Дефицит'] : []),
      ],
      selected.map((r) => [
        day,
        shop,
        names[method],
        r[0],
        r[1],
        r[2],
        r[3],
        r[4],
        num(r[7] / 10000, 2),
        ...(revealed ? [r[8]] : []),
      ]),
    );
}

const seeds = [42, 1, 2, 3, 4];
function updateSupply() {
  const subset = $('seed').value ? [Number($('seed').value)] : seeds;
  const store = $('outlet').value,
    category = $('category').value;
  const policy = Number($('policy').value) || $('policy').value;
  const trials = subset.map((seed) => ({
    seed,
    base: Shelf.compare(SUPPLY, seed, 'base', store, category),
    test: Shelf.compare(SUPPLY, seed, policy, store, category),
  }));
  const base = Shelf.aggregate(trials.map((t) => t.base));
  const test = Shelf.aggregate(trials.map((t) => t.test));
  metrics('purchase-metrics', [
    ['Списано, шт.', num(test.expired), 'В базе ' + num(base.expired)],
    ['Недопродано, шт.', num(test.lost), 'В базе ' + num(base.lost)],
    ['Спрос покрыт', pct(test.fill, 2), 'В базе ' + pct(base.fill, 2)],
    ['Потери, ₹', num(test.cost), 'В базе ' + num(base.cost)],
  ]);
  $('worlds').innerHTML = table(
    ['Сценарий', 'Списано в базе', 'Списано по правилу', 'Недопродано', 'Спрос покрыт', 'Потери, ₹'],
    trials.map(({ seed, base: b, test: t }) => [
      '№ ' + seed,
      num(b.expired),
      `<b>${num(t.expired)}</b>`,
      num(t.lost),
      pct(t.fill, 2),
      num(t.cost),
    ]),
  );
  const change = base.expired ? ' (' + pct((test.expired - base.expired) / base.expired) + ')' : '';
  $('tradeoff').textContent =
    `По сравнению с базой списания изменились на ${delta(test.expired - base.expired)} шт.${change}. Недопродажи изменились на ${delta(test.lost - base.lost)} шт. Остаток на конец периода составил ${num(test.closing)} шт. против ${num(base.closing)} шт. в базе.`;
  $('groups').hidden = Boolean(category);
  if (!category) {
    const groupRows = Object.entries(categories).map(([id, name]) => {
      const byGroup = (mode) =>
        Shelf.aggregate(
          trials.flatMap((t) => t[mode].rows.filter((row) => SUPPLY.products[row.sku].category === id)),
        );
      const a = byGroup('base'),
        b = byGroup('test');
      const difference = (value) => {
        const color = value > 0 ? 'warn' : 'ok';
        return `<span class="${color}">${delta(value)}</span>`;
      };
      return [
        name,
        difference(b.expired - a.expired),
        difference(b.lost - a.lost),
        pct(b.fill, 2),
        difference(b.cost - a.cost),
      ];
    });
    $('breakdown').innerHTML = table(
      ['Категория', 'Δ списаний, шт.', 'Δ недопродаж, шт.', 'Спрос покрыт', 'Δ потерь, ₹'],
      groupRows,
    );
  }
  const previous = $('item').value;
  $('item').replaceChildren();
  const items = trials.flatMap((t) => t.test.rows.map((r) => [t.seed, ...r.key.split('/')].join('/')));
  addOptions('item', items, (key) => {
    const [seed, shop, sku] = key.split('/');
    return '№ ' + seed + ' · ' + shop + ' · ' + SUPPLY.products[sku].name;
  });
  if (items.includes(previous)) $('item').value = previous;
  else if (items.includes('42/DS-01/SKU-032')) $('item').value = '42/DS-01/SKU-032';
  $('export-supply').onclick = () =>
    csv(
      'orders',
      [
        'Сценарий',
        'Магазин',
        'Товар',
        'Правило',
        'Спрос',
        'Списано',
        'Недопродано',
        'Потери INR',
        'База списано',
        'База недопродано',
        'База потери INR',
        'Остаток в начале',
        'Поставки',
        'Остаток в конце',
      ],
      trials.flatMap((t) =>
        t.test.rows.map((r, i) => [
          t.seed,
          r.shop,
          r.sku,
          label(policy),
          r.demand,
          r.expired,
          r.lost,
          r.cost,
          t.base.rows[i].expired,
          t.base.rows[i].lost,
          t.base.rows[i].cost,
          r.opening,
          r.received,
          r.closing,
        ]),
      ),
    );
  updateItem();
}

function updateItem() {
  const [seed, shop, sku] = $('item').value.split('/');
  const product = SUPPLY.products[sku];
  const series = SUPPLY.worlds[seed][shop + '/' + sku];
  const policy = Number($('policy').value) || $('policy').value;
  const r = Shelf.replay(series, product, policy, Shelf.november, 365, true);
  const header = ['Дата', 'Поставка', 'Продажи', 'Не хватило', 'Списано', 'Остаток', 'Заказ вечером'];
  const rows = r.log.map((d) => Object.values(d));
  $('detail').innerHTML =
    `<p>Срок при приёмке — ${Shelf.usableDays(product)} дн., поставка через ${product.lead} дн., упаковка — ${product.pack} шт. В начале периода — ${r.opening} шт.</p>` +
    table(header, rows) +
    `<p class="note">За 61 день по этому правилу списано ${r.expired} шт. В исходном синтетическом журнале — ${series.expired} шт. В нём действуют другие условия поставок и продаж.</p>`;
  $('export-log').onclick = () => csv([seed, shop, sku].join('-'), header, rows);
}

let historyRows;
function loadHistory(text, name) {
  historyRows = Shelf.readHistory(text);
  $('file-label').textContent = name;
  $('history').textContent =
    `${historyRows.length} дн. · Продано ${num(Shelf.total(historyRows.map((r) => r.sold)))} шт. · Списано ${num(Shelf.total(historyRows.map((r) => r.expired)))} шт.`;
  $('file-error').textContent = '';
  calculate();
}

function calculate() {
  const form = $('params');
  const values = Object.fromEntries([...new FormData(form)].map(([key, v]) => [key, Number(v)]));
  const { price, cost, left, life, pack, proposed } = values;
  let error = '';
  if (!form.checkValidity()) error = 'Проверьте диапазоны значений в полях.';
  else if (price <= cost) error = 'Цена продажи должна быть выше закупочной цены.';
  else if (left > life && values.stock) error = 'Срок старой партии должен быть не длиннее срока новой.';
  else if (proposed % pack) error = 'План заказа должен быть кратен размеру упаковки.';
  $('plan-error').textContent = error;
  $('result').replaceChildren();
  if (error) return;
  const { best, proposed: current, count } = Shelf.plan(historyRows, values);
  $('result').innerHTML =
    `<small>Рекомендуемая поставка</small><div class="big">${num(best.qty)} шт.</div>
    <p>${num(best.qty / pack)} уп. по ${pack} шт. · По ${count} отрезкам истории</p>` +
    table(
      ['В среднем', 'Ваш план', 'Расчёт'],
      [
        ['Заказ, шт.', num(current.qty), num(best.qty)],
        ['Просрочка, шт.', num(current.expired, 1), num(best.expired, 1)],
        ['Не хватит, шт.', num(current.lost, 1), num(best.lost, 1)],
        ['Потери, ₽', num(current.cost, 2), num(best.cost, 2)],
      ],
    ) +
    `<p class="hint">Разница в ожидаемых потерях — ${num(Math.max(0, current.cost - best.cost), 2)} ₽ на партию. В расчёт входят стоимость списаний и упущенная маржа.</p>`;
}

function openTab() {
  const tab = ['supply', 'plan', 'about'].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : 'risk';
  document.querySelectorAll('main section').forEach((section) => {
    section.hidden = section.id !== tab;
  });
  document.querySelectorAll('nav a').forEach((link) => {
    if (link.hash === '#' + tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (tab === 'supply' && !$('item').value) updateSupply();
  window.scrollTo(0, 0);
}

addOptions(
  'limit',
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  (k) => 'До ' + k + (k === 1 ? ' позиции' : ' позиций'),
);
$('limit').value = '5';
addOptions(
  'shop',
  Array.from({ length: 898 }, (_, i) => i),
  (n) => '№ ' + n,
);
$('shop').value = '12';
addOptions('day', weeks, (d) => short(d) + '.2024');
$('limit').onchange = updateRisk;
for (const field of ['shop', 'day', 'method']) $(field).onchange = () => updateQueue();
$('reveal').onclick = () => {
  revealed = !revealed;
  updateQueue(false);
};

addOptions('seed', seeds, (seed) => '№ ' + seed);
addOptions('outlet', ['DS-01', 'DS-02', 'DS-03', 'DS-04']);
addOptions('category', Object.keys(categories), (x) => categories[x]);
addOptions('policy', Shelf.policies, label);
$('policy').value = SELECTED;
for (const field of ['seed', 'outlet', 'category', 'policy']) $(field).onchange = updateSupply;
$('item').onchange = updateItem;
$('file').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 100000) throw Error('Размер файла должен быть до 100 КБ.');
    loadHistory(await file.text(), file.name);
  } catch (error) {
    $('file-error').textContent = error.message + ' Сохранён предыдущий набор.';
  } finally {
    e.target.value = '';
  }
};
$('sample').onclick = () => save('history.csv', SAMPLE);
$('params').onsubmit = (e) => {
  e.preventDefault();
  calculate();
};
$('params').oninput = calculate;
$('reset').onclick = () => {
  $('params').reset();
  loadHistory(SAMPLE, 'Пример · круассаны');
};
$('reset').onclick();
updateRisk();
window.onhashchange = openTab;
openTab();
if (location.protocol.startsWith('http')) {
  fetch('ShelfSense.zip', { method: 'HEAD' })
    .then((response) => {
      if (response.ok && response.headers.get('Content-Type') === 'application/zip')
        $('download').hidden = false;
    })
    .catch(() => {});
}
