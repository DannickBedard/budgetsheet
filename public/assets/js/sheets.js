// The only file that talks to Google. The browser calls Google directly, so the PHP server never sees any budget data.
import { parseA1, colLetter } from './schema.js';

export class SheetError extends Error { constructor(message, status) { super(message); this.status = status; } }
export const sheetIdFrom = (text) => (/\/spreadsheets\/d\/([\w-]{20,})/.exec(text) || [])[1] || null;
const offline = () => new SheetError(globalThis.navigator?.onLine === false ? 'offline' : 'unreachable');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---- Sign-in. drive.file only gives access to the sheets this site created or the person picked.
const SCOPE = 'https://www.googleapis.com/auth/drive.file', scripts = {};
const script = (src) => (scripts[src] ??= new Promise((ok, no) => {
  const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = () => { delete scripts[src]; e.remove(); no(offline()); }; document.head.append(e);
}));
export class GoogleAuth {
  constructor(config) {
    this.config = config; this.ask = () => this.signIn();
    try { Object.assign(this, JSON.parse(sessionStorage.getItem('token'))); } catch { /* no saved sign-in */ }
  }
  get ready() { return !!this.token && this.until > Date.now(); }
  /** Loaded ahead of time: browsers only allow the sign-in window right after a click. */
  preload() { return script('https://accounts.google.com/gsi/client'); }
  async signIn() {
    if (this.ready) return;
    await this.preload();
    await new Promise((ok, no) => {
      google.accounts.oauth2.initTokenClient({
        client_id: this.config.clientId, scope: SCOPE,
        callback: (r) => {
          if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return no(new SheetError(!r.error || r.error === 'access_denied' ? 'denied' : r.error_description || r.error));
          this.token = r.access_token; this.until = Date.now() + (r.expires_in - 60) * 1000;
          try { sessionStorage.setItem('token', JSON.stringify({ token: this.token, until: this.until })); } catch { /* private mode */ }
          ok();
        },
        error_callback: (e) => no(new SheetError({ popup_closed: 'cancelled', popup_failed_to_open: 'popup' }[e.type] || e.message || e.type)),
      }).requestAccessToken({ prompt: '' });
    });
  }
  /** Google's access lasts about an hour. Requests wait here until the person has reconnected, then carry on. */
  renew() { return (this.renewing ??= Promise.resolve(this.ask()).finally(() => { this.renewing = null; })); }
  forget() { this.token = null; try { sessionStorage.removeItem('token'); } catch { /* private mode */ } }
  /** Google's own file window. Choosing a sheet there is also what gives this site access to it. */
  async pick(fileId, locale) {
    await script('https://apis.google.com/js/api.js');
    await new Promise((ok, no) => gapi.load('picker', { callback: ok, onerror: () => no(offline()) }));
    const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST);
    if (fileId) view.setFileIds(fileId);
    return new Promise((ok) => {
      new google.picker.PickerBuilder().setAppId(this.config.clientId.split('-')[0]).setDeveloperKey(this.config.apiKey).setOAuthToken(this.token).setLocale(locale).addView(view)
        .setCallback((d) => { if (d.action === 'picked') ok(d.docs[0].id); else if (d.action === 'cancel') ok(null); }).build().setVisible(true);
    });
  }
}

export class GoogleApi {
  constructor(auth, id) { this.auth = auth; this.id = id; }
  async call(path, body, tries = 0) {
    if (!this.auth.ready) await this.auth.renew();
    let r; try { r = await fetch('https://sheets.googleapis.com/v4/spreadsheets' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${this.auth.token}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); } catch { throw offline(); }
    // Google did nothing in these two cases, so the same request can safely be sent again.
    if (r.status === 401 && tries < 2) { this.auth.forget(); return this.call(path, body, tries + 1); }
    if (r.status === 429 && tries < 5) { await wait(GoogleApi.pause * 2 ** tries); return this.call(path, body, tries + 1); }
    const j = await r.json().catch(() => ({})), text = j.error?.message || `Google error ${r.status}`;
    if (!r.ok) throw new SheetError(/has not been used|is disabled/.test(text) ? 'api-off' : this.id && (r.status === 404 || r.status === 403) ? 'no-access' : r.status === 429 ? 'too-fast' : text, r.status);
    return j;
  }
  static pause = 2000;
  async create(title) { this.id = (await this.call('', { properties: { title } })).spreadsheetId; return this.id; }
  meta() { return this.call(`/${this.id}?fields=spreadsheetUrl,properties(title),sheets.properties`); }
  async read(ranges) {
    const j = await this.call(`/${this.id}/values:batchGet?${ranges.map((r) => 'ranges=' + encodeURIComponent(r)).join('&')}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
    return j.valueRanges.map((v) => v.values || []);
  }
  // RAW: text is stored as typed, so a payee that starts with "=" can never run as a formula.
  write(data) { return this.call(`/${this.id}/values:batchUpdate`, { valueInputOption: 'RAW', data }); }
  batch(requests) { return this.call(`/${this.id}:batchUpdate`, { requests }); }
}

/** In-memory stand-in for Google Sheets. Used by "Try with sample data" and by the tests. */
export class MemoryApi {
  constructor() { this.sheets = new Map([[0, { props: { sheetId: 0, title: 'Sheet1', index: 0, gridProperties: { rowCount: 1000, columnCount: 26 } }, cells: [] }]]); this.title = 'Demo'; this.calls = 0; }
  #tab(t) { for (const s of this.sheets.values()) if (s.props.title === t) return s; throw new SheetError(`Unable to parse range: ${t}`, 400); }
  #parse(a1) { const i = a1.lastIndexOf('!'); const t = a1.slice(0, i).replace(/^'|'$/g, '').replace(/''/g, "'"); return { sheet: this.#tab(t), r: a1.slice(i + 1) }; }
  create(title) { this.title = title; return 'demo'; }
  meta() { return { properties: { title: this.title }, sheets: [...this.sheets.values()].map((s) => ({ properties: structuredClone(s.props) })) }; }
  read(ranges) {
    return ranges.map((a1) => {
      const { sheet, r } = this.#parse(a1);
      let rows;
      if (/^\d+:\d+$/.test(r)) { const [a, b] = r.split(':').map(Number); rows = sheet.cells.slice(a - 1, b); }
      else if (/^[A-Z]+:[A-Z]+$/.test(r)) { const [a, b] = r.split(':'); const g = parseA1(`${a}1:${b}`); rows = Array.from(sheet.cells, (x) => (x || []).slice(g.startColumnIndex, g.endColumnIndex)); }
      else { const g = parseA1(r); rows = sheet.cells.slice(g.startRowIndex, g.endRowIndex).map((x) => (x || []).slice(g.startColumnIndex, g.endColumnIndex)); }
      rows = Array.from(rows, (x) => Array.from(x || [], (v) => v ?? ''));
      while (rows.length && rows.at(-1).every((v) => v === '')) rows.pop();
      return rows;
    });
  }
  #set(sheet, r, c, v) {
    const g = sheet.props.gridProperties;
    if (r >= g.rowCount || c >= g.columnCount) throw new SheetError(`Range exceeds grid limits: ${sheet.props.title}!${colLetter(c)}${r + 1}`, 400);
    (sheet.cells[r] ??= [])[c] = v;
  }
  write(data) { this.calls++; for (const d of data) { const { sheet, r } = this.#parse(d.range); const g = parseA1(r); d.values.forEach((row, i) => row.forEach((v, j) => this.#set(sheet, g.startRowIndex + i, g.startColumnIndex + j, v))); } }
  #value(ev) {
    if (!ev) return '';
    if ('formulaValue' in ev) { const m = /^=ARRAYFORMULA\(IF\(ROW\([^)]*\)=1,"([^"]*)"/.exec(ev.formulaValue); return m ? m[1] : ''; }
    return Object.values(ev)[0];
  }
  batch(requests) {
    this.calls++;
    const backup = structuredClone([...this.sheets]);
    try { for (const r of requests) this.#apply(r); } catch (e) { this.sheets = new Map(backup); throw e; } // all or nothing, like Google
  }
  #apply(req) {
    const [k, v] = Object.entries(req)[0];
    const need = (id) => { const s = this.sheets.get(id); if (!s) throw new SheetError(`No sheet with id ${id}`, 400); return s; };
    if (k === 'addSheet') {
      if ([...this.sheets.values()].some((s) => s.props.title === v.properties.title)) throw new SheetError(`A sheet named "${v.properties.title}" already exists`, 400);
      if (this.sheets.has(v.properties.sheetId)) throw new SheetError('Duplicate sheetId', 400);
      this.sheets.set(v.properties.sheetId, { props: structuredClone(v.properties), cells: [] });
    } else if (k === 'deleteSheet') { need(v.sheetId); this.sheets.delete(v.sheetId); }
    else if (k === 'updateCells') { if (!/userEnteredValue/.test(v.fields)) return; const s = need(v.start.sheetId); v.rows.forEach((row, i) => row.values.forEach((c, j) => this.#set(s, v.start.rowIndex + i, v.start.columnIndex + j, this.#value(c.userEnteredValue)))); }
    else if (k === 'appendDimension') { const g = need(v.sheetId).props.gridProperties; g[v.dimension === 'ROWS' ? 'rowCount' : 'columnCount'] += v.length; }
    else if (k === 'deleteDimension') { const s = need(v.range.sheetId); s.cells.splice(v.range.startIndex, v.range.endIndex - v.range.startIndex); s.props.gridProperties.rowCount -= v.range.endIndex - v.range.startIndex; }
    else if (k === 'updateSpreadsheetProperties') { if (v.properties.title) this.title = v.properties.title; }
    else if (v.range?.sheetId !== undefined) { const s = need(v.range.sheetId); if ((v.range.endColumnIndex || 0) > s.props.gridProperties.columnCount || (v.range.endRowIndex || 0) > s.props.gridProperties.rowCount) throw new SheetError(`Range exceeds grid limits in ${s.props.title}: ${k}`, 400); }
  }
}
