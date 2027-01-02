import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildSchema, planUpgrade, checkDrift, draftMigration, isoToSerial, serialToIso, columnFormula } from '../public/assets/js/schema.js';
import { MemoryApi, GoogleApi, sheetIdFrom } from '../public/assets/js/sheets.js';
import { Store } from '../public/assets/js/store.js';
import { fillDemo, fillPartner } from '../public/assets/js/demo.js';
import * as C from '../public/assets/js/calc.js';
import * as W from '../public/assets/js/wizard.js';
import { fakeGoogle, auth, ID } from './fake-google.mjs';

const dir = new URL('../schema/migrations/', import.meta.url);
const migrations = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(new URL(f, dir))));
const latest = migrations.at(-1).version;
const fresh = async (m = migrations, opts = {}) => { const s = new Store(new MemoryApi(), m); await s.inspect(); await s.upgrade(opts); await s.load(); return s; };
const round = C.round2;
const plus = (...ops) => [...migrations, { version: latest + 1, name: 'test', description: 'test', ops }];

test('migration files are numbered in order and replay', () => {
  migrations.forEach((m, i) => assert.equal(m.version, i + 1));
  assert.equal(buildSchema(migrations).version, latest);
});
test('a blank sheet becomes a complete budget and the blank tab goes away', async () => {
  const s = await fresh();
  assert.equal(s.status, 'ok'); assert.ok(!s.state.tabs.Sheet1); assert.equal(s.log.length, latest);
  assert.equal(s.settings.debt_strategy, 'avalanche'); assert.ok(s.Envelopes.length > 10);
});
test('a sheet that already has content is refused', async () => {
  const api = new MemoryApi(); await api.write([{ range: 'Sheet1!A1', values: [['my data']] }]);
  const s = new Store(api, migrations); await s.inspect(); await assert.rejects(s.upgrade(), /not-empty/);
});
test('upgrade adds and renames columns and keeps the data', async () => {
  const s = await fresh(); await fillDemo(s); const n = s.Transactions.length, payee = s.Transactions[3].payee;
  const next = plus({ op: 'addColumn', tab: 'Transactions', column: { key: 'tags', header: 'Tags', type: 'text' } }, { op: 'renameColumn', tab: 'Transactions', key: 'payee', from: 'Payee', to: 'Merchant' });
  const up = new Store(s.api, next); assert.equal(await up.inspect(), 'outdated'); assert.equal(await up.upgrade(), 'ok'); await up.load();
  assert.equal(up.Transactions.length, n); assert.equal(up.Transactions[3].payee, payee); assert.equal(up.Transactions[3].tags, '');
  await up.update('Transactions', up.Transactions[3], { tags: 'x' }); await up.load(); assert.equal(up.Transactions[3].tags, 'x');
  const old = new Store(s.api, migrations); assert.equal(await old.inspect(), 'newer');
});
test('a failed upgrade changes nothing', async () => {
  const s = await fresh(); const before = JSON.stringify(await s.api.read(['Accounts!A:Z']));
  const up = new Store(s.api, plus({ op: 'addColumn', tab: 'Accounts', column: { key: 'x', header: 'X', type: 'text' } }, { op: 'cells', tab: 'Dashboard', at: 'A500', rows: [['too far']] }));
  await up.inspect(); await assert.rejects(up.upgrade()); assert.equal(JSON.stringify(await s.api.read(['Accounts!A:Z'])), before);
  assert.equal(await up.inspect(), 'outdated');
});
test('hand edits are detected, repaired, and can become a migration', async () => {
  const s = await fresh();
  const c = s.at('Accounts', 'institution'), L = String.fromCharCode(65 + c);
  await s.api.write([{ range: `Accounts!${L}1`, values: [['Bank name']] }]);
  assert.equal(await s.inspect(), 'broken'); assert.equal(s.drift.missingColumns[0].header, 'Institution'); assert.equal(s.drift.extraColumns[0].header, 'Bank name');
  const draft = draftMigration(s.schema, s.drift);
  assert.equal(await s.repair(), 'ok');
  const up = new Store(s.api, [...migrations, draft]); await up.inspect(); const cols = up.state.tabs.Accounts.headers.length;
  assert.equal(await up.upgrade(), 'ok'); assert.equal(up.state.tabs.Accounts.headers.length, cols, 'the existing column is adopted, not duplicated'); assert.equal(up.drift.extraColumns.length, 0);
});
test('writes follow a row that was moved or sorted in Google Sheets', async () => {
  const s = await fresh(); await fillDemo(s);
  const cells = [...s.api.sheets.values()].find((x) => x.props.title === 'Transactions').cells;
  const [head, ...rest] = cells; cells.splice(0, cells.length, head, ...rest.reverse());
  const t = s.Transactions[0]; await s.update('Transactions', t, { note: 'moved' }); await s.load();
  const hit = s.Transactions.filter((x) => x.note === 'moved'); assert.equal(hit.length, 1); assert.equal(hit[0].id, t.id);
});
test('adding, deleting and renaming keep rows aligned', async () => {
  const s = await fresh(); await fillDemo(s); const n = s.Transactions.length;
  const a = s.Transactions[2], b = s.Transactions[9];
  await Promise.all([s.remove('Transactions', a), s.update('Transactions', b, { amount: 1.23 }), s.add('Transactions', { id: 'new', date: '2026-01-31', type: 'expense', account: 'Visa', to_account: '', payee: '=1+1', amount: 5, envelope: 'Groceries', note: '', import_ref: '', updated_at: '' })]);
  await s.rename('Envelopes', s.Envelopes.find((e) => e.name === 'Groceries' && e.target), 'Food'); await s.load();
  assert.equal(s.Transactions.length, n); assert.equal(s.Transactions.find((t) => t.id === b.id).amount, 1.23);
  const added = s.Transactions.find((t) => t.id === 'new'); assert.equal(added.payee, '=1+1'); assert.equal(added.envelope, 'Food'); assert.equal(added.date, '2026-01-31');
  assert.ok(!s.Transactions.some((t) => t.envelope === 'Groceries'));
});
test('rows typed by hand without an ID get one', async () => {
  const s = await fresh(); const c = (k) => String.fromCharCode(65 + s.at('Transactions', k));
  await s.api.write([{ range: `Transactions!${c('date')}2`, values: [[46000]] }, { range: `Transactions!${c('amount')}2`, values: [[12]] }]);
  await s.load(); assert.ok(s.Transactions[0].id); const id = s.Transactions[0].id; await s.load(); assert.equal(s.Transactions[0].id, id);
});
test('balances: a transfer moves money once and interest raises a debt', () => {
  const acc = [{ name: 'A', opening_balance: 100 }, { name: 'V', opening_balance: -50 }];
  const tx = [{ type: 'transfer', account: 'A', to_account: 'V', amount: 30 }, { type: 'interest', account: 'V', amount: 2 }, { type: 'expense', account: 'V', amount: 10 }, { type: 'refund', account: 'V', amount: 4 }, { type: 'income', account: 'A', amount: 1 }];
  assert.deepEqual(C.balances(acc, tx), { A: 71, V: -28 });
});
test('envelopes carry over only when asked, and only from the start month', () => {
  const env = [{ name: 'a', carry: 'yes' }, { name: 'b', carry: 'no' }], months = ['2026-11-01', '2026-12-01', '2027-01-01'];
  const bud = months.flatMap((month) => env.map((e) => ({ month, envelope: e.name, assigned: 100 })));
  const tx = env.flatMap((e) => [{ date: '2026-11-05', type: 'expense', amount: 90, envelope: e.name }, { date: '2026-12-05', type: 'expense', amount: 60, envelope: e.name }, { date: '2027-01-05', type: 'expense', amount: 30, envelope: e.name }]);
  const [a, b] = C.envelopeMonth(env, bud, tx, '2027-01', '2026-12'); assert.equal(a.available, 110); assert.equal(b.available, 70);
});
test('debt plan: known loan, order, and minimums that never finish', () => {
  const d = (account, owed, rate, minimum) => ({ account, owed, rate, minimum, in_plan: 'yes' });
  const n = Math.ceil(-Math.log(1 - 5000 * 0.01 / 250) / Math.log(1.01)); assert.equal(C.debtPlan([d('x', 5000, 0.12, 250)]).months, n);
  const list = [d('low', 1000, 0.05, 50), d('high', 4000, 0.2, 100)];
  assert.equal(C.debtPlan(list, 200, 'avalanche').order[0].account, 'high'); assert.equal(C.debtPlan(list, 200, 'snowball').order[0].account, 'low');
  assert.ok(C.debtPlan(list, 200, 'avalanche').interest < C.debtPlan(list, 200, 'snowball').interest);
  assert.equal(C.debtPlan([d('x', 5000, 0.2, 50)]).months, null); assert.ok(!C.debtPlan([d('x', 5000, 0.2, 50)]).shrinking); const slow = C.debtPlan([d('x', 15243.53, 0.087, 117.79)]); assert.deepEqual([slow.months, slow.shrinking], [null, true]); assert.equal(C.debtPlan([]).months, 0);
});
test('two budgets together: money sent to each other is counted once', () => {
  const x = (date, type, payee, amount, envelope = '', account = 'Bank') => ({ date, type, payee, amount, envelope, account }), bank = (opening_balance) => ({ name: 'Bank', opening_balance });
  const a = { name: 'A', accounts: [bank(100), { name: 'Card', opening_balance: -40 }, { name: 'Old', opening_balance: 999, active: 'no' }], words: C.wordsOf('Account 123, '), txs: [x('2026-12-01', 'income', 'Job', 2000), x('2026-12-02', 'income', 'ACCOUNT 1234', 500), x('2026-12-03', 'expense', 'Shop', 300, 'Food'), x('2026-12-04', 'expense', 'Account 123', 80, 'Household'), x('2026-11-03', 'expense', 'Shop', 50, 'Food')] };
  const b = { name: 'B', accounts: [bank(10)], words: C.wordsOf('joint'), txs: [x('2026-12-01', 'income', 'Clinic', 1500), x('2026-12-02', 'expense', 'To joint', 500, 'Shared'), x('2026-12-04', 'income', 'From joint', 80), x('2026-12-05', 'expense', 'Shop', 100, 'food ')] };
  const g = C.together([a, b], '2026-12-01', 'month', 2);
  assert.deepEqual([g.total.income, g.total.spent, g.total.net], [3500, 400, 3100]); assert.deepEqual(g.people.map((p) => [p.income, p.spent, p.between.length]), [[2000, 300, 2], [1500, 100, 2]]);
  assert.deepEqual(g.past.map((p) => [p.start, p.income, p.spent]), [['2026-11-01', 0, 50], ['2026-12-01', 3500, 400]]);
  assert.deepEqual(g.envelopes, [{ name: 'Food', total: 400, by: [300, 100] }]);
  assert.deepEqual([g.people[0].have, g.people[0].owed, g.people[1].have, g.total.have], [2170, 40, 990, 3160]); // balances keep the money that moved
  assert.equal(C.together([{ ...a, words: [] }, { ...b, words: [] }], '2026-12-01', 'month', 1).total.income, 4080); assert.deepEqual(C.wordsOf(undefined), []); assert.deepEqual(C.wordsOf(555), ['555']);
});
test('a partner has their own sheet, and what to leave out is kept in each one', async () => {
  const mine = await fresh(migrations, { starter: false }), theirs = await fresh(migrations, { starter: false }); await fillDemo(mine); await fillPartner(theirs, mine); await Promise.all([mine.load(), theirs.load()]);
  assert.equal(await theirs.inspect(), 'ok'); assert.equal(mine.settings.between_payees, 'Alex'); assert.ok(theirs.Transactions.length > 20 && theirs.Transactions.every((t) => !mine.Transactions.some((y) => y.id === t.id && y.payee === t.payee)));
  const person = (s) => ({ name: '', txs: s.Transactions, accounts: s.Accounts, words: C.wordsOf(s.settings.between_payees) }), month = C.addMonths(C.monthOf(C.todayIso()), -1) + '-01', g = C.together([person(mine), person(theirs)], month, 'month', 1);
  assert.equal(g.total.income, 3280 + 2360); assert.deepEqual(g.people.map((p) => p.between.length), [1, 1]);
  await mine.setSetting('between_payees', 'Alex, 555', 'not used twice'); await mine.load(); assert.equal(mine.Settings.filter((x) => x.key === 'between_payees').length, 1); assert.equal(mine.settings.between_payees, 'Alex, 555');
});
test('spending is compared with the usual up to the same day, and only with complete periods', () => {
  const x = (date, amount, envelope = 'Food', type = 'expense') => ({ date, amount, envelope, type });
  const txs = [x('2026-08-20', 999), x('2026-09-01', 100), x('2026-09-30', 50), x('2026-10-05', 200), x('2026-10-31', 40), x('2026-11-02', 60), x('2026-11-20', 500, 'Car'), x('2026-12-03', 180), x('2026-12-04', 30, '', 'transfer')];
  const v = C.versusUsual(txs, '2026-12-01', 'month', '2026-12-10');
  assert.deepEqual([v.days, v.elapsed, v.periods, v.now.length, v.usual.length], [31, 10, 3, 10, 31]); assert.equal(v.now.at(-1), 180); assert.equal(v.usual[9], 120); assert.equal(v.usual[30], round(950 / 3));
  assert.deepEqual(v.changes, [{ name: 'Food', now: 180, usual: 120, diff: 60 }], 'the car payment of the 20th is not missing yet');
  assert.deepEqual(C.versusUsual(txs, '2026-12-01', 'month', '2027-01-05').changes.map((c) => [c.name, c.diff]), [['Car', -166.67], ['Food', 30]]);
  assert.equal(C.versusUsual(txs, '2026-10-01', 'month', '2027-01-05').periods, 1, 'August began on the 20th'); assert.equal(C.versusUsual(txs, '2027-02-01', 'month', '2027-01-05').elapsed, 0);
  assert.equal(C.versusUsual([x('2027-01-01', 10), x('2027-01-31', 5)], '2027-02-01', 'month', '2027-03-01').usual[27], 15, 'a short month still counts the 31st'); assert.equal(C.versusUsual([], '2027-02-01', 'month', '2027-02-05').periods, 0);
});
test('statistics by purpose, by payee and over time', () => {
  const x = (date, type, payee, amount, envelope = '', more = {}) => ({ date, type, payee, amount, envelope, account: 'Bank', ...more });
  const txs = [x('2026-11-01', 'income', 'Job', 1000), x('2026-11-02', 'expense', 'IGA', 100, 'Food'), x('2026-12-01', 'income', 'Job', 1000), x('2026-12-02', 'expense', 'IGA', 300, 'Food'), x('2026-12-03', 'expense', 'iga ', 200, 'Food'), x('2026-12-04', 'refund', 'IGA', 50, 'Food'), x('2026-12-05', 'expense', 'Bistro', 80, 'Fun'), x('2026-12-06', 'transfer', 'Loan', 150, 'Debt', { to_account: 'Loan' }), x('2026-12-07', 'expense', 'Odd', 20)];
  const hist = C.history(txs, '2026-12-01', 'month', 2), k = C.byKind(hist[1], [{ name: 'Food', kind: 'need' }, { name: 'Fun', kind: 'want' }, { name: 'Debt', kind: 'debt' }]);
  assert.deepEqual(k.rows.map((r) => [r.kind, r.amount, r.share]), [['need', 450, 0.45], ['want', 80, 0.08], ['future', 150, 0.15], ['other', 20, 0.02], ['left', 300, 0.3]]);
  assert.equal(C.byKind({ byEnvelope: { Food: 10 }, income: 0, spent: 10, net: -10 }, []).ofIncome, false);
  assert.deepEqual(C.byPayee(txs, '2026-12-01', '2027-01-01'), [{ name: 'IGA', total: 450, count: 2 }, { name: 'Bistro', total: 80, count: 1 }, { name: 'Odd', total: 20, count: 1 }]);
  assert.deepEqual(C.byPeriod(hist, '2026-12-15')[0], { name: 'Food', values: [100, 450], total: 550, average: 100 });
  assert.deepEqual(C.worthOver([{ name: 'Bank', opening_balance: 500 }, { name: 'Loan', opening_balance: -400 }], txs, hist).map((w) => [w.have, w.owed, w.net]), [[1400, 400, 1000], [1700, 250, 1450]]);
});
test('dates and links', () => {
  for (const x of ['2024-02-29', '2026-12-31', '1999-01-01']) assert.equal(serialToIso(isoToSerial(x)), x);
  assert.equal(isoToSerial('2026-01-01'), 46023);
  assert.equal(C.periodStart('2026-12-23', 'week'), '2026-12-21'); assert.equal(C.periodStart('2026-12-20', 'week', 'sunday'), '2026-12-20'); assert.equal(C.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(sheetIdFrom('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=0'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'); assert.equal(sheetIdFrom('hello'), null);
});
test('paydays are counted from any known one', () => {
  assert.deepEqual(C.payDates('2026-11-05', 'every 2 weeks', '2026-12-24', '2027-01-20'), ['2026-12-31', '2027-01-14']);
  assert.deepEqual(C.payDates('2027-06-03', 'every 2 weeks', '2026-12-31', '2027-01-14'), ['2026-12-31', '2027-01-14']);
  assert.deepEqual(C.payDates('2026-01-31', 'monthly', '2027-02-01', '2027-04-30'), ['2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(C.payDates('2026-03-15', 'twice a month', '2027-02-01', '2027-03-20'), ['2027-02-15', '2027-02-28', '2027-03-15']);
  assert.deepEqual(C.payDates('2026-03-16', 'twice a month', '2027-02-01', '2027-03-20'), ['2027-02-01', '2027-02-16', '2027-03-01', '2027-03-16']);
  assert.equal(C.payMonth('2026-12-31', 'every 2 weeks'), '2027-01'); assert.equal(C.payMonth('2027-01-15', 'twice a month'), '2027-01'); assert.equal(C.payMonth('2027-01-28', 'monthly'), '2027-02');
});
test('a pay is split between accounts, and yearly payments are checked against their dates', () => {
  const env = (name, target, kept_in = '', more = {}) => ({ name, target, kept_in, carried: 0, spent: 0, ...more }), bill = (name, amount, frequency, next_due, envelope, account = 'Bank') => ({ name, amount, frequency, next_due, envelope, account, active: 'yes' });
  const accounts = ['Bank', 'Shared', 'Savings'].map((name) => ({ name })), pay = { amount: 1200, frequency: 'every 2 weeks', date: '2026-12-17', account: 'Bank' };
  const base = { pay, accounts, startMonth: '2027-01', txs: [], rows: [env('Rent', 1300, 'Shared'), env('Food', 650), env('Taxes', 130, 'Savings'), env('Phone', 65, 'Bank'), env('Gone', 130, 'No such account')], bills: [bill('Tax', 200, 'every 6 months', '2027-02-01', 'Taxes'), bill('Permit', 100, 'yearly', '2027-03-20', 'Taxes'), bill('Phone', 65, 'monthly', '2027-01-05', 'Phone'), bill('Rent', 300, 'weekly', '2027-01-01', 'Rent', 'Shared')] };
  let p = C.payPlan({ ...base, today: '2026-12-24' });
  assert.equal(p.current, '2026-12-31'); assert.equal(p.arrived, false); assert.equal(p.next, '2027-01-14'); // December's pay is not part of a budget that starts in January
  assert.deepEqual(p.sends.map((x) => [x.account, x.amount]), [['Shared', 600], ['Savings', 60]]); assert.equal(p.keep.amount, 540); assert.equal(p.gap, 150);
  assert.deepEqual(p.keep.due.map((x) => [x.bill.name, x.due]), [['Phone', '2027-01-05']]);
  const g = p.later[0]; assert.deepEqual(g.items.map((x) => [x.due, x.needed, x.pays, x.missing]), [['2027-02-01', 200, 3, 20], ['2027-03-20', 300, 6, 0], ['2027-08-01', 500, 16, 0]]);
  assert.equal(g.need, 66.67); assert.equal(g.short.bill.name, 'Tax'); assert.equal(g.worst.missing, 20);
  const enough = C.payPlan({ ...base, rows: base.rows.map((e) => (e.name === 'Taxes' ? { ...e, target: Math.ceil(g.need * 26 / 12 * 100) / 100 } : e)), today: '2026-12-24' }); assert.equal(enough.later[0].short, null);
  // After payday: the pay counts as set aside, and a transfer that was recorded is not asked for again.
  p = C.payPlan({ ...base, today: '2027-01-02', txs: [{ type: 'transfer', account: 'Bank', to_account: 'Savings', amount: 60, date: '2027-01-01', envelope: '' }] });
  assert.equal(p.current, '2026-12-31'); assert.equal(p.arrived, true); assert.deepEqual(p.sends.map((x) => x.left), [600, 0]); assert.equal(p.later[0].saved, 60); assert.equal(p.later[0].items[0].missing, 20);
  // A pay from the end of January is February's money and is not lost on the last days of the month.
  assert.equal(C.payPlan({ ...base, today: '2027-01-30' }).later[0].saved, 180);
  assert.equal(C.payPlan({ ...base, today: '2027-02-10', rows: base.rows.map((e) => ({ ...e, carried: e.name === 'Taxes' ? 130 : 0 })), bills: [] }).later.length, 0);
});
test('a pay covers the days up to the next one', () => {
  const pay = { date: '2026-12-31', frequency: 'every 2 weeks' };
  for (const [day, start, end] of [['2026-12-31', '2026-12-31', '2027-01-14'], ['2027-01-13', '2026-12-31', '2027-01-14'], ['2027-01-14', '2027-01-14', '2027-01-28'], ['2026-12-30', '2026-12-17', '2026-12-31']]) assert.deepEqual(C.payPeriod(pay, day), { start, end });
  assert.deepEqual(C.payPeriod({ date: '2026-01-31', frequency: 'monthly' }, '2027-03-05'), { start: '2027-02-28', end: '2027-03-31' });
  assert.deepEqual(C.payPeriod({ date: '2026-01-15', frequency: 'twice a month' }, '2027-02-20'), { start: '2027-02-15', end: '2027-02-28' });
  assert.equal(C.perPay(850, 'every 2 weeks'), 392.31); assert.equal(C.perPay(undefined, 'weekly'), 0);
});
test('envelopes by pay: only this pay counts, and what is left moves on when asked', () => {
  const env = [{ name: 'Bills', carry: 'yes' }, { name: 'Food', carry: 'no' }], x = (date, envelope, amount) => ({ date, type: 'expense', envelope, amount });
  const put = ['2026-12-17', '2026-12-31', '2027-01-14'].flatMap((date) => env.map((e) => ({ date, envelope: e.name, assigned: 100 })));
  const tx = [x('2026-12-20', 'Bills', 70), x('2026-12-31', 'Bills', 30), x('2027-01-13', 'Food', 40), x('2027-01-14', 'Food', 15)], at = (start, end) => C.envelopePeriod(env, put, tx, { start, end, from: '2026-12-31' }).map((e) => [e.carried, e.assigned, e.spent, e.available]);
  assert.deepEqual(at('2026-12-31', '2027-01-14'), [[0, 100, 30, 70], [0, 100, 40, 60]], 'nothing from before the first pay of the budget');
  assert.deepEqual(at('2027-01-14', '2027-01-28'), [[70, 100, 0, 170], [0, 100, 15, 85]]);
});
test('payments due in a pay are listed until they are paid, with or without the Paid button', () => {
  const bill = (name, amount, frequency, next_due, more = {}) => ({ name, amount, frequency, next_due, envelope: 'E', active: 'yes', ...more }), p = { start: '2026-12-31', end: '2027-01-14' }, x = (date, amount, more = {}) => ({ date, type: 'expense', envelope: 'E', amount, ...more });
  const due = (bills, txs) => C.dueIn('E', bills, p, txs).map((d) => [d.bill.name, d.due]), weekly = bill('Car', 125.48, 'weekly', '2027-01-01');
  assert.deepEqual(due([weekly, bill('Late', 5, 'monthly', '2026-12-30'), bill('Next', 5, 'monthly', '2027-01-14'), bill('Off', 5, 'monthly', '2027-01-02', { active: 'no' }), bill('Else', 5, 'monthly', '2027-01-02', { envelope: 'F' })]), [['Car', '2027-01-01'], ['Car', '2027-01-08']]);
  assert.deepEqual(due([weekly], [x('2026-12-26', 125.48)]).length, 2, 'last week\'s payment is not this week\'s'); assert.deepEqual(due([weekly], [x('2027-01-03', 125.48)]), [['Car', '2027-01-08']]);
  assert.equal(due([weekly], [x('2027-01-01', 125.48, { type: 'refund' }), x('2027-01-01', 99), x('2027-01-01', 125.48, { envelope: 'F' })]).length, 2);
  assert.equal(due([weekly], [x('2027-01-01', 125.48, { type: 'transfer' }), x('2027-01-08', 125.48)]).length, 0);
});
test('payday with envelopes by pay: a pay is counted once, before and after it is in the envelopes', () => {
  const pay = { amount: 1200, frequency: 'every 2 weeks', date: '2026-12-31', account: 'Bank' }, accounts = [{ name: 'Bank' }, { name: 'Savings' }];
  const row = (more = {}) => [{ name: 'Taxes', target: 130, kept_in: 'Savings', carried: 0, spent: 0, assigned: 0, funded: false, ...more }], bills = [{ name: 'Tax', amount: 200, frequency: 'yearly', next_due: '2027-02-01', envelope: 'Taxes', account: 'Bank', active: 'yes' }];
  const plan = (today, rows, from = '2026-12-31') => { const p = C.payPlan({ pay, accounts, bills, txs: [], startMonth: '2027-01', from, today, rows }), g = p.later[0]; return [p.sends[0].amount, g.saved, g.items[0].pays, g.items[0].missing]; };
  assert.deepEqual(plan('2026-12-31', row()), [60, 0, 3, 20]); assert.deepEqual(plan('2026-12-31', row({ funded: true, assigned: 60 })), [60, 60, 2, 20]);
  assert.deepEqual(plan('2027-01-05', row()), [60, 60, 2, 20]); assert.deepEqual(plan('2027-01-05', row({ funded: true, assigned: 80 })), [80, 80, 2, 0], 'more put in means more to send');
  assert.deepEqual(plan('2027-01-14', row({ carried: 60, funded: true, assigned: 60 })), [60, 120, 1, 20]); assert.deepEqual(plan('2027-01-05', row({ spent: 500 }), '2027-01-14'), [60, 0, 2, 80], 'the budget has not started');
});
test('a sheet filled by month keeps every row when envelopes follow the pay', async () => {
  const s = await fresh(migrations.slice(0, 2)); await fillDemo(s); await s.setSetting('between_payees', 'Alex', ''); await s.load(); const kept = JSON.stringify([s.Budget, s.Transactions.map((t) => t.id), s.Bills]);
  const up = new Store(s.api, migrations); assert.equal(await up.inspect(), 'outdated'); assert.equal(await up.upgrade(), 'ok'); await up.load();
  assert.equal(JSON.stringify([up.Budget, up.Transactions.map((t) => t.id), up.Bills]), kept); assert.equal(up.settings.between_payees, 'Alex'); assert.equal(up.settings.envelope_period, 'month'); assert.deepEqual(up.Pays, []);
  await up.setSetting('envelope_period', 'pay'); await up.setSetting('start_pay', isoToSerial('2026-12-31')); await up.add('Pays', [{ payday: '2026-12-31', envelope: 'Groceries', assigned: 392.31, note: '' }, { payday: '2026-12-31', envelope: 'Fuel', assigned: 76.15, note: '' }]);
  await up.update('Pays', up.Pays[1], { assigned: 80 }); await up.rename('Envelopes', up.Envelopes.find((e) => e.name === 'Groceries' && e.target), 'Food'); await up.setSetting('new_one', 1); await up.load();
  assert.deepEqual(up.Pays.map((x) => [x.payday, x.envelope, x.assigned]), [['2026-12-31', 'Food', 392.31], ['2026-12-31', 'Fuel', 80]]); assert.equal(up.settings.envelope_period, 'pay'); assert.equal(new Set(up.Settings.map((x) => x.key)).size, up.Settings.length); assert.equal(up.Budget.length, s.Budget.length);
});
test('formulas are complete: brackets and quotes close', () => {
  const all = migrations.flatMap((m) => m.ops.flatMap((o) => [o.formula, o.column?.formula, ...(o.columns || []).map((c) => c.formula), ...(o.rows || []).flat?.() || []])).flatMap((v) => (v && typeof v === 'object' ? Object.values(v) : [v])).filter((v) => typeof v === 'string' && /[({]/.test(v) && /^=|\{/.test(v));
  assert.ok(all.length > 60); for (const f of all) { const bare = f.replace(/"[^"]*"/g, ''); assert.ok(!bare.includes('"'), f); for (const [a, b] of ['()', '{}']) assert.equal(bare.split(a).length, bare.split(b).length, f); }
});
test('upgrading a version 1 budget adds the pay plan and keeps everything', async () => {
  const s = await fresh(migrations.slice(0, 1)); const names = s.Envelopes.map((e) => e.name); await s.setSetting('monthly_income', 3210);
  const up = new Store(s.api, migrations); assert.equal(await up.inspect(), 'outdated'); assert.equal(await up.upgrade(), 'ok'); await up.load();
  assert.deepEqual(up.Envelopes.map((e) => e.name), names); assert.equal(up.settings.monthly_income, 3210); assert.equal(up.settings.pay_frequency, 'every 2 weeks'); assert.ok(up.state.tabs['Pay plan']);
  assert.equal(new Set(up.Settings.map((x) => x.key)).size, up.Settings.length); assert.equal(up.Settings.length, 15); assert.equal(up.settings.envelope_period, 'month');
  await up.add('Accounts', { name: 'Pot', type: 'savings' }); await up.update('Envelopes', up.Envelopes[0], { kept_in: 'Pot' }); await up.rename('Accounts', up.Accounts[0], 'Jar'); await up.load(); assert.equal(up.Envelopes[0].kept_in, 'Jar');
});
test('every calculated column resolves to real columns', async () => {
  const s = await fresh();
  for (const [tab, t] of Object.entries(s.schema.tabs)) for (const c of t.columns.filter((x) => x.formula)) assert.doesNotMatch(columnFormula(c, s.state, s.schema, tab), /\{[a-z]/i);
});
test('importing twice adds nothing the second time', async () => {
  const s = await fresh(migrations, { starter: false });
  const tx = (n) => ({ date: '2026-01-0' + n, type: 'expense', account: 'A', payee: 'p' + n, amount: n, envelope: 'E', import_ref: 'r' + n });
  const file = { format: 'enveloppe-import', Accounts: [{ name: 'A', type: 'chequing', opening_balance: 10, active: 'yes' }], Envelopes: [{ name: 'E', target: 5 }], Budget: [{ month: '2027-01-01', envelope: 'E', assigned: 5 }], Transactions: [tx(1), tx(2)], Settings: { start_month: '2027-01-01', monthly_income: 100 } };
  await s.runImport(s.planImport(file)); await s.load();
  assert.equal(s.Transactions.length, 2); assert.ok(s.Transactions.every((t) => t.id)); assert.equal(s.Transactions[1].date, '2026-01-02'); assert.equal(serialToIso(s.settings.start_month), '2027-01-01'); assert.equal(s.Budget[0].month, '2027-01-01');
  file.Transactions.push(tx(3)); const again = s.planImport(file); assert.deepEqual(Object.keys(again.rows), ['Transactions']); assert.equal(again.rows.Transactions.length, 1); assert.deepEqual(again.settings, {});
  assert.throws(() => s.planImport({}), /import/);
});
test('importing into a new sheet replaces the starter envelopes and keeps the file\'s amounts', async () => {
  const s = await fresh(); assert.ok(s.Envelopes.some((e) => e.name === 'Groceries' && e.target === 0));
  await s.runImport(s.planImport({ format: 'enveloppe-import', Envelopes: [{ name: 'Groceries', target: 620, active: 'yes' }], Budget: [{ month: '2027-01-01', envelope: 'Groceries', assigned: 620 }] })); await s.load();
  assert.deepEqual(s.Envelopes.map((e) => [e.name, e.target, e._row]), [['Groceries', 620, 2]]);
});
test('changing many rows takes one write', async () => {
  const s = await fresh(); await fillDemo(s); const some = s.Transactions.slice(4, 24), before = s.api.calls;
  await s.updateMany('Transactions', some, { note: 'bulk' }); assert.equal(s.api.calls - before, 1); await s.load(); assert.deepEqual(s.Transactions.filter((t) => t.note === 'bulk').map((t) => t.id), some.map((t) => t.id));
});
test('Google Sheets: the site creates, fills and changes a sheet', async (x) => {
  x.mock.method(globalThis, 'fetch', fakeGoogle(new MemoryApi()));
  const api = new GoogleApi(auth()); assert.equal(await api.create('My budget'), ID);
  const s = new Store(api, migrations);
  assert.equal(await s.inspect(), 'empty'); assert.equal(await s.upgrade(), 'ok'); await s.load(); assert.ok(s.isNew); assert.equal(s.title, 'My budget'); assert.match(s.url, /spreadsheets/);
  await fillDemo(s); const n = s.Transactions.length, t = s.Transactions[5];
  await s.update('Transactions', t, { note: 'via Google' }); await s.remove('Transactions', s.Transactions[0]);
  const again = new Store(new GoogleApi(auth(), ID), migrations); assert.equal(await again.inspect(), 'ok'); await again.load();
  assert.equal(again.Transactions.length, n - 1); assert.equal(again.Transactions.find((y) => y.id === t.id).note, 'via Google');
});
test('Google Sheets: a change waits for the person to reconnect, then is saved once', async (x) => {
  x.mock.method(globalThis, 'fetch', fakeGoogle(new MemoryApi())); const a = auth(), s = new Store(new GoogleApi(a, ID), migrations);
  await s.inspect(); await s.upgrade(); await s.load();
  const cash = (name) => ({ name, type: 'cash', institution: '', opening_balance: 1, opening_date: '2026-01-01', active: 'yes', note: '' });
  a.ready = false; await s.add('Accounts', [cash('known to have ended')]); assert.equal(a.asked, 1);
  a.token = 'ended early'; await s.add('Accounts', [cash('refused by Google')]); assert.equal(a.asked, 2);
  await s.load(); assert.equal(s.Accounts.length, 2);
});
test('Google Sheets: clear errors, and a pause when Google is busy', async (x) => {
  GoogleApi.pause = 1; const good = fakeGoogle(new MemoryApi()), m = x.mock.method(globalThis, 'fetch', good), api = new GoogleApi(auth(), ID);
  await assert.rejects(new GoogleApi(auth(), 'x'.repeat(30)).meta(), /^Error: no-access$/);
  let n = 0; m.mock.mockImplementation((...q) => (n++ < 2 ? new Response('{}', { status: 429 }) : good(...q))); await api.meta(); assert.equal(n, 3);
  m.mock.mockImplementation(async () => new Response('{}', { status: 429 })); await assert.rejects(api.meta(), /too-fast/);
  m.mock.mockImplementation(async () => new Response(JSON.stringify({ error: { message: 'Google Sheets API has not been used in project 1 before or it is disabled.' } }), { status: 403 })); await assert.rejects(api.meta(), /api-off/);
  m.mock.mockImplementation(async () => { throw new TypeError('Failed to fetch'); }); await assert.rejects(api.meta(), /unreachable/);
});
test('the wizard turns answers into a working budget', async () => {
  const s = await fresh(), w = W.fillStart(s);
  Object.assign(w, { pay: '2 000,00', freq: 'every 2 weeks', other: '100', start: '2027-01', payday: '2026-12-31', extra: '50' }); assert.equal(W.income(w), 4433.33);
  w.accounts = [{ name: 'Bank', type: 'chequing', amount: '-20' }, { name: 'Card', type: 'credit card', amount: '1200', rate: '19.9', minimum: '60' }, { name: 'House', type: 'mortgage', amount: '200000', rate: '4.5', minimum: '1100' }];
  const seen = []; for (w.step = 'income'; ;) { assert.equal(W.check(w), undefined); seen.push(w.step); if (w.step === 'envelopes') { w.envelopes[0].amount = '1100'; W.addRow(w, 'bills'); Object.assign(w.bills[0], { name: 'Rent', amount: '1100', next_due: '2027-01-01' }); } if (!W.move(w, 1)) break; }
  assert.deepEqual(seen, ['income', 'accounts', 'debts', 'envelopes', 'bills', 'review']);
  assert.equal(W.leftToAssign(w), 3223.33); // 4433.33 - 1100 - (60 minimum + 50 extra); the mortgage stays out of the plan
  await s.runImport(s.planImport(W.toFile(w))); await s.load();
  assert.deepEqual(C.balances(s.Accounts, s.Transactions), { Bank: -20, Card: -1200, House: -200000 });
  assert.equal(s.settings.monthly_income, 4433.33); assert.equal(serialToIso(s.settings.start_month), '2027-01-01'); assert.equal(s.Budget.length, 2); assert.equal(s.Bills[0].name, 'Rent');
  assert.equal(s.settings.pay_amount, 2000); assert.equal(serialToIso(s.settings.pay_date), '2026-12-31'); assert.equal(s.settings.pay_account, 'Bank');
  assert.deepEqual(s.Debts.map((d) => [d.account, d.rate, d.in_plan]), [['Card', 0.199, 'yes'], ['House', 0.045, 'no']]); assert.ok(!s.isNew);
  assert.equal(W.check({ step: 'accounts', accounts: [{ name: 'A', type: 'cash', amount: 'x' }] })[0], 'accounts.0.amount');
});
test('an import that fails can be tried again without duplicates', async (x) => {
  const sheet = new MemoryApi(), good = fakeGoogle(sheet), m = x.mock.method(globalThis, 'fetch', good), file = { format: 'enveloppe-import', Accounts: [{ name: 'A', type: 'cash', opening_balance: 1 }], Envelopes: [{ name: 'E', target: 5 }], Budget: [{ month: '2027-01-01', envelope: 'E', assigned: 5 }], Settings: { monthly_income: 9 } };
  const s = new Store(new GoogleApi(auth(), ID), migrations); await s.inspect(); await s.upgrade(); await s.load();
  let writes = 0; m.mock.mockImplementation((u, o) => { if (u.endsWith('/values:batchUpdate') && ++writes === 1) throw new TypeError('Failed to fetch'); return good(u, o); });
  await assert.rejects(s.runImport(s.planImport(file)), /unreachable/); assert.equal(writes, 1);
  await s.load(); await s.runImport(s.planImport(file)); await s.load();
  assert.deepEqual([s.Accounts.length, s.Envelopes.map((e) => e.name), s.Budget.length, s.settings.monthly_income], [1, ['E'], 1, 9]);
});
test('an envelope is unpaid only when a payment is due this month and nothing was paid', () => {
  const today = '2026-12-10', bill = (o) => ({ envelope: 'Rent', amount: 500, frequency: 'monthly', next_due: '2026-12-28', active: 'yes', ...o });
  const due = (e, bills, month = '2026-12') => C.unpaid({ name: 'Rent', spent: 0, ...e }, bills, month, today);
  assert.equal(due({}, [bill()]), 500);
  assert.equal(due({ spent: 500 }, [bill()]), 0, 'paid');
  assert.equal(due({ name: 'Groceries' }, [bill()]), 0, 'everyday spending is never unpaid');
  assert.equal(due({}, [bill({ next_due: '2027-01-28' })]), 0, 'already marked paid');
  assert.equal(due({}, [bill({ next_due: '2027-08-10', frequency: 'yearly' })]), 0, 'yearly payment due later');
  assert.equal(due({}, [bill({ active: 'no' })]), 0);
  assert.equal(due({}, [bill()], '2027-01'), 0, 'a month that has not started');
  assert.equal(due({}, [bill({ amount: 100, frequency: 'weekly', next_due: '2026-12-15' })]), 300, 'every payment left in the month');
});
