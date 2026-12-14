# First workflow go-live plan

A forward-deployed planning agent for an agentic platform that marketing teams use, built around one workflow: audience measurement in Amazon Marketing Cloud (AMC). It covers the step around the platform: everything that has to be true before a new client's first measurement dashboard can go live, and the date it can actually land.

The client sends four things:

- **A systems list:** warehouse, AMC instance, Amazon Ads account, BI tool, with access status, owner and lead time.
- **A row sample** of the CRM table, used only to check the hashed ID column.
- **A count export:** a `GROUP BY` of the full CRM table by its grouping columns, with a customer count per row. No personal data.
- **Kickoff notes:** what they want measured, what must stay separate, approvals, dates.

You get back:

- **The call:** ON TRACK, AT RISK or BLOCKED, and what sets the date.
- **A matrix forecast:** AMC only returns a row when enough distinct matched users are in it. The plan forecasts matched users per cell (customers × match rate × share of usable IDs) and shows how many cells come back, for the design as briefed and for the agent's design.
- **Workflow steps** with what each waits on and who owns it: source table, AMC connection, upload, measurement, writeback, dashboard.
- **A schedule** in business days to the first dashboard, with the critical path and the target from the notes (CSV download).
- **A hashed ID check:** lowercase SHA-256, uppercase hex, MD5 leftovers, blanks, duplicates.
- **Questions for the client.**

## How the agent works

Code does every number. The model does the parts that need reading:

1. `get_inputs` and `get_notes` read the systems, the columns and the numbered kickoff notes.
2. `profile_column` shows a column's values and customer counts, or the ID check for the hashed email column.
3. `check_design` runs the full forecast, step checks and schedule on a draft. The agent checks the design as briefed first, sees most of it come back empty, and revises: it rolls up what the notes allow, keeps separate what they forbid merging, and drops what they call optional.
4. `submit_plan` hands in the design, the match rate, dates, approvals, segment names, questions and assumptions.

The server rebuilds the plan from the submission. A column, value, rollup, match rate, date, approval, label or note line that the inputs do not back is rejected and listed. A rollup on a column the notes keep separate is rejected. A summary that quotes a number the checks do not show is dropped. The model cannot change the call, the forecast or the schedule.

## Try it

The demo client is made up: Brightwell Pet Co., 178,305 customers in the export, 6 systems, 13 note lines, three days after signing. Files are in `demo/`, and the page loads them by default.

```
npm test        # 40 tests, no model needed
npm start       # http://localhost:3000
```

Sample result: **AT RISK.**

- **The matrix:** as briefed (status × segment × census division × loyalty tier), 188 of 864 cells come back and they cover 61% of customers. The agent rolls divisions up to four regions, as line 5 allows, keeps all eight segments separate, as line 4 asks, and drops loyalty tier, which line 3 calls optional. 94 of 96 cells come back, covering 99%. The two that don't are new customers in the Gifting segment in the Midwest and Northeast.
- **The date:** the first dashboard lands Thu Jan 7, one business day after the Jan 6 QBR. Legal's 10-business-day review sets the date, not the data work. Starting it today and finishing in 9 days puts it on Jan 6.
- **The IDs:** 4 of 60 sample IDs are MD5 from the old loyalty app, 6 are uppercase hex, 3 are blank and 1 repeats.

With no model key the page still works: the sample shows a stored reading of its notes, and other input gets keyword rules, which put every column in the matrix and roll nothing up.

## Deploy on Cloudflare

```
npm run build
npx wrangler secret put GEMINI_API_KEY     # or GROQ_API_KEY; both have free tiers
npx wrangler secret put ACCESS_CODE        # optional, gates agent runs
npx wrangler deploy
```

Optional: `LLM_PROVIDER` and `LLM_MODEL` to pick a model, `ALLOWED_ORIGIN`, `RUNS_PER_HOUR` (default 12 per address). Keys live only in Cloudflare secrets or a local `.env`, never in the repo. The `docs/` folder also works on its own as a GitHub Pages site; set `apiBase` in `docs/config.js` to the Worker's address to turn the agent on there.

## Limits

- **The floor:** AMC's real aggregation thresholds vary by column. The page uses 100 matched users by default; set your own.
- **The forecast is an upper bound.** A measurement only counts matched users who also show up in the ad data being measured.
- **Delivery estimates are fixed** (upload 1 day, first run 2, writeback 1, dashboard 2). Access and approval lead times come from the client. A system with no lead time is assumed to take 5 business days.
- **The ID check reads a sample,** so its shares are estimates. It cannot tell whether an email was normalized before it was hashed.
- It drafts the plan. It does not connect to anyone's warehouse or AMC instance and holds no credentials.
