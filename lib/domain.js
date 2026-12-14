'use strict';
// First workflow go-live plan for an AMC audience-measurement workflow.
// A new client sends its systems list, a row sample and a GROUP BY count export of the CRM table it wants measured,
// and its kickoff notes. This file does every check and every number: ID format, which systems still need access,
// how much of the measurement matrix will come back above the privacy floor, and the business-day schedule to the
// first dashboard. The model only reads the notes into a design; nothing it says reaches the result without validate().

const S = require('./sample');
const MAX = { systems: 60, sampleRows: 2000, countRows: 20000, notes: 80, cells: 20000 };
const DEFAULT_MATCH = 35, DEFAULT_LEAD = 5, TARGET_COVERAGE = 0.9;

const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n || 160);
const pct = x => Math.round(x * 100);
const pctDown = x => Math.floor(x * 100 + 1e-9); // coverage: never round 99.8% up to 100%
const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[,_\s$]/g, '')); return isFinite(n) ? n : null; };
const fmt = n => n == null ? '' : Math.round(n).toLocaleString('en-US');

function splitCSV(text) {
  text = String(text || '').replace(/^﻿/, ''); const first = text.split(/\r?\n/)[0] || '';
  const cnt = c => first.split(c).length - 1; const d = [',', '\t', '|', ';'].sort((a, b) => cnt(b) - cnt(a))[0];
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === undefined) { row.push(cur); if (row.some(x => x.trim())) rows.push(row); break; }
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === d) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else cur += c;
  }
  return rows;
}
function table(text) {
  const rows = splitCSV(text); if (rows.length < 2) return null;
  const head = rows[0].map(h => clean(h, 60).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, ''));
  return { head, rows: rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, clean(r[i], 200)]))) };
}

// ---------- dates and business days ----------
const day = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null; };
const iso = d => d.toISOString().slice(0, 10);
const nthDow = (y, mo, dow, n) => { const d = new Date(Date.UTC(y, mo, 1)); while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() + 1); d.setUTCDate(d.getUTCDate() + 7 * (n - 1)); return iso(d); };
const lastDow = (y, mo, dow) => { const d = new Date(Date.UTC(y, mo + 1, 0)); while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() - 1); return iso(d); };
function holidays(y) { // US holidays most offices close for; observed dates not shifted
  return [y + '-01-01', y + '-07-04', y + '-12-25', lastDow(y, 4, 1), nthDow(y, 8, 1, 1), nthDow(y, 10, 4, 4)];
}
const isWork = d => { const w = d.getUTCDay(); return w !== 0 && w !== 6 && !holidays(d.getUTCFullYear()).includes(iso(d)); };
function addBD(s, n) { const d = day(s); let k = 0; while (k < n) { d.setUTCDate(d.getUTCDate() + 1); if (isWork(d)) k++; } return iso(d); }
function bdBetween(a, b) { // business days after a up to and including b; negative when b is before a
  if (a === b) return 0; const sign = a < b ? 1 : -1, d = day(sign > 0 ? a : b), end = sign > 0 ? b : a; let k = 0;
  while (iso(d) < end) { d.setUTCDate(d.getUTCDate() + 1); if (isWork(d)) k++; } return sign * k;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Every date written in a line, as YYYY-MM-DD. A date without a year takes the year that puts it nearest after asOf - 90 days.
function datesIn(text, asOf) {
  const out = [], base = day(asOf) || new Date();
  const near = (mo, d) => { for (const y of [base.getUTCFullYear() - 1, base.getUTCFullYear(), base.getUTCFullYear() + 1]) { const t = Date.UTC(y, mo, d); if (t >= base.getTime() - 90 * 864e5 && t <= base.getTime() + 275 * 864e5) return iso(new Date(t)); } return null; };
  String(text).replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => (out.push(m), m));
  String(text).replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s*(\d{4}))?/gi, (m, mo, d, y) => { const i = MONTHS.indexOf(mo.toLowerCase()), v = y ? iso(new Date(Date.UTC(+y, i, +d))) : near(i, +d); if (v) out.push(v); return m; });
  String(text).replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g, (m, mo, d, y) => { const v = y ? iso(new Date(Date.UTC(+(y.length === 2 ? '20' + y : y), +mo - 1, +d))) : near(+mo - 1, +d); if (v) out.push(v); return m; });
  return out;
}
const pretty = s => { const d = day(s); return d ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''; };

// ---------- inputs ----------
const norm = t => String(t || '').replace(/\r\n?/g, '\n').trim();
function prepare(body) {
  body = body || {};
  const has = k => typeof body[k] === 'string' && body[k].trim();
  const systemsText = has('systems') ? body.systems : S.SYSTEMS, sampleText = has('sample') ? body.sample : S.SAMPLE_ROWS;
  const countsText = has('counts') ? body.counts : S.COUNTS, notesText = has('notes') ? body.notes : S.NOTES;
  const isSample = norm(systemsText) === norm(S.SYSTEMS) && norm(sampleText) === norm(S.SAMPLE_ROWS) && norm(countsText) === norm(S.COUNTS) && norm(notesText) === norm(S.NOTES);
  const asOf = isSample ? S.AS_OF : (/^\d{4}-\d{2}-\d{2}$/.test(body.as_of || '') ? body.as_of : iso(new Date()));
  const floor = Math.max(1, Math.min(100000, Math.round(num(body.floor) || S.FLOOR)));

  const st = table(systemsText); if (!st || !st.head.includes('system')) return { error: 'The systems list needs a header row with at least: system, category, access.' };
  if (st.rows.length > MAX.systems) return { error: 'The systems list has more than ' + MAX.systems + ' rows.' };
  const systems = st.rows.map((r, i) => ({ i, system: clean(r.system, 60), category: clean(r.category, 30).toLowerCase(), purpose: clean(r.purpose, 30).toLowerCase(), access: (clean(r.access, 20).toLowerCase() || 'none'), grants: clean(r.grants, 120), owner: clean(r.owner, 80) || 'Not named', lead: num(r.lead_business_days), note: clean(r.note, 160) })).filter(s => s.system);

  const sm = table(sampleText); if (!sm) return { error: 'The row sample needs a header row and at least one row.' };
  if (sm.rows.length > MAX.sampleRows) return { error: 'The row sample has more than ' + MAX.sampleRows + ' rows. A few hundred is plenty.' };

  const ct = table(countsText); if (!ct) return { error: 'The count export needs a header row and at least one row.' };
  if (ct.rows.length > MAX.countRows) return { error: 'The count export has more than ' + MAX.countRows + ' rows.' };
  const measure = ct.head.find(h => /^(customers|customer_count|users|count|n|cnt|rows)$/.test(h)) || ct.head.find(h => ct.rows.every(r => num(r[h]) != null));
  if (!measure) return { error: 'The count export needs a column of counts, named customers or count.' };
  const dims = ct.head.filter(h => h !== measure);
  if (!dims.length) return { error: 'The count export needs at least one grouping column next to the counts.' };
  const counts = ct.rows.map(r => ({ v: Object.fromEntries(dims.map(d => [d, r[d]])), n: Math.max(0, num(r[measure]) || 0) }));
  const total = counts.reduce((a, r) => a + r.n, 0); if (!total) return { error: 'The count export adds up to zero customers.' };
  const values = {}; dims.forEach(d => { const m = new Map(); counts.forEach(r => m.set(r.v[d], (m.get(r.v[d]) || 0) + r.n)); values[d] = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([value, n]) => ({ value, n })); });

  const lines = String(notesText).split(/\r?\n/).map(l => clean(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''), 400)).filter(Boolean).slice(0, MAX.notes).map((text, i) => ({ line: i + 1, text }));
  return { ctx: { systems, sample: sm, counts, dims, measure, values, total, lines, asOf, floor, isSample } };
}

// ---------- ID column checks ----------
function idCheck(ctx, column) {
  const vals = ctx.sample.rows.map(r => r[column] == null ? '' : r[column]);
  const o = { column, rows: vals.length, sha256: 0, upper: 0, md5: 0, blank: 0, other: 0, duplicates: 0 };
  const seen = new Map();
  vals.forEach(v => {
    const t = String(v).trim();
    if (!t) o.blank++; else if (/^[0-9a-f]{64}$/.test(t)) o.sha256++; else if (/^[0-9a-fA-F]{64}$/.test(t)) o.upper++; else if (/^[0-9a-fA-F]{32}$/.test(t)) o.md5++; else o.other++;
    if (t) { const k = t.toLowerCase(); seen.set(k, (seen.get(k) || 0) + 1); }
  });
  seen.forEach(c => { if (c > 1) o.duplicates += c - 1; });
  o.hashlike = o.rows ? (o.sha256 + o.upper + o.md5) / o.rows : 0;
  o.usable = o.rows ? (o.sha256 + o.upper) / o.rows : 0;
  return o;
}
const idLike = ctx => ctx.sample.head.map(h => ({ h, c: idCheck(ctx, h) })).filter(x => x.c.hashlike >= 0.5).sort((a, b) => b.c.hashlike - a.c.hashlike).map(x => x.h);

// ---------- the matrix forecast ----------
// Expected matched users per cell = customers in the cell x match rate x share of usable IDs. A cell under the floor
// comes back empty. The forecast is an upper bound: a measurement only counts matched users who also show up in the
// ad data being measured.
function evaluate(ctx, design) {
  const dims = design.dims, share = design.match / 100 * design.usable, groupOf = {};
  dims.forEach(d => { groupOf[d] = {}; (design.rollups || []).filter(r => r.column === d).forEach(r => r.values.forEach(v => (groupOf[d][v] = r.group))); });
  const g = (d, v) => groupOf[d][v] || v, blank = v => !String(v).trim() || /^(unknown|unassigned|null|n\/a)$/i.test(String(v).trim());
  const cells = new Map(); let inMatrix = 0, excluded = 0; const excludedBy = {};
  for (const r of ctx.counts) {
    const miss = dims.find(d => blank(r.v[d]));
    if (miss) { excluded += r.n; excludedBy[miss] = (excludedBy[miss] || 0) + r.n; continue; }
    const k = dims.map(d => g(d, r.v[d])).join('\u0001'); cells.set(k, (cells.get(k) || 0) + r.n); inMatrix += r.n;
  }
  const levels = dims.map(d => [...new Set(ctx.values[d].map(x => x.value).filter(v => !blank(v)).map(v => g(d, v)))]);
  const possible = levels.reduce((a, l) => a * l.length, 1);
  const list = [];
  if (possible <= MAX.cells) {
    const walk = (i, acc) => { if (i === dims.length) { const k = acc.join('\u0001'), n = cells.get(k) || 0; list.push({ key: acc.slice(), customers: n, matched: n * share }); return; } for (const v of levels[i]) { acc.push(v); walk(i + 1, acc); acc.pop(); } };
    walk(0, []);
  } else cells.forEach((n, k) => list.push({ key: k.split('\u0001'), customers: n, matched: n * share }));
  list.forEach(c => (c.ok = c.matched >= ctx.floor));
  const ok = list.filter(c => c.ok), covered = ok.reduce((a, c) => a + c.customers, 0);
  return { dims, levels: levels.map(l => l.length), cells: possible, surviving: possible <= MAX.cells ? ok.length : null, coverage: inMatrix ? covered / inMatrix : 0,
    excluded, excluded_by: excludedBy, in_matrix: inMatrix, matched_share: share, floor: ctx.floor,
    small: list.filter(c => !c.ok).sort((a, b) => b.matched - a.matched), list, median_matched: med(list.map(c => c.matched)) };
}
const med = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------- reading the notes without a model ----------
function rules(ctx) {
  const id = idLike(ctx)[0] || '', dims = ctx.dims;
  const status = dims.find(d => /status|lifecycle|stage/.test(d)) || '', segment = dims.find(d => /segment|cohort|persona/.test(d)) || '';
  const r = { id_column: id, status_column: status, segment_column: segment, attributes: dims.filter(d => d !== status && d !== segment).map(column => ({ column })), rollups: [], keep_separate: [], approvals: [], questions: [], assumptions: [] };
  for (const l of ctx.lines) {
    const t = l.text;
    const m = t.match(/(\d{1,3}(?:\.\d+)?)\s*%/); if (m && /match/i.test(t) && !r.match_rate) r.match_rate = { value: +m[1], line: l.line };
    const ds = datesIn(t, ctx.asOf);
    if (ds.length && /\bsign(ed)?\b|contract/i.test(t) && !r.signed_date) r.signed_date = { date: ds[0], line: l.line };
    else if (ds.length && /go.?live|dashboard|qbr|launch|deadline|due/i.test(t) && !r.target_date) r.target_date = { date: ds[0], line: l.line };
    const b = t.match(/(\d{1,3})\s+business days?/i); if (b && /legal|approv|sign.?off|review|security|privacy|procurement/i.test(t)) r.approvals.push({ name: /legal/i.test(t) ? 'Legal sign-off' : 'Approval in line ' + l.line, owner: 'the client', business_days: +b[1], line: l.line });
    if (/keep|separate|don.?t (merge|combine)/i.test(t) && /separate|merge|combine/i.test(t)) dims.forEach(d => { if (new RegExp(d.split('_')[0], 'i').test(t)) r.keep_separate.push({ column: d, line: l.line }); });
  }
  return r;
}

// ---------- validation: what the model may say ----------
function validate(ctx, sub) {
  sub = sub || {}; const rejected = [], warnings = [], L = new Map(ctx.lines.map(l => [l.line, l.text]));
  const lineOk = (x, what) => { const n = Math.round(num(x)); if (x == null || x === '') return null; if (!L.has(n)) { rejected.push({ what, why: 'cites note line ' + x + ', which does not exist' }); return false; } return n; };
  const col = (c, where) => { c = clean(c, 60).toLowerCase(); if (!c) return ''; if (!ctx.dims.includes(c)) { rejected.push({ what: where + ': ' + c, why: 'not a grouping column in the count export (' + ctx.dims.join(', ') + ')' }); return ''; } return c; };
  const d = { approvals: [], questions: [], assumptions: [], rollups: [], keep: [] };

  let id = clean(sub.id_column, 60).toLowerCase();
  if (id && !ctx.sample.head.includes(id)) { rejected.push({ what: 'ID column ' + id, why: 'not a column in the row sample' }); id = ''; }
  else if (id && idCheck(ctx, id).hashlike < 0.5) { rejected.push({ what: 'ID column ' + id, why: 'fewer than half its sample values look like hashed IDs' }); id = ''; }
  if (!id) { id = idLike(ctx)[0] || ''; if (id) warnings.push('ID column taken from the sample: ' + id + ', the column whose values look most like hashed IDs.'); }
  d.id = id;
  d.status = col(sub.status_column, 'Status column'); d.segment = col(sub.segment_column, 'Segment column');
  if (d.status && d.status === d.segment) { rejected.push({ what: 'Segment column ' + d.segment, why: 'same column as the status column' }); d.segment = ''; }
  d.attributes = [];
  (Array.isArray(sub.attributes) ? sub.attributes : []).slice(0, 6).forEach(a => {
    const c = col(typeof a === 'string' ? a : a && a.column, 'Attribute'); if (!c || c === d.status || c === d.segment || d.attributes.some(x => x.column === c)) return;
    const ln = lineOk(a && a.line, 'Attribute ' + c); if (ln === false) return; d.attributes.push({ column: c, line: ln });
  });
  d.dims = [d.status, d.segment].concat(d.attributes.map(a => a.column)).filter(Boolean);

  (Array.isArray(sub.keep_separate) ? sub.keep_separate : []).slice(0, 10).forEach(k => {
    const c = col(k && k.column, 'Keep separate'); const ln = lineOk(k && k.line, 'Keep separate ' + c); if (!c || ln === false) return;
    if (!ln) { rejected.push({ what: 'Keep ' + c + ' separate', why: 'cites no note line' }); return; } d.keep.push({ column: c, line: ln });
  });
  const used = new Map();
  (Array.isArray(sub.rollups) ? sub.rollups : []).slice(0, 40).forEach(r => {
    const c = col(r && r.column, 'Rollup'), group = clean(r && r.group, 40), ln = lineOk(r && r.line, 'Rollup ' + group); if (!c || ln === false) return;
    if (!group) { rejected.push({ what: 'Rollup on ' + c, why: 'has no group name' }); return; }
    if (!ln) { rejected.push({ what: 'Rollup ' + group, why: 'cites no note line' }); return; }
    if (!d.dims.includes(c)) { rejected.push({ what: 'Rollup ' + group, why: c + ' is not in the design' }); return; }
    const keep = d.keep.find(k => k.column === c); if (keep) { rejected.push({ what: 'Rollup ' + group + ' on ' + c, why: 'note line ' + keep.line + ' says to keep ' + c + ' separate' }); return; }
    const known = new Set(ctx.values[c].map(x => x.value)), vals = [];
    (Array.isArray(r.values) ? r.values : []).forEach(v => { v = clean(v, 80); if (!known.has(v)) rejected.push({ what: 'Value "' + v + '" in rollup ' + group, why: 'not a value of ' + c + ' in the count export' }); else if (used.has(c + '\u0001' + v)) rejected.push({ what: 'Value "' + v + '" in rollup ' + group, why: 'already in rollup ' + used.get(c + '\u0001' + v) }); else { vals.push(v); used.set(c + '\u0001' + v, group); } });
    if (vals.length) { const ex = d.rollups.find(x => x.column === c && x.group === group); if (ex) ex.values.push(...vals); else d.rollups.push({ column: c, group, values: vals, line: ln }); }
  });

  const mr = sub.match_rate || {}; let mv = num(mr.value); if (mv != null && mv > 0 && mv <= 1) mv *= 100;
  const mln = lineOk(mr.line, 'Match rate');
  if (mv != null && mln) { const t = L.get(mln); const found = (t.match(/\d{1,3}(?:\.\d+)?(?=\s*(?:%|percent))/gi) || []).map(Number); if (found.includes(Math.round(mv * 10) / 10)) d.match = { value: mv, line: mln }; else rejected.push({ what: 'Match rate ' + mv + '%', why: 'line ' + mln + ' does not say ' + mv + '%' }); }
  else if (mv != null) rejected.push({ what: 'Match rate ' + mv + '%', why: 'cites no note line' });
  if (!d.match) d.match = { value: DEFAULT_MATCH, line: null, assumed: true };

  const dateField = (k, label) => { const x = sub[k] || {}; const v = clean(x.date, 10), ln = lineOk(x.line, label); if (!v) return null; if (!ln) { rejected.push({ what: label + ' ' + v, why: 'cites no note line' }); return null; } if (!datesIn(L.get(ln), ctx.asOf).includes(v)) { rejected.push({ what: label + ' ' + v, why: 'line ' + ln + ' does not give that date' }); return null; } return { date: v, line: ln }; };
  d.target = dateField('target_date', 'Target date'); d.signed = dateField('signed_date', 'Signing date');

  (Array.isArray(sub.approvals) ? sub.approvals : []).slice(0, 10).forEach(a => {
    const name = clean(a && a.name, 90), bd = Math.round(num(a && a.business_days)), ln = lineOk(a && a.line, 'Approval ' + name); if (ln === false) return;
    if (!name || !ln) { rejected.push({ what: 'Approval ' + (name || '(no name)'), why: 'needs a name and a note line' }); return; }
    if (!(bd > 0 && bd < 120) || !new RegExp('\\b' + bd + '\\b').test(L.get(ln))) { rejected.push({ what: 'Approval ' + name + ' (' + (a && a.business_days) + ' business days)', why: 'line ' + ln + ' does not give that many days' }); return; }
    d.approvals.push({ name, owner: clean(a.owner, 60) || 'Client', business_days: bd, line: ln });
  });
  ['questions', 'assumptions'].forEach(k => (Array.isArray(sub[k]) ? sub[k] : []).slice(0, 12).forEach(q => { const text = clean(q && (q.question || q.text || q), 320); const ln = lineOk(q && q.line, k.slice(0, -1)); if (!text || ln === false) return; d[k].push(k === 'questions' ? { question: text, line: ln || null } : { text, line: ln || null }); }));
  d.labels = [];
  (Array.isArray(sub.labels) ? sub.labels : []).slice(0, 60).forEach(x => {
    const c = col(x && x.column, 'Label'), value = clean(x && x.value, 80), label = clean(x && x.label, 40), ln = lineOk(x && x.line, 'Label ' + value); if (!c || ln === false) return;
    if (!ctx.values[c].some(v => v.value === value)) { rejected.push({ what: 'Label for "' + value + '"', why: 'not a value of ' + c + ' in the count export' }); return; }
    if (!ln || !label || !L.get(ln).toLowerCase().includes(label.toLowerCase())) { rejected.push({ what: 'Label "' + label + '" for ' + value, why: ln ? 'line ' + ln + ' does not say "' + label + '"' : 'cites no note line' }); return; }
    d.labels.push({ column: c, value, label, line: ln });
  });
  const ex = sub.expected_customers || {}, exv = Math.round(num(ex.value)), exl = lineOk(ex.line, 'Customer count');
  if (exv > 0 && exl) { const said = (L.get(exl).replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?\s*(?:k|m|million|thousand)?/gi) || []).map(t => { const n = parseFloat(t); return /m/i.test(t.replace(/^[\d.\s]+/, '')) ? n * 1e6 : /k|thousand/i.test(t) ? n * 1e3 : n; }); if (said.includes(exv)) d.expected = { value: exv, line: exl }; else rejected.push({ what: 'Customer count ' + exv, why: 'line ' + exl + ' does not give that number' }); }
  else if (exv > 0) rejected.push({ what: 'Customer count ' + exv, why: 'cites no note line' });
  d.summary = clean(sub.summary, 400);
  return { design: d, rejected, warnings };
}

// ---------- workflow steps, schedule and the call ----------
const STEPS = [
  { id: 'source', label: 'Source table set up', what: 'Read the CRM table, map the ID, status, segment and attribute columns' },
  { id: 'amc', label: 'AMC connection', what: 'Access to the client\'s AMC instance and advertiser account' },
  { id: 'upload', label: 'Hashed IDs uploaded to AMC', what: 'First-party upload, after every approval the notes require' },
  { id: 'measure', label: 'Measurement runs', what: 'Status x segment x attribute matrix, submitted to AMC' },
  { id: 'writeback', label: 'Results written back', what: 'Write access to the destination schema in the warehouse' },
  { id: 'dashboard', label: 'First dashboard', what: 'Dashboard built in the client\'s BI tool' },
];
const WORK = { upload: 1, measure: 2, writeback: 1, dashboard: 2 }; // business days, an estimate for a delivery team that has done this before
const NEED = { source: s => s.category === 'warehouse' && !/write/.test(s.purpose), writeback: s => s.category === 'warehouse' && /write/.test(s.purpose), amc: s => s.category === 'amc', ads: s => s.category === 'ads' && /advertiser|amazon/i.test(s.purpose + ' ' + s.system), bi: s => s.category === 'bi' };

function build(ctx, sub, source) {
  const v = validate(ctx, sub), d = v.design, rejected = v.rejected, warnings = v.warnings;
  const ids = d.id ? idCheck(ctx, d.id) : null;
  const usable = ids && ids.rows ? ids.usable : 1;
  const ev = d.dims.length ? evaluate(ctx, { dims: d.dims, rollups: d.rollups, match: d.match.value, usable }) : null;
  const briefedDims = [d.status, d.segment].filter(Boolean).concat(ctx.dims.filter(x => x !== d.status && x !== d.segment));
  const briefed = evaluate(ctx, { dims: briefedDims, rollups: [], match: d.match.value, usable });

  // systems each step needs
  const pickSys = f => ctx.systems.filter(f);
  const need = { source: pickSys(NEED.source).slice(0, 1), writeback: pickSys(NEED.writeback).slice(0, 1), amc: pickSys(NEED.amc).slice(0, 1).concat(pickSys(NEED.ads).slice(0, 1)), dashboard: pickSys(NEED.bi).slice(0, 1) };
  const usedSys = new Set([].concat(...Object.values(need)).map(s => s.i));
  const tasks = [], T = (id, name, owner, days, after, kind, line) => { tasks.push({ id, name, owner, days, after, kind, line: line || null }); return id; };
  const steps = STEPS.map(s => ({ id: s.id, label: s.label, what: s.what, status: 'ready', issues: [], owner: '' }));
  const step = id => steps.find(s => s.id === id);
  const gate = { source: [], amc: [], writeback: [], dashboard: [] };
  for (const k of Object.keys(need)) {
    const st = step(k), wanted = { source: 'a warehouse system with purpose source', writeback: 'a warehouse system with purpose writeback', amc: 'an AMC instance (category amc) and an ads advertiser account', dashboard: 'a BI tool (category bi)' }[k];
    if (!need[k].length || (k === 'amc' && need[k].length < 2)) { st.status = 'blocked'; st.issues.push({ text: 'The systems list has no ' + wanted + '.', fix: 'Ask the client who owns it and add it to the systems list.' }); continue; }
    for (const s of need[k]) {
      st.owner = st.owner || s.owner;
      if (s.access === 'granted') continue;
      const days = s.lead > 0 ? s.lead : DEFAULT_LEAD;
      st.status = s.access === 'requested' || s.lead > 0 ? 'waiting' : 'blocked';
      st.issues.push({ text: s.system + (s.purpose ? ' (' + s.purpose + ')' : '') + ': access ' + s.access + '.' + (s.note ? ' ' + s.note + '.' : ''), fix: s.owner + (s.lead > 0 ? ' estimates ' + s.lead + ' business days.' : ', no lead time given, so the plan assumes ' + DEFAULT_LEAD + ' business days.') });
      gate[k].push(T('access-' + s.i, 'Grant ' + s.system + ' ' + (s.purpose || 'access'), s.owner, days, [], 'access'));
    }
  }
  if (!d.id) { step('source').status = 'blocked'; step('source').issues.push({ text: 'No column in the row sample looks like hashed emails or IDs.', fix: 'Ask for the hashed email column, SHA-256 of the trimmed, lowercased email.' }); }
  else {
    if (ids.md5) step('source').issues.push({ text: ids.md5 + ' of ' + ids.rows + ' sample IDs are 32-character MD5 values, which AMC cannot match.', fix: 'Rehash those customers with SHA-256 from the raw email, or leave them out of the upload.' });
    if (ids.upper) step('source').issues.push({ text: ids.upper + ' of ' + ids.rows + ' sample IDs are uppercase hex.', fix: 'Lowercase them in the upload query. No new hashing needed.' });
    if (ids.blank) step('source').issues.push({ text: ids.blank + ' of ' + ids.rows + ' sample rows have no ID.', fix: 'They cannot be matched. Nothing to fix unless the emails exist elsewhere.' });
    if (ids.duplicates) step('source').issues.push({ text: ids.duplicates + ' ID' + (ids.duplicates > 1 ? 's appear' : ' appears') + ' more than once in the sample.', fix: 'Deduplicate on the hashed ID before the upload.' });
    if (ids.other) step('source').issues.push({ text: ids.other + ' sample values are not hex hashes.', fix: 'Check how that column is built.' });
    if (step('source').status === 'ready' && step('source').issues.length) step('source').status = 'fix before upload';
  }
  if (!d.status || !d.segment) { step('measure').status = 'blocked'; step('measure').issues.push({ text: 'The design needs a ' + (!d.status ? 'status' : 'segment') + ' column from the count export.', fix: 'Ask which column holds it.' }); }
  const approvals = d.approvals.map((a, i) => T('approval-' + i, a.name, a.owner, a.business_days, [], 'approval', a.line));
  if (approvals.length) { step('upload').status = 'waiting'; step('upload').owner = d.approvals[0].owner; d.approvals.forEach(a => step('upload').issues.push({ text: a.name + ': ' + a.business_days + ' business days (line ' + a.line + ').', fix: 'Start it as early as possible. It is on the path to the dashboard.' })); }
  if (ev && ev.excluded) step('measure').issues.push({ text: fmt(ev.excluded) + ' customers have no value in ' + Object.keys(ev.excluded_by).join(' or ') + ' and are left out of the matrix.', fix: 'Fine for a first run. Ask whether they should get a value.' });
  if (d.expected) { const off = ctx.total / d.expected.value - 1; if (Math.abs(off) > 0.1) step('source').issues.push({ text: 'The count export adds up to ' + fmt(ctx.total) + ' customers, but line ' + d.expected.line + ' says about ' + fmt(d.expected.value) + '.', fix: 'Check that the export covers the whole table.' }); }
  if (ev && ev.coverage < TARGET_COVERAGE) { step('measure').status = step('measure').status === 'blocked' ? 'blocked' : 'at risk'; step('measure').issues.unshift({ text: 'Only ' + pctDown(ev.coverage) + '% of customers in the matrix sit in cells above the floor of ' + ctx.floor + ' matched users.', fix: 'Roll up or drop an attribute, then check again.' }); }
  if (ev && ev.coverage >= TARGET_COVERAGE && ev.small.length) step('measure').issues.push({ text: ev.small.length + ' of ' + ev.cells + ' cells fall under the floor of ' + ctx.floor + ' matched users and will come back empty.', fix: 'Report them at a coarser level or leave them out.' });

  const up = T('upload', 'Map columns and upload hashed IDs to AMC', 'Delivery team', WORK.upload, gate.source.concat(gate.amc, approvals), 'work');
  const ms = T('measure', 'First measurement run and checks', 'Delivery team', WORK.measure, [up], 'work');
  const wb = T('writeback', 'Write results to the warehouse', 'Delivery team', WORK.writeback, [ms].concat(gate.writeback), 'work');
  T('dashboard', 'Build the first dashboard', 'Delivery team', WORK.dashboard, [wb].concat(gate.dashboard), 'work');
  const byId = new Map(tasks.map(t => [t.id, t]));
  const done = t => { if (t.finish) return t.finish; let start = ctx.asOf, by = null; t.after.forEach(a => { const f = done(byId.get(a)); if (f > start) { start = f; by = a; } }); t.start = start; t.by = by; t.finish = addBD(start, t.days); return t.finish; };
  tasks.forEach(done);
  const last = byId.get('dashboard'); const critical = []; for (let t = last; t; t = t.by ? byId.get(t.by) : null) critical.unshift(t.id);
  tasks.forEach(t => (t.critical = critical.includes(t.id)));
  const finish = last.finish, target = d.target ? d.target.date : null, late = target ? bdBetween(target, finish) : null;
  const longest = critical.map(id => byId.get(id)).filter(t => t.kind !== 'work').sort((a, b) => b.days - a.days)[0];
  const thirty = d.signed ? iso(new Date(day(d.signed.date).getTime() + 30 * 864e5)) : null;
  const schedule = { as_of: ctx.asOf, tasks: tasks.map(t => ({ id: t.id, name: t.name, owner: t.owner, days: t.days, start: t.start, finish: t.finish, critical: t.critical, kind: t.kind, line: t.line })), finish, target, late, critical, thirty_day: thirty, signed: d.signed ? d.signed.date : null,
    driver: longest ? { name: longest.name, days: longest.days, owner: longest.owner } : null };

  // the call
  const blocked = steps.filter(s => s.status === 'blocked');
  let call = 'ON TRACK', why;
  if (blocked.length) { call = 'BLOCKED'; why = blocked.map(s => s.label).join(', ') + ' cannot start: ' + blocked[0].issues[0].text; }
  else if ((late != null && late > 0) || (ev && ev.coverage < TARGET_COVERAGE)) {
    call = 'AT RISK'; const p = [];
    if (late > 0) p.push('the first dashboard lands ' + pretty(finish) + ', ' + late + ' business day' + (late > 1 ? 's' : '') + ' after the ' + pretty(target) + ' target' + (schedule.driver ? ', and ' + lc(schedule.driver.name) + ' (' + schedule.driver.days + ' business days) sets the date' : ''));
    if (ev && ev.coverage < TARGET_COVERAGE) p.push('only ' + pctDown(ev.coverage) + '% of customers land in cells that come back');
    why = p.join('; ') + '.'; why = why[0].toUpperCase() + why.slice(1);
  } else why = target ? 'The first dashboard lands ' + pretty(finish) + ', ' + (-late) + ' business day' + (-late === 1 ? '' : 's') + ' before the ' + pretty(target) + ' target.' : 'The first dashboard lands ' + pretty(finish) + '. The notes give no target date.';

  // questions: the agent's, then what the checks raise, then unused note lines
  const questions = d.questions.slice();
  if (late > 0 && schedule.driver) questions.push({ question: 'Can ' + schedule.driver.owner + ' finish "' + schedule.driver.name + '" in ' + Math.max(1, schedule.driver.days - late) + ' business days instead of ' + schedule.driver.days + '? That puts the first dashboard on ' + pretty(target) + '.', from: 'schedule' });
  const lab = (i, v) => { const x = d.labels.find(l => l.column === d.dims[i] && l.value === v); return x ? v + ' ' + x.label : v; };
  if (ev && ev.small.length) { const show = ev.small.slice(0, 3).map(c => c.key.map((v, i) => lab(i, v)).join(' / ')); questions.push({ question: ev.small.length + ' cell' + (ev.small.length > 1 ? 's' : '') + ' will come back empty (' + show.join('; ') + (ev.small.length > 3 ? '; and more' : '') + '). Is it fine to report ' + (ev.small.length > 1 ? 'them' : 'it') + ' at a coarser level?', from: 'matrix' }); }
  if (d.match.assumed) questions.push({ question: 'What match rate did your last AMC or clean-room upload get? The plan assumes ' + DEFAULT_MATCH + '% until we know.', from: 'assumption' });
  if (!d.target) questions.push({ question: 'When do you need the first dashboard?', from: 'assumption' });
  const cited = new Set([].concat(d.labels.map(x => x.line), [d.expected && d.expected.line], d.attributes.map(a => a.line), d.keep.map(k => k.line), d.rollups.map(r => r.line), [d.match.line, d.target && d.target.line, d.signed && d.signed.line], d.approvals.map(a => a.line), d.questions.map(q => q.line), d.assumptions.map(a => a.line)).filter(Boolean));
  const unused = ctx.lines.filter(l => !cited.has(l.line)).map(l => l.line);
  if (source !== 'check') unused.forEach(n => questions.push({ question: 'Note line ' + n + ' did not become part of the plan: "' + clean(ctx.lines[n - 1].text, 140) + '" Is anything needed for it?', line: n, from: 'unused' }));

  const unusedSys = ctx.systems.filter(s => !usedSys.has(s.i)).map(s => s.system + (s.purpose ? ' (' + s.purpose + ')' : ''));
  const r = { source, call, why, as_of: ctx.asOf, floor: ctx.floor, steps, schedule, ids, design: { id: d.id, dims: d.dims, labels: d.labels, expected: d.expected || null, attributes: d.attributes, rollups: d.rollups, keep_separate: d.keep, match: d.match, usable }, matrix: ev && strip(ev), briefed: strip(briefed),
    questions, assumptions: d.assumptions, rejected, warnings, systems_not_needed: unusedSys, unused_lines: unused, agent_summary: '', total_customers: ctx.total };
  if (d.summary) { const ok = numbersBacked(d.summary, r, ctx); if (ok) r.agent_summary = d.summary; else warnings.push('The agent\'s summary quoted a number the checks do not show, so it was left out.'); }
  r.counts = { cells: ev ? ev.cells : 0, surviving: ev ? ev.surviving : 0, coverage: ev ? pctDown(ev.coverage) : 0, late: late, questions: questions.length, blockers: steps.filter(s => s.status !== 'ready').length };
  r.summary = summarize(r);
  if (ctx.isSample && source === 'sample') r.note = 'No model key is set, so this is a stored reading of the sample notes. Paste your own files to get keyword rules, or connect a model.';
  if (source === 'rules') r.note = 'No model key is set, so the notes were read with keyword rules: every grouping column goes into the matrix as is, and nothing is rolled up.';
  return r;
}
const lc = s => s && /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
const strip = e => ({ dims: e.dims, levels: e.levels, cells: e.cells, surviving: e.surviving, coverage: e.coverage, excluded: e.excluded, excluded_by: e.excluded_by, in_matrix: e.in_matrix, matched_share: e.matched_share, median_matched: e.median_matched,
  small: e.small.slice(0, 40).map(c => ({ key: c.key, customers: c.customers, matched: Math.round(c.matched) })), grid: e.dims.length === 3 && e.cells <= 400 ? e.list.map(c => ({ key: c.key, matched: Math.round(c.matched), ok: c.ok })) : null });

function numbersBacked(text, r, ctx) {
  const pool = JSON.stringify({ a: r.matrix, b: r.briefed, c: r.schedule, d: r.ids, e: r.steps, f: pctDown(r.matrix ? r.matrix.coverage : 0), g: pctDown(r.briefed.coverage), j: pct(r.matrix ? r.matrix.coverage : 0), h: ctx.total, i: ctx.floor }) + ' ' + ctx.lines.map(l => l.text).join(' ') + ' ' + r.design.dims.length + ' ' + [r.schedule.finish, r.schedule.target].map(pretty).join(' ');
  const have = new Set((pool.match(/\d+(?:\.\d+)?/g) || []).map(x => String(+x)));
  return (String(text).replace(/,(?=\d{3})/g, '').match(/\d+(?:\.\d+)?/g) || []).every(x => have.has(String(+x)));
}
function summarize(r) {
  const m = r.matrix, b = r.briefed;
  const a = m ? m.surviving + ' of ' + m.cells + ' cells come back above the floor, covering ' + pctDown(m.coverage) + '% of customers' : 'No matrix yet';
  const vs = m && b && b.cells !== m.cells ? ' (as briefed, ' + (b.surviving == null ? 'too many' : b.surviving + ' of ' + b.cells) + ' cells and ' + pctDown(b.coverage) + '%)' : '';
  return r.why + ' ' + a + vs + '.';
}

const base = ctx => ctx.isSample ? build(ctx, S.READING, 'sample') : build(ctx, rules(ctx), 'rules');

function scheduleCSV(r) {
  const q = s => /[",\n]/.test(String(s)) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s);
  return ['task,owner,business_days,start,finish,critical_path,note_line'].concat(r.schedule.tasks.map(t => [t.name, t.owner, t.days, t.start, t.finish, t.critical ? 'yes' : '', t.line || ''].map(q).join(','))).join('\n') + '\n';
}

module.exports = { pctDown, prepare, base, build, validate, evaluate, idCheck, rules, datesIn, addBD, bdBetween, pretty, scheduleCSV, splitCSV, STEPS, DEFAULT_MATCH, TARGET_COVERAGE };
