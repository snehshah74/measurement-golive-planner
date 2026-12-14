'use strict';
// A made-up client, Brightwell Pet Co., three days after signing. No real company, person, customer or email.
// The ID values are random hex strings, not hashes of anyone's email.

const AS_OF = '2026-12-14';
const FLOOR = 100;

const SYSTEMS = `system,category,purpose,access,grants,owner,lead_business_days,note
Snowflake,warehouse,source,granted,read: CRM.CUSTOMERS,Dana Ortiz (data engineering),,
Snowflake,warehouse,writeback,requested,write: ANALYTICS.MEASUREMENT_OUT,Dana Ortiz (data engineering),5,IT ticket opened Dec 12
Amazon Ads,ads,advertiser,granted,advertiser: Brightwell US,Priya Nair (ecommerce),,
Amazon Marketing Cloud,amc,instance,none,,Priya Nair (ecommerce),3,Instance belongs to the agency
Superset,bi,dashboard,granted,dashboard: create,Marco Bell (analytics),,
Google Ads,ads,search,granted,read: reports,Priya Nair (ecommerce),,
`;

const NOTES = `Contract signed Dec 11. First workflow: audience measurement on Amazon, to see which CRM segments drive new-to-brand sales.
The CRM table is CRM.CUSTOMERS in Snowflake, about 180,000 customers. Dana's team owns it.
Break results out by customer status, segment and region, plus loyalty tier if it fits.
Keep all eight segments separate. That is how the brand team plans media.
Region can be coarse. Four US regions would be fine for the CMO.
The agency's last AMC upload matched about 40% of emails.
The AMC instance belongs to the agency, Northpoint Media. Priya will ask them to add us.
Legal must sign off before any customer data goes to Amazon. Their reviews take 10 business days.
The CMO wants the first dashboard at the QBR on Jan 6.
Results should land in ANALYTICS.MEASUREMENT_OUT so Marco's team can join them to finance data.
Old loyalty-app signups were hashed with MD5 before 2023. Not sure they were ever rehashed.
Segment codes: S1 New puppy, S2 Multi-pet, S3 Premium diet, S4 Value bulk, S5 Cat-first, S6 Senior pet, S7 Subscription, S8 Gifting.
Maybe look at Google Ads later, not for the first workflow.
`;

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const STATUS = [['New', 0.16], ['Active', 0.50], ['Lapsed', 0.34]];
const SEGMENT = [['S1', 0.21], ['S2', 0.17], ['S3', 0.14], ['S4', 0.13], ['S5', 0.11], ['S6', 0.10], ['S7', 0.08], ['S8', 0.04], ['', 0.02]];
const DIVISION = [['New England', 0.045], ['Middle Atlantic', 0.12], ['East North Central', 0.14], ['West North Central', 0.065], ['South Atlantic', 0.205], ['East South Central', 0.06], ['West South Central', 0.125], ['Mountain', 0.075], ['Pacific', 0.165]];
const TIER = [['None', 0.55], ['Bronze', 0.25], ['Silver', 0.14], ['Gold', 0.06]];

// What the client's data engineer exports: customer counts for every combination of the table's grouping columns.
function buildCounts() {
  const r = rng(11), total = 180000, sSum = SEGMENT.reduce((a, s) => a + s[1], 0);
  const lines = ['status,segment_code,census_division,loyalty_tier,customers'];
  for (const [st, a] of STATUS) for (const [sg, b] of SEGMENT) for (const [dv, c] of DIVISION) for (const [ti, d] of TIER) {
    const n = Math.round(total * a * (b / sSum) * c * d * (0.85 + 0.3 * r()));
    if (n > 0) lines.push([st, sg, '"' + dv + '"', ti, n].join(','));
  }
  return lines.join('\n') + '\n';
}

// A 60-row sample of CRM.CUSTOMERS. Most IDs are lowercase SHA-256 hex; some are uppercase, some are 32-character
// MD5 values from the old loyalty app, three are blank and one ID appears twice.
function buildSample() {
  const r = rng(7), hex = n => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(r() * 16)]).join('');
  const pick = arr => { let x = r(), t = arr.reduce((a, v) => a + v[1], 0) * x; for (const v of arr) { t -= v[1]; if (t <= 0) return v[0]; } return arr[0][0]; };
  const lines = ['customer_key,email_sha256,status,segment_code,census_division,loyalty_tier,first_order_date,orders_12m'];
  let dup = '';
  for (let i = 0; i < 60; i++) {
    let id = hex(64);
    if ([4, 13, 22, 31, 40, 52].includes(i)) id = id.toUpperCase();
    if ([9, 27, 45, 58].includes(i)) id = hex(32);
    if ([17, 36, 49].includes(i)) id = '';
    if (i === 20) dup = id; if (i === 38) id = dup;
    const y = 2019 + Math.floor(r() * 7), m = 1 + Math.floor(r() * 12), d = 1 + Math.floor(r() * 28);
    lines.push(['BW-' + String(100231 + i * 2917).padStart(7, '0'), id, pick(STATUS), pick(SEGMENT), '"' + pick(DIVISION) + '"', pick(TIER), y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), Math.floor(r() * 9)].join(','));
  }
  return lines.join('\n') + '\n';
}

const COUNTS = buildCounts();
const SAMPLE_ROWS = buildSample();

// A stored agent reading of the sample notes, used when no model key is set so the demo still shows the full result.
const REGIONS = { Northeast: ['New England', 'Middle Atlantic'], Midwest: ['East North Central', 'West North Central'], South: ['South Atlantic', 'East South Central', 'West South Central'], West: ['Mountain', 'Pacific'] };
const READING = {
  id_column: 'email_sha256', status_column: 'status', segment_column: 'segment_code',
  attributes: [{ column: 'census_division', line: 3 }],
  rollups: Object.entries(REGIONS).map(([group, values]) => ({ column: 'census_division', group, values, line: 5 })),
  keep_separate: [{ column: 'segment_code', line: 4 }],
  match_rate: { value: 40, line: 6 },
  expected_customers: { value: 180000, line: 2 },
  labels: [['S1', 'New puppy'], ['S2', 'Multi-pet'], ['S3', 'Premium diet'], ['S4', 'Value bulk'], ['S5', 'Cat-first'], ['S6', 'Senior pet'], ['S7', 'Subscription'], ['S8', 'Gifting']].map(([value, label]) => ({ column: 'segment_code', value, label, line: 12 })),
  target_date: { date: '2027-01-06', line: 9 },
  signed_date: { date: '2026-12-11', line: 1 },
  approvals: [{ name: 'Legal sign-off on sending customer data to Amazon', owner: 'Brightwell legal', business_days: 10, line: 8 }],
  questions: [
    { question: 'Can Northpoint Media add us to the AMC instance this week, and does that instance cover the Brightwell US advertiser account?', line: 7 },
    { question: 'Were the MD5 loyalty-app emails from before 2023 ever rehashed? If not, can Dana\'s team rehash them with SHA-256 from the raw emails before the upload?', line: 11 },
    { question: 'Google Ads stays out of the first workflow. Should we plan it as the second one?', line: 13 },
  ],
  assumptions: [
    { text: 'Loyalty tier is left out of the first matrix. Line 3 asks for it only if it fits, and adding it splits the matrix into cells too small to come back.', line: 3 },
    { text: 'Results land in ANALYTICS.MEASUREMENT_OUT, the schema the systems list shows write access requested for.', line: 10 },
    { text: 'Census divisions are rolled up into the four census regions, which line 5 says is fine for the CMO.', line: 5 },
  ],
  summary: 'Roll region up to four census regions, leave loyalty tier out, and start the legal review today, since it sets the go-live date.',
};

module.exports = { AS_OF, FLOOR, SYSTEMS, NOTES, COUNTS, SAMPLE_ROWS, READING, REGIONS };
