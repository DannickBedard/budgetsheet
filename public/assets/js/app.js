import { t, setLang, setCurrency, lang, money, date, has } from './i18n.js';
import { h, icon, field, select, segmented, parseAmount, amountText } from './ui.js';
import * as V from './views.js';
import * as C from './calc.js';
import * as W from './wizard.js';
import { GoogleAuth, GoogleApi, MemoryApi, SheetError, sheetIdFrom } from './sheets.js';
import { Store, newId } from './store.js';
import { draftMigration, isoToSerial, serialToIso } from './schema.js';

const boot = JSON.parse(document.getElementById('boot').textContent);
const root = document.getElementById('app');
const saved = { get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* private mode */ } } };
setLang(saved.get('lang') || document.documentElement.lang);
const noFilter = () => ({ q: '', account: '', envelope: '', month: '', from: '', until: '' });
const tab = { get: () => { try { return JSON.parse(sessionStorage.getItem('wizard')); } catch { return null; } }, set: (v) => { try { v ? sessionStorage.setItem('wizard', JSON.stringify(v)) : sessionStorage.removeItem('wizard'); } catch { /* private mode */ } } };
const s = { sheet: saved.get('sheet'), canSignIn: !!(boot.google.clientId && boot.google.apiKey), sheetTitle: saved.get('sheetTitle'), view: 'welcome', filter: noFilter(), shown: 100, day: C.todayIso(), unit: 'month', anchor: C.todayIso(), pending: 0, error: '' };
const auth = new GoogleAuth(boot.google);
const savedPartner = () => { try { const { id, name } = JSON.parse(saved.get('partner')); return id ? { id, name } : null; } catch { return null; } };
Object.assign(s, { who: 'me', mine: null, partner: savedPartner() }); // s.store is the budget on screen: s.mine, or s.partner.store
const PAGES = ['home', 'payday', 'transactions', 'envelopes', 'stats', 'debts'];

// ---- Rendering
const width = () => Math.min(root.querySelector('main')?.clientWidth || innerWidth, 1040) - (innerWidth < 720 ? 32 : 48);
function render() {
  if (s.store?.settings) setCurrency(s.store.settings.currency || 'CAD');
  if (s.view === 'busy') { root.innerHTML = h`<main class="welcome"><div class="spin" aria-hidden="true"></div><p role="status">${s.busy}</p></main>`; return; }
  if (s.view === 'welcome') { root.innerHTML = V.welcome(s); return; }
  if (s.view === 'wizard') { root.innerHTML = W.view(s); document.title = 'Enveloppe'; return; }
  if (s.view === 'gate') { root.innerHTML = V.gate(s); return; }
  const page = location.hash.slice(1), name = [...PAGES, 'settings', ...(s.partner ? ['together'] : [])].includes(page) ? page : 'home';
  if (name === 'together' && !s.partner.store?.settings && !s.partner.error) { openBoth(); return; }
  s.bal = C.balances(s.store.Accounts, s.store.Transactions);
  if (!root.querySelector('.nav')) root.innerHTML = '<nav class="nav"></nav><main tabindex="-1"></main><button class="fab" data-act="new-tx"></button>';
  root.querySelector('.nav').innerHTML = h`<a class="brand" href="#home"><img src="assets/icon.svg" alt="" width="30" height="30">Enveloppe</a>${[...PAGES, 'settings'].map((p) => h`<a href="#${p}" class="n-${p}" ${p === name ? h`aria-current="page"` : ''}>${icon(p)}<span>${t(p === 'stats' && innerWidth < 900 ? 'statsShort' : p)}</span></a>`)}<p class="sync" role="status">${syncText()}</p>`;
  const fab = root.querySelector('.fab'); fab.innerHTML = h`${icon('plus')}<span>${t('add')}</span>`; fab.setAttribute('aria-label', t('addTx'));
  const main = root.querySelector('main'); main.className = 'page p-' + name;
  main.innerHTML = h`${V.whoBar(s, name)}${V[name](s, width())}`;
  document.title = `${t(name)} · Enveloppe`;
  for (const e of main.querySelectorAll('.scroll')) e.scrollLeft = e.scrollWidth; // the latest months first on a phone
  if (s.page !== name) { s.page = name; scrollTo(0, 0); }
}
const syncText = () => (s.demo ? t('demoSaved') : s.pending ? t('saving') : t('saved'));
const sync = () => { const e = root.querySelector('.sync'); if (e) e.textContent = syncText(); };
let toastTimer;
function toast(text, action, fn) {
  document.querySelector('.toast')?.remove();
  const e = document.createElement('div'); e.className = 'toast'; e.setAttribute('role', 'status'); e.innerHTML = h`<span>${text}</span>${action ? h`<button>${action}</button>` : ''}`;
  if (fn) e.querySelector('button').onclick = () => { e.remove(); fn(); };
  (document.querySelector('dialog[open]') || document.body).append(e); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.remove(), action ? 7000 : 3500);
}
const say = (e) => (has('err_' + e.message) ? t('err_' + e.message) : e.message);

// ---- Saving: the screen updates at once, the sheet follows. If Google refuses, reload the truth from the sheet.
async function save(...jobs) {
  s.pending++; render();
  try { await Promise.all(jobs); } catch (e) {
    try { await Promise.all([...new Set([s.store, s.mine, s.partner?.store])].filter((x) => x?.settings).map(loadRows)); } catch { /* keep what is on screen */ }
    render(); toast(e.message === 'row-missing' ? say(e) : t('err_save', { e: say(e) }));
  } finally { s.pending--; sync(); }
}
async function loadRows(st) {
  await st.load(); st.readAt = Date.now();
  const v = st.settings;
  v.start_month_iso = typeof v.start_month === 'number' ? new Date(Math.round((v.start_month - 25569) * 864e5)).toISOString().slice(0, 10) : /^\d{4}-\d\d/.test(v.start_month) ? v.start_month.slice(0, 7) + '-01' : C.todayIso().slice(0, 7) + '-01';
  for (const k of ['pay_date', 'start_pay']) v[k + '_iso'] = typeof v[k] === 'number' ? serialToIso(v[k]) : /^\d{4}-\d\d-\d\d$/.test(v[k]) ? v[k] : '';
}
async function busy(text, job, back) {
  s.view = 'busy'; s.busy = text; s.error = ''; render();
  try { await job(); } catch (e) { s.error = say(e); s.view = back || (s.store?.state && s.store.status !== 'ok' ? 'gate' : 'welcome'); if (s.view === 'welcome' && !has('err_' + e.message)) s.error = `${t('err_title')}. ${s.error}`; }
  render(); if (s.view === 'wizard') scrollTo(0, 0);
}
async function enter() {
  if (s.store.status !== 'ok') { s.view = 'gate'; return; }
  await loadRows(s.store);
  if (!s.demo && s.who === 'me') { s.sheetTitle = s.store.title; saved.set('sheetTitle', s.sheetTitle); }
  if (s.store.isNew && !saved.get(skipKey())) startFill(); else { s.view = 'app'; s.wiz = null; tab.set(null); }
}
const skipKey = () => (s.who === 'partner' ? 'skipFill2' : 'skipFill');
function startFill() { const w = tab.get(); s.wiz = w?.accounts ? w : W.fillStart(s.store); s.view = 'wizard'; }
async function connect(id) {
  s.demo = false; s.store = null;
  const store = new Store(new GoogleApi(auth, id), boot.migrations);
  await store.inspect();
  if (id !== s.sheet) { s.sheetTitle = store.title; saved.set('sheetTitle', store.title); saved.set('skipFill', ''); }
  if (s.partner?.id === id) { s.partner = null; keepPartner(); } // the same sheet can't be both budgets
  s.store = s.mine = store; s.who = 'me'; s.sheet = id; s.typed = undefined; saved.set('sheet', id);
}
const nowBusy = (text) => { s.busy = text; render(); };
/** Opens a sheet. Without an ID, or when Google says this site has no access to it yet, the person chooses it in Google's window. */
const open = (id, from = 'welcome') => busy(t(auth.ready ? 'opening_' : 'signing'), async () => {
  await auth.signIn(); nowBusy(t('opening_'));
  if (id) { try { await connect(id); return await enter(); } catch (e) { if (e.message !== 'no-access') throw e; } }
  nowBusy(t(id ? 'allow' : 'choosing'));
  const picked = await auth.pick(id, lang); if (!picked) { if (id) throw new SheetError('no-access'); s.view = from; return; }
  nowBusy(t('opening_')); await connect(picked); await enter();
});
const create = () => busy(t('signing'), async () => {
  await auth.signIn(); nowBusy(t('w_building'));
  const id = await new GoogleApi(auth).create(t('sheetName')); s.sheet = id; s.sheetTitle = t('sheetName'); saved.set('sheet', id); saved.set('sheetTitle', s.sheetTitle); saved.set('skipFill', ''); // kept right away, so a failure below never leaves a lost sheet
  await connect(id); await s.store.upgrade(opts()); await enter();
});
// ---- The partner's budget: a second sheet with the same structure. The Together page reads both.
const keepPartner = () => saved.set('partner', s.partner ? JSON.stringify({ id: s.partner.id, name: s.partner.name }) : '');
function use(who) { document.querySelector('.toast')?.remove(); s.who = who; s.store = who === 'partner' ? s.partner.store : s.mine; s.filter = noFilter(); } // an Undo left on screen would act on the wrong budget
async function partnerJob(text, job) {
  s.view = 'busy'; s.busy = text; render();
  try { await job(); if (s.view === 'busy') s.view = 'app'; render(); } catch (e) {
    const m = e.message === 'no-access' ? t('coupleNoAccess') : say(e); use('me'); s.view = 'app'; if (s.partner) s.partner.error = m; render(); toast(m);
  }
}
async function connectPartner() {
  const p = s.partner; p.error = ''; p.store = null;
  const st = new Store(new GoogleApi(auth, p.id), boot.migrations); await st.inspect(); p.store = st;
}
const showPartner = async () => { use('partner'); location.hash = 'home'; await enter(); };
const createPartner = (name) => partnerJob(t('signing'), async () => {
  await auth.signIn(); nowBusy(t('w_building'));
  const id = await new GoogleApi(auth).create(t('sheetNameOf', { n: name })); s.partner = { id, name }; keepPartner(); saved.set('skipFill2', '');
  await connectPartner(); await s.partner.store.upgrade(opts()); await showPartner();
});
const choosePartner = (name) => partnerJob(t('choosing'), async () => {
  await auth.signIn(); const id = await auth.pick('', lang); if (!id) return;
  if (id === s.sheet) throw new SheetError('same-budget');
  s.partner = { id, name }; keepPartner(); saved.set('skipFill2', ''); nowBusy(t('opening_')); await connectPartner(); await showPartner();
});
/** Reads the partner's sheet again when it was read more than a minute ago: they may be adding to it on their own phone. */
function openBoth() {
  const p = s.partner; if (s.demo || (p.store?.settings && Date.now() - p.store.readAt < 60000)) return go('together');
  return partnerJob(t('opening_'), async () => {
    if (!p.store?.settings) await connectPartner();
    if (p.store.status !== 'ok') { use('partner'); s.view = 'gate'; return; }
    await p.store.queue; await loadRows(p.store); location.hash = 'together';
  });
}
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const opts = () => ({ lang, timeZone: zone(), today: C.todayIso() });

// ---- Google's access ends about every hour. The page keeps what was typed and waits for one click.
const again = document.createElement('dialog'); document.body.append(again);
again.addEventListener('cancel', (e) => e.preventDefault());
auth.ask = () => new Promise((ok) => {
  again.innerHTML = h`<form method="dialog"><h2 class="gap">${t('again')}</h2><p>${t('againText')}</p><p class="error" role="alert" hidden></p><footer><button type="button" class="link">${t('closeBudget')}</button><span></span><button class="btn primary" autofocus>${t('reconnect')}</button></footer></form>`;
  again.querySelector('.link').onclick = () => location.reload(); // the browser warns first if something isn't saved yet
  again.querySelector('form').onsubmit = async (e) => {
    e.preventDefault(); const err = again.querySelector('.error'); err.hidden = true;
    try { await auth.signIn(); again.close(); ok(); } catch (x) { err.textContent = say(x); err.hidden = false; }
  };
  again.onclose = () => { if (!auth.ready) again.showModal(); };
  if (!again.open) again.showModal();
});

// ---- Dialog forms
const dlg = document.createElement('dialog'); document.body.append(dlg);
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
let onSubmit;
function form(title, body, submit, { onDelete, more, ok = t('save') } = {}) {
  dlg.innerHTML = h`<form method="dialog" novalidate><header><h2>${title}</h2><button type="button" class="icon-btn" data-act="close" aria-label="${t('close')}">${icon('close')}</button></header><div class="body">${body}</div><p class="error" role="alert" hidden></p><footer>${onDelete ? h`<button type="button" class="btn danger" data-act="dialog-delete">${t('remove')}</button>` : ''}<span></span>${more ? h`<button class="btn" value="more">${t('saveMore')}</button>` : ''}<button class="btn primary" value="ok">${ok}</button></footer></form>`;
  onSubmit = submit; dlg._delete = onDelete;
  if (!dlg.open) dlg.showModal();
  const first = dlg.querySelector('[autofocus]'); if (first && !onDelete) first.focus();
}
dlg.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target)), bad = (k, m) => { const x = dlg.querySelector('.error'); x.hidden = false; x.textContent = m; dlg.querySelector(`[name="${k}"]`)?.focus(); return false; };
  if (onSubmit(f, bad, e.submitter?.value) !== false) dlg.close();
});
const names = (tab) => s.store[tab].map((x) => x.name);
const accountOptions = (keep) => s.store.Accounts.filter((a) => a.active !== 'no' || a.name === keep).map((a) => [a.name, a.name]);
const envelopeOptions = (first, keep) => [['', first], ...s.store.Envelopes.filter((e) => e.active !== 'no' || e.name === keep).map((e) => [e.name, e.name])];
const text = (name, value, attrs = {}) => h`<input name="${name}" value="${value ?? ''}" ${Object.entries(attrs).map(([k, v]) => h`${k}="${v}" `)}>`;
const amountInput = (name, value) => text(name, value === null || value === undefined ? '' : amountText(value), { inputmode: 'decimal', autocomplete: 'off', placeholder: amountText(0) });
const checkbox = (name, on, label) => h`<label class="check"><input type="checkbox" name="${name}" ${on ? h`checked` : ''}><span>${label}</span></label>`;

function guess(payee) {
  const p = payee.trim().toLowerCase(); if (!p) return null;
  const last = s.store.Transactions.filter((x) => x.payee.toLowerCase() === p && x.type !== 'interest').sort((a, b) => b.date.localeCompare(a.date))[0];
  return last || s.store.Rules.find((r) => r.contains && p.includes(r.contains.toLowerCase())) || null;
}
function txForm(x, keep = {}) {
  const isNew = !x, d = x || { type: 'expense', date: C.todayIso(), account: saved.get('lastAccount'), ...keep }, type = d.type;
  if (!s.store.Accounts.length) return accForm();
  const since = C.addDays(C.todayIso(), -90), use = {};
  for (const y of s.store.Transactions) if (y.type === 'expense' && y.envelope && y.date > since) use[y.envelope] = (use[y.envelope] || 0) + 1;
  const often = Object.entries(use).sort((a, b) => b[1] - a[1]).slice(0, 5).map((e) => e[0]), acc = names('Accounts').includes(d.account) ? d.account : accountOptions()[0]?.[0];
  const types = [['expense', t('expense')], ['income', t('incomeT')], ['transfer', t('transfer')], ...(!isNew || ['refund', 'interest'].includes(type) ? [['refund', t('refund')], ['interest', t('interestT')]] : [['refund', t('refund')]])];
  const payees = [...new Set(s.store.Transactions.map((y) => y.payee))].filter(Boolean).sort();
  form(isNew ? t('addTx') : t('editTx'), h`${segmented(t('type'), types, type, 'tx-type')}<input type="hidden" name="type" value="${type}">
  <label class="amount"><span class="vh">${t('amount')}</span><input name="amount" inputmode="decimal" autocomplete="off" placeholder="${amountText(0)}" value="${amountText(d.amount)}" autofocus></label>
  <label class="field" data-for="expense income refund interest"><span class="p-label">${type === 'income' ? t('payeeIn') : t('payee')}</span><input name="payee" list="payees" autocomplete="off" value="${d.payee || ''}" data-chg="guess"><datalist id="payees">${payees.map((p) => h`<option value="${p}">`)}</datalist></label>
  <div data-for="expense refund transfer">${field(t('envelope'), select('envelope', envelopeOptions(t('noEnvelope'), d.envelope), d.envelope || ''), h`<span data-for="transfer">${t('transferEnvelope')}</span>`)}<div class="chips" data-for="expense">${often.map((e) => h`<button type="button" class="chip" data-act="pick-env" data-v="${e}">${e}</button>`)}</div></div>
  <div class="two">${field(h`<span class="a-label">${type === 'transfer' ? t('from') : t('account')}</span>`, select('account', accountOptions(d.account), acc))}<div data-for="transfer">${field(t('to'), select('to_account', accountOptions(d.to_account), d.to_account || ''))}</div>${field(t('date'), text('date', d.date, { type: 'date', required: '' }))}</div>${field(h`${t('note')} <em>${t('optional')}</em>`, text('note', d.note))}`,
  (f, bad, how) => {
    const amount = parseAmount(f.amount); if (!(amount > 0)) return bad('amount', t('err_amount')); if (!f.date) return bad('date', t('err_required'));
    if (f.type === 'transfer' && f.account === f.to_account) return bad('to_account', t('err_same'));
    const row = { date: f.date, type: f.type, account: f.account, to_account: f.type === 'transfer' ? f.to_account : '', payee: f.type === 'transfer' ? (x?.payee && x.type === 'transfer' ? x.payee : `${f.account} → ${f.to_account}`) : f.payee.trim(), amount, envelope: ['income', 'interest'].includes(f.type) ? '' : f.envelope, note: f.note.trim(), updated_at: new Date().toISOString().slice(0, 16).replace('T', ' ') };
    saved.set('lastAccount', f.account);
    if (x) { save(s.store.update('Transactions', x, row)); return; }
    save(s.store.add('Transactions', { id: newId(), import_ref: '', ...row }));
    if (how === 'more') { txForm(null, { date: f.date, account: f.account, type: f.type }); toast(t('added', { a: money(amount) })); return false; }
    const e = row.envelope && V.envelopeRows(s, V.periodAt(s, row.date)).find((y) => y.name === row.envelope);
    toast(e ? `${e.name}: ${money(Math.abs(e.available))} ${t(e.available < 0 ? 'over' : 'available')}` : t('added', { a: money(amount) }));
  }, { more: isNew, onDelete: x && (() => { const copy = { ...x }; delete copy._row; dlg.close(); save(s.store.remove('Transactions', x)); toast(t('deleted'), t('undo'), () => save(s.store.add('Transactions', copy))); }) });
  showType(type);
}
function showType(type) {
  dlg.querySelector('[name=type]').value = type;
  dlg.querySelectorAll('[data-act=tx-type]').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === type));
  dlg.querySelectorAll('[data-for]').forEach((e) => { e.hidden = !e.dataset.for.split(' ').includes(type); });
  dlg.querySelector('.p-label').textContent = type === 'income' ? t('payeeIn') : t('payee');
  dlg.querySelector('.a-label').textContent = type === 'transfer' ? t('from') : t('account');
}
const removable = (tab, row) => ({ onDelete: row && (() => { if (confirm(t('confirmDelete', { n: row.name || row.account || row.contains }))) { dlg.close(); save(s.store.remove(tab, row)); } }) });
const nameTaken = (tab, name, row) => s.store[tab].some((x) => x !== row && x.name === name);

function envForm(e, day = s.day) {
  const isNew = !e, d = e || { kind: 'need', carry: 'no', active: 'yes', target: 0, group: '' }, p = V.periodAt(s, day), b = !isNew && V.putIn(s, p, e.name), locked = !!p.pay && !isNew && V.hasBills(s, e.name);
  form(isNew ? t('addEnvelope') : e.name, h`${isNew ? '' : field(t(p.pay ? 'assignedPay' : 'assignedIn', { m: p.title }), amountInput('assigned', b ? b.assigned : 0))}${field(t('target'), amountInput('target', d.target), p.pay && d.target ? t('targetPay', { a: money(C.perPay(d.target, p.pay.frequency)) }) : '')}${field(t('name'), text('name', d.name, isNew ? { autofocus: '' } : {}))}<div class="two">${field(t('group'), h`${text('group', d.group, { list: 'groups' })}<datalist id="groups">${[...new Set(s.store.Envelopes.map((y) => y.group))].filter(Boolean).map((g) => h`<option value="${g}">`)}</datalist>`)}${field(t('kind'), select('kind', [['need', t('need')], ['want', t('want')], ['saving', t('savingK')], ['debt', t('debtK')]], d.kind))}</div>${field(t('keptIn'), select('kept_in', [['', t('keptPay')], ...ownAccounts(d.kept_in)], d.kept_in || ''), t('keptInHelp'))}${locked ? h`<p class="mute">${t('carryBills')}</p>` : checkbox('carry', d.carry === 'yes', t(p.pay ? 'carryPay' : 'carry'))}${isNew ? '' : h`${checkbox('active', d.active !== 'no', t('active'))}<button type="button" class="link" data-act="drill" data-id="${e.name}" data-from="${p.start}" data-until="${p.end}">${t('seeTx')}</button>`}`,
  (f, bad) => {
    const name = f.name.trim(), target = parseAmount(f.target || 0), assigned = parseAmount(f.assigned || 0);
    if (!name) return bad('name', t('err_required')); if (nameTaken('Envelopes', name, e)) return bad('name', t('err_dup')); if (!(target >= 0)) return bad('target', t('err_amount')); if (Number.isNaN(assigned)) return bad('assigned', t('err_amount'));
    const row = { group: f.group.trim(), kind: f.kind, target, carry: locked ? d.carry : f.carry ? 'yes' : 'no', kept_in: f.kept_in, active: isNew || f.active ? 'yes' : 'no' };
    if (isNew) return void save(s.store.add('Envelopes', { name, ...row, note: '' }));
    const jobs = [s.store.update('Envelopes', e, row)];
    if (b ? b.assigned !== assigned : assigned) jobs.push(put(p, b, e.name, assigned));
    if (name !== e.name) jobs.push(s.store.rename('Envelopes', e, name));
    save(...jobs);
  });
}
/** Writes how much goes into an envelope for a period, in the Budget tab (by month) or the Pays tab (by pay). */
function put(p, row, envelope, assigned) {
  const tab = p.pay ? 'Pays' : 'Budget';
  return row ? s.store.update(tab, row, { assigned }) : s.store.add(tab, { [p.pay ? 'payday' : 'month']: p.start, envelope, assigned, note: '' });
}
const OWING = ['credit card', 'line of credit', 'loan', 'mortgage'];
const ownAccounts = (keep) => s.store.Accounts.filter((a) => (a.active !== 'no' && !OWING.includes(a.type)) || a.name === keep).map((a) => [a.name, a.name]);
const TYPES = ['chequing', 'savings', 'cash', 'credit card', 'line of credit', 'loan', 'mortgage', 'investment'];
function accForm(a) {
  const d = a || { type: 'chequing', opening_date: C.todayIso(), opening_balance: null, active: 'yes' };
  form(a ? t('editAccount') : t('addAccount'), h`${field(t('name'), text('name', d.name, { autofocus: '' }))}<div class="two">${field(t('type'), select('type', TYPES.map((x) => [x, t(x)]), d.type))}${field(t('institution'), text('institution', d.institution))}</div><div class="two">${field(t('opening'), amountInput('opening_balance', d.opening_balance), t('openingHelp'))}${field(t('openingDate'), text('opening_date', d.opening_date, { type: 'date' }))}</div>${a ? checkbox('active', d.active !== 'no', t('active')) : ''}`, (f, bad) => {
    const name = f.name.trim(), opening_balance = parseAmount(f.opening_balance || 0);
    if (!name) return bad('name', t('err_required')); if (nameTaken('Accounts', name, a)) return bad('name', t('err_dup')); if (Number.isNaN(opening_balance)) return bad('opening_balance', t('err_amount'));
    const row = { type: f.type, institution: f.institution.trim(), opening_balance, opening_date: f.opening_date, active: !a || f.active ? 'yes' : 'no' };
    if (!a) save(s.store.add('Accounts', { name, ...row, note: '' })); else save(s.store.update('Accounts', a, row), ...(name !== a.name ? [s.store.rename('Accounts', a, name), ...(s.store.settings.pay_account === a.name ? [s.store.setSetting('pay_account', name)] : [])] : []));
  });
}
const FREQ = ['weekly', 'every 2 weeks', 'twice a month', 'monthly', 'every 3 months', 'every 6 months', 'yearly'];
function billForm(b, preset = {}) {
  const d = b || { frequency: 'monthly', next_due: C.todayIso(), ...preset }, owing = s.store.Accounts.filter((a) => OWING.includes(a.type)).map((a) => [a.name, a.name]);
  form(b ? t('editBill') : t('addBill'), h`${field(t('name'), text('name', d.name, { autofocus: '' }))}<div class="two">${field(t('amount'), amountInput('amount', d.amount))}${field(t('frequency'), select('frequency', FREQ.map((x) => [x, t(x)]), d.frequency))}${field(t('nextDue'), text('next_due', d.next_due, { type: 'date' }))}${field(t('from'), select('account', accountOptions(d.account), d.account))}</div>${field(t('envelope'), select('envelope', envelopeOptions(t('noEnvelope'), d.envelope), d.envelope || ''))}${field(t('payTo'), select('to_account', [['', t('none')], ...owing], d.to_account || ''))}${checkbox('estimate', d.estimate === 'yes', t('estimateCheck'))}`, (f, bad) => {
    const name = f.name.trim(), amount = parseAmount(f.amount); if (!name) return bad('name', t('err_required')); if (nameTaken('Bills', name, b)) return bad('name', t('err_dup')); if (!(amount > 0)) return bad('amount', t('err_amount')); if (!f.next_due) return bad('next_due', t('err_required'));
    const row = { name, amount, frequency: f.frequency, next_due: f.next_due, account: f.account, to_account: f.to_account, envelope: f.envelope, estimate: f.estimate ? 'yes' : 'no' };
    save(b ? s.store.update('Bills', b, row) : s.store.add('Bills', { ...row, autopay: 'no', active: 'yes', note: '' }));
  }, removable('Bills', b));
}
function payForm() {
  const v = s.store.settings, pay = V.payOf(s), old = Number(v.pay_amount) || 0, mine = ownAccounts();
  if (!mine.length) return accForm();
  form(t(pay ? 'payEdit' : 'paySet'), h`<div class="two">${field(t('w_pay'), amountInput('amount', old || null))}${field(t('frequency'), select('frequency', Object.keys(C.PAYS).map((x) => [x, t(x)]), v.pay_frequency || 'every 2 weeks'))}${field(t('payDate'), text('date', v.pay_date_iso, { type: 'date' }))}${field(t('payAccount'), select('account', mine, pay?.account || v.pay_account || mine[0][0]))}</div>`, (f, bad) => {
    const amount = parseAmount(f.amount); if (!(amount > 0)) return bad('amount', t('err_amount')); if (!f.date) return bad('date', t('err_required'));
    const monthly = Number(v.monthly_income) || 0, was = old * (C.PAYS[v.pay_frequency] || 12) / 12, now = amount * C.PAYS[f.frequency] / 12, jobs = { pay_amount: amount, pay_frequency: f.frequency, pay_date: isoToSerial(f.date), pay_account: f.account };
    if (!monthly || old) jobs.monthly_income = C.round2(Math.max(0, monthly - was) + now); // other income stays as it was
    v.pay_date_iso = f.date; save(...Object.entries(jobs).map(([k, x]) => s.store.setSetting(k, x)));
  });
}
function debtForm(x) {
  const d = x || { in_plan: 'yes', starting_date: C.todayIso() }, free = s.store.Accounts.filter((a) => s.bal[a.name] < 0 && !s.store.Debts.some((y) => y.account === a.name)).map((a) => [a.name, `${a.name} (${money(-s.bal[a.name])})`]);
  if (!x && !free.length) return toast(t('needAccount'), t('addAccount'), () => accForm());
  form(x ? x.account : t('addDebt'), h`${x ? '' : field(t('account'), select('account', free, free[0][0]))}<div class="two">${field(t('rate'), text('rate', x ? amountText(d.rate * 100) : '', { inputmode: 'decimal', autofocus: '' }))}${field(t('minimum'), amountInput('minimum', d.minimum))}${field(t('dueDay'), text('due_day', d.due_day, { type: 'number', min: 1, max: 31 }))}${x ? field(t('starting'), amountInput('starting_balance', d.starting_balance)) : ''}</div>${checkbox('in_plan', d.in_plan === 'yes', t('inPlan'))}`, (f, bad) => {
    const rate = parseAmount(f.rate), minimum = parseAmount(f.minimum); if (!(rate >= 0) || f.rate === '') return bad('rate', t('err_required')); if (!(minimum >= 0) || f.minimum === '') return bad('minimum', t('err_required'));
    const row = { rate: Math.round(rate * 100) / 1e4, minimum, due_day: f.due_day ? Number(f.due_day) : null, in_plan: f.in_plan ? 'yes' : 'no' };
    if (x) save(s.store.update('Debts', x, { ...row, starting_balance: parseAmount(f.starting_balance) || 0 })); else save(s.store.add('Debts', { account: f.account, ...row, starting_balance: -s.bal[f.account], starting_date: d.starting_date, note: '' }));
  }, removable('Debts', x));
}
function ruleForm(r) {
  const d = r || { type: 'expense' };
  form(t('rules'), h`${field(t('contains'), text('contains', d.contains, { autofocus: '' }))}${field(t('envelope'), select('envelope', envelopeOptions(t('noEnvelope'), d.envelope), d.envelope || ''))}`, (f, bad) => {
    const contains = f.contains.trim(); if (!contains) return bad('contains', t('err_required')); if (s.store.Rules.some((y) => y !== r && y.contains === contains)) return bad('contains', t('err_dup'));
    save(r ? s.store.update('Rules', r, { contains, envelope: f.envelope }) : s.store.add('Rules', { contains, payee: '', type: 'expense', envelope: f.envelope, to_account: '' }));
  }, removable('Rules', r));
}
const byName = (tab, id, k = 'name') => s.store[tab].find((x) => x[k] === id);
const go = (page) => { if (location.hash === '#' + page) render(); else location.hash = page; };

// ---- What each button does
const acts = {
  close: () => dlg.close(), 'dialog-delete': () => dlg._delete(),
  'new-tx': () => txForm(), 'edit-tx': (d) => txForm(byName('Transactions', d.id, 'id')), 'tx-type': (d) => showType(d.v), 'pick-env': (d) => { dlg.querySelector('[name=envelope]').value = d.v; },
  'new-env': () => envForm(), 'edit-env': (d) => envForm(byName('Envelopes', d.id), s.page === 'envelopes' ? s.day : C.todayIso()), 'new-acc': () => accForm(), 'edit-acc': (d) => accForm(byName('Accounts', d.id)),
  'new-bill': () => billForm(), 'edit-bill': (d) => billForm(byName('Bills', d.id)), 'new-debt': () => debtForm(), 'edit-debt': (d) => debtForm(byName('Debts', d.id, 'account')), 'new-rule': () => ruleForm(), 'edit-rule': (d) => ruleForm(byName('Rules', d.id, 'contains')),
  pay: (d) => {
    const b = byName('Bills', d.id), due = b.next_due, next = C.nextDue(due, b.frequency), tx = { id: newId(), date: C.todayIso(), type: b.to_account ? 'transfer' : 'expense', account: b.account, to_account: b.to_account, payee: b.name, amount: b.amount, envelope: b.envelope, note: '', import_ref: '', updated_at: '' };
    save(s.store.add('Transactions', tx), s.store.update('Bills', b, { next_due: next }));
    toast(t('paidToast', { p: b.name, d: date(next) }), t('undo'), () => save(s.store.remove('Transactions', tx), s.store.update('Bills', b, { next_due: due })));
  },
  'edit-pay': () => payForm(), 'new-later': () => billForm(null, { frequency: 'yearly' }),
  sent: (d) => {
    const p = V.planPay(s), x = p.sends.find((y) => y.account === d.id), tx = { id: newId(), date: C.todayIso(), type: 'transfer', account: p.pay.account, to_account: x.account, payee: `${p.pay.account} → ${x.account}`, amount: x.left, envelope: '', note: t('payOf', { d: p.current }), import_ref: '', updated_at: '' };
    save(s.store.add('Transactions', tx)); toast(t('sentToast', { a: money(tx.amount), b: x.account }), t('undo'), () => save(s.store.remove('Transactions', tx)));
  },
  fund: (d) => {
    const p = V.periodAt(s, d.v), rows = V.activeEnvelopes(s).filter((e) => e.target > 0 && !V.putIn(s, p, e.name)).map((e) => ({ [p.pay ? 'payday' : 'month']: p.start, envelope: e.name, assigned: p.pay ? C.perPay(e.target, p.pay.frequency) : e.target, note: '' }));
    if (!rows.length) return go('envelopes');
    save(s.store.add(p.pay ? 'Pays' : 'Budget', rows)); toast(t(p.pay ? 'fundedPay' : 'funded', { n: rows.length, m: p.name, d: date(p.start) }));
  },
  cover: (d) => {
    const p = V.periodAt(s, d.v), short = V.envelopeRows(s, p).filter((e) => e.missing).map((e) => ({ name: e.name, was: e.assigned, to: C.round2(e.assigned + e.missing) })), set = (k) => save(...short.map((x) => put(p, V.putIn(s, p, x.name), x.name, x[k])));
    set('to'); toast(t('covered', { n: short.length }), t('undo'), () => set('was'));
  },
  'env-by': (d) => {
    if (d.v === 'month') { s.day = C.todayIso(); return save(s.store.setSetting('envelope_period', 'month')); }
    const pay = V.payOf(s), v = s.store.settings; if (!pay) { payForm(); return toast(t('payFirst')); }
    const jobs = [s.store.setSetting('envelope_period', 'pay')]; if (!v.start_pay_iso) { v.start_pay_iso = C.payPeriod(pay, C.todayIso()).start; jobs.push(s.store.setSetting('start_pay', isoToSerial(v.start_pay_iso))); }
    s.day = C.todayIso(); save(...jobs); toast(t('followOn'), t('envelopes'), () => go('envelopes'));
  },
  shift: (d) => { if (d.u === 'env') { const p = V.periodAt(s, s.day); s.day = Number(d.v) > 0 ? p.end : C.addDays(p.start, -1); } else s.anchor = C.shiftPeriod(C.periodStart(s.anchor, s.unit, s.store.settings.week_starts), s.unit, Number(d.v)); render(); },
  unit: (d) => { s.unit = d.v; render(); }, period: (d) => { s.anchor = d.v; render(); },
  drill: (d) => { if (dlg.open) dlg.close(); s.filter = { ...noFilter(), envelope: d.id || '', q: d.q || '', from: d.from, until: d.until }; s.shown = 100; go('transactions'); },
  todo: () => { s.filter = { ...noFilter(), envelope: s.filter.envelope === '-' ? '' : '-' }; render(); }, clear: () => { s.filter = noFilter(); render(); }, 'show-more': () => { s.shown += 200; render(); },
  strategy: (d) => save(s.store.setSetting('debt_strategy', d.v)),
  who: (d) => {
    if (d.v === 'both') return openBoth();
    if (d.v === 'partner' && !s.partner.store?.settings) return partnerJob(t('opening_'), async () => { await connectPartner(); await showPartner(); });
    use(d.v); s.view = 'app'; go(s.page && s.page !== 'together' ? s.page : 'home');
  },
  'couple-add': (d) => form(t(d.v === 'new' ? 'coupleNew' : 'coupleHave'), field(t('coupleName'), text('name', s.partner?.name, { autofocus: '', autocomplete: 'off', maxlength: 30 })), (f, bad) => {
    const name = f.name.trim(); if (!name) return bad('name', t('err_required'));
    (d.v === 'new' ? createPartner : choosePartner)(name);
  }, { ok: t('next') }),
  'couple-remove': () => { if (!confirm(t('coupleConfirm', { n: s.partner.name }))) return; use('me'); s.partner = null; keepPartner(); saved.set('skipFill2', ''); render(); },
  between: () => {
    const both = [['mine', t('me'), s.mine], ['theirs', s.partner.name, s.partner.store]];
    form(t('between'), h`<p class="mute">${t('betweenHelp')}</p>${both.map(([k, n, st]) => field(t('betweenIn', { n }), text(k, st.settings.between_payees, { autocomplete: 'off' }), t('betweenWords')))}`, (f) => {
      const jobs = both.filter(([k, , st]) => f[k].trim() !== String(st.settings.between_payees ?? '')).map(([k, , st]) => st.setSetting('between_payees', f[k].trim(), 'Money sent between partners: text found in the payee. Left out of the Together page.'));
      if (jobs.length) save(...jobs);
    });
  },
  lang: (d) => { setLang(d.v); saved.set('lang', d.v); render(); },
  reload: () => busy(t('opening_'), async () => { await s.store.inspect(); await enter(); }),
  disconnect: () => { if (!s.demo) { for (const k of ['sheet', 'sheetTitle', 'skipFill', 'partner', 'skipFill2']) saved.set(k, ''); s.sheet = s.sheetTitle = ''; s.typed = undefined; auth.forget(); } tab.set(null); Object.assign(s, { store: null, mine: null, who: 'me', partner: savedPartner(), wiz: null, view: 'welcome', error: '', demo: false, filter: noFilter() }); history.replaceState(null, '', location.pathname); render(); },
  'copy-link': async () => { await navigator.clipboard.writeText(location.origin + location.pathname); toast(t('copied')); },
  draft: () => { const m = draftMigration(s.store.schema, s.store.drift), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(m, null, 2)], { type: 'application/json' })); a.download = `${String(m.version).padStart(4, '0')}_${m.name}.json`; a.click(); },
  demo: () => busy(t('opening_'), async () => { const { fillDemo, fillPartner } = await import('./demo.js'); s.demo = true;
    const blank = async () => { const st = new Store(new MemoryApi(), boot.migrations); await st.api.create(t('tryDemo')); await st.inspect(); await st.upgrade({ ...opts(), starter: false }); await st.load(); return st; };
    s.store = s.mine = await blank(); await fillDemo(s.mine, lang); s.partner = { id: 'demo', name: 'Alex', store: await blank() }; await fillPartner(s.partner.store, s.mine, lang); await loadRows(s.partner.store); use('me'); await enter();
  }),
  continue: () => open(s.sheet), create, choose: () => open('', s.view),
  'wiz-fill': () => { saved.set(skipKey(), ''); startFill(); render(); scrollTo(0, 0); },
  'wiz-skip': () => { if (!s.demo) saved.set(skipKey(), '1'); tab.set(null); s.wiz = null; s.view = 'app'; render(); },
  'wiz-leave': () => { Object.assign(s, { wiz: null, view: 'welcome', error: '' }); render(); scrollTo(0, 0); },
  'wiz-back': () => { W.move(s.wiz, -1); showStep(); },
  'wiz-add': (d) => { W.addRow(s.wiz, d.v); keepWizard(); s.error = ''; render(); root.querySelector(`[name="${d.v}.${s.wiz[d.v].length - 1}.name"]`)?.focus(); },
  'wiz-drop': (d) => { s.wiz[d.v].splice(Number(d.id), 1); keepWizard(); s.error = ''; render(); },
  upgrade: () => busy(t('saving'), async () => { await s.store.upgrade(opts()); await enter(); }), repair: () => busy(t('saving'), async () => { await s.store.repair(); await enter(); }), recheck: () => busy(t('opening_'), async () => { await s.store.inspect(); await enter(); }),
};
// ---- The setup wizard
const keepWizard = () => tab.set(s.wiz);
function showStep() { s.error = ''; keepWizard(); render(); scrollTo(0, 0); root.querySelector('h1')?.focus({ preventScroll: true }); }
function wizardError(name, message) { s.error = message; render(); const e = name && root.querySelector(`[name="${name}"]`); if (e) { e.setAttribute('aria-invalid', 'true'); e.focus(); } }
function wizardNext() {
  const w = s.wiz, wrong = W.check(w); if (wrong) return wizardError(...wrong);
  if (w.step === 'review') return busy(t('saving'), async () => { await s.store.load(); await s.store.runImport(s.store.planImport(W.toFile(w))); await enter(); }, 'wizard');
  W.move(w, 1); showStep();
}
const changes = {
  filter: (e) => { s.filter = { ...s.filter, from: '', until: '', [e.name]: e.value }; s.shown = 100; render(); },
  'quick-envelope': (e) => {
    const x = byName('Transactions', e.dataset.id, 'id'), envelope = e.value; save(s.store.update('Transactions', x, { envelope }));
    const same = x.payee ? s.store.Transactions.filter((y) => y !== x && y.type === 'expense' && !y.envelope && y.payee === x.payee) : [];
    if (same.length) toast(t('similar', { e: envelope, n: same.length, p: x.payee }), t('apply'), () => save(s.store.updateMany('Transactions', same, { envelope })));
  },
  guess: (e) => { const g = guess(e.value), env = dlg.querySelector('[name=envelope]'), acc = dlg.querySelector('[name=account]'); if (!g) return; if (g.envelope && !env.value) env.value = g.envelope; if (g.account && !saved.get('lastAccount')) acc.value = g.account; },
  import: async (e) => {
    const file = e.files[0]; e.value = ''; if (!file) return;
    let plan; try { plan = s.store.planImport(JSON.parse(await file.text())); } catch { return toast(t('err_import')); }
    const entries = Object.entries(plan.rows), n = entries.reduce((a, [, r]) => a + r.length, 0), names_ = { Transactions: 'transactions', Accounts: 'accounts', Envelopes: 'envelopes', Budget: 'budgetRows', Pays: 'payRows', Bills: 'nextPayments', Debts: 'debts', Rules: 'rules' };
    if (!n) return toast(t('importNone'));
    form(t('import'), h`<p>${t('importAsk')}</p><ul class="rows">${entries.map(([tab, r]) => h`<li class="acc"><span class="tx-who">${t(names_[tab])}</span><b class="amt">${r.length}</b></li>`)}</ul>${plan.skipped ? h`<p class="mute">${t('importSkip', { n: plan.skipped })}</p>` : ''}`, () => { busy(t('saving'), async () => { await s.store.runImport(plan); await enter(); toast(t('imported', { n })); }, s.view === 'wizard' ? 'wizard' : ''); }, { ok: t('doImport') });
  },
  extra: (e) => save(s.store.setSetting('extra_debt_payment', Number(e.value))),
  setting: (e) => {
    const k = e.dataset.k; let v = e.value; if (e.dataset.num) { v = parseAmount(v); if (!(v >= 0)) { render(); return toast(t('err_amount')); } }
    if (k === 'start_month') { if (!v) return render(); s.store.settings.start_month_iso = v + '-01'; v = Math.round(Date.parse(v + '-01T00:00:00Z') / 864e5) + 25569; }
    if (k === 'start_pay') { s.store.settings.start_pay_iso = v; v = isoToSerial(v); }
    save(s.store.setSetting(k, v));
  },
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) { e.preventDefault(); acts[b.dataset.act](b.dataset); } });
document.addEventListener('change', (e) => { const f = changes[e.target.dataset?.chg]; if (f) f(e.target); });
document.addEventListener('input', (e) => {
  const k = e.target.dataset?.inp; if (!k) return;
  if (k === 'q') { s.filter.q = e.target.value; s.shown = 100; document.getElementById('list').innerHTML = V.txList(s); }
  if (k === 'extra') { s.store.settings.extra_debt_payment = Number(e.target.value); document.getElementById('extra-out').textContent = money(Number(e.target.value), false); document.getElementById('plan-figures').innerHTML = V.planFigures(s, width()); }
});
document.addEventListener('submit', (e) => {
  const f = e.target.dataset.form; if (!f) return; e.preventDefault();
  if (f === 'wizard') return wizardNext();
  s.typed = e.target.link.value; const id = sheetIdFrom(s.typed); if (!id) { s.error = t('err_link'); return render(); }
  open(id);
});
document.addEventListener('input', (e) => {
  const path = e.target.dataset?.w; if (!path) return;
  if (e.target.hasAttribute('aria-invalid')) { e.target.removeAttribute('aria-invalid'); s.error = ''; root.querySelector('.error').hidden = true; }
  W.set(s.wiz, path, e.target.type === 'checkbox' ? e.target.checked : e.target.value); keepWizard();
  if (e.target.dataset.live) { render(); root.querySelector(`[name="${path}"]`)?.focus(); return; }
  const live = document.getElementById('wiz-live'); if (live) live.innerHTML = s.wiz.step === 'income' ? W.incomeText(s.wiz) : W.totalText(s.wiz);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'n' && !e.metaKey && !e.ctrlKey && s.view === 'app' && s.page !== 'together' && !dlg.open && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); txForm(); }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('g[data-act]')) { e.preventDefault(); acts[e.target.dataset.act](e.target.dataset); }
});
// ---- Chart tooltips
const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; document.body.append(tip);
function showTip(el) {
  const [title, ...rest] = el.dataset.tip.split('|'); tip.innerHTML = h`<b>${title}</b>${rest.map((x, i) => (i % 2 ? '' : h`<span>${x} <strong>${rest[i + 1]}</strong></span>`))}`; tip.hidden = false;
  const r = el.getBoundingClientRect(), w = tip.offsetWidth; tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px'; tip.style.top = Math.max(8, r.top - tip.offsetHeight - 4) + 'px';
}
for (const ev of ['pointerover', 'focusin']) document.addEventListener(ev, (e) => { const el = e.target.closest?.('[data-tip]'); if (el) showTip(el); else tip.hidden = true; });
addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
addEventListener('hashchange', () => { if (s.view === 'app') render(); });
let rw = innerWidth; addEventListener('resize', () => { if (innerWidth !== rw && s.view === 'app' && !dlg.open) { rw = innerWidth; render(); } });
addEventListener('beforeunload', (e) => { if (s.pending && !s.demo) e.preventDefault(); });

saved.set('link', ''); // left over from an earlier way to connect
if (s.canSignIn) auth.preload().catch(() => {}); // a click tries again
if (s.canSignIn && s.sheet && auth.ready) open(s.sheet); else render();
