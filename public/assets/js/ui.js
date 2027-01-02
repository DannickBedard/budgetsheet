// Small HTML helpers. h`...` escapes every value, so text from the sheet can never become markup.
import { t, money, compact, lang } from './i18n.js';
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const out = (v) => (v instanceof Html ? v.s : Array.isArray(v) ? v.map(out).join('') : v === null || v === undefined || v === false || v === true ? '' : esc(v));
export const h = (parts, ...vals) => new Html(parts.reduce((s, p, i) => s + out(vals[i - 1]) + p));

const P = {
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z', transactions: 'M5 7h14M5 12h14M5 17h9', envelopes: 'M3 7h18v12H3zM3 7l9 7 9-7', stats: 'M5 20v-7M12 20V5M19 20v-11', debts: 'M4 6l6 7 4-4 6 8M20 12v5h-5', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5', payday: 'M3 7h18v11H3zM12 15a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 10v5M18 10v5', plus: 'M12 5v14M5 12h14', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', close: 'M6 6l12 12M18 6L6 18', search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8', check: 'M5 13l4 4L19 7', swap: 'M4 8h15l-4-4M20 16H5l4 4', warn: 'M12 4l9 16H3zM12 10v4M12 17v.5',
};
export const icon = (n) => h`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;

/** The envelope: the note inside sinks as the money is spent. */
export function envelopeArt(left, total, unpaid = false) {
  const over = left < 0 || unpaid, r = total > 0 ? Math.max(0, Math.min(1, left / total)) : left > 0 ? 1 : 0;
  return h`<svg class="env ${over ? 'is-over' : ''}" viewBox="0 0 44 40" aria-hidden="true"><path class="env-back" d="M4 17L22 5l18 12v18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>${r > 0 ? h`<rect class="env-note" x="9" y="${(22 - r * 19).toFixed(1)}" width="26" height="${(12 + r * 19).toFixed(1)}" rx="2"/>` : ''}<path class="env-front" d="M4 17l18 12 18-12v18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg>`;
}
export const empty = (text, action = '') => h`<div class="empty"><p>${text}</p>${action}</div>`;
export const select = (name, options, value, attrs = '') => h`<select name="${name}" ${new Html(attrs)}>${options.map(([v, label]) => h`<option value="${v}" ${v === value ? new Html('selected') : ''}>${label}</option>`)}</select>`;
export const field = (label, control, help) => h`<label class="field"><span>${label}</span>${control}${help ? h`<small>${help}</small>` : ''}</label>`;
export const segmented = (name, options, value, act) => h`<div class="seg" role="radiogroup" aria-label="${name}">${options.map(([v, label]) => h`<button type="button" role="radio" aria-checked="${v === value ? 'true' : 'false'}" data-act="${act}" data-v="${v}">${label}</button>`)}</div>`;

function ticks(max) {
  if (max <= 0) return [0, 1];
  const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
/** Grouped columns: income beside spending. Width comes from the container so bars stay the same size on a phone. */
export function columns(rows, width) {
  const W = Math.max(300, width), H = 220, L = 44, B = 26, top = 12, ys = ticks(Math.max(...rows.flatMap((r) => [r.a, r.b]), 0)), max = ys.at(-1);
  const y = (v) => top + (H - top - B) * (1 - v / max), slot = (W - L) / rows.length, bw = Math.min(18, (slot - 8) / 2);
  const bar = (v, x, c) => { const hh = y(0) - y(v), r = Math.min(4, hh); return v > 0 ? h`<path class="${c}" d="M${x} ${y(0)}V${y(v) + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${y(0)}z"/>` : ''; };
  const skip = Math.ceil(rows.length * 44 / (W - L));
  return h`<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('inOut')}">${ys.map((v) => h`<line class="grid" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`)}
  ${rows.map((r, i) => { const x = L + slot * i + slot / 2; return h`<g class="slot ${r.on ? 'is-on' : ''}" tabindex="0" data-act="period" data-v="${r.start}" data-tip="${r.title}|${t('income')}|${money(Math.max(0, r.a))}|${t('spent')}|${money(r.b)}"><rect class="hit" x="${L + slot * i}" y="${top}" width="${slot}" height="${H - top}" rx="6"/>${bar(r.a, x - bw - 1, 's1')}${bar(r.b, x + 1, 's2')}${(rows.length - 1 - i) % skip === 0 ? h`<text x="${x}" y="${H - 8}" text-anchor="middle">${r.label}</text>` : ''}</g>`; })}</svg>`;
}
/** One line that falls to zero, with hover points for each month. */
export function fall(series, label, width) {
  const W = Math.max(300, width), H = 220, L = 48, B = 26, top = 12, ys = ticks(Math.max(...series)), max = ys.at(-1), n = series.length - 1 || 1;
  const x = (i) => L + (W - L - 8) * i / n, y = (v) => top + (H - top - B) * (1 - v / max);
  const line = series.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const marks = [...new Set(W > 560 ? [0, Math.round(n / 3), Math.round(n * 2 / 3), n] : [0, Math.round(n / 2), n])];
  return h`<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('projection')}">${ys.map((v) => h`<line class="grid" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`)}<path class="area" d="${line}L${x(n)} ${y(0)}L${L} ${y(0)}z"/><path class="line" d="${line}"/><circle class="dot" cx="${x(n)}" cy="${y(series.at(-1))}" r="5"/>
  ${marks.map((i) => h`<text x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n ? 'end' : 'middle'}">${label(i)}</text>`)}
  ${series.map((v, i) => h`<rect class="hit" x="${x(i) - (W - L) / n / 2}" y="${top}" width="${(W - L) / n}" height="${H - top - B}" data-tip="${label(i)}|${t('debtLeft')}|${money(v)}"/>`)}</svg>`;
}
/** Lines on one scale. `series` is [{ name, cls, values }]; a shorter list of values ends early, such as spending up to today. */
export function lines(series, { title, label, marks, width }) {
  const n = Math.max(...series.map((s) => s.values.length)), W = Math.max(300, width), H = 220, L = 48, B = 26, top = 12, ys = ticks(Math.max(0, ...series.flatMap((s) => s.values))), max = ys.at(-1), gap = (W - L - 8) / Math.max(1, n - 1);
  const x = (i) => L + gap * i, y = (v) => top + (H - top - B) * (1 - Math.max(0, v) / max), step = Math.ceil(n / 60);
  return h`<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}">${ys.map((v) => h`<line class="grid" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`)}
  ${marks.map(([i, text]) => h`<text x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${text}</text>`)}
  ${series.map((s) => h`<path class="line ${s.cls}" d="${s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')}"/>${s.values.length ? h`<circle class="dot ${s.cls}" cx="${x(s.values.length - 1)}" cy="${y(s.values.at(-1))}" r="5"/>` : ''}`)}
  ${Array.from({ length: Math.ceil(n / step) }, (_, k) => k * step).map((i) => h`<g class="point"><rect class="hit" x="${x(i) - gap * step / 2}" y="${top}" width="${gap * step}" height="${H - top - B}" data-tip="${[label(i), ...series.flatMap((s) => (i < s.values.length ? [s.name, money(s.values[i])] : []))].join('|')}"/><line class="cross" x1="${x(i)}" x2="${x(i)}" y1="${top}" y2="${H - B}"/></g>`)}</svg>`;
}
export const parseAmount = (s) => { const n = Number(String(s).replace(/[\s\u00a0$]/g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
export const amountText = (n) => (n || n === 0 ? n.toFixed(2).replace('.', lang === 'fr' ? ',' : '.') : '');
