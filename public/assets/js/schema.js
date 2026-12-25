// Sheet structure engine.
// The structure of the Google Sheet is defined by schema/migrations/*.json and nothing else.
// This file turns those files into (a) a description the site reads data with, and
// (b) Google Sheets batchUpdate requests that create or upgrade a sheet.
// It has no browser or Node dependency, so the site, the CLI and the tests all run the same code.

export const LOG_TAB = 'Schema log';

export const colLetter = (i) => {
  let s = '';
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
export const quoteTab = (t) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(t) ? t : `'${t.replace(/'/g, "''")}'`);
export const isoToSerial = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569;
};
export const serialToIso = (n) => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);

const letterToIndex = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export function parseA1(a1) {
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+)?)?$/.exec(a1);
  if (!m) throw new Error(`Bad range ${a1}`);
  const r = { startColumnIndex: letterToIndex(m[1]), startRowIndex: m[2] - 1 };
  r.endColumnIndex = m[3] ? letterToIndex(m[3]) + 1 : r.startColumnIndex + 1;
  if (!m[3]) r.endRowIndex = r.startRowIndex + 1;
  else if (m[4]) r.endRowIndex = Number(m[4]);
  return r;
}

const rgb = (hex) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
const FORMATS = {
  date: { type: 'DATE', pattern: 'yyyy-mm-dd' },
  month: { type: 'DATE', pattern: 'yyyy-mm' },
  money: { type: 'NUMBER', pattern: '#,##0.00;(#,##0.00);"-"' },
  percent: { type: 'PERCENT', pattern: '0.00%' },
  int: { type: 'NUMBER', pattern: '0' },
  text: { type: 'TEXT' },
};
const STYLES = {
  title: { textFormat: { bold: true, fontSize: 16, foregroundColor: rgb('#16423A') } },
  note: { textFormat: { italic: true, foregroundColor: rgb('#666666') } },
  label: { textFormat: { foregroundColor: rgb('#444444') } },
  header: { backgroundColor: rgb('#1F5C4E'), textFormat: { bold: true, foregroundColor: rgb('#FFFFFF') } },
  computedHeader: { backgroundColor: rgb('#7A8B86'), textFormat: { bold: true, foregroundColor: rgb('#FFFFFF') } },
  strong: { textFormat: { bold: true } },
  input: { textFormat: { foregroundColor: rgb('#0000FF') } },
};
export function cellFormat(style = '', type = '') {
  const f = { ...(STYLES[style] || {}) };
  if (FORMATS[type]) f.numberFormat = FORMATS[type];
  if (['money', 'percent', 'int'].includes(type)) f.horizontalAlignment = 'RIGHT';
  return f;
}
const formatFields = (f) => Object.keys(f).map((k) => `userEnteredFormat.${k}`).join(',');

export function toCell(value, type) {
  if (value === null || value === undefined || value === '') return {};
  if (typeof value === 'string' && value.startsWith('=')) return { userEnteredValue: { formulaValue: value } };
  if (typeof value === 'boolean') return { userEnteredValue: { boolValue: value } };
  if (typeof value === 'number') return { userEnteredValue: { numberValue: value } };
  if ((type === 'date' || type === 'month') && /^\d{4}-\d\d-\d\d$/.test(value)) return { userEnteredValue: { numberValue: isoToSerial(value) } };
  return { userEnteredValue: { stringValue: String(value) } };
}

/** Replays migrations into a logical schema: { version, tabs: { title: { columns: [...] } } } */
export function buildSchema(migrations, upTo = Infinity) {
  const schema = { version: 0, tabs: {} };
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (m.version > upTo) break;
    if (m.version !== schema.version + 1) throw new Error(`Migration ${m.version} is out of sequence (expected ${schema.version + 1})`);
    for (const op of m.ops) applyLogical(schema, op, m.version);
    schema.version = m.version;
  }
  return schema;
}
const needTab = (schema, title) => schema.tabs[title] || (() => { throw new Error(`Unknown tab "${title}"`); })();
function applyLogical(schema, op, version) {
  if (op.op === 'addTab') {
    if (schema.tabs[op.tab]) throw new Error(`Tab "${op.tab}" already exists`);
    schema.tabs[op.tab] = { about: op.about || '', free: !!op.free, since: version, columns: (op.columns || []).map((c) => ({ ...c, since: version })) };
  } else if (op.op === 'addColumn') {
    const tab = needTab(schema, op.tab);
    if (tab.columns.some((c) => c.key === op.column.key || c.header === op.column.header)) throw new Error(`Column "${op.column.header}" already exists in ${op.tab}`);
    tab.columns.push({ ...op.column, since: version });
  } else if (op.op === 'renameColumn') {
    const col = needTab(schema, op.tab).columns.find((c) => c.key === op.key);
    if (!col) throw new Error(`Unknown column key "${op.key}" in ${op.tab}`);
    col.header = op.to;
  } else if (op.op === 'setFormula') {
    const col = needTab(schema, op.tab).columns.find((c) => c.key === op.key);
    if (!col) throw new Error(`Unknown column key "${op.key}" in ${op.tab}`);
    col.formula = op.formula;
  } else if (!['cells', 'fill', 'style', 'chart', 'seed', 'widths'].includes(op.op)) {
    throw new Error(`Unknown operation "${op.op}"`);
  }
}

// ---- Live sheet state -------------------------------------------------------------------------
// state = { version, locale, tabs: { title: { sheetId, headers: [], rows, cols, index } } }

/** Where a column really is in the live sheet. Found by header, so moving columns by hand is safe. */
export function columnIndex(state, schema, tab, key) {
  const col = schema.tabs[tab]?.columns.find((c) => c.key === key);
  if (!col) throw new Error(`Unknown column ${tab}.${key}`);
  return state.tabs[tab] ? state.tabs[tab].headers.indexOf(col.header) : -1;
}

/** {key} = column in this tab, {Tab.key} = column elsewhere, {setting:key} = a value from Settings. */
export function resolveFormula(text, state, schema, tab) {
  return text.replace(/\{setting:([a-z_]+)\}/g, 'INDEX({Settings.value},MATCH("$1",{Settings.key},0))')
    .replace(/\{(?:([A-Za-z ]+)\.)?([a-z_]+)\}/g, (_, t, key) => {
      const i = columnIndex(state, schema, t || tab, key);
      if (i < 0) throw new Error(`Formula needs missing column ${t || tab}.${key}`);
      const L = colLetter(i);
      return `${t && t !== tab ? quoteTab(t) + '!' : ''}$${L}:$${L}`;
    });
}
// The formula sits in the header cell and fills the column, so new, sorted and deleted rows all keep working.
export function columnFormula(col, state, schema, tab) {
  const body = `=ARRAYFORMULA(IF(ROW({${col.guard}})=1,"${col.header}",IF({${col.guard}}="",,${col.formula})))`;
  return resolveFormula(body, state, schema, tab);
}

function columnRequests(sheetId, i, col, state, schema, tab) {
  const reqs = [];
  const at = { sheetId, startColumnIndex: i, endColumnIndex: i + 1 };
  const header = col.formula ? { userEnteredValue: { formulaValue: columnFormula(col, state, schema, tab) } } : { userEnteredValue: { stringValue: col.header } };
  if (col.note) header.note = col.note;
  header.userEnteredFormat = { ...cellFormat(col.formula ? 'computedHeader' : 'header'), wrapStrategy: 'WRAP', verticalAlignment: 'MIDDLE' };
  const fmt = cellFormat('', col.type);
  if (Object.keys(fmt).length) reqs.push({ repeatCell: { range: { ...at, startRowIndex: 1 }, cell: { userEnteredFormat: fmt }, fields: formatFields(fmt) } });
  reqs.push({ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: i }, rows: [{ values: [header] }], fields: 'userEnteredValue,userEnteredFormat,note' } });
  let condition = null;
  if (col.options) condition = { type: 'ONE_OF_LIST', values: col.options.map((o) => ({ userEnteredValue: o })) };
  if (col.ref) {
    const [rt, rk] = col.ref.split('.');
    const L = colLetter(columnIndex(state, schema, rt, rk));
    condition = { type: 'ONE_OF_RANGE', values: [{ userEnteredValue: `=${quoteTab(rt)}!$${L}$2:$${L}` }] };
  }
  if (condition) reqs.push({ setDataValidation: { range: { ...at, startRowIndex: 1 }, rule: { condition, strict: false, showCustomUi: true } } });
  reqs.push({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 }, properties: { pixelSize: col.width || 120 }, fields: 'pixelSize' } });
  if (col.formula) reqs.push({ addProtectedRange: { protectedRange: { range: at, description: `${tab}: ${col.header} is calculated`, warningOnly: true } } });
  return reqs;
}

/**
 * Requests for one migration. Everything is one batch, and Google applies a batch fully or not at all,
 * so a sheet is never left half upgraded. Mutates `state` to the state after the migration.
 */
export function planMigration(migrations, version, state, opts = {}) {
  const { lang = 'en', starter = true, by = 'site', now = new Date().toISOString(), today = now.slice(0, 10) } = opts;
  const migration = migrations.find((m) => m.version === version);
  const schema = buildSchema(migrations, version - 1);
  const reqs = [];
  const late = []; // formulas and dropdowns can point at tabs created later in the same migration
  const say = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v[lang] ?? v.en : v);
  let nextId = Math.max(1000, ...Object.values(state.tabs).map((t) => t.sheetId + 1).filter((n) => n < 1e6));
  let nextIndex = Object.keys(state.tabs).length;
  const placed = [];
  const place = (tab, col, i) => placed.push({ tab, col, i });

  for (const op of migration.ops) {
    applyLogical(schema, op, version);
    if (op.op === 'addTab') {
      if (state.tabs[op.tab]) throw new Error(`The sheet already has a tab named "${op.tab}". Rename it, then try again.`);
      const cols = op.columns || [];
      const size = { rows: op.rows || 1000, cols: Math.max(cols.length, op.cols || 1) };
      const sheetId = nextId++;
      const gridProperties = { rowCount: size.rows, columnCount: size.cols, frozenRowCount: op.frozen ?? 1 };
      if (op.free) gridProperties.hideGridlines = true;
      reqs.push({ addSheet: { properties: { sheetId, title: op.tab, index: nextIndex++, gridProperties, tabColorStyle: { rgbColor: rgb(op.color || '#1F5C4E') } } } });
      state.tabs[op.tab] = { sheetId, headers: cols.map((c) => c.header), ...size };
      cols.forEach((c, i) => place(op.tab, c, i));
    } else if (op.op === 'addColumn') {
      const live = state.tabs[op.tab];
      let i = live.headers.indexOf(op.column.header); // already added by hand: adopt it
      if (i < 0) {
        i = live.headers.length;
        if (i >= live.cols) { reqs.push({ appendDimension: { sheetId: live.sheetId, dimension: 'COLUMNS', length: i - live.cols + 1 } }); live.cols = i + 1; }
        live.headers.push(op.column.header);
      }
      place(op.tab, op.column, i);
    } else if (op.op === 'renameColumn') {
      const live = state.tabs[op.tab];
      const i = live.headers.indexOf(op.from);
      const col = schema.tabs[op.tab].columns.find((c) => c.key === op.key);
      if (i < 0 && !live.headers.includes(op.to)) throw new Error(`Column "${op.from}" was not found in ${op.tab}`);
      if (i >= 0) { live.headers[i] = op.to; place(op.tab, col, i); }
    } else if (op.op === 'setFormula') {
      const col = schema.tabs[op.tab].columns.find((c) => c.key === op.key);
      place(op.tab, col, columnIndex(state, schema, op.tab, op.key));
    } else late.push(op);
  }

  for (const { tab, col, i } of placed) reqs.push(...columnRequests(state.tabs[tab].sheetId, i, col, state, schema, tab));

  for (const op of late) {
    const live = state.tabs[op.tab];
    const sheetId = live?.sheetId;
    const cell = (v, type) => { v = say(v); return toCell(typeof v === 'string' && v.startsWith('=') ? resolveFormula(v, state, schema, op.tab) : v, type); };
    if (op.op === 'cells') {
      const start = parseA1(op.at);
      reqs.push({ updateCells: { start: { sheetId, rowIndex: start.startRowIndex, columnIndex: start.startColumnIndex }, rows: op.rows.map((r) => ({ values: r.map((v) => cell(v, op.type)) })), fields: 'userEnteredValue' } });
    } else if (op.op === 'fill') {
      reqs.push({ repeatCell: { range: { sheetId, ...parseA1(op.range) }, cell: cell(op.formula), fields: 'userEnteredValue' } });
    } else if (op.op === 'style') {
      const f = cellFormat(op.style, op.type);
      if (op.wrap) f.wrapStrategy = 'WRAP';
      reqs.push({ repeatCell: { range: { sheetId, ...parseA1(op.range) }, cell: { userEnteredFormat: f }, fields: formatFields(f) } });
    } else if (op.op === 'widths') {
      for (const [k, px] of Object.entries(op.widths)) {
        const [a, b = a] = k.split(':');
        reqs.push({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: letterToIndex(a), endIndex: letterToIndex(b) + 1 }, properties: { pixelSize: px }, fields: 'pixelSize' } });
      }
    } else if (op.op === 'seed') {
      if (op.starter && !starter) continue;
      const cols = schema.tabs[op.tab].columns;
      const at = op.row || 2;
      op.rows.forEach((row, n) => {
        for (const [key, v] of Object.entries(row)) {
          const col = cols.find((c) => c.key === key);
          const type = row._type && key === 'value' ? row._type : col?.type;
          if (key === '_type') continue;
          const c = cell(v === '$month' ? today.slice(0, 7) + '-01' : v === '$today' ? today : v, type);
          let fields = 'userEnteredValue';
          if (row._type && key === 'value') { c.userEnteredFormat = { ...cellFormat('input', row._type), horizontalAlignment: 'LEFT' }; fields += ',userEnteredFormat'; }
          reqs.push({ updateCells: { start: { sheetId, rowIndex: at - 1 + n, columnIndex: columnIndex(state, schema, op.tab, key) }, rows: [{ values: [c] }], fields } });
        }
      });
    } else if (op.op === 'chart') {
      const src = (a1) => { const [t, r] = a1.split('!'); return { sourceRange: { sources: [{ sheetId: state.tabs[t].sheetId, ...parseA1(r) }] } }; };
      reqs.push({ addChart: { chart: { spec: { title: say(op.title), basicChart: {
        chartType: op.type, legendPosition: op.series.length > 1 ? 'TOP_LEGEND' : 'NO_LEGEND', headerCount: 1,
        domains: [{ domain: src(op.domain) }],
        series: op.series.map((s) => ({ series: src(s.range), targetAxis: 'LEFT_AXIS', colorStyle: { rgbColor: rgb(s.color) } })) } },
      position: { overlayPosition: { anchorCell: { sheetId, ...(({ startRowIndex, startColumnIndex }) => ({ rowIndex: startRowIndex, columnIndex: startColumnIndex }))(parseA1(op.at)) }, widthPixels: op.width || 620, heightPixels: op.height || 300 } } } } });
    }
  }

  const log = state.tabs[LOG_TAB];
  const cols = schema.tabs[LOG_TAB].columns;
  const entry = { version, name: migration.name, description: migration.description, applied_at: now.slice(0, 16).replace('T', ' ') + ' UTC', applied_by: by };
  for (const c of cols) if (c.key in entry) reqs.push({ updateCells: { start: { sheetId: log.sheetId, rowIndex: version, columnIndex: log.headers.indexOf(c.header) }, rows: [{ values: [toCell(entry[c.key])] }], fields: 'userEnteredValue' } });
  state.version = version;
  return reqs;
}

/** Full plan from the live version to the latest: [{ version, name, requests }] */
export function planUpgrade(migrations, state, opts = {}) {
  const s = structuredClone(state);
  return migrations.filter((m) => m.version > s.version).sort((a, b) => a.version - b.version)
    .map((m) => ({ version: m.version, name: m.name, description: m.description, requests: planMigration(migrations, m.version, s, opts) }));
}

/** Compares the live sheet with the structure its version should have, to catch edits made by hand. */
export function checkDrift(schema, state) {
  const out = { missingTabs: [], missingColumns: [], extraColumns: [], extraTabs: [] };
  for (const [title, tab] of Object.entries(schema.tabs)) {
    const live = state.tabs[title];
    if (!live) { out.missingTabs.push(title); continue; }
    if (tab.free) continue;
    for (const c of tab.columns) if (!live.headers.includes(c.header)) out.missingColumns.push({ tab: title, key: c.key, header: c.header });
    for (const h of live.headers) if (h && !tab.columns.some((c) => c.header === h)) out.extraColumns.push({ tab: title, header: h });
  }
  out.extraTabs = Object.keys(state.tabs).filter((t) => !schema.tabs[t]);
  out.blocking = out.missingTabs.length + out.missingColumns.length > 0;
  return out;
}

/** Puts back columns that were deleted or renamed by hand. */
export function planRepair(schema, state, drift) {
  const s = structuredClone(state);
  const reqs = [];
  const placed = [];
  for (const m of drift.missingColumns) {
    const live = s.tabs[m.tab];
    const i = live.headers.length;
    if (i >= live.cols) { reqs.push({ appendDimension: { sheetId: live.sheetId, dimension: 'COLUMNS', length: 1 } }); live.cols = i + 1; }
    live.headers.push(m.header);
    placed.push([m.tab, schema.tabs[m.tab].columns.find((c) => c.key === m.key), i]);
  }
  for (const [tab, col, i] of placed) reqs.push(...columnRequests(s.tabs[tab].sheetId, i, col, s, schema, tab));
  return reqs;
}

export const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Turns columns someone added by hand in Google Sheets into a migration file for the project. */
export function draftMigration(schema, drift) {
  return {
    version: schema.version + 1,
    name: 'adopt_columns',
    description: `Add ${drift.extraColumns.map((c) => `${c.tab}.${c.header}`).join(', ')}`,
    ops: drift.extraColumns.map((c) => ({ op: 'addColumn', tab: c.tab, column: { key: slug(c.header), header: c.header, type: 'text' } })),
  };
}
