// Screens. Each function returns HTML for the current state; app.js handles what the buttons do.
import { t, money, percent, date, monthName, longDate, has, lang, compact } from './i18n.js';
import { h, icon, envelopeArt, empty, select, segmented, columns, fall, lines } from './ui.js';
import * as C from './calc.js';

const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
export const activeEnvelopes = (s) => s.store.Envelopes.filter((e) => e.active !== 'no');
const label = (k) => (has(k) ? t(k) : k);
export const debtsWithBalance = (s) => s.store.Debts.map((d) => ({ ...d, _src: d, owed: Math.max(0, -(s.bal[d.account] || 0)) }));
export const extraOf = (s) => Number(s.store.settings.extra_debt_payment) || 0;
const planOf = (s) => C.debtPlan(debtsWithBalance(s), extraOf(s), s.store.settings.debt_strategy);
// ---- Envelopes follow the month, or each pay when that is chosen in Settings. Both are a period with a start and an end (not included).
export const byPay = (s) => s.store.settings.envelope_period === 'pay' && !!payOf(s);
export function periodAt(s, day) {
  if (!byPay(s)) { const m = C.monthOf(day); return { start: m + '-01', end: C.addMonths(m, 1) + '-01', from: C.monthOf(s.store.settings.start_month_iso) + '-01', name: monthName(m), title: monthName(m, true), fund: 'fund' }; }
  const pay = payOf(s), p = C.payPeriod(pay, day), title = `${date(p.start)} – ${date(C.addDays(p.end, -1))}`;
  return { ...p, pay, from: s.store.settings.start_pay_iso || C.payPeriod(pay, C.todayIso()).start, name: title, title, fund: 'fundPay' };
}
/** An envelope with a payment that comes back. By pay, its money waits for that payment, whatever "carry over" says. */
export const hasBills = (s, name) => s.store.Bills.some((b) => b.envelope === name && b.active !== 'no');
export function envelopeRows(s, p) {
  if (!p.pay) return C.envelopePeriod(activeEnvelopes(s), s.store.Budget.map((b) => ({ ...b, date: b.month })), s.store.Transactions, p).map((e) => ({ ...e, toPay: C.unpaid(e, s.store.Bills, C.monthOf(p.start)) }));
  const list = activeEnvelopes(s).map((e) => (hasBills(s, e.name) ? { ...e, carry: 'yes', bills: true } : e)), begun = p.start <= C.todayIso();
  return C.envelopePeriod(list, s.store.Pays.map((b) => ({ ...b, date: b.payday })), s.store.Transactions, p).map((e) => {
    const due = begun && e.bills ? C.dueIn(e.name, s.store.Bills, p, s.store.Transactions) : [], toPay = C.round2(sum(due, (x) => x.amount));
    return { ...e, due, toPay, missing: begun && e.bills ? Math.max(0, C.round2(toPay - e.available)) : 0 }; // also once it is paid: the next pay should not have to fill the hole
  });
}
/** The sheet row that says how much was put in an envelope for a period, if there is one. */
export const putIn = (s, p, name) => (p.pay ? s.store.Pays.find((b) => b.envelope === name && b.payday >= p.start && b.payday < p.end) : s.store.Budget.find((b) => b.envelope === name && b.month >= p.start && b.month < p.end));
const inMonths = (n) => C.addMonths(C.monthOf(C.todayIso()), n);
const head = (title, right = '') => h`<header class="top"><h1>${title}</h1>${right}</header>`;
const pager = (text, unit) => h`<div class="pager"><button class="icon-btn" data-act="shift" data-u="${unit}" data-v="-1" aria-label="${t('prev')}">${icon('left')}</button><strong>${text}</strong><button class="icon-btn" data-act="shift" data-u="${unit}" data-v="1" aria-label="${t('next')}">${icon('right')}</button></div>`;

function txRow(x, s, dated = false) {
  const inn = x.type === 'income' || x.type === 'refund', tr = x.type === 'transfer';
  const where = tr ? h`${x.account} ${icon('right')} ${x.to_account || '?'}` : x.account;
  const needs = x.type === 'expense' && !x.envelope;
  return h`<li class="tx"><button class="tx-main" data-act="edit-tx" data-id="${x.id}"><span class="tx-who"><b>${x.payee || label(x.type === 'interest' ? 'interestT' : x.type)}</b><small>${dated ? h`${date(x.date)} · ` : ''}${where}${x.note ? h` · ${x.note}` : ''}</small></span></button>
  ${needs ? h`<select class="tag tag-empty" data-chg="quick-envelope" data-id="${x.id}" aria-label="${t('chooseEnvelope')}"><option value="">${t('uncategorised')}</option>${activeEnvelopes(s).map((e) => h`<option>${e.name}</option>`)}</select>` : h`<span class="tag">${x.envelope || label({ income: 'incomeT', transfer: 'transfer', interest: 'interestT', refund: 'refund' }[x.type] || 'noEnvelope')}</span>`}
  <span class="amt ${inn ? 'in' : ''} ${tr ? 'mute' : ''}">${inn ? '+' : ''}${money(x.amount)}</span></li>`;
}
// Red means "over budget" for every envelope, and "nothing paid yet" for one with a payment due this month.
const envStatus = (e) => (e.available < 0 || e.toPay ? h`<span class="left is-over"><b>${money(e.available < 0 ? -e.available : e.toPay)}</b><small>${t(e.available < 0 ? 'over' : 'toPay')}</small></span>` : h`<span class="left"><b>${money(e.available)}</b><small>${t('available')}</small></span>`);
const envRow = (e) => h`<li><button class="envrow" data-act="edit-env" data-id="${e.name}">${envelopeArt(e.available, e.carried + e.assigned, e.toPay > 0)}<span class="envname"><b>${e.name}</b><small>${t('of', { a: money(e.spent), b: money(e.carried + e.assigned) })}${e.carried ? h` · ${t('carriedIn', { a: money(e.carried) })}` : ''}${e.due?.length ? h`<br>${e.due.map((x) => `${x.bill.name}, ${date(x.due)}`).join(' · ')}${e.missing ? h` · <span class="late">${t('missing', { a: money(e.missing) })}</span>` : ''}` : ''}</small></span>${envStatus(e)}</button></li>`;
function dueText(d) { const n = C.daysBetween(C.todayIso(), d); return n < 0 ? h`<span class="late">${icon('warn')}${t('late', { n: -n })}</span>` : n === 0 ? t('dueToday') : n === 1 ? t('dueTomorrow') : n < 15 ? t('dueIn', { n }) : date(d); }

export function debtCounter(s, link) {
  const ds = debtsWithBalance(s).filter((d) => d.in_plan === 'yes');
  if (!ds.length) return h`<section class="card counter">${empty(t('noDebtYet'), h`<a class="btn" href="#debts">${t('addDebt')}</a>`)}</section>`;
  const owed = sum(ds, (d) => d.owed), start = sum(ds, (d) => Math.max(d.starting_balance || 0, d.owed)), paid = Math.max(0, start - owed), p = planOf(s);
  return h`<section class="card counter"><h2>${t('debtLeft')}</h2><p class="big">${money(owed, false)}</p><div class="track" role="img" aria-label="${t('paidOff', { a: money(paid, false) })}"><i style="width:${start ? (paid / start * 100).toFixed(1) : 100}%"></i></div><p class="mute">${t('paidOff', { a: money(paid, false) })}</p>
  <div class="when">${owed < 0.005 ? h`<b>${t('noDebt')}</b>` : p.months === null ? h`<b>${t(p.shrinking ? 'over30' : 'never')}</b>` : h`<b>${t('debtFree', { m: monthName(inMonths(p.months), true) })}</b><span>${p.months === 1 ? t('monthLeft') : t('monthsLeft', { n: p.months })}</span>`}</div>${link ? h`<a class="more" href="#debts">${t('plan')}${icon('right')}</a>` : ''}</section>`;
}
function fundBanner(s, p, rows) {
  if (p.start < p.from) return h`<p class="note early">${t(p.pay ? 'earlyPay' : 'early', { m: monthName(p.from, true), d: longDate(p.from) })}</p>`;
  if (rows.length && !rows.some((e) => e.funded)) return h`<div class="banner"><p>${t(p.pay ? 'notFundedPay' : 'notFunded', { m: p.name, d: longDate(p.start) })}</p><button class="btn" data-act="fund" data-v="${p.start}">${t(p.fund)}</button></div>`;
  const short = p.pay && p.end > C.todayIso() ? rows.filter((e) => e.missing) : [], total = sum(short, (e) => e.missing); if (!short.length) return '';
  return h`<div class="banner"><p>${t('coverText', { a: money(total), d: longDate(p.end), n: short.map((e) => e.name).join(', ') })}</p><button class="btn" data-act="cover" data-v="${p.start}">${t('cover', { a: money(total) })}</button></div>`;
}

export function home(s) {
  const today = C.todayIso(), p = periodAt(s, today), rows = envelopeRows(s, p), live = rows.filter((e) => e.kind !== 'saving' && e.kind !== 'debt' && !e.bills); // by pay, money for bills is not for spending
  const left = sum(live, (e) => e.available), days = C.daysBetween(today, p.end), st = C.periodStats(s.store.Transactions, p.start, 'month', p.end);
  const watch = rows.filter((e) => Math.abs(e.available) > 0.004).sort((a, b) => (a.available < 0 ? -1e6 + a.available : a.available / (a.carried + a.assigned || 1)) - (b.available < 0 ? -1e6 + b.available : b.available / (b.carried + b.assigned || 1))).slice(0, 5);
  const bills = s.store.Bills.filter((b) => b.active !== 'no' && b.next_due).sort((a, b) => a.next_due.localeCompare(b.next_due)).slice(0, 5);
  const recent = [...s.store.Transactions].sort((a, b) => b.date.localeCompare(a.date) || b._row - a._row).slice(0, 6);
  return h`${head(t('home'), h`<a class="icon-btn only-phone" href="#settings" aria-label="${t('settings')}">${icon('settings')}</a>`)}${s.store.isNew ? h`<div class="banner"><p>${t('finishSetup')}</p><button class="btn" data-act="wiz-fill">${t('finishBtn')}</button></div>` : fundBanner(s, p, rows)}<div class="grid2">
  <section class="hero"><h2>${t(p.pay ? 'leftUntil' : 'leftToSpend', { m: p.name, d: longDate(p.end) })}</h2><p class="big">${money(Math.max(0, left), false)}</p><p>${left < 0 ? t(p.pay ? 'overByPay' : 'overBy', { a: money(-left) }) : days <= 1 ? t(p.pay ? 'perDayLastPay' : 'perDayLast') : t('perDay', { a: money(left / days, false), n: days })}</p><dl><div><dt>${t('received')}</dt><dd>${money(st.income, false)}</dd></div><div><dt>${t('spent')}</dt><dd>${money(st.spent, false)}</dd></div></dl></section>
  ${debtCounter(s, true)}
  ${payCard(s)}
  <section class="card"><div class="card-h"><h2>${t('nextPayments')}</h2><button class="link" data-act="new-bill">${t('addBill')}</button></div>${bills.length ? h`<ul class="rows">${bills.map((b) => h`<li class="bill"><button class="tx-main" data-act="edit-bill" data-id="${b.name}"><span class="tx-who"><b>${b.name}</b><small>${dueText(b.next_due)}${b.estimate === 'yes' ? h` · ${t('estimateTag')}` : ''}</small></span></button><span class="amt">${money(b.amount || 0)}</span><button class="btn small" data-act="pay" data-id="${b.name}">${t('markPaid')}</button></li>`)}</ul>` : empty(t('noBills'))}</section>
  <section class="card"><div class="card-h"><h2>${t('watch')}</h2><a class="link" href="#envelopes">${t('seeAll')}</a></div>${watch.length ? h`<ul class="rows">${watch.map(envRow)}</ul>` : empty(t('addEnvelope') + '.')}</section>
  <section class="card"><div class="card-h"><h2>${t('recent')}</h2><a class="link" href="#transactions">${t('seeAll')}</a></div>${recent.length ? h`<ul class="rows">${recent.map((x) => txRow(x, s, true))}</ul>` : empty(t('noTx'))}</section>
  <section class="card"><div class="card-h"><h2>${t('accounts')}</h2><button class="link" data-act="new-acc">${t('addAccount')}</button></div><ul class="rows">${s.store.Accounts.filter((a) => a.active !== 'no').map((a) => h`<li><button class="acc" data-act="edit-acc" data-id="${a.name}"><span class="tx-who"><b>${a.name}</b><small>${label(a.type)}</small></span><span class="amt">${money(s.bal[a.name])}</span></button></li>`)}</ul></section></div>`;
}

/** Pay settings, or null until the person has filled them in. */
export function payOf(s) {
  const v = s.store.settings, main = s.store.Accounts.find((a) => a.name === v.pay_account) || s.store.Accounts.find((a) => a.type === 'chequing' && a.active !== 'no');
  return Number(v.pay_amount) > 0 && v.pay_date_iso && main ? { amount: Number(v.pay_amount), frequency: v.pay_frequency in C.PAYS ? v.pay_frequency : 'every 2 weeks', date: v.pay_date_iso, account: main.name } : null;
}
export function planPay(s) {
  const pay = payOf(s), today = C.todayIso(); if (!pay) return null;
  const p = periodAt(s, today);
  return { pay, ...C.payPlan({ pay, rows: envelopeRows(s, p), from: p.pay ? p.from : '', bills: s.store.Bills, txs: s.store.Transactions, accounts: s.store.Accounts, today, startMonth: C.monthOf(s.store.settings.start_month_iso) }) };
}
const estimate = (b) => (b.estimate === 'yes' ? h` <span class="tag">${t('estimateTag')}</span>` : '');
const perPayRows = (list) => h`<ul class="rows">${list.map((e) => h`<li><button class="acc slim" data-act="edit-env" data-id="${e.name}"><span class="tx-who"><b>${e.name}</b></span><span class="amt">${money(e.now)}</span></button></li>`)}</ul>`;
function sendState(p, x) { return x.left < 0.01 ? h`<span class="done">${icon('check')}${t('sentOk')}</span>` : p.arrived ? h`<button class="btn small primary" data-act="sent" data-id="${x.account}">${t('markSent')}</button>` : ''; }
function laterCard(g, perYear) {
  const e = g.envelope, x = g.short;
  return h`<li class="fund"><div class="envrow">${envelopeArt(Math.max(0, g.saved), g.total)}<span class="envname"><b>${e ? e.name : t('noEnvLater')}</b><small>${e ? t('savedPer', { a: money(g.saved), b: money(g.perPay) }) : t('chooseEnvLater')}</small>${!x && e ? h`<span class="done">${icon('check')}${t('ready')}</span>` : ''}</span></div>
  ${x && e ? h`<div class="alert"><p><b>${icon('warn')}${t('short', { a: money(x.missing), n: x.bill.name, d: longDate(x.due) })}</b> ${g.worst !== x ? h`${t('shortMax', { a: money(g.worst.missing), d: longDate(g.worst.due) })} ` : ''}${g.need ? t('shortFix', { a: money(g.need), b: money(Math.ceil(C.round2(g.need * perYear / 12 * 100)) / 100) }) : t('shortSoon')}</p><button class="btn small" data-act="edit-env" data-id="${e.name}">${t('adjust')}</button></div>` : ''}
  <ul class="dates">${g.items.map((i) => h`<li><button data-act="edit-bill" data-id="${i.bill.name}"><time>${date(i.due)}</time><span>${i.bill.name}${estimate(i.bill)}</span><b class="amt">${money(i.amount)}</b></button></li>`)}</ul></li>`;
}
export function payday(s) {
  const p = planPay(s);
  if (!p?.current) return h`${head(t('payday'))}<section class="card">${empty(t('payNone'), h`<button class="btn primary" data-act="edit-pay">${t('paySet')}</button>`)}</section>`;
  const { pay } = p, now = byPay(s) && p.arrived ? periodAt(s, C.todayIso()) : null;
  return h`${head(t('payday'), h`<button class="btn small" data-act="edit-pay">${t('payEdit')}</button>`)}${now ? fundBanner(s, now, envelopeRows(s, now)) : ''}
  <section class="hero"><h2>${t('payOf', { d: longDate(p.current) })}</h2><p class="big">${money(pay.amount)}</p><p>${p.next ? t('nextPay', { d: longDate(p.next) }) : ''}</p><dl class="split">${p.sends.map((x) => h`<div><dt>${icon('right')}${x.account}</dt><dd>${money(x.amount)}</dd></div>`)}<div><dt>${pay.account}</dt><dd>${money(p.keep.amount)}</dd></div></dl></section>
  ${p.gap < -0.5 ? h`<p class="banner tight">${t('payGap', { a: money(-p.gap) })}</p>` : p.gap > 0.5 ? h`<p class="note tight">${t('paySpare', { a: money(p.gap) })}</p>` : ''}
  <div class="grid2"><div class="stack">${p.sends.map((x) => h`<section class="card"><div class="card-h mid"><h2>${t('sendTo', { a: x.account })}</h2>${sendState(p, x)}</div><p class="sum">${money(x.amount)}</p>${perPayRows(x.envelopes)}</section>`)}
  <section class="card"><h2>${t('keepIn', { a: pay.account })}</h2><p class="sum">${money(p.keep.amount)}</p><p class="mute">${t('keepText')}</p>${p.keep.due.length ? h`<details><summary>${t('billsBefore', { d: date(p.next) })} · ${money(p.keep.dueTotal)}</summary><ul class="dates">${p.keep.due.map((i) => h`<li><button data-act="edit-bill" data-id="${i.bill.name}"><time>${date(i.due)}</time><span>${i.bill.name}${estimate(i.bill)}</span><b class="amt">${money(i.amount)}</b></button></li>`)}</ul></details>` : ''}<details><summary>${t('nEnvelopes', { n: p.keep.envelopes.length })}</summary>${perPayRows(p.keep.envelopes)}</details></section>
  ${p.sends.length ? h`<p class="mute small-print">${t('onPayday')}</p>` : ''}</div>
  <section class="card"><div class="card-h"><h2>${t('laterTitle')}</h2><button class="link" data-act="new-later" aria-label="${t('addLater')}">${t('add')}</button></div><p class="mute">${t('laterText')}</p>${p.later.length ? h`<ul class="rows">${p.later.map((g) => laterCard(g, p.perYear))}</ul>` : empty(t('noLater'))}<p class="mute small-print">${t('extraMoney')}</p></section></div>`;
}
function payCard(s) {
  const p = planPay(s); if (!p?.current) return '';
  const row = (name, amount, right = '') => h`<li class="bill"><span class="tx-who"><b>${name}</b></span>${right}<span class="amt">${money(amount)}</span></li>`, late = p.later.filter((g) => g.short && g.envelope).length;
  return h`<section class="card"><div class="card-h"><h2>${t('payOf', { d: date(p.current) })}</h2><a class="link" href="#payday">${t('seePlan')}</a></div><ul class="rows">${p.sends.map((x) => row(t('sendTo', { a: x.account }), x.amount, x.left < 0.01 ? h`<span class="done">${icon('check')}${t('sentOk')}</span>` : ''))}${row(t('keepIn', { a: p.pay.account }), p.keep.amount)}</ul>${late ? h`<p class="late gap-s">${icon('warn')}${p.later.filter((g) => g.short && g.envelope).map((g) => t('short', { a: money(g.short.missing), n: g.short.bill.name, d: date(g.short.due) }))[0]}</p>` : ''}</section>`;
}

export function filterTx(s) {
  const f = s.filter, q = f.q.trim().toLowerCase();
  return s.store.Transactions.filter((x) => (!f.account || x.account === f.account || x.to_account === f.account) && (!f.month || C.monthOf(x.date) === f.month) && (!f.from || (x.date >= f.from && x.date < f.until)) && (!f.envelope || (f.envelope === '-' ? !x.envelope && x.type === 'expense' : x.envelope === f.envelope)) && (!q || `${x.payee} ${x.note} ${x.amount.toFixed(2)} ${x.amount.toFixed(2).replace('.', ',')}`.toLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date) || b._row - a._row);
}
export function txList(s) {
  const all = filterTx(s), list = all.slice(0, s.shown), f = s.filter, filtered = f.q || f.account || f.month || f.envelope || f.from;
  if (!all.length) return filtered ? empty(t('nothing'), h`<button class="btn" data-act="clear">${t('clear')}</button>`) : empty(t('noTx'));
  const days = Map.groupBy ? Map.groupBy(list, (x) => x.date) : list.reduce((m, x) => m.set(x.date, [...(m.get(x.date) || []), x]), new Map());
  return h`<p class="count">${t('count', { n: all.length })}${filtered ? h` <button class="link" data-act="clear">${t('clear')}</button>` : ''}</p>${[...days].map(([d, xs]) => h`<section class="day"><h2>${longDate(d)}</h2><ul class="rows card">${xs.map((x) => txRow(x, s))}</ul></section>`)}${all.length > s.shown ? h`<button class="btn wide" data-act="show-more">${t('more')}</button>` : ''}`;
}
export function transactions(s) {
  const f = s.filter, todo = s.store.Transactions.filter((x) => x.type === 'expense' && !x.envelope).length;
  const months = [...new Set(s.store.Transactions.map((x) => C.monthOf(x.date)))].sort().reverse();
  return h`${head(t('transactions'))}<div class="filters"><label class="search">${icon('search')}<input type="search" value="${f.q}" data-inp="q" placeholder="${t('search')}" aria-label="${t('search')}"></label>
  ${select('month', [['', t('allMonths')], ...months.map((m) => [m, monthName(m, true)])], f.month, `data-chg="filter" aria-label="${t('month')}"`)}${select('account', [['', t('allAccounts')], ...s.store.Accounts.map((a) => [a.name, a.name])], f.account, `data-chg="filter" aria-label="${t('account')}"`)}${select('envelope', [['', t('allEnvelopes')], ['-', t('uncategorised')], ...s.store.Envelopes.map((e) => [e.name, e.name])], f.envelope, `data-chg="filter" aria-label="${t('envelope')}"`)}
  ${todo ? h`<button class="chip ${f.envelope === '-' ? 'is-on' : ''}" data-act="todo">${t('uncategorised')} <b>${todo}</b></button>` : ''}</div><div id="list">${txList(s)}</div>`;
}

export function envelopes(s) {
  const p = periodAt(s, s.day), rows = envelopeRows(s, p), got = p.pay ? C.periodStats(s.store.Transactions, p.start, 'month', p.end).income : 0, came = p.pay && got >= p.pay.amount / 2; // once the pay is recorded, count what really came in
  const expected = came ? got : p.pay ? p.pay.amount : Number(s.store.settings.monthly_income) || 0, assigned = sum(rows, (e) => e.assigned), rest = expected - assigned;
  const groups = rows.reduce((g, e) => g.set(e.group || '', [...(g.get(e.group || '') || []), e]), new Map());
  return h`${head(t('envelopes'), pager(p.title, 'env'))}${fundBanner(s, p, rows)}
  <dl class="tiles"><div><dt>${t(came ? 'received' : p.pay ? 'payExpected' : 'expected')}</dt><dd>${money(expected, false)}</dd></div><div><dt>${t('assigned')}</dt><dd>${money(assigned, false)}</dd></div><div class="${rest < -0.5 ? 'is-over' : ''}"><dt>${rest < -0.5 ? h`${icon('warn')}${t('tooMuch')}` : t('toAssign')}</dt><dd>${money(Math.abs(rest), false)}</dd></div></dl>
  ${[...groups].map(([g, es]) => h`<section class="card"><div class="card-h"><h2>${g || t('envelopes')}</h2><span class="mute">${money(sum(es, (e) => e.available))} ${t('available')}</span></div><ul class="rows">${es.map(envRow)}</ul></section>`)}<button class="btn wide" data-act="new-env">${icon('plus')}${t('addEnvelope')}</button>`;
}

const periodTitle = (d, u) => (u === 'week' ? t('weekOf', { d: date(d) }) : u === 'month' ? monthName(d, true) : d.slice(0, 4));
const shortTitle = (d, u) => (u === 'year' ? d.slice(0, 4) : date(d, u === 'week' ? { day: 'numeric', month: 'numeric' } : { month: 'short' }));
function flowCard(hist, u, start, width) {
  const rows = hist.map((p) => ({ a: p.income, b: Math.max(0, p.spent), start: p.start, on: p.start === start, title: periodTitle(p.start, u), label: shortTitle(p.start, u) }));
  return h`<section class="card"><div class="card-h"><h2>${t('inOut')}</h2><span class="legend"><i class="k1"></i>${t('income')}<i class="k2"></i>${t('spent')}</span></div>${columns(rows, width)}
  <details><summary>${t('table')}</summary><table><thead><tr><th>${t('period')}</th><th>${t('income')}</th><th>${t('spent')}</th><th>${t('leftover')}</th></tr></thead><tbody>${[...hist].reverse().map((p) => h`<tr><td>${periodTitle(p.start, u)}</td><td>${money(p.income)}</td><td>${money(p.spent)}</td><td>${money(p.net)}</td></tr>`)}</tbody></table></details></section>`;
}
const unitPicker = (u) => segmented(t('period'), [['week', t('week')], ['month', t('month')], ['year', t('year')]], u, 'unit');
const periods = (u) => (u === 'year' ? 5 : u === 'week' ? 8 : 12);
const whole = (n) => (n > 0 && n < 0.005 ? `< ${percent(0.01)}` : percent(Math.round(n * 100) / 100));
const change = (d, more, less, vars = {}) => h`<b class="${d > 0 ? 'bad' : 'good'}">${d > 0 ? '▲' : '▼'} ${t(d > 0 ? more : less, { a: money(Math.abs(d), false), ...vars })}</b>`;
const usualNote = (v, u) => (v.periods === 1 ? t('usualOne') : t('usual_' + u, { n: v.periods }));
/** Is this period going better or worse than usual, day by day? */
function paceCard(v, start, u, width) {
  if (!v.elapsed || (!v.periods && v.now.at(-1) < 0.005)) return '';
  const day = (i) => C.addDays(start, i), diff = v.periods ? C.round2(v.now.at(-1) - v.usual[v.elapsed - 1]) : 0, done = v.elapsed === v.days, narrow = width < 560;
  const all = Array.from({ length: v.days }, (_, i) => i), at = all.filter((i) => (u === 'week' ? true : u === 'month' ? i % 7 === 0 : day(i).endsWith('-01') && (!narrow || Number(day(i).slice(5, 7)) % 3 === 1)));
  const series = [...(v.periods ? [{ name: t('usual'), cls: 'l0', values: v.usual }] : []), { name: t('spent'), cls: 'l2', values: v.now }];
  const rows = [...new Set([...(u === 'week' ? all : all.filter((i) => (u === 'month' ? (i + 1) % 7 === 0 : day(i + 1).endsWith('-01')))), v.days - 1])];
  return h`<section class="card"><div class="card-h"><h2>${t('pace')}</h2><span class="legend"><i class="k2"></i>${t('spent')}${v.periods ? h`<i class="k0"></i>${t('usual')}` : ''}</span></div>
  <p class="say">${!v.periods ? t('usualNone') : Math.abs(diff) < 1 ? h`<b>${t('paceSame')}</b>` : change(diff, done ? 'paceMoreDone' : 'paceMore', done ? 'paceLessDone' : 'paceLess')}${v.periods ? h` <span class="mute">${usualNote(v, u)}</span>` : ''}</p>
  ${lines(series, { title: t('pace'), width, label: (i) => date(day(i)), marks: at.map((i) => [i, date(day(i), u === 'week' ? { weekday: 'short' } : u === 'month' ? { day: 'numeric' } : { month: 'short' })]) })}
  <details><summary>${t('table')}</summary><table><thead><tr><th>${t('upTo')}</th><th>${t('spent')}</th>${v.periods ? h`<th>${t('usual')}</th>` : ''}</tr></thead><tbody>${rows.map((i) => h`<tr><td>${date(day(i))}</td><td>${i < v.elapsed ? money(v.now[i]) : '–'}</td>${v.periods ? h`<td>${money(v.usual[i])}</td>` : ''}</tr>`)}</tbody></table></details></section>`;
}
/** The common 50/30/20 guide: needs, wants, then savings and debt. */
const GUIDE = { need: 0.5, want: 0.3, future: 0.2 };
function kindCard(k) {
  if (!(k.base > 0)) return '';
  const rows = k.rows.filter((r) => r.kind in GUIDE || Math.abs(r.amount) > 0.004), top = Math.max(1, ...rows.map((r) => r.share));
  return h`<section class="card"><h2>${t(k.ofIncome ? 'kindsIncome' : 'kindsSpent')}</h2><ul class="kinds">${rows.map((r) => h`<li><span>${t(r.kind === 'left' && r.amount < 0 ? 'kind_minus' : 'kind_' + r.kind)}${k.ofIncome && GUIDE[r.kind] ? h`<small>${t('guide', { a: whole(GUIDE[r.kind]) })}</small>` : ''}</span><b>${whole(Math.abs(r.share))}<small>${money(Math.abs(r.amount), false)}</small></b><span class="meter">${Math.abs(r.amount) < 0.005 ? '' : h`<i class="${r.kind === 'left' && r.amount < 0 ? 'is-minus' : ''}" style="width:${(Math.min(1, Math.abs(r.share) / top) * 100).toFixed(1)}%"></i>`}${k.ofIncome && GUIDE[r.kind] ? h`<u style="left:${(GUIDE[r.kind] / top * 100).toFixed(1)}%"></u>` : ''}</span></li>`)}</ul>${k.ofIncome ? h`<p class="mute small-print">${t('guideHelp')}</p>` : ''}</section>`;
}
/** What moved most against the usual, on both sides of a middle line. */
function changeCard(v, u, cur) {
  const list = v.changes.slice(0, 7), top = Math.max(1, ...list.map((c) => Math.abs(c.diff)));
  return h`<section class="card"><h2>${t('changed')}</h2>${!v.periods ? empty(t('usualNone')) : !list.length ? empty(t('changedNone')) : h`<p class="mute">${v.elapsed < v.days ? t('changedSoFar') : ''} ${usualNote(v, u)}</p><ul class="moves">${list.map((c) => h`<li><button data-act="drill" data-id="${c.name || '-'}" data-from="${cur.start}" data-until="${cur.end}"><span>${c.name || t('noEnvelope')}<small>${t('changedFrom', { a: money(c.now, false), b: money(c.usual, false) })}</small></span><b>${c.diff > 0 ? '+' : '−'}${money(Math.abs(c.diff), false)}</b><span class="move ${c.diff > 0 ? 'is-up' : ''}"><i style="width:${(Math.abs(c.diff) / top * 50).toFixed(1)}%"></i></span></button></li>`)}</ul>`}</section>`;
}
function payeeCard(list, cur) {
  const top = list.slice(0, 8), rest = list.slice(8), many = (n) => (n === 1 ? t('once') : t('times', { n }));
  return h`<section class="card"><h2>${t('payees')}</h2>${top.length ? h`<ul class="bars">${top.map((p) => h`<li><button data-act="drill" data-q="${p.name}" data-from="${cur.start}" data-until="${cur.end}"><span>${p.name}<small>${many(p.count)}${p.count > 1 ? h` · ${t('eachTime', { a: money(p.total / p.count, false) })}` : ''}</small></span><b>${money(p.total)}</b><i style="width:${(p.total / top[0].total * 100).toFixed(1)}%"></i></button></li>`)}</ul>${rest.length ? h`<p class="mute small-print">${t(rest.length === 1 ? 'payeeRestOne' : 'payeeRest', { n: rest.length, a: money(sum(rest, (p) => p.total)) })}</p>` : ''}` : empty(t('nothingSpent'))}</section>`;
}
/** Envelopes against time. Color compares a cell with its own envelope's average, so rent that never changes stays pale and a sudden rise stands out. */
function gridCard(hist, u, start) {
  const rows = C.byPeriod(hist); if (hist.length < 2 || !rows.length) return '';
  return h`<section class="card"><h2>${t('overTime')}</h2><p class="mute">${t('overTimeHelp')}</p><div class="scroll" tabindex="0" role="region" aria-label="${t('overTime')}"><table class="heat"><thead><tr><th>${t('envelope')}</th>${hist.map((p) => h`<th class="${p.start === start ? 'is-on' : ''}">${shortTitle(p.start, u)}</th>`)}<th>${t('average')}</th></tr></thead><tbody>${rows.map((e) => { const mean = e.total / e.values.length, shade = (v) => Math.max(0, Math.min(1, v / mean - 0.5)) * 50; return h`<tr><th scope="row">${e.name || t('noEnvelope')}</th>${e.values.map((v, i) => h`<td>${Math.abs(v) < 0.005 ? h`<span class="mute">–</span>` : h`<button tabindex="-1" data-act="drill" data-id="${e.name || '-'}" data-from="${hist[i].start}" data-until="${hist[i].end}" data-tip="${e.name || t('noEnvelope')}|${periodTitle(hist[i].start, u)}|${money(v)}" style="--p:${shade(v).toFixed(0)}%">${compact(v)}</button>`}</td>`)}<td>${e.average === null ? '–' : compact(e.average)}</td></tr>`; })}</tbody></table></div></section>`;
}
function worthCard(s, hist, u, width) {
  const w = hist.length < 2 ? [] : C.worthOver(s.store.Accounts, s.store.Transactions, hist); if (!w.length || !s.store.Accounts.length) return '';
  const d = C.round2(w.at(-1).net - w[0].net), skip = Math.ceil(w.length * 52 / (width - 48));
  return h`<section class="card"><div class="card-h"><h2>${t('worthTime')}</h2><span class="legend"><i class="k1"></i>${t('have')}<i class="k2"></i>${t('owedT')}</span></div>
  <p class="say"><b>${t('netNow', { a: money(w.at(-1).net, false) })}</b> ${Math.abs(d) < 1 ? '' : h`<span class="${d > 0 ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${t('netSince', { a: money(Math.abs(d), false), d: date(C.addDays(hist[0].end, -1), { day: 'numeric', month: 'long', year: 'numeric' }) })}</span>`}</p>
  ${lines([{ name: t('have'), cls: 'l1', values: w.map((x) => x.have) }, { name: t('owedT'), cls: 'l2', values: w.map((x) => x.owed) }], { title: t('worthTime'), width, label: (i) => periodTitle(w[i].start, u), marks: w.map((x, i) => [i, shortTitle(x.start, u)]).filter(([i]) => (w.length - 1 - i) % skip === 0) })}
  <details><summary>${t('table')}</summary><table><thead><tr><th>${t('endOf')}</th><th>${t('have')}</th><th>${t('owedT')}</th><th>${t('net')}</th></tr></thead><tbody>${[...w].reverse().map((x) => h`<tr><td>${periodTitle(x.start, u)}</td><td>${money(x.have)}</td><td>${money(x.owed)}</td><td>${money(x.net)}</td></tr>`)}</tbody></table></details></section>`;
}
export function stats(s, width) {
  const u = s.unit, st = s.store.settings.week_starts, tx = s.store.Transactions, start = C.periodStart(s.anchor, u, st), hist = C.history(tx, start, u, periods(u)), cur = hist.at(-1), prev = hist.at(-2);
  const delta = (k, upGood) => { const d = C.round2(cur[k] - prev[k]); return Math.abs(d) < 1 ? h`<small>${t('samePrev')}</small>` : h`<small class="${(d > 0) === upGood ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${t('vsPrev', { a: money(Math.abs(d), false) })}</small>`; };
  const parts = Object.entries(cur.byEnvelope).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), top = parts[0]?.[1] || 1, all = sum(parts, ([, v]) => v);
  const v = C.versusUsual(tx, start, u), first = C.firstDay(tx), known = hist.filter((p) => first && p.end > first);
  return h`${head(t('stats'), unitPicker(u))}${pager(periodTitle(start, u), 'stats')}
  <dl class="tiles four"><div><dt>${t('income')}</dt><dd>${money(cur.income, false)}</dd>${delta('income', true)}</div><div><dt>${t('spent')}</dt><dd>${money(cur.spent, false)}</dd>${delta('spent', false)}</div><div><dt>${t('leftover')}</dt><dd>${money(cur.net, false)}</dd>${delta('net', true)}</div><div><dt>${t('interest')}</dt><dd>${money(cur.interest, false)}</dd>${delta('interest', false)}</div></dl>
  ${paceCard(v, start, u, width)}<div class="grid2 gap-s"><div class="stack">
  <section class="card"><h2>${t('whereWent')}</h2>${parts.length ? h`<ul class="bars">${parts.map(([n, v]) => h`<li><button data-act="drill" data-id="${n || '-'}" data-from="${cur.start}" data-until="${cur.end}"><span>${n || t('noEnvelope')} <small class="share">${whole(v / all)}</small></span><b>${money(v)}</b><i style="width:${(v / top * 100).toFixed(1)}%"></i></button></li>`)}</ul>` : empty(t('nothingSpent'))}</section>${payeeCard(C.byPayee(tx, cur.start, cur.end), cur)}</div>
  <div class="stack">${kindCard(C.byKind(cur, s.store.Envelopes))}${changeCard(v, u, cur)}</div></div>
  ${flowCard(hist, u, start, width)}${gridCard(known, u, start)}${worthCard(s, known, u, width)}`;
}

/** Me, my partner, or both. Only there once a partner's budget was added. */
export const whoBar = (s, page) => (s.partner ? h`<div class="who">${segmented(t('whose'), [['me', t('me')], ['partner', s.partner.name], ['both', t('together')]], page === 'together' ? 'both' : s.who, 'who')}</div>` : '');
export function together(s, width) {
  const p = s.partner;
  if (!p.store?.settings) return h`${head(t('together'))}<section class="card">${empty(p.error, h`<div class="btns"><button class="btn primary" data-act="who" data-v="both">${t('retry')}</button><button class="btn" data-act="couple-add" data-v="have">${t('choose')}</button></div>`)}</section>`;
  const u = s.unit, start = C.periodStart(s.anchor, u, s.store.settings.week_starts), title = periodTitle(start, u);
  const g = C.together([[t('me'), s.mine], [p.name, p.store]].map(([name, st]) => ({ name, txs: st.Transactions, accounts: st.Accounts, words: C.wordsOf(st.settings.between_payees) })), start, u, periods(u));
  const table = (first, cols) => h`<table class="people"><thead><tr><th>${first}</th>${cols.map(([k]) => h`<th>${t(k)}</th>`)}</tr></thead><tbody>${g.people.map((x) => h`<tr><td>${x.name}</td>${cols.map(([, f]) => h`<td>${money(f(x), false)}</td>`)}</tr>`)}</tbody><tfoot><tr><td>${t('total')}</td>${cols.map(([, f]) => h`<td>${money(f(g.total), false)}</td>`)}</tr></tfoot></table>`;
  const between = g.people.flatMap((x) => x.between.map((y) => ({ ...y, who: x.name }))).sort((a, b) => b.date.localeCompare(a.date)), isSet = [s.mine, p.store].some((st) => C.wordsOf(st.settings.between_payees).length), top = g.envelopes[0]?.total || 1;
  return h`${head(t('together'), unitPicker(u))}${pager(title, 'stats')}<div class="grid2 gap-s">
  <section class="hero"><h2>${t('bothLeft')}</h2><p class="big">${money(g.total.net, false)}</p><dl><div><dt>${t('income')}</dt><dd>${money(g.total.income, false)}</dd></div><div><dt>${t('spent')}</dt><dd>${money(g.total.spent, false)}</dd></div></dl></section>
  <section class="card"><h2>${t('byPerson')}</h2>${table(t('person'), [['income', (x) => x.income], ['spent', (x) => x.spent], ['leftover', (x) => x.net]])}</section></div>
  ${flowCard(g.past, u, start, width)}<div class="grid2 gap-s">
  <section class="card"><h2>${t('whereWent')}</h2>${g.envelopes.length ? h`<ul class="bars">${g.envelopes.map((e) => h`<li class="bar"><span>${e.name || t('noEnvelope')}<small>${g.people.map((x, i) => [x.name, e.by[i]]).filter(([, v]) => v).map(([n, v], i) => `${i ? ' · ' : ''}${n} ${money(v, false)}`)}</small></span><b>${money(e.total)}</b><i style="width:${(e.total / top * 100).toFixed(1)}%"></i></li>`)}</ul>` : empty(t('nothingSpent'))}</section>
  <div class="stack"><section class="card"><h2>${t('worth')}</h2>${table(t('today'), [['have', (x) => x.have], ['owedT', (x) => x.owed]])}<p class="mute small-print">${t('coupleJoint')}</p></section>
  <section class="card"><div class="card-h"><h2>${t('between')}</h2><button class="link" data-act="between">${t(isSet ? 'change' : 'setUpIt')}</button></div><p class="mute">${t(isSet ? 'betweenOut' : 'betweenHelp')}</p>${!isSet ? '' : between.length ? h`<ul class="rows">${between.map((x) => h`<li class="acc slim"><span class="tx-who"><b>${x.payee}</b><small>${date(x.date)} · ${x.who}</small></span><span class="amt mute">${x.type === 'expense' || x.type === 'transfer' ? '' : '+'}${money(x.amount)}</span></li>`)}</ul>` : empty(t('betweenNone'))}</section></div></div>`;
}
function coupleCard(s) {
  const p = s.partner, st = p?.store;
  return h`<section class="card span2"><h2>${t('couple')}</h2>${p ? h`<p>${t('coupleWith', { n: p.name })}</p><p class="mute">${t('coupleJoint')}</p><div class="btns"><button class="btn primary" data-act="who" data-v="both">${t('seeBoth')}</button>${s.demo ? '' : h`${st?.url ? h`<a class="btn" target="_blank" rel="noopener" href="${st.url}">${t('openTheirs')}</a>` : ''}<button class="btn danger" data-act="couple-remove">${t('coupleRemove')}</button>`}</div>`
    : h`<p class="mute">${t('coupleHelp')}</p><div class="btns"><button class="btn primary" data-act="couple-add" data-v="new">${t('coupleNew')}</button><button class="btn" data-act="couple-add" data-v="have">${t('coupleHave')}</button></div><p class="mute small-print">${t('coupleShare')}</p>`}</section>`;
}

export function planFigures(s, width) {
  const ds = debtsWithBalance(s), p = planOf(s), min = C.debtPlan(ds, 0, 'avalanche', false), when = (x) => (x.months === null ? t('over30') : monthName(inMonths(x.months), true));
  return h`<p class="total">${t('perMonth', { a: money(p.budget) })}</p><div class="versus"><div class="is-plan"><span>${t('withPlan')}</span><b>${when(p)}</b><small>${p.months === null ? t(p.shrinking ? 'barely' : 'never') : t('interestLeft', { a: money(p.interest, false) })}</small></div><div><span>${t('minOnly')}</span><b>${when(min)}</b><small>${min.months === null ? '' : t('interestLeft', { a: money(min.interest, false) })}</small></div></div>
  ${p.series.length > 1 ? h`<h3>${t('projection')}</h3>${fall(p.series, (i) => date(inMonths(i), { month: 'short', year: 'numeric' }), width)}` : ''}<p class="mute small-print">${t('estimate')}</p>`;
}
export function debts(s, width) {
  const all = debtsWithBalance(s), p = planOf(s), strat = s.store.settings.debt_strategy === 'snowball' ? 'snowball' : 'avalanche', rank = (d) => { const i = p.order.findIndex((o) => o.account === d.account); return i < 0 ? 99 : i; };
  const extra = extraOf(s), maxExtra = Math.max(1000, Math.ceil(extra * 1.5 / 500) * 500);
  return h`${head(t('debts'))}${debtCounter(s)}${all.some((d) => d.in_plan === 'yes' && d.owed > 0) ? h`<section class="card"><h2>${t('plan')}</h2><div class="plan-controls"><div><span class="lbl">${t('strategy')}</span>${segmented(t('strategy'), [['avalanche', t('avalanche')], ['snowball', t('snowball')]], strat, 'strategy')}</div>
  <label><span class="lbl">${t('extra')}</span><span class="slider"><input type="range" min="0" max="${maxExtra}" step="10" value="${extra}" data-inp="extra" data-chg="extra"><output id="extra-out">${money(extra, false)}</output></span></label></div><div id="plan-figures">${planFigures(s, width)}</div></section>` : ''}
  ${all.length ? h`<section class="card"><h2>${t('yourDebts')}</h2><ul class="rows">${[...all].sort((a, b) => rank(a) - rank(b)).map((d) => { const o = p.order[rank(d)], base = Math.max(d.starting_balance || 0, d.owed); return h`<li><button class="debt" data-act="edit-debt" data-id="${d.account}"><span class="tx-who"><b>${d.account}</b><small>${t('minAt', { a: money(d.minimum || 0), r: percent(d.rate || 0) })}</small></span><span class="amt">${money(d.owed)}</span><span class="track"><i style="width:${base ? ((base - d.owed) / base * 100).toFixed(1) : 100}%"></i></span><small class="mute">${d.in_plan !== 'yes' ? t('outOfPlan') : h`${rank(d) === 0 && p.order.length > 1 ? h`<em>${t('first')}</em> · ` : ''}${o?.months ? t('doneIn', { m: monthName(inMonths(o.months), true) }) : o ? t('over30') : t('noDebt')}`}</small></button></li>`; })}</ul></section>` : ''}<button class="btn wide" data-act="new-debt">${icon('plus')}${t('addDebt')}</button>`;
}

function followCard(s) {
  const on = byPay(s), pay = payOf(s), today = C.todayIso(), first = s.store.settings.start_pay_iso;
  const days = on ? [...new Set([...C.payDates(pay.date, pay.frequency, C.addDays(today, -35), C.addDays(today, 20)), ...(first ? [first] : [])])].sort() : [];
  return h`<div class="field"><span>${t('follow')}</span>${segmented(t('follow'), [['month', t('followMonth')], ['pay', t('followPay')]], on ? 'pay' : 'month', 'env-by')}<small>${t(on ? 'followPayHelp' : 'followMonthHelp')}</small></div>${on ? h`<label class="field"><span>${t('startPay')}</span>${select('sp', days.map((d) => [d, longDate(d)]), first, 'data-chg="setting" data-k="start_pay"')}</label>` : ''}`;
}
export function settings(s) {
  const st = s.store, v = st.settings, d = st.drift;
  return h`${head(t('settings'))}<div class="grid2">
  <section class="card"><h2>${t('sheet')}</h2><p><b>${st.title}</b></p><p class="mute">${t('localOnly')}</p><div class="btns">${s.demo ? '' : h`<a class="btn" target="_blank" rel="noopener" href="${st.url}">${t('openSheet')}</a>`}<button class="btn" data-act="reload">${t('reload')}</button><button class="btn" data-act="disconnect">${t('disconnect')}</button></div>${s.demo ? '' : h`<p class="mute gap">${t('otherDevice')}</p>`}<h2 class="gap">${t('import')}</h2><p class="mute">${t('importHelp')}</p><label class="btn file"><input type="file" accept=".json,application/json" data-chg="import">${t('import')}</label></section>
  <section class="card"><h2>${t('language')}</h2>${segmented(t('language'), [['en', 'English'], ['fr', 'Français']], lang, 'lang')}<h2 class="gap">${t('share')}</h2><p class="mute">${t('shareHelp')}</p><button class="btn" data-act="copy-link">${t('copy')}</button></section>
  <section class="card form"><h2>${t('budgetSettings')}</h2>${followCard(s)}<label class="field"><span>${t('expectedMonth')}</span><input inputmode="decimal" value="${v.monthly_income || 0}" data-chg="setting" data-k="monthly_income" data-num="1"></label>${byPay(s) ? '' : h`<label class="field"><span>${t('startMonth')}</span><input type="month" value="${C.monthOf(v.start_month_iso)}" data-chg="setting" data-k="start_month"></label>`}<label class="field"><span>${t('weekStarts')}</span>${select('w', [['monday', t('monday')], ['sunday', t('sunday')]], v.week_starts, 'data-chg="setting" data-k="week_starts"')}</label></section>
  ${coupleCard(s)}
  <section class="card"><h2>${t('structure')}</h2><p><b>${t('version', { v: st.state.version })}</b> · ${t('upToDate')}</p><ul class="log">${[...st.log].reverse().map((l) => h`<li><b>${l.version}</b><span>${l.description}<small>${l.applied_at}</small></span></li>`)}</ul>${d?.extraColumns.length ? h`<p>${t('extraCols')} ${d.extraColumns.map((c) => `${c.tab}: ${c.header}`).join(', ')}</p><button class="btn" data-act="draft">${t('draft')}</button>` : ''}</section>
  <section class="card span2"><div class="card-h"><h2>${t('rules')}</h2><button class="link" data-act="new-rule">${t('addRule')}</button></div><p class="mute">${t('rulesHelp')}</p><ul class="rows">${st.Rules.map((r) => h`<li><button class="acc" data-act="edit-rule" data-id="${r.contains}"><span class="tx-who"><b>${r.contains}</b><small>${r.payee}</small></span><span class="tag">${r.envelope || r.to_account || label({ income: 'incomeT', transfer: 'transfer' }[r.type] || 'noEnvelope')}</span></button></li>`)}</ul></section></div>`;
}

export function welcome(s) {
  const err = s.error ? h`<p class="error" role="alert">${icon('warn')}${s.error}</p>` : '';
  const demo = h`<button class="btn" data-act="demo">${t('tryDemo')}</button>`;
  const have = h`<div class="btns"><button class="btn" data-act="choose">${t('choose')}</button></div><details ${s.typed === undefined ? '' : h`open`}><summary>${t('paste')}</summary><form data-form="link" novalidate><label class="field"><span>${t('sheetLink')}</span><span class="inline"><input name="link" type="url" autocomplete="off" value="${s.typed || ''}" placeholder="https://docs.google.com/spreadsheets/d/…"><button class="btn">${t('open')}</button></span></label></form></details>`;
  const body = !s.canSignIn ? h`<p class="note">${t('notReady')}</p>${demo}`
    : s.sheet ? h`<button class="btn primary big-btn" data-act="continue">${t('continueWith', { t: s.sheetTitle || t('myBudget') })}</button><details ${s.typed === undefined ? '' : h`open`}><summary>${t('other')}</summary>${have}<div class="btns"><button class="btn" data-act="create">${t('create')}</button>${demo}</div></details>`
      : h`<div class="start"><button class="btn primary big-btn" data-act="create">${t('create')}</button><p class="mute">${t('createHelp')}</p></div><div class="new-here"><h2>${t('haveSheet')}</h2>${have}</div>${demo}`;
  return h`<main class="welcome"><div class="w-art">${envelopeArt(0.8, 1)}</div><h1>${t('hello')}</h1><p class="lead">${t('helloText')}</p>${err}
  ${body}<p class="mute">${t('localOnly')} <a href="privacy.html">${t('privacy')}</a></p>${segmented(t('language'), [['en', 'English'], ['fr', 'Français']], lang, 'lang')}</main>`;
}
export function gate(s) {
  const st = s.store, v = { a: st.state.version, b: st.latest };
  const body = { empty: () => h`<h1>${t('emptySheet')}</h1><p>${t('emptyText')}</p><button class="btn primary" data-act="upgrade">${t('setUp')}</button>`,
    outdated: () => h`<h1>${t('outdated')}</h1><p>${t('outdatedText', v)}</p><ul class="log">${st.migrations.filter((m) => m.version > v.a).map((m) => h`<li><b>${m.version}</b><span>${m.description}</span></li>`)}</ul><button class="btn primary" data-act="upgrade">${t('update')}</button>`,
    newer: () => h`<h1>${t('newer')}</h1><p>${t('newerText', v)}</p>`,
    broken: () => h`<h1>${t('broken')}</h1><p>${t('brokenText')}</p><ul class="log">${st.drift.missingTabs.map((x) => h`<li><span>${t('missingTab', { t: x })}</span></li>`)}${st.drift.missingColumns.map((c) => h`<li><span>${c.tab}: <b>${c.header}</b></span></li>`)}</ul><div class="btns"><button class="btn primary" data-act="recheck">${t('recheck')}</button>${st.drift.missingTabs.length ? '' : h`<button class="btn" data-act="repair">${t('addBack')}</button>`}</div>` }[st.status]();
  return h`<main class="welcome gate">${s.who === 'partner' ? h`<p class="mute">${t('sheetNameOf', { n: s.partner.name })}</p>` : ''}${body}${s.error ? h`<p class="error" role="alert">${icon('warn')}${s.error}</p>` : ''}${s.who === 'partner' ? h`<button class="link" data-act="who" data-v="me">${t('backToMine')}</button>` : h`<button class="link" data-act="disconnect">${t('other')}</button>`}</main>`;
}
