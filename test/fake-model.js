'use strict';
// Scripted stand-in for an OpenAI-compatible chat API, for tests. Not a real model.
// It reads the inputs and notes, profiles a column, checks the design as briefed, then checks and submits a design with
// an invented column, an invented value, a rollup on a column the notes keep separate and a match rate no note gives.
// The server must drop all four.
const S = require('../lib/sample');
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const briefed = { id_column: 'email_sha256', status_column: 'status', segment_column: 'segment_code', attributes: [{ column: 'census_division', line: 3 }, { column: 'loyalty_tier', line: 3 }], match_rate: { value: 40, line: 6 } };
const plan = Object.assign({}, S.READING, {
  attributes: S.READING.attributes.concat([{ column: 'household_income', line: 3 }]),
  rollups: S.READING.rollups.concat([{ column: 'census_division', group: 'Alaska', values: ['Alaska'], line: 5 }, { column: 'segment_code', group: 'Small segments', values: ['S7', 'S8'], line: 4 }]),
  match_rate: { value: 55, line: 6 },
});
const steps = [[call('a1', 'get_inputs', {}), call('a2', 'get_notes', {})], [call('a3', 'profile_column', { column: 'census_division' })], [call('a4', 'check_design', briefed)], [call('a5', 'check_design', plan)], [call('a6', 'submit_plan', plan)]];
function fetchImpl() {
  return async (url, o) => {
    const m = JSON.parse(o.body), nt = m.messages.filter(x => x.role === 'assistant').length;
    return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: steps[Math.min(nt, steps.length - 1)] } }], usage: { prompt_tokens: 50, completion_tokens: 20 } }) };
  };
}
module.exports = { fetchImpl, plan, briefed };
