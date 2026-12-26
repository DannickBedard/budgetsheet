// Invented data for "Try with sample data" and for the tests.
import { addDays, addMonths, todayIso, monthOf } from './calc.js';
export async function fillDemo(store, lang = 'en') {
  const L = (en, fr) => (lang === 'fr' ? fr : en), today = todayIso(), month = monthOf(today), from = addMonths(month + '-01', -5);
  const C = L('Chequing', 'Compte chèque'), S = L('Savings', 'Épargne'), V = 'Visa', M = L('Credit line', 'Marge de crédit');
  let seed = 7; const rnd = (a, b) => { seed = (seed * 16807) % 2147483647; return Math.round((a + (seed / 2147483647) * (b - a)) * 100) / 100; };
  const acc = (name, type, opening_balance) => ({ name, type, institution: 'Demo', opening_balance, opening_date: from, active: 'yes', note: '' });
  await store.add('Accounts', [acc(C, 'chequing', 1850), acc(S, 'savings', 1200), acc(V, 'credit card', -4380), acc(M, 'line of credit', -7900)]);
  const E = [[L('Rent', 'Loyer'), L('Home', 'Maison'), 'need', 1150, 'no'], [L('Electricity', 'Électricité'), L('Home', 'Maison'), 'need', 120, 'yes'], [L('Internet and phone', 'Internet et téléphone'), L('Home', 'Maison'), 'need', 115, 'no'], [L('Groceries', 'Épicerie'), L('Living', 'Quotidien'), 'need', 620, 'no'], [L('Fuel', 'Essence'), L('Living', 'Quotidien'), 'need', 160, 'no'], [L('Restaurants', 'Restaurants'), L('Personal', 'Personnel'), 'want', 120, 'no'], [L('Taxes and permits', 'Taxes et permis'), L('Savings', 'Épargne'), 'need', 210, 'yes'], [L('Clothing', 'Vêtements'), L('Personal', 'Personnel'), 'want', 60, 'yes'], [L('Subscriptions', 'Abonnements'), L('Personal', 'Personnel'), 'want', 45, 'no'], [L('Emergency fund', 'Fonds d’urgence'), L('Savings', 'Épargne'), 'saving', 100, 'yes'], [L('Debt payments', 'Paiements de dettes'), L('Debt', 'Dettes'), 'debt', 490, 'no']];
  await store.add('Envelopes', E.map(([name, group, kind, target, carry]) => ({ name, group, kind, target, carry, active: 'yes', note: '', kept_in: group === L('Savings', 'Épargne') ? S : '' })));
  const X = Object.fromEntries(['rent', 'power', 'phone', 'food', 'fuel', 'out', 'later', 'clothes', 'subs', 'fund', 'debt'].map((k, i) => [k, E[i][0]]));
  const T = [], B = [];
  const t = (date, type, account, payee, amount, envelope = '', to_account = '') => { if (date <= today) T.push({ id: 'demo' + T.length, date, type, account, to_account, payee, amount, envelope, note: '', import_ref: '', updated_at: '' }); };
  for (let i = 0; i < 6; i++) {
    const m = addMonths(from, i), d = (n) => addDays(m, n - 1);
    for (const [name, , , target] of E) B.push({ month: m, envelope: name, assigned: target, note: '' });
    t(d(1), 'income', C, L('Employer', 'Employeur'), 1640); t(d(15), 'income', C, L('Employer', 'Employeur'), 1640);
    t(d(1), 'expense', C, L('Landlord', 'Propriétaire'), 1150, X.rent); t(d(9), 'expense', C, 'Hydro', rnd(95, 140), X.power); t(d(12), 'expense', V, 'Telco', 112.4, X.phone);
    for (const k of [3, 8, 14, 19, 25]) t(d(k), 'expense', V, ['IGA', 'Maxi', 'Costco'][k % 3], rnd(65, 165), X.food);
    for (const k of [6, 18]) t(d(k), 'expense', V, 'Petro', rnd(52, 78), X.fuel);
    for (const k of [7, 13, 21]) t(d(k), 'expense', V, ['Bistro', 'Café', 'Pizzeria'][k % 3], rnd(18, 64), X.out);
    t(d(5), 'expense', V, 'Streaming', 41.37, X.subs); if (i % 2) t(d(16), 'expense', V, L('Clothing shop', 'Boutique'), rnd(40, 110), X.clothes);
    t(d(16), 'transfer', C, L('Card purchases', 'Achats de la carte'), 940, '', V); t(d(16), 'transfer', C, L('Extra on Visa', 'Extra sur Visa'), 210, X.debt, V); t(d(20), 'transfer', C, L('Credit line payment', 'Paiement de la marge'), 280, X.debt, M);
    t(d(22), 'interest', V, L('Interest', 'Intérêts'), rnd(62, 70)); t(d(22), 'interest', M, L('Interest', 'Intérêts'), rnd(54, 58));
  }
  t(today, 'expense', V, 'Dépanneur', 14.25);
  await store.add('Transactions', T); await store.add('Budget', B);
  const bill = (name, amount, frequency, inDays, envelope, to_account = '') => ({ name, amount, frequency, next_due: addDays(today, inDays), account: C, to_account, envelope, autopay: 'no', active: 'yes', note: '' });
  await store.add('Bills', [bill(L('Rent', 'Loyer'), 1150, 'monthly', 6, X.rent), bill('Hydro', 118, 'monthly', 3, X.power), bill('Visa', 210, 'monthly', 11, X.debt, V),
    ...[40, 100, 160, 220].map((n, i) => ({ ...bill(`${L('City tax', 'Taxe municipale')} ${i + 1}`, 480, 'yearly', n, X.later), estimate: 'yes' })), bill(L('Driving permit', 'Permis de conduire'), 125, 'yearly', 75, X.later)]);
  await store.add('Debts', [{ account: V, rate: 0.199, minimum: 150, due_day: 18, in_plan: 'yes', starting_balance: 5600, starting_date: from, note: '' }, { account: M, rate: 0.087, minimum: 120, due_day: 5, in_plan: 'yes', starting_balance: 9200, starting_date: from, note: '' }]);
  await store.setSetting('monthly_income', 3280); await store.setSetting('extra_debt_payment', 430); await store.setSetting('start_month', from);
  for (const [k, v] of Object.entries({ pay_amount: 1640, pay_frequency: 'twice a month', pay_date: from, pay_account: C })) await store.setSetting(k, v);
}
/** A second, smaller budget for the "Together" page. Each month the partner sends money to `main`. */
export async function fillPartner(store, main, lang = 'en') {
  const L = (en, fr) => (lang === 'fr' ? fr : en), today = todayIso(), from = addMonths(monthOf(today) + '-01', -5), C = L('Chequing', 'Compte chèque'), V = 'Mastercard';
  await store.add('Accounts', [[C, 'chequing', 960], [L('Savings', 'Épargne'), 'savings', 2400], [V, 'credit card', -640]].map(([name, type, opening_balance]) => ({ name, type, institution: 'Demo', opening_balance, opening_date: from, active: 'yes', note: '' })));
  const food = L('Groceries', 'Épicerie'), fuel = L('Fuel', 'Essence'), fun = L('Hobbies', 'Loisirs'), phone = L('Phone', 'Téléphone'), share = L('Shared bills', 'Factures communes');
  const E = [[share, 700], [food, 260], [fuel, 140], [phone, 55], [fun, 120]], T = [], B = [], sent = [];
  await store.add('Envelopes', E.map(([name, target]) => ({ name, group: '', kind: name === fun ? 'want' : 'need', target, carry: 'no', active: 'yes', note: '', kept_in: '' })));
  const row = (list, date, type, account, payee, amount, envelope = '') => { if (date <= today) list.push({ id: `demo-b${T.length}-${sent.length}`, date, type, account, to_account: '', payee, amount, envelope, note: '', import_ref: '', updated_at: '' }); };
  for (let i = 0; i < 6; i++) {
    const m = addMonths(from, i), d = (n) => addDays(m, n - 1);
    for (const [envelope, assigned] of E) B.push({ month: m, envelope, assigned, note: '' });
    row(T, d(4), 'income', C, L('Clinic', 'Clinique'), 1180); row(T, d(18), 'income', C, L('Clinic', 'Clinique'), 1180);
    row(T, d(5), 'expense', C, L('Transfer to the shared account', 'Virement au compte commun'), 700, share); row(sent, d(5), 'income', main.Accounts[0].name, 'Alex', 700);
    for (const k of [6, 13, 20]) row(T, d(k), 'expense', V, 'Maxi', 62 + k + i * 2, food);
    row(T, d(11), 'expense', V, 'Petro', 58 + i, fuel); row(T, d(8), 'expense', V, 'Telco', 51.74, phone); row(T, d(15), 'expense', V, L('Craft shop', 'Boutique d’artisanat'), 34 + i * 9, fun);
    if (d(24) <= today) T.push({ id: `demo-b-pay${i}`, date: d(24), type: 'transfer', account: C, to_account: V, payee: `${C} → ${V}`, amount: 480, envelope: '', note: '', import_ref: '', updated_at: '' });
  }
  await store.add('Transactions', T); await store.add('Budget', B); await main.add('Transactions', sent);
  for (const [k, v] of Object.entries({ monthly_income: 2360, start_month: from, pay_amount: 1180, pay_frequency: 'every 2 weeks', pay_date: addDays(from, 3), pay_account: C, between_payees: L('shared account', 'compte commun') })) await store.setSetting(k, v);
  await main.setSetting('between_payees', 'Alex');
}
