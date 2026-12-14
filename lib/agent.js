'use strict';
// The agent reads the client's kickoff notes and its data, and drafts the measurement design and the parts of the plan
// that need reading: which columns are the ID, status, segment and attributes, what can be rolled up and what must stay
// separate, the match rate, the dates and the approvals the notes mention. It calls check_design (code runs the matrix
// forecast, the step checks and the schedule), revises until the matrix comes back, then submits. The server rebuilds
// the plan from the submission through validate(), so an invented column, value, rate, date or approval never reaches it.
const { makeClient } = require('./llm'); const D = require('./domain');

const LINE = { type: 'integer', description: 'The note line this comes from' };
const DESIGN = {
  id_column: { type: 'string', description: 'Row sample column with the hashed emails or IDs' },
  status_column: { type: 'string', description: 'Count export column with customer status (new, active, lapsed)' },
  segment_column: { type: 'string', description: 'Count export column with the client\'s segments' },
  attributes: { type: 'array', items: { type: 'object', properties: { column: { type: 'string' }, line: LINE }, required: ['column'] }, description: 'Other count export columns to break results out by' },
  rollups: { type: 'array', items: { type: 'object', properties: { column: { type: 'string' }, group: { type: 'string', description: 'Name of the merged value' }, values: { type: 'array', items: { type: 'string' }, description: 'Values copied exactly from profile_column' }, line: LINE }, required: ['column', 'group', 'values', 'line'] } },
  keep_separate: { type: 'array', items: { type: 'object', properties: { column: { type: 'string' }, line: LINE }, required: ['column', 'line'] }, description: 'Columns the notes say must not be merged' },
  match_rate: { type: 'object', properties: { value: { type: 'number', description: 'Percent, as the note writes it' }, line: LINE } },
  expected_customers: { type: 'object', properties: { value: { type: 'number' }, line: LINE }, description: 'Table size if a note gives one' },
  labels: { type: 'array', items: { type: 'object', properties: { column: { type: 'string' }, value: { type: 'string' }, label: { type: 'string', description: 'Copied exactly from the note line' }, line: LINE }, required: ['column', 'value', 'label', 'line'] }, description: 'Names the notes give for coded values' },
  target_date: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' }, line: LINE }, description: 'When the client needs the first dashboard or go-live' },
  signed_date: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' }, line: LINE } },
  approvals: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, owner: { type: 'string' }, business_days: { type: 'integer' }, line: LINE }, required: ['name', 'business_days', 'line'] }, description: 'Reviews or sign-offs the notes say must happen before customer data leaves the client, with their lead time' },
};

const TOOLS = [
  { name: 'get_inputs', description: 'The client\'s systems list, the workflow steps and what each needs, the count export\'s grouping columns with their number of values, the row sample\'s columns, the privacy floor and the date of the check.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_notes', description: 'The kickoff notes, one numbered line each. Everything you submit that comes from the notes must cite its line.', input_schema: { type: 'object', properties: {} } },
  { name: 'profile_column', description: 'One column: every value with its customer count from the count export, or for an ID column the format check on the row sample.', input_schema: { type: 'object', properties: { column: { type: 'string' } }, required: ['column'] } },
  { name: 'check_design', description: 'Runs every check with your draft: how many matrix cells come back above the floor and the share of customers they cover, the smallest cells, the same forecast for the design as briefed (every column, nothing rolled up), each workflow step, the schedule to the first dashboard against the target, what was rejected and why, and note lines nothing uses yet.', input_schema: { type: 'object', properties: DESIGN } },
  { name: 'submit_plan', description: 'Submit once, at the end. Same fields as check_design plus "questions" for the client, "assumptions" you made, and a one-sentence "summary".', input_schema: { type: 'object', properties: Object.assign({}, DESIGN, {
    questions: { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, line: LINE }, required: ['question'] } },
    assumptions: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, line: LINE }, required: ['text'] } },
    summary: { type: 'string' } }) } },
];

const SYSTEM = `You help a forward-deployed engineer plan a new client's first workflow on an agentic platform for marketing teams: audience measurement in Amazon Marketing Cloud (AMC). The client sent its systems list, a row sample and a count export of its CRM table, and kickoff notes.

AMC only returns a result row when enough distinct matched users are in it. Too fine a breakdown comes back mostly empty. Your job is a design that answers the client's question and still comes back.

Your job:
- id_column, status_column, segment_column, attributes: the columns the notes ask to break results out by. Use profile_column to see the values.
- keep_separate: any column the notes say must not be merged.
- rollups: where the notes allow a coarser breakdown, group values (for example divisions into regions). Use values exactly as profile_column lists them. Never roll up a column the notes say to keep separate.
- Drop an attribute the notes call optional ("if it fits") when it splits the matrix too far, and say so in assumptions.
- match_rate, expected_customers, labels, target_date, signed_date, approvals: only what a note line states, with that line.
- questions: anything ambiguous, missing or for the client to decide, in one plain sentence each.

Rules:
- Call check_design with the design as briefed first, then revise. Aim for most cells above the floor and at least 90% of customers covered, without breaking a note's constraint.
- Never add a column, value, number, date or note line the tools did not show you. If a note could mean two things, take the more cautious reading and ask.
- The code decides the forecast, the step status and the schedule. Never state or change those yourself.
- Look at the unused note lines before you submit. Finish by calling submit_plan once.
- Plain language, no exclamation marks.`;

function runTool(name, input, ctx) {
  input = input || {};
  if (name === 'get_inputs') return { as_of: ctx.asOf, floor: ctx.floor, customers_in_export: ctx.total,
    systems: ctx.systems.map(s => ({ system: s.system, category: s.category, purpose: s.purpose, access: s.access, grants: s.grants, owner: s.owner, lead_business_days: s.lead })),
    steps: D.STEPS.map(s => ({ id: s.id, label: s.label, needs: s.what })),
    count_columns: ctx.dims.map(d => ({ column: d, values: ctx.values[d].length })), sample_columns: ctx.sample.head, sample_rows: ctx.sample.rows.length };
  if (name === 'get_notes') return { lines: ctx.lines };
  if (name === 'profile_column') {
    const c = String(input.column || '').toLowerCase().trim();
    if (ctx.dims.includes(c)) return { column: c, values: ctx.values[c].slice(0, 80).map(v => ({ value: v.value, customers: v.n })), more: Math.max(0, ctx.values[c].length - 80) };
    if (ctx.sample.head.includes(c)) { const k = D.idCheck(ctx, c); return { column: c, in: 'row sample only', id_check: k, examples: ctx.sample.rows.slice(0, 3).map(r => String(r[c]).slice(0, 20)) }; }
    return { error: 'No column with that name. Use a column from get_inputs.' };
  }
  if (name === 'check_design') {
    const o = D.build(ctx, input, 'check'), m = o.matrix, b = o.briefed;
    return { call: o.call, why: o.why,
      design: m ? { dims: m.dims, cells: m.cells, cells_above_floor: m.surviving, customers_covered_pct: D.pctDown(m.coverage), smallest_cells: m.small.slice(0, 8) } : null,
      as_briefed: { dims: b.dims, cells: b.cells, cells_above_floor: b.surviving, customers_covered_pct: D.pctDown(b.coverage) },
      match_rate: o.design.match, usable_id_share: Math.round(o.design.usable * 100),
      steps: o.steps.map(s => ({ id: s.id, status: s.status, issues: s.issues.map(i => i.text) })),
      schedule: { first_dashboard: o.schedule.finish, target: o.schedule.target, business_days_late: o.schedule.late, set_by: o.schedule.driver },
      rejected: o.rejected, unused_note_lines: o.unused_lines };
  }
  return { error: 'Unknown tool.' };
}
const describe = (n, i, o) => o && o.error ? n + ': ' + o.error
  : n === 'get_inputs' ? 'Read the inputs: ' + o.systems.length + ' systems, ' + o.count_columns.length + ' grouping columns, ' + o.customers_in_export.toLocaleString('en-US') + ' customers'
  : n === 'get_notes' ? 'Read ' + o.lines.length + ' note lines'
  : n === 'profile_column' ? 'Profiled ' + o.column + (o.values ? ': ' + o.values.length + ' values' : ': ' + Math.round(o.id_check.usable * 100) + '% usable IDs')
  : n === 'check_design' ? 'Checked a design' + (o.design ? ' (' + o.design.dims.join(' x ') + '): ' + o.design.cells_above_floor + ' of ' + o.design.cells + ' cells come back, ' + o.design.customers_covered_pct + '% of customers' : '') + (o.rejected.length ? ', ' + o.rejected.length + ' rejected' : '') : n;

async function runAgent(o) {
  const ctx = o.ctx, client = o.client || makeClient(o.llm, { fetchImpl: o.fetchImpl, sleep: o.sleep }), maxTurns = o.maxTurns || 12;
  client.start(SYSTEM, TOOLS, 'New client: ' + ctx.systems.length + ' systems, ' + ctx.dims.length + ' grouping columns over ' + ctx.total.toLocaleString('en-US') + ' customers, ' + ctx.lines.length + ' note lines.\n\nRead the inputs and notes, profile what you need, check the design as briefed, revise it, then submit the plan.');
  const trace = [], usage = { input: 0, output: 0 }; let sub = null;
  for (let t = 0; t < maxTurns && !sub; t++) {
    if (t === maxTurns - 2) client.nudge('You are almost out of turns. Call submit_plan now with your best design.');
    const x = await client.step(); usage.input += x.usage.input; usage.output += x.usage.output;
    if (!x.calls.length) { client.nudge('Call a tool. When you are done, call submit_plan.'); continue; }
    const results = [];
    for (const c of x.calls) {
      if (c.name === 'submit_plan') { sub = c.input || {}; trace.push({ tool: 'submit_plan', note: 'Plan submitted' }); results.push({ id: c.id, content: 'Received.' }); continue; }
      const out = runTool(c.name, c.input || {}, ctx); trace.push({ tool: c.name, note: describe(c.name, c.input || {}, out) }); results.push({ id: c.id, content: JSON.stringify(out).slice(0, 14000) });
    }
    client.addResults(results);
  }
  if (!sub) { const b = D.base(ctx); b.note = 'The agent did not finish, so this is the result without it.'; return { result: b, trace, usage }; }
  return { result: D.build(ctx, sub, 'agent'), trace, usage, model: client.label };
}

module.exports = { TOOLS, SYSTEM, runTool, runAgent };
