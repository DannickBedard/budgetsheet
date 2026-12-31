// Reads and writes budget rows. Columns are always found by header, and rows by key just before each write,
// so sorting, inserting or moving things by hand in Google Sheets never makes the site overwrite the wrong cell.
import { LOG_TAB, buildSchema, planUpgrade, planRepair, checkDrift, quoteTab, colLetter, isoToSerial, serialToIso } from './schema.js';
import { SheetError } from './sheets.js';

const KEYS = { Transactions: ['id'], Accounts: ['name'], Envelopes: ['name'], Budget: ['month', 'envelope'], Pays: ['payday', 'envelope'], Bills: ['name'], Debts: ['account'], Rules: ['contains'], Settings: ['key'] };
const TABS = Object.keys(KEYS);
const isDate = (t) => t === 'date' || t === 'month';
const isNumber = (t) => t === 'money' || t === 'percent' || t === 'int';
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export class Store {
  constructor(api, migrations) { this.api = api; this.migrations = migrations; this.latest = Math.max(...migrations.map((m) => m.version)); this.queue = Promise.resolve(); }

  /** Looks at the live sheet: which version it is, and whether its structure was changed by hand. */
  async inspect() {
    const meta = await this.api.meta();
    this.title = meta.properties.title; this.url = meta.spreadsheetUrl;
    const state = { version: 0, tabs: {} };
    for (const { properties: p } of meta.sheets) state.tabs[p.title] = { sheetId: p.sheetId, headers: [], rows: p.gridProperties?.rowCount || 0, cols: p.gridProperties?.columnCount || 0 };
    if (state.tabs[LOG_TAB]) {
      const titles = Object.keys(state.tabs).filter((t) => state.tabs[t].cols);
      const [log, ...heads] = await this.api.read([`${quoteTab(LOG_TAB)}!A:E`, ...titles.map((t) => `${quoteTab(t)}!1:1`)]);
      this.log = log.slice(1).filter((r) => Number(r[0])).map(([version, name, description, applied_at, applied_by]) => ({ version: Number(version), name, description, applied_at, applied_by }));
      state.version = Math.max(0, ...this.log.map((r) => r.version));
      titles.forEach((t, i) => { state.tabs[t].headers = (heads[i][0] || []).map(String); });
    } else this.log = [];
    this.state = state;
    this.schema = buildSchema(this.migrations, Math.min(state.version, this.latest));
    this.drift = state.version ? checkDrift(this.schema, state) : null;
    this.status = !state.version ? 'empty' : state.version > this.latest ? 'newer' : this.drift.blocking ? 'broken' : state.version < this.latest ? 'outdated' : 'ok';
    return this.status;
  }

  /** Creates the structure in a blank sheet, or upgrades an older one. One atomic batch per version. */
  async upgrade(opts = {}) {
    const fresh = this.state.version === 0;
    const blank = fresh ? Object.entries(this.state.tabs).map(([title, t]) => ({ title, ...t })) : [];
    if (fresh) {
      const used = await this.api.read(blank.map((t) => `${quoteTab(t.title)}!A:Z`));
      if (used.some((v) => v.length)) throw new SheetError('not-empty');
      // Formulas are written with commas and yyyy-mm-dd dates, so the sheet needs a matching locale.
      await this.api.batch([{ updateSpreadsheetProperties: { properties: { locale: 'en_CA', ...(opts.timeZone && { timeZone: opts.timeZone }) }, fields: 'locale' + (opts.timeZone ? ',timeZone' : '') } }]);
    }
    for (const step of planUpgrade(this.migrations, this.state, opts)) {
      const extra = fresh && step.version === 1 ? blank.map((t) => ({ deleteSheet: { sheetId: t.sheetId } })) : [];
      await this.api.batch([...step.requests, ...extra]);
    }
    return this.inspect();
  }
  async repair() { await this.api.batch(planRepair(this.schema, this.state, this.drift)); return this.inspect(); }

  cols(tab) { return this.schema.tabs[tab].columns.filter((c) => !c.formula); }
  at(tab, key) { const c = this.schema.tabs[tab].columns.find((x) => x.key === key); return this.state.tabs[tab].headers.indexOf(c.header); }

  async load() {
    const here = TABS.filter((t) => this.schema.tabs[t]); for (const t of TABS) this[t] = []; // a sheet of an older version has fewer tabs
    const data = await this.api.read(here.map((t) => `${quoteTab(t)}!A:${colLetter(this.state.tabs[t].cols - 1)}`));
    here.forEach((tab, n) => {
      const cols = this.cols(tab).map((c) => [c, this.at(tab, c.key)]);
      this[tab] = data[n].slice(1).map((row, i) => {
        const o = { _row: i + 2 };
        for (const [c, at] of cols) o[c.key] = this.#parse(row[at], c.type);
        return o;
      }).filter((o) => cols.some(([c]) => o[c.key] !== '' && o[c.key] !== null));
    });
    this.settings = Object.fromEntries(this.Settings.map((s) => [s.key, s.value]));
    this.Transactions = this.Transactions.filter((t) => t.date && t.amount !== null);
    this.Budget = this.Budget.filter((b) => b.month); this.Pays = this.Pays.filter((b) => b.payday);
    await this.#giveIds();
  }
  #parse(v, type) {
    if (v === undefined || v === '' || v === null) return isNumber(type) ? null : '';
    if (isDate(type)) return typeof v === 'number' ? serialToIso(v) : /^\d{4}-\d\d-\d\d/.test(v) ? v.slice(0, 10) : '';
    if (isNumber(type)) { const n = Number(v); return Number.isFinite(n) ? n : null; }
    return type === '' ? v : String(v).trim();
  }
  #raw(v, type) { return v === null || v === undefined || v === '' ? '' : isDate(type) ? isoToSerial(v.length === 7 ? v + '-01' : v) : v; }
  // Rows typed directly in Google Sheets have no ID yet.
  async #giveIds() {
    const rows = this.Transactions.filter((t) => !t.id);
    if (!rows.length) return;
    const L = colLetter(this.at('Transactions', 'id'));
    const seen = new Set();
    for (const t of rows) { do t.id = newId(); while (seen.has(t.id)); seen.add(t.id); }
    await this.api.write(rows.map((t) => ({ range: `Transactions!${L}${t._row}`, values: [[t.id]] })));
  }

  #enqueue(job) { const p = this.queue.then(job); this.queue = p.catch(() => {}); return p; }
  #cells(tab, row, values) {
    const cols = this.schema.tabs[tab].columns;
    return Object.entries(values).filter(([k]) => k[0] !== '_').map(([k, v]) => {
      const c = cols.find((x) => x.key === k);
      if (!c || c.formula) throw new Error(`Cannot write ${tab}.${k}`);
      return { range: `${quoteTab(tab)}!${colLetter(this.at(tab, k))}${row}`, values: [[this.#raw(v, c.type)]] };
    });
  }
  async #keys(tab) {
    const cols = KEYS[tab].map((k) => this.schema.tabs[tab].columns.find((c) => c.key === k));
    const read = await this.api.read(cols.map((c) => { const L = colLetter(this.at(tab, c.key)); return `${quoteTab(tab)}!${L}:${L}`; }));
    const n = Math.max(...read.map((r) => r.length));
    return Array.from({ length: n }, (_, i) => cols.map((c, j) => String(this.#parse(read[j][i]?.[0], c.type) ?? '')).join('|'));
  }
  #keyOf(tab, row) { return KEYS[tab].map((k) => String(row[k] ?? '').trim()).join('|'); }
  async #find(tab, key, hint) {
    const keys = await this.#keys(tab);
    if (keys[hint - 1] === key) return hint;
    const i = keys.indexOf(key, 1);
    if (i < 1) throw new SheetError('row-missing');
    return i + 1;
  }
  /** Writes new rows below the last used one, for one or many tabs: one read and one write, whatever the size. */
  async #append(byTab, more = []) {
    const refs = Object.keys(byTab).flatMap((tab) => this.cols(tab).map((c) => ({ tab, c, L: colLetter(this.at(tab, c.key)) })));
    const read = refs.length ? await this.api.read(refs.map((r) => `${quoteTab(r.tab)}!${r.L}:${r.L}`)) : [], last = {}, grow = [], data = [...more];
    refs.forEach((r, i) => { last[r.tab] = Math.max(last[r.tab] || 1, read[i].length); });
    for (const [tab, rows] of Object.entries(byTab)) {
      const live = this.state.tabs[tab], end = last[tab] + rows.length;
      if (end > live.rows) grow.push([live, { appendDimension: { sheetId: live.sheetId, dimension: 'ROWS', length: end - live.rows + 500 } }]);
      rows.forEach((r, i) => { r._row = last[tab] + 1 + i; });
    }
    for (const { tab, c, L } of refs) { const rows = byTab[tab]; if (rows.some((r) => c.key in r)) data.push({ range: `${quoteTab(tab)}!${L}${last[tab] + 1}:${L}${last[tab] + rows.length}`, values: rows.map((r) => [this.#raw(r[c.key], c.type)]) }); }
    if (grow.length) { await this.api.batch(grow.map((g) => g[1])); for (const [live, g] of grow) live.rows += g.appendDimension.length; }
    if (data.length) await this.api.write(data);
  }

  // Each change shows on screen at once; the sheet is written in order behind it.
  #show(tab, rows) {
    let top = Math.max(1, ...this[tab].map((r) => r._row || 0));
    for (const r of rows) r._row = ++top; // provisional, set for real once written
    this[tab].push(...rows);
  }
  add(tab, rows) { rows = [].concat(rows); this.#show(tab, rows); return this.#enqueue(() => this.#append({ [tab]: rows })); }
  /** A budget nobody has filled in yet. */
  get isNew() { return !this.Accounts.length && !this.Transactions.length && !this.Budget.length; }
  /** Compares an import file with the sheet. Nothing that is already there is changed or added twice. */
  planImport(file) {
    if (file?.format !== 'enveloppe-import') throw new SheetError('import');
    const plan = { rows: {}, settings: {}, skipped: 0 };
    plan.replaceStarter = !this.Transactions.length && !this.Budget.length && !!file.Envelopes?.length; // untouched new sheet: use the file's envelopes instead of the examples
    for (const tab of TABS.filter((x) => x !== 'Settings')) {
      const refs = new Set((tab === 'Envelopes' && plan.replaceStarter ? [] : this[tab]).map((r) => (tab === 'Transactions' ? r.import_ref : this.#keyOf(tab, r))).filter(Boolean)), keys = this.cols(tab).map((c) => c.key);
      const fresh = [];
      for (const r of file[tab] || []) {
        const ref = tab === 'Transactions' ? r.import_ref : this.#keyOf(tab, r);
        if (!ref || refs.has(ref)) { plan.skipped++; continue; }
        refs.add(ref); fresh.push(Object.fromEntries(keys.map((k) => [k, k === 'id' && !r.id ? newId() : r[k] ?? ''])));
      }
      if (fresh.length) plan.rows[tab] = fresh;
    }
    if (!this.Transactions.length) plan.settings = file.Settings || {}; // settings only for a brand-new budget
    return plan;
  }
  runImport(plan) {
    const starter = plan.replaceStarter ? this.Envelopes : []; if (plan.replaceStarter) this.Envelopes = [];
    const rows = { ...plan.rows }, settings = Object.entries(plan.settings).map(([key, v]) => [key, /^\d{4}-\d\d-\d\d$/.test(v) ? isoToSerial(v) : v]);
    const missing = settings.filter(([key]) => !this.Settings.some((x) => x.key === key)); if (missing.length) rows.Settings = missing.map(([key, value]) => ({ key, value, description: '' }));
    for (const [tab, r] of Object.entries(rows)) this.#show(tab, r);
    return this.#enqueue(async () => {
      if (starter.length) await this.api.write(starter.flatMap((r) => this.#cells('Envelopes', r._row, Object.fromEntries(this.cols('Envelopes').map((c) => [c.key, ''])))));
      const known = settings.filter((x) => !missing.includes(x)), keys = known.length ? await this.#keys('Settings') : [];
      if (known.some(([key]) => keys.indexOf(key) < 1)) throw new SheetError('row-missing');
      await this.#append(rows, known.flatMap(([key, value]) => this.#cells('Settings', keys.indexOf(key) + 1, { value })));
    });
  }
  /** The same change on many rows, in one read and one write. */
  updateMany(tab, rows, patch) {
    const keys = rows.map((r) => this.#keyOf(tab, r)); for (const r of rows) Object.assign(r, patch);
    return this.#enqueue(async () => {
      const live = await this.#keys(tab), at = new Map(live.map((k, i) => [k, i + 1]));
      if (keys.some((k) => !at.has(k))) throw new SheetError('row-missing');
      await this.api.write(rows.flatMap((r, i) => { r._row = at.get(keys[i]); return this.#cells(tab, r._row, patch); }));
    });
  }
  update(tab, row, patch) {
    const key = this.#keyOf(tab, row); Object.assign(row, patch);
    return this.#enqueue(async () => { row._row = await this.#find(tab, key, row._row); await this.api.write(this.#cells(tab, row._row, patch)); });
  }
  remove(tab, row) {
    this[tab] = this[tab].filter((r) => r !== row); const key = this.#keyOf(tab, row);
    return this.#enqueue(async () => {
      const n = await this.#find(tab, key, row._row);
      await this.api.batch([{ deleteDimension: { range: { sheetId: this.state.tabs[tab].sheetId, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } }]);
      this.state.tabs[tab].rows--;
      for (const r of this[tab]) if (r._row > n) r._row--;
    });
  }
  setSetting(key, value, description = '') {
    this.settings[key] = value;
    const row = this.Settings.find((s) => s.key === key);
    return row ? this.update('Settings', row, { value }) : this.add('Settings', { key, value, description });
  }
  /** Renaming an account or envelope also renames it everywhere it is used. */
  async rename(tab, row, name) {
    const old = row.name;
    const uses = { Accounts: [['Transactions', 'account'], ['Transactions', 'to_account'], ['Bills', 'account'], ['Bills', 'to_account'], ['Debts', 'account'], ['Rules', 'to_account'], ['Envelopes', 'kept_in']], Envelopes: [['Transactions', 'envelope'], ['Budget', 'envelope'], ['Pays', 'envelope'], ['Bills', 'envelope'], ['Rules', 'envelope']] }[tab];
    row.name = name;
    for (const [t, k] of uses) for (const r of this[t]) if (r[k] === old) r[k] = name;
    return this.#enqueue(async () => {
      const refs = [[tab, 'name'], ...uses].map(([t, k]) => `${quoteTab(t)}!${colLetter(this.at(t, k))}`);
      const read = await this.api.read(refs.map((r) => `${r}:${r.split('!')[1]}`));
      const data = [];
      read.forEach((rows, n) => rows.forEach((v, i) => { if (i && String(v[0] ?? '').trim() === old) data.push({ range: `${refs[n]}${i + 1}`, values: [[name]] }); }));
      await this.api.write(data);
    });
  }
}
