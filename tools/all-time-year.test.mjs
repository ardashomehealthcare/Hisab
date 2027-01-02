import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { loadAppCode } from './test-source.mjs';

const CODE = loadAppCode();

function makeContext(dbSeed = {}) {
  const elements = new Map();
  const makeEl = () => ({
    value: '',
    checked: false,
    textContent: '',
    innerHTML: '',
    className: '',
    options: [],
    dataset: {},
    style: {},
    hidden: false,
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return ''; },
    appendChild() {},
    querySelector() { return makeEl(); },
    querySelectorAll() { return []; },
    insertAdjacentHTML(_w, html) { this.innerHTML += String(html || ''); }
  });
  const getEl = key => {
    if (!elements.has(key)) elements.set(key, makeEl());
    return elements.get(key);
  };
  const store = {};
  const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  const document = {
    getElementById: id => getEl('#' + id),
    querySelector: sel => getEl(sel),
    querySelectorAll: () => [],
    addEventListener() {},
    documentElement: { setAttribute() {}, getAttribute() { return ''; } },
    body: makeEl(),
    readyState: 'loading'
  };
  const windowObj = {
    HISAB_GOOGLE_CLIENT_ID: '',
    HISAB_SPREADSHEET_ID: '',
    HISAB_BACKUP_SPREADSHEET_ID: '',
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document,
    localStorage,
    location: { href: 'https://example.test/Hisab/', protocol: 'https:', search: '', hash: '' }
  };
  const ctx = vm.createContext({
    window: windowObj,
    document,
    localStorage,
    navigator: { language: 'en-IN', onLine: true },
    location: windowObj.location,
    console,
    Date,
    Intl,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    RegExp,
    Promise,
    Error,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    URL,
    URLSearchParams
  });
  vm.runInContext(CODE, ctx, { filename: 'hisab-app.js' });
  ctx.__seed = dbSeed;
  vm.runInContext(`
    DB = {
      employees: (__seed.employees || []).slice(),
      dutyLeave: (__seed.dutyLeave || []).slice(),
      payments: (__seed.payments || []).slice(),
      receipts: (__seed.receipts || []).slice(),
      expenses: (__seed.expenses || []).slice()
    };
  `, ctx);
  return { ctx, getEl };
}

test('allTimeByYear groups receipts, payments and expenses by calendar year newest-first', () => {
  const { ctx } = makeContext({
    receipts: [
      { id: 'r1', date: '2025-12-31', amount: 10000, client: 'A' },
      { id: 'r2', date: '2026-01-01', amount: 25000, client: 'B' },
      { id: 'r3', date: '2026-06-15', amount: 15000, client: 'C' },
      { id: 'r4', date: '', savedAt: '2025-03-10T10:00:00Z', amount: 5000, client: 'D' },
      { id: 'r5', date: '15/08/2024', amount: 8000, client: 'E' }
    ],
    payments: [
      { id: 'p1', date: '2025-05-01', amount: 6000, empName: 'E1' },
      { id: 'p2', date: '2026-02-01', amount: 30000, empName: 'E2' },
      { id: 'p3', date: '', savedAt: '', amount: 2000, empName: 'E3' }
    ],
    expenses: [
      { id: 'x1', date: '2025-11-20', amount: 1000, item: 'Travel' },
      { id: 'x2', date: '2026-04-10', amount: 15000, item: 'Supplies' }
    ]
  });

  const result = JSON.parse(JSON.stringify(vm.runInContext('allTimeByYear()', ctx)));
  assert.deepEqual(result.years.map(y => y.year), ['2026', '2025', '2024', 'Undated']);

  assert.deepEqual(result.years[0], { year: '2026', inn: 40000, out: 30000, exp: 15000, paidOut: 45000, profit: -5000 });
  assert.deepEqual(result.years[1], { year: '2025', inn: 15000, out: 6000, exp: 1000, paidOut: 7000, profit: 8000 });
  assert.deepEqual(result.years[2], { year: '2024', inn: 8000, out: 0, exp: 0, paidOut: 0, profit: 8000 });
  assert.deepEqual(result.years[3], { year: 'Undated', inn: 0, out: 2000, exp: 0, paidOut: 2000, profit: -2000 });

  assert.deepEqual(result.totals, { inn: 63000, out: 38000, exp: 16000, paidOut: 54000, profit: 9000 });
  assert.equal(result.years.reduce((s, y) => s + y.inn, 0), result.totals.inn);
  assert.equal(result.years.reduce((s, y) => s + y.paidOut, 0), result.totals.paidOut);
  assert.equal(result.years.reduce((s, y) => s + y.profit, 0), result.totals.profit);
});

test('renderDash fills summary stats, year rows and All Years Total footer', () => {
  const { ctx, getEl } = makeContext({
    receipts: [
      { id: 'r1', date: '2025-12-31', amount: 12000, client: 'A' },
      { id: 'r2', date: '2026-01-01', amount: 10000, client: 'B' }
    ],
    payments: [
      { id: 'p1', date: '2026-01-02', amount: 14000, empName: 'E1' }
    ],
    expenses: [
      { id: 'x1', date: '2025-07-07', amount: 2000, item: 'Misc' }
    ]
  });

  vm.runInContext('renderDash()', ctx);

  assert.equal(getEl('#dInAll').textContent, '₹22,000');
  assert.equal(getEl('#dOutAll').textContent, '₹16,000');
  assert.equal(getEl('#dPrAll').textContent, '₹6,000');
  assert.equal(getEl('#dPrAll').className, 'val pos');

  const body = getEl('#allTimeYearTable tbody').innerHTML;
  assert.ok(body.indexOf('<b>2026</b>') < body.indexOf('<b>2025</b>'), '2026 should appear before 2025');
  assert.match(body, /right money neg">₹-4,000/);
  assert.match(body, /right money pos">₹10,000/);

  const foot = getEl('#allTimeYearTable tfoot').innerHTML;
  assert.match(foot, /All Years Total/);
  assert.match(foot, /₹22,000/);
  assert.match(foot, /₹16,000/);
  assert.match(foot, /₹6,000/);
});

test('renderDash handles empty books gracefully', () => {
  const { ctx, getEl } = makeContext({});
  vm.runInContext('renderDash()', ctx);
  assert.equal(getEl('#dInAll').textContent, '₹0');
  assert.equal(getEl('#dOutAll').textContent, '₹0');
  assert.equal(getEl('#dPrAll').textContent, '₹0');
  assert.match(getEl('#allTimeYearTable tbody').innerHTML, /No money entries yet\./);
  assert.equal(getEl('#allTimeYearTable tfoot').innerHTML, '');
});
