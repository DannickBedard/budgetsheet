// Budget maths. Pure functions over the rows read from the sheet, so they can be tested without Google.
export const monthOf = (iso) => iso.slice(0, 7);
export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const utc = (iso) => new Date(iso + 'T00:00:00Z');
const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const addMonths = (s, n) => {
  const [y, m, d = 1] = s.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  const r = iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
  return s.length === 7 ? r.slice(0, 7) : r;
};
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);

export const accountEffect = (t) => (t.type === 'income' || t.type === 'refund' ? t.amount : -t.amount);
/** What a row takes out of envelopes. Interest is excluded: the payment is what uses budget money. */
export function envelopeSpent(t) {
  if (t.type === 'interest') return 0;
  if (!t.envelope && (t.type === 'transfer' || t.type === 'income')) return 0;
  return t.type === 'income' || t.type === 'refund' ? -t.amount : t.amount;
}

export function balances(accounts, txs) {
  const b = Object.fromEntries(accounts.map((a) => [a.name, a.opening_balance || 0]));
  for (const t of txs) {
    if (t.account in b) b[t.account] += accountEffect(t);
    if (t.type === 'transfer' && t.to_account in b) b[t.to_account] += t.amount;
  }
  for (const k in b) b[k] = round2(b[k]);
  return b;
}

/**
 * Envelope figures for one period: a month, or the days a pay covers. `rows` say how much was put in, and when: { date, envelope, assigned }.
 * Money left before `start` stays in the envelopes that carry over, counted from `from`, the first day of the budget.
 */
export function envelopePeriod(envelopes, rows, txs, { start, end, from }) {
  const inCarry = (d) => d >= from && d < start, now = (d) => d >= start && d < end;
  const r = Object.fromEntries(envelopes.map((e) => [e.name, { ...e, assigned: 0, spent: 0, carried: 0, funded: false }]));
  for (const b of rows) {
    const e = r[b.envelope]; if (!e || !b.date) continue;
    if (now(b.date)) { e.assigned += b.assigned || 0; e.funded = true; } else if (inCarry(b.date) && e.carry === 'yes') e.carried += b.assigned || 0;
  }
  for (const t of txs) {
    const e = r[t.envelope]; if (!e) continue;
    if (now(t.date)) e.spent += envelopeSpent(t); else if (inCarry(t.date) && e.carry === 'yes') e.carried -= envelopeSpent(t);
  }
  return Object.values(r).map((e) => ({ ...e, assigned: round2(e.assigned), spent: round2(e.spent), carried: round2(e.carried), available: round2(e.carried + e.assigned - e.spent) }));
}
/** Envelope figures for one month (YYYY-MM). */
export const envelopeMonth = (envelopes, budget, txs, month, startMonth) => envelopePeriod(envelopes, budget.map((b) => ({ ...b, date: b.month })), txs, { start: month + '-01', end: addMonths(month, 1) + '-01', from: startMonth + '-01' });

/**
 * Payments of one envelope that fall in a period and are not paid yet. A payment that was typed or imported without
 * "Paid" keeps its old due date, so a transaction of the same amount within 3 days of that date counts as its payment.
 */
export function dueIn(envelope, bills, { start, end }, txs = []) {
  const out = [], paid = txs.filter((x) => x.envelope === envelope && x.date >= addDays(start, -3) && x.date < addDays(end, 3) && envelopeSpent(x) > 0);
  for (const b of bills) {
    if (b.envelope !== envelope || b.active === 'no' || !b.next_due) continue;
    for (let d = b.next_due; d < end; d = nextDue(d, b.frequency)) {
      if (d < start) continue;
      const i = paid.findIndex((x) => Math.abs(x.amount - b.amount) < 0.005 && Math.abs(daysBetween(x.date, d)) <= 3);
      if (i < 0) out.push({ bill: b, due: d, amount: b.amount || 0 }); else paid.splice(i, 1);
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

/**
 * What is still to pay from an envelope this month, or 0. Only envelopes with a payment due by the end of the month count,
 * and only while nothing was paid from them: money left in an everyday envelope is good news, not a missed payment.
 */
export function unpaid(e, bills, month, today = todayIso()) {
  if (month > monthOf(today) || e.spent > 0.004) return 0;
  let due = 0;
  for (const b of bills) {
    if (b.envelope !== e.name || b.active === 'no' || !b.next_due) continue;
    for (let d = b.next_due; monthOf(d) <= month; d = nextDue(d, b.frequency)) due += b.amount || 0;
  }
  return round2(due);
}

// ---- Periods for statistics
export function periodStart(date, unit, weekStarts = 'monday') {
  if (unit === 'year') return date.slice(0, 4) + '-01-01';
  if (unit === 'month') return date.slice(0, 7) + '-01';
  const day = utc(date).getUTCDay();
  return addDays(date, -(weekStarts === 'sunday' ? day : (day + 6) % 7));
}
export const shiftPeriod = (start, unit, n) => (unit === 'week' ? addDays(start, 7 * n) : addMonths(start, unit === 'year' ? 12 * n : n));

export function periodStats(txs, start, unit, end = shiftPeriod(start, unit, 1)) {
  const s = { start, end, income: 0, spent: 0, interest: 0, byEnvelope: {}, count: 0 };
  for (const t of txs) {
    if (t.date < start || t.date >= end) continue;
    s.count++;
    if (t.type === 'income' && !t.envelope) s.income += t.amount;
    if (t.type === 'interest') s.interest += t.amount;
    const out = envelopeSpent(t);
    if (out) { s.spent += out; s.byEnvelope[t.envelope || ''] = (s.byEnvelope[t.envelope || ''] || 0) + out; }
  }
  for (const k of ['income', 'spent', 'interest']) s[k] = round2(s[k]);
  s.net = round2(s.income - s.spent);
  return s;
}
export const history = (txs, start, unit, n) => Array.from({ length: n }, (_, i) => periodStats(txs, shiftPeriod(start, unit, i - n + 1), unit));

/** The first day with a transaction, or '' for an empty budget. */
export const firstDay = (txs) => txs.reduce((m, x) => (!m || x.date < m ? x.date : m), '');
const USUAL = { week: 4, month: 3, year: 1 };
/**
 * Spending of a period beside the usual, which is the average of the few periods before it.
 * While a period runs, both sides stop at the same day, so half a month is never compared with a whole one.
 * Periods from before the records began are left out: they would make the usual look too low.
 */
export function versusUsual(txs, start, unit, today = todayIso()) {
  const length = (p) => daysBetween(p, shiftPeriod(p, unit, 1)), days = length(start), elapsed = Math.max(0, Math.min(days, daysBetween(start, today) + 1)), first = firstDay(txs);
  const before = Array.from({ length: USUAL[unit] }, (_, i) => shiftPeriod(start, unit, -i - 1)).filter((p) => first && daysBetween(p, first) <= 3);
  const read = (p) => {
    const n = length(p), until = addDays(p, elapsed === days ? n : Math.min(elapsed, n)), end = addDays(p, n), daily = Array(n).fill(0), byEnvelope = {};
    for (const x of txs) {
      if (x.date < p || x.date >= end) continue;
      const out = envelopeSpent(x); daily[daysBetween(p, x.date)] += out;
      if (out && x.date < until) byEnvelope[x.envelope || ''] = (byEnvelope[x.envelope || ''] || 0) + out;
    }
    let total = 0; const sums = daily.map((v) => (total += v));
    return { byEnvelope, at: (i) => sums[i === days - 1 ? n - 1 : Math.min(i, n - 1)] }; // the last day of a short month includes the 29th to 31st of a longer one
  };
  const cur = read(start), past = before.map(read), mean = (f) => (past.length ? round2(past.reduce((s, p) => s + f(p), 0) / past.length) : 0), idx = Array.from({ length: days }, (_, i) => i);
  const names = new Set([cur, ...past].flatMap((p) => Object.keys(p.byEnvelope)));
  const changes = !past.length || !elapsed ? [] : [...names].map((name) => { const now = round2(cur.byEnvelope[name] || 0), usual = mean((p) => p.byEnvelope[name] || 0); return { name, now, usual, diff: round2(now - usual) }; }).filter((c) => Math.abs(c.diff) >= 5).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  return { days, elapsed, periods: past.length, now: idx.slice(0, elapsed).map((i) => round2(cur.at(i))), usual: past.length ? idx.map((i) => mean((p) => p.at(i))) : [], changes };
}
/** One period's money by the kind of its envelope. Shares are of the income, or of the spending when no income came in. */
export function byKind(period, envelopes) {
  const kinds = new Map(envelopes.map((e) => [e.name, e.kind])), r = { need: 0, want: 0, future: 0, other: 0 };
  for (const [name, v] of Object.entries(period.byEnvelope)) { const k = kinds.get(name); r[k === 'saving' || k === 'debt' ? 'future' : k === 'need' || k === 'want' ? k : 'other'] += v; }
  const ofIncome = period.income > 0, base = ofIncome ? period.income : period.spent;
  return { ofIncome, base, rows: Object.entries({ ...r, ...(ofIncome && { left: period.net }) }).map(([kind, v]) => ({ kind, amount: round2(v), share: base > 0 ? v / base : 0 })) };
}
/** Who was paid, most first. Transfers are left out: they pay a card or a loan, not a shop. */
export function byPayee(txs, start, end) {
  const r = new Map();
  for (const x of txs) {
    if (x.date < start || x.date >= end || (x.type !== 'expense' && x.type !== 'refund') || !x.payee) continue;
    const k = x.payee.trim().toLowerCase(), p = r.get(k) || { name: x.payee.trim(), total: 0, count: 0 };
    p.total = round2(p.total + envelopeSpent(x)); if (x.type === 'expense') p.count++; r.set(k, p);
  }
  return [...r.values()].filter((p) => p.total > 0).sort((a, b) => b.total - a.total);
}
/** Every envelope over several periods. The average counts only periods that are over. */
export function byPeriod(hist, today = todayIso()) {
  const names = new Set(hist.flatMap((p) => Object.keys(p.byEnvelope))), over = hist.map((p) => p.end <= today), n = over.filter(Boolean).length;
  return [...names].map((name) => { const values = hist.map((p) => round2(p.byEnvelope[name] || 0)); return { name, values, total: round2(values.reduce((a, b) => a + b, 0)), average: n ? round2(values.reduce((a, v, i) => a + (over[i] ? v : 0), 0) / n) : null }; }).filter((e) => e.total > 0).sort((a, b) => b.total - a.total);
}
/** What you have and owe at the end of each period. Closed accounts count too, so a paid-off loan stays in the past. */
export const worthOver = (accounts, txs, hist) => hist.map((p) => {
  const b = Object.values(balances(accounts, txs.filter((x) => x.date < p.end))), sum = (f) => round2(b.reduce((s, v) => s + f(v), 0)), have = sum((v) => Math.max(0, v)), owed = sum((v) => Math.max(0, -v));
  return { start: p.start, have, owed, net: round2(have - owed) };
});

// ---- Two budgets seen as one
/** Text typed in Settings, "Account 123, Alex", as a list to look for. */
export const wordsOf = (text) => String(text ?? '').toLowerCase().split(',').map((w) => w.trim()).filter(Boolean);
/**
 * Adds up the budgets of two people. `people` is [{ name, txs, accounts, words }].
 * Money they send each other is income in one budget and spending in the other, so rows whose payee has one of the `words` are left out.
 */
export function together(people, start, unit, n) {
  const sum = (a, f) => round2(a.reduce((x, y) => x + f(y), 0)), end = shiftPeriod(start, unit, 1), envelopes = new Map();
  const each = people.map(({ name, txs, accounts, words }) => {
    const isBetween = (x) => words.some((w) => (x.payee || '').toLowerCase().includes(w)), live = accounts.filter((a) => a.active !== 'no'), bal = Object.values(balances(live, txs));
    const past = history(txs.filter((x) => !isBetween(x)), start, unit, n);
    return { name, past, ...past.at(-1), have: sum(bal, (b) => Math.max(0, b)), owed: sum(bal, (b) => Math.max(0, -b)), between: txs.filter((x) => x.date >= start && x.date < end && isBetween(x) && (envelopeSpent(x) || x.type === 'income')) };
  });
  each.forEach((p, i) => { for (const [envelope, v] of Object.entries(p.byEnvelope)) { const k = envelope.trim().toLowerCase(), e = envelopes.get(k) || { name: envelope, total: 0, by: people.map(() => 0) }; e.by[i] = round2(e.by[i] + v); e.total = round2(e.total + v); envelopes.set(k, e); } });
  const total = Object.fromEntries(['income', 'spent', 'interest', 'net', 'have', 'owed'].map((k) => [k, sum(each, (p) => p[k])]));
  const past = each[0].past.map((p, i) => ({ start: p.start, end: p.end, ...Object.fromEntries(['income', 'spent', 'net'].map((k) => [k, sum(each, (x) => x.past[i][k])])) }));
  return { people: each, total, past, envelopes: [...envelopes.values()].filter((e) => e.total > 0).sort((a, b) => b.total - a.total) };
}

// ---- Debt payoff. Same method as the "Debt plan" tab: minimums first, then everything left to one debt at a time.
export const MAX_MONTHS = 360;
export function debtPlan(debts, extra = 0, strategy = 'avalanche', cascade = true) {
  const list = debts.filter((d) => d.in_plan === 'yes' && d.owed > 0.005).map((d) => ({ account: d.account, rate: d.rate || 0, minimum: d.minimum || 0, owed: d.owed }));
  list.sort((a, b) => (strategy === 'snowball' ? a.owed - b.owed : b.rate - a.rate) || a.owed - b.owed);
  const budget = list.reduce((s, d) => s + d.minimum, 0) + (extra || 0);
  const series = [list.reduce((s, d) => s + d.owed, 0)];
  const done = {};
  let interest = 0, month = 0;
  while (series[month] >= 0.005 && month < MAX_MONTHS) {
    month++;
    let pool = budget;
    for (const d of list) {
      const i = d.owed * d.rate / 12; interest += i;
      const pay = Math.min(d.owed + i, d.minimum);
      d.owed += i - pay; pool -= pay;
    }
    if (cascade) for (const d of list) { const pay = Math.min(d.owed, Math.max(0, pool)); d.owed -= pay; pool -= pay; }
    for (const d of list) if (d.owed < 0.005 && !done[d.account]) done[d.account] = month;
    series.push(list.reduce((s, d) => s + d.owed, 0));
  }
  const never = series[month] >= 0.005;
  return { months: never ? null : month, shrinking: series[month] < series[0], interest: round2(interest), series, budget: round2(budget), order: list.map((d) => ({ account: d.account, months: done[d.account] || null })) };
}

export function nextDue(date, frequency) {
  switch (frequency) {
    case 'weekly': return addDays(date, 7);
    case 'every 2 weeks': return addDays(date, 14);
    case 'twice a month': return Number(date.slice(8)) < 15 ? addDays(date, 15) : addDays(addMonths(date, 1), -15);
    case 'every 3 months': return addMonths(date, 3);
    case 'every 6 months': return addMonths(date, 6);
    case 'yearly': return addMonths(date, 12);
    default: return addMonths(date, 1);
  }
}

// ---- Payday. Same method as the "Pay plan" tab: every pay fills the envelopes with the same share of their monthly target.
export const PAYS = { weekly: 52, 'every 2 weeks': 26, 'twice a month': 24, monthly: 12 };
export const LATER = ['every 3 months', 'every 6 months', 'yearly'];
/** Every payday from one date to another, counted from any known payday. */
export function payDates(known, frequency, from, until) {
  const out = [], push = (d) => { if (d >= from && d <= until) out.push(d); }, step = { weekly: 7, 'every 2 weeks': 14 }[frequency];
  if (step) { for (let d = addDays(known, step * Math.ceil(daysBetween(known, from) / step)); d <= until; d = addDays(d, step)) push(d); return out; }
  const day = Number(known.slice(8)), endOf = (m) => addDays(addMonths(m, 1) + '-01', -1), first = day === 30 || known === endOf(monthOf(known)) ? 15 : day > 15 ? day - 15 : day;
  for (let m = addMonths(monthOf(from), -1); m <= monthOf(until); m = addMonths(m, 1)) {
    if (frequency !== 'twice a month') { push(addMonths(known, (m.slice(0, 4) - known.slice(0, 4)) * 12 + (m.slice(5) - known.slice(5, 7)))); continue; }
    const last = endOf(m), second = addDays(m + '-01', first + 14); push(addDays(m + '-01', first - 1)); push(first === 15 || second > last ? last : second);
  }
  return out;
}
/** The days a pay covers: from the payday on or before `day` to the next one, which is not included. */
export function payPeriod(pay, day) {
  const days = payDates(pay.date, pay.frequency, addDays(day, -70), addDays(day, 70));
  return { start: days.filter((d) => d <= day).at(-1), end: days.find((d) => d > day) };
}
export const perPay = (target, frequency) => round2((target || 0) * 12 / PAYS[frequency]);
/** The month a pay is for: the one that holds the middle of the days it covers. A pay on December 31 is January's money. */
export const payMonth = (d, frequency) => monthOf(addDays(d, { weekly: 3, monthly: 15 }[frequency] ?? 7));

/**
 * What to do with a pay. `rows` are this month's envelopes from envelopeMonth(), `pay` is { amount, frequency, date, account }.
 * `later` says, for each envelope with quarterly or yearly payments, whether the money will be there on every due date.
 * With envelopes by pay, `from` is the first payday of the budget and `rows` are the envelopes of the current pay from envelopePeriod().
 */
export function payPlan({ pay, rows, bills, txs, accounts, today, startMonth, from = '' }) {
  const perYear = PAYS[pay.frequency], until = addDays(today, 366), sum = (a, f) => round2(a.reduce((n, x) => n + f(x), 0));
  const month = monthOf(today), counts = (d, m = startMonth) => (from ? d >= from : payMonth(d, pay.frequency) >= m), funded = !!from && rows.some((e) => e.funded);
  const past = payDates(pay.date, pay.frequency, addDays(today, -70), addDays(today, -1)), coming = payDates(pay.date, pay.frequency, today, until).filter((d) => counts(d));
  const last = [...past, ...coming.filter((d) => d === today)].filter((d) => counts(d)).at(-1), current = last || coming[0], next = coming.find((d) => d > current);
  const keptIn = (e) => (e.kept_in && e.kept_in !== pay.account && accounts.some((a) => a.name === e.kept_in) ? e.kept_in : '');
  // `now` is this pay's share: what was really put in once the envelopes are filled by pay, or the planned share.
  const envelopes = rows.map((e) => { const share = perPay(e.target, pay.frequency); return { ...e, perPay: share, now: funded && current <= today ? e.assigned : share, keptIn: keptIn(e) }; });
  const filled = envelopes.filter((e) => e.now), live = bills.filter((b) => b.active !== 'no' && b.next_due);
  const sends = [...new Set(filled.map((e) => e.keptIn).filter(Boolean))].map((account) => {
    const inside = filled.filter((e) => e.keptIn === account), amount = sum(inside, (e) => e.now);
    const sent = sum(txs.filter((x) => x.type === 'transfer' && !x.envelope && x.account === pay.account && x.to_account === account && x.date >= current && (!next || x.date < next)), (x) => x.amount);
    return { account, amount, envelopes: inside, left: Math.max(0, round2(amount - sent)) };
  });
  const inside = filled.filter((e) => !e.keptIn), dueNow = [];
  for (const b of live) {
    if (b.account !== pay.account || envelopes.find((e) => e.name === b.envelope)?.keptIn) continue;
    for (let d = b.next_due; next && d < next; d = nextDue(d, b.frequency)) if (d >= current) dueNow.push({ bill: b, due: d, amount: b.amount || 0 });
  }
  const keep = { amount: round2(pay.amount - sum(sends, (x) => x.amount)), envelopes: inside, due: dueNow.sort((a, b) => a.due.localeCompare(b.due)), dueTotal: sum(dueNow, (x) => x.amount) };
  const groups = new Map();
  for (const b of live.filter((x) => LATER.includes(x.frequency))) {
    const e = envelopes.find((x) => x.name === b.envelope), key = e ? e.name : '';
    if (!groups.has(key)) groups.set(key, { envelope: e || null, items: [] });
    for (let d = b.next_due; d <= until; d = nextDue(d, b.frequency)) groups.get(key).items.push({ bill: b, due: d, amount: b.amount || 0 });
  }
  const later = [...groups.values()].filter((g) => g.items.length).map(({ envelope: e, items }) => {
    const share = e?.perPay || 0, inPay = from && e && last ? e.carried - e.spent + (funded ? e.assigned : last < today ? share : 0) : 0;
    const saved = !e ? 0 : round2(from ? inPay : (month < startMonth ? 0 : e.carried - e.spent) + share * past.filter((d) => counts(d, month > startMonth ? month : startMonth)).length);
    items.sort((a, b) => a.due.localeCompare(b.due));
    for (const x of items) {
      x.needed = sum(items.filter((y) => y.due <= x.due), (y) => y.amount); x.pays = coming.filter((d) => d <= x.due && !(funded && d === today)).length; // a pay already in the envelopes is part of `saved`
      x.missing = Math.max(0, round2(x.needed - saved - share * x.pays));
    }
    const reach = items.filter((x) => x.pays), need = Math.max(0, ...reach.map((x) => Math.ceil(round2((x.needed - saved) / x.pays * 100)) / 100));
    return { envelope: e, perPay: share, saved, items, total: sum(items, (x) => x.amount), need, short: items.find((x) => x.missing > 0.5) || null, worst: items.reduce((m, x) => (x.missing > m.missing ? x : m), items[0]) };
  }).sort((a, b) => a.items[0].due.localeCompare(b.items[0].due));
  return { perYear, current, next, arrived: current <= today, sends, keep, later, gap: round2(pay.amount - sum(envelopes, (e) => e.perPay)) };
}
