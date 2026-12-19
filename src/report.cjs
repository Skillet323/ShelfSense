// Контрольный расчёт без браузера. Применяется тот же движок, что на странице закупок.
const fs = require('node:fs');
const path = require('node:path');
const S = require('../assets/logic.js');
const root = path.join(__dirname, '..');
const read = (file) =>
  JSON.parse(
    fs
      .readFileSync(path.join(root, 'data', file + '.js'), 'utf8')
      .trim()
      .split(' = ')[1]
      .slice(0, -1),
  );
const fresh = read('fresh'),
  data = read('supply');
const summary = { validations: [], tests: [] };
for (const k of [1, 3, 5, 10]) {
  const result = S.evaluate(fresh.days, k);
  summary['top' + k] = result.map(({ method, checked, hits, precision }) => ({
    method,
    checked,
    hits,
    precision,
  }));
}
for (const policy of S.policies) {
  const rows = Object.keys(data.worlds).map((seed) =>
    S.compare(data, seed, policy, '', '', S.october, S.november),
  );
  summary.validations.push({ policy, ...S.aggregate(rows) });
}
const options = summary.validations.filter((x) => x.fill >= 0.97);
summary.selected = options.sort((a, b) => a.cost - b.cost)[0]?.policy || 'base';
for (const seed of Object.keys(data.worlds)) {
  for (const policy of S.policies) {
    const { rows, ...result } = S.compare(data, seed, policy);
    summary.tests.push({ seed, policy, ...result });
  }
}
summary.byPolicy = S.policies.map((policy) => ({
  policy,
  ...S.aggregate(summary.tests.filter((row) => row.policy === policy)),
}));
summary.categories = [];
const groups = new Set(Object.values(data.products).map((product) => product.category));
for (const category of groups) {
  for (const policy of ['base', summary.selected]) {
    const rows = Object.keys(data.worlds).map((seed) => S.compare(data, seed, policy, '', category));
    summary.categories.push({ category, policy, ...S.aggregate(rows) });
  }
}
console.table(summary.top5);
console.table(summary.validations);
console.table(summary.byPolicy);
fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
fs.writeFileSync(path.join(root, 'reports', 'experiment.json'), JSON.stringify(summary, null, 2) + '\n');
fs.writeFileSync(
  path.join(root, 'data', 'selection.js'),
  'const SELECTED = ' + JSON.stringify(summary.selected) + ';\n',
);
