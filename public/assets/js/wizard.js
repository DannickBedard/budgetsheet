// The setup wizard: fills a new budget from a few questions.
// Answers stay in this browser tab until the last step, which writes them all to the sheet at once.
import { t, money, monthName } from './i18n.js';
import { h, icon, field, select, parseAmount, amountText } from './ui.js';
import * as C from './calc.js';

const OWING = ['credit card', 'line of credit', 'loan', 'mortgage'];
const TYPES = ['chequing', 'savings', 'cash', ...OWING, 'investment'];
const PER_MONTH = { weekly: 52 / 12, 'every 2 weeks': 26 / 12, 'twice a month': 2, monthly: 1 };
const FREQ = ['weekly', 'every 2 weeks', 'twice a month', 'monthly', 'every 3 months', 'every 6 months', 'yearly'];
const num = (v) => { const n = parseAmount(v ?? ''); return n >= 0 ? n : 0; };
const bad = (v) => !(parseAmount(v ?? '') >= 0);
const sum = (a, f) => a.reduce((n, x) => n + f(x), 0);

export const fillStart = (store) => ({
  step: 'start', pay: '', freq: 'every 2 weeks', payday: C.todayIso(), other: '', start: C.monthOf(C.todayIso()), extra: '',
  accounts: [{ name: t('chequing'), type: 'chequing', amount: '' }, { name: t('credit card'), type: 'credit card', amount: '' }],
  envelopes: store.Envelopes.filter((e) => e.active !== 'no').map(({ name, group, kind, carry }) => ({ name, group, kind, carry, amount: '' })), bills: [],
});
const debtsOf = (w) => w.accounts.filter((a) => OWING.includes(a.type) && num(a.amount) > 0);
const inPlan = (a) => a.plan ?? a.type !== 'mortgage';
const steps = (w) => ['start', 'income', 'accounts', ...(debtsOf(w).length ? ['debts'] : []), 'envelopes', 'bills', 'review'];
export const income = (w) => C.round2(num(w.pay) * PER_MONTH[w.freq] + num(w.other));
export const leftToAssign = (w) => C.round2(income(w) - sum(w.envelopes, (e) => num(e.amount)));

/** Checks the current step. Returns nothing when it is fine, or [field to focus, message]. */
export function check(w) {
  if (w.step === 'income') for (const k of ['pay', 'other']) if (bad(w[k])) return [k, t('err_number')];
  if (w.step === 'income' && !w.start) return ['start', t('err_required')];
  if (w.step === 'income' && num(w.pay) && !w.payday) return ['payday', t('err_required')];
  const list = { accounts: w.accounts, envelopes: w.envelopes, bills: w.bills }[w.step];
  if (w.step === 'accounts' && !list.length) return ['', t('err_oneAccount')];
  for (const [i, x] of (list || []).entries()) {
    const at = `${w.step}.${i}.`;
    if (!x.name.trim()) return [at + 'name', t('err_required')];
    if (list.some((y, j) => j < i && y.name.trim() === x.name.trim())) return [at + 'name', t('err_dup')];
    if (w.step === 'accounts' ? Number.isNaN(parseAmount(x.amount)) || (OWING.includes(x.type) && bad(x.amount)) : bad(x.amount)) return [at + 'amount', t('err_number')];
    if (w.step === 'bills' && !num(x.amount)) return [at + 'amount', t('err_amount')];
    if (w.step === 'bills' && !x.next_due) return [at + 'next_due', t('err_required')];
  }
  if (w.step === 'debts') {
    for (const [i, a] of w.accounts.entries()) if (debtsOf(w).includes(a)) for (const k of ['rate', 'minimum']) if (!String(a[k] ?? '').trim() || bad(a[k])) return [`accounts.${i}.${k}`, t('err_number')];
    if (bad(w.extra)) return ['extra', t('err_number')];
  }
}
export function move(w, by) {
  const all = steps(w), next = all[all.indexOf(w.step) + by];
  if (!next) return false;
  w.step = next;
  if (next === 'envelopes') { // the debt payments envelope follows the plan until the person changes it
    const e = w.envelopes.findLast((x) => x.kind === 'debt'), plan = sum(debtsOf(w).filter(inPlan), (a) => num(a.minimum)) + num(w.extra);
    if (e && (!e.amount || e.auto)) { e.amount = plan ? amountText(plan) : ''; e.auto = true; }
  }
  return true;
}
export function set(w, path, value) {
  const keys = path.split('.'), last = keys.pop(), o = keys.reduce((x, k) => x[k], w);
  o[last] = value; if (last === 'amount') delete o.auto;
}
export const addRow = (w, list) => w[list].push(list === 'accounts' ? { name: '', type: 'savings', amount: '' } : list === 'envelopes' ? { name: '', group: t('otherGroup'), kind: 'need', carry: 'no', amount: '', own: true } : { name: '', amount: '', frequency: 'monthly', next_due: C.todayIso(), envelope: '' });

/** The answers, in the same format as an import file, so they go through the same tested path. */
export function toFile(w) {
  const today = C.todayIso(), month = w.start + '-01', owing = debtsOf(w), from = (w.accounts.find((a) => !OWING.includes(a.type)) || w.accounts[0]).name.trim();
  const aside = w.accounts.find((a) => a.type === 'savings')?.name.trim() || '', later = (e) => { const b = w.bills.filter((x) => x.envelope === e.name); return e.kind === 'saving' || (b.length > 0 && b.every((x) => C.LATER.includes(x.frequency))); }; // money that waits goes to savings
  return {
    format: 'enveloppe-import',
    Accounts: w.accounts.map((a) => ({ name: a.name.trim(), type: a.type, institution: '', opening_balance: OWING.includes(a.type) ? 0 - num(a.amount) : parseAmount(a.amount), opening_date: today, active: 'yes', note: '' })),
    Envelopes: w.envelopes.map((e) => ({ name: e.name.trim(), group: e.group, kind: e.kind, target: num(e.amount), carry: e.carry, active: 'yes', note: '', kept_in: later(e) ? aside : '' })),
    Budget: w.envelopes.filter((e) => num(e.amount)).map((e) => ({ month, envelope: e.name.trim(), assigned: num(e.amount), note: '' })),
    Bills: w.bills.map((b) => ({ name: b.name.trim(), amount: num(b.amount), frequency: b.frequency, next_due: b.next_due, account: from, to_account: '', envelope: b.envelope, autopay: 'no', active: 'yes', note: '' })),
    Debts: owing.map((a) => ({ account: a.name.trim(), rate: Math.round(num(a.rate) * 100) / 1e4, minimum: num(a.minimum), due_day: null, in_plan: inPlan(a) ? 'yes' : 'no', starting_balance: num(a.amount), starting_date: today, note: '' })),
    Settings: { start_month: month, monthly_income: income(w), extra_debt_payment: num(w.extra), ...(num(w.pay) && w.payday && { pay_amount: num(w.pay), pay_frequency: w.freq, pay_date: w.payday, pay_account: from }) },
  };
}

// ---- Screens
const input = (path, value, attrs = '') => h`<input name="${path}" data-w="${path}" value="${value ?? ''}" autocomplete="off" ${attrs}>`;
const amount = (path, value) => input(path, value, h`inputmode="decimal" placeholder="${amountText(0)}"`);
const pick = (path, options, value, live) => select(path, options, value, `data-w="${path}"${live ? ' data-live="1"' : ''}`);
const drop = (list, i, name) => h`<button type="button" class="icon-btn" data-act="wiz-drop" data-v="${list}" data-id="${i}" aria-label="${t('removeRow', { n: name || i + 1 })}">${icon('close')}</button>`;
const more = (list, text) => h`<button type="button" class="btn" data-act="wiz-add" data-v="${list}">${icon('plus')}${text}</button>`;
export const totalText = (w) => { const n = leftToAssign(w); return h`<span>${n < 0 ? t('tooMuch') : t('toAssign')}</span><b class="${n < 0 ? 'bad' : ''}">${money(Math.abs(n))}</b>`; };

const screens = {
  start: (w, s) => [t('w_start'), h`<p>${t('w_startText')}</p><div class="choices"><button class="btn primary big-btn">${t('w_answer')}</button><label class="btn file"><input type="file" accept=".json,application/json" data-chg="import">${t('import')}</label><button type="button" class="link" data-act="wiz-skip">${t('w_skip')}</button></div>${s.who === 'partner' ? '' : h`<div class="new-here start"><h2>${t('haveSheet')}</h2><div class="choices"><button type="button" class="btn" data-act="choose">${t('choose')}</button><button type="button" class="link" data-act="wiz-leave">${t('back')}</button></div></div>`}`, ''],
  income: (w) => [t('w_income'), h`<div class="two">${field(t('w_pay'), amount('pay', w.pay))}${field(t('frequency'), pick('freq', Object.keys(PER_MONTH).map((k) => [k, t(k)]), w.freq))}</div>${field(t('payDate'), input('payday', w.payday, h`type="date"`))}${field(t('w_other'), amount('other', w.other), t('w_otherHelp'))}<p class="total-bar" id="wiz-live" role="status">${incomeText(w)}</p>${field(t('startMonth'), input('start', w.start, h`type="month"`))}`],
  accounts: (w) => [t('w_accounts'), h`<p>${t('w_accountsText')}</p>${w.accounts.map((a, i) => h`<fieldset class="rowset"><legend class="vh">${a.name || t('account')}</legend>${field(t('name'), input(`accounts.${i}.name`, a.name))}${field(t('type'), pick(`accounts.${i}.type`, TYPES.map((x) => [x, t(x)]), a.type, true))}${field(OWING.includes(a.type) ? t('w_owe') : t('w_have$'), amount(`accounts.${i}.amount`, a.amount))}${drop('accounts', i, a.name)}</fieldset>`)}${more('accounts', t('addAccount'))}`],
  debts: (w) => [t('w_debts'), h`<p>${t('w_debtsText')}</p>${w.accounts.map((a, i) => (debtsOf(w).includes(a) ? h`<fieldset class="card rowset debtset"><legend class="vh">${a.name}</legend><p><b>${a.name}</b> · ${money(num(a.amount))}</p><div class="two">${field(t('rate'), input(`accounts.${i}.rate`, a.rate, h`inputmode="decimal"`))}${field(t('w_min'), amount(`accounts.${i}.minimum`, a.minimum))}</div><label class="check"><input type="checkbox" data-w="accounts.${i}.plan" ${inPlan(a) ? h`checked` : ''}><span>${t('inPlan')}</span></label></fieldset>` : ''))}${field(t('extra'), amount('extra', w.extra))}`],
  envelopes: (w) => [t('w_envelopes'), h`<p>${t('w_envelopesText', { a: money(income(w)) })}</p><p class="total-bar is-sticky" id="wiz-live" role="status">${totalText(w)}</p>${[...new Set(w.envelopes.map((e) => e.group))].map((g) => h`<section class="card"><h2>${g}</h2>${w.envelopes.map((e, i) => (e.group !== g ? '' : h`<div class="erow">${e.own ? input(`envelopes.${i}.name`, e.name, h`aria-label="${t('name')}" placeholder="${t('name')}"`) : h`<span>${e.name}</span>`}${input(`envelopes.${i}.amount`, e.amount, h`inputmode="decimal" placeholder="${amountText(0)}" aria-label="${t('w_perMonth', { n: e.name })}"`)}${drop('envelopes', i, e.name)}</div>`))}</section>`)}${more('envelopes', t('addEnvelope'))}`],
  bills: (w) => [t('w_bills'), h`<p>${t('w_billsText')}</p>${w.bills.map((b, i) => h`<fieldset class="card rowset billset"><legend class="vh">${b.name || t('addBill')}</legend>${field(t('name'), input(`bills.${i}.name`, b.name))}<div class="two">${field(t('amount'), amount(`bills.${i}.amount`, b.amount))}${field(t('frequency'), pick(`bills.${i}.frequency`, FREQ.map((x) => [x, t(x)]), b.frequency))}${field(t('nextDue'), input(`bills.${i}.next_due`, b.next_due, h`type="date"`))}${field(t('envelope'), pick(`bills.${i}.envelope`, [['', t('noEnvelope')], ...w.envelopes.map((e) => [e.name, e.name])], b.envelope))}</div>${drop('bills', i, b.name)}</fieldset>`)}${more('bills', t('addBill'))}`],
  review: (w) => {
    const owed = sum(debtsOf(w), (a) => num(a.amount)), left = leftToAssign(w), plan = C.debtPlan(toFile(w).Debts.map((d) => ({ ...d, owed: d.starting_balance })), num(w.extra));
    const row = (k, v, c = '') => h`<div><dt>${k}</dt><dd class="${c}">${v}</dd></div>`;
    return [t('w_review'), h`<dl class="card sums">${row(t('expected'), money(income(w)))}${row(t('assigned'), money(income(w) - left))}${row(left < 0 ? t('tooMuch') : t('toAssign'), money(Math.abs(left)), left < 0 ? 'bad' : '')}${row(t('accounts'), w.accounts.length)}${row(t('nextPayments'), w.bills.length)}${owed ? h`${row(t('w_oweAll'), money(owed))}${row(t('plan'), plan.months === null ? t(plan.shrinking ? 'over30' : 'never') : plan.months ? t('debtFree', { m: monthName(C.addMonths(C.monthOf(C.todayIso()), plan.months), true) }) : t('outOfPlan'))}` : ''}</dl><p>${t('w_reviewText')}</p>`, t('w_finish')];
  },
};
export const incomeText = (w) => h`<span>${t('w_monthly')}</span><b>${money(income(w))}</b>`;
export function view(s) {
  const w = s.wiz, all = steps(w).slice(1), at = all.indexOf(w.step), [title, body, next = t('next')] = screens[w.step](w, s);
  return h`<main class="welcome wiz"><form data-form="wizard" novalidate>${at >= 0 ? h`<div class="prog" aria-hidden="true">${all.map((_, i) => h`<i class="${i <= at ? 'is-on' : ''}"></i>`)}</div><p class="mute">${t('stepOf', { a: at + 1, b: all.length })}</p>` : ''}${s.who === 'partner' ? h`<p class="mute">${t('sheetNameOf', { n: s.partner.name })}</p>` : ''}<h1 tabindex="-1">${title}</h1>${body}
  <p class="error" role="alert" ${s.error ? '' : h`hidden`}>${s.error}</p>${at >= 0 ? h`<div class="wiz-nav"><button type="button" class="btn" data-act="wiz-back">${t('back')}</button><button class="btn primary">${next}</button></div>` : ''}</form></main>`;
}
