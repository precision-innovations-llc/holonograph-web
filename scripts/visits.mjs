#!/usr/bin/env node
// visits.mjs — read the visit record (D1 database site-visits, shared by holonograph.ai,
// briankerrigan.us and precision-innovations.us; the dashboard at
// https://site-visits.brian-kerrigan.workers.dev/ shows the same data). Uses your wrangler login; no API token.
//
//   node scripts/visits.mjs people   [days=7]   one line per visitor-day: where, network, device, how they arrived, pages in order
//   node scripts/visits.mjs crawlers [days=30]  bots and AI agents: who, how often, which pages, llms.txt reads
//   node scripts/visits.mjs orgs     [days=30]  network operators behind browser visits (companies show up here)
//   node scripts/visits.mjs summary  [days=14]  requests per day by class
//   node scripts/visits.mjs sql "<query>"       anything else
//
// Add --local to read the local dev database (wrangler pages dev) instead.
// Internal traffic (INTERNAL_IPS) is left out of people and orgs.

import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const local = args.includes("--local");
const [cmd = "people", arg] = args.filter((a) => a !== "--local");
const days = Number(arg) || null;
const since = (d) => `strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${d} days')`;

const REPORTS = {
  people: (d = days || 7) => `
    SELECT substr(min(ts), 1, 16) AS first_seen,
           coalesce(city, '') || ', ' || coalesce(country, '') AS place,
           as_org, device, lang,
           coalesce(max(CASE WHEN ref_host IS NOT NULL AND ref_host <> 'self' THEN ref_host END),
                    max(utm), max(ref_code), 'direct') AS came_from,
           count(*) AS hits,
           group_concat(path, ' > ') AS pages
    FROM (SELECT * FROM visits
          WHERE ua_class = 'browser' AND internal = 0 AND ts >= ${since(d)}
          ORDER BY ts)
    GROUP BY coalesce(visitor, 'row' || id), substr(ts, 1, 10)
    ORDER BY first_seen DESC`,
  crawlers: (d = days || 30) => `
    SELECT ua_class, crawler, count(*) AS hits,
           count(DISTINCT path) AS paths,
           sum(kind = 'llms') AS llms_txt,
           sum(kind = 'robots') AS robots,
           substr(max(ts), 1, 16) AS last_seen,
           group_concat(DISTINCT as_org) AS networks
    FROM visits
    WHERE ua_class <> 'browser' AND ts >= ${since(d)}
    GROUP BY ua_class, crawler
    ORDER BY ua_class = 'ai' DESC, hits DESC`,
  orgs: (d = days || 30) => `
    SELECT as_org, asn, count(DISTINCT coalesce(visitor, 'row' || id)) AS visitors,
           count(*) AS hits, group_concat(DISTINCT city) AS cities,
           substr(max(ts), 1, 16) AS last_seen
    FROM visits
    WHERE ua_class = 'browser' AND internal = 0 AND ts >= ${since(d)}
    GROUP BY as_org, asn
    ORDER BY visitors DESC, hits DESC`,
  summary: (d = days || 14) => `
    SELECT substr(ts, 1, 10) AS day,
           sum(ua_class = 'browser' AND internal = 0) AS people_hits,
           count(DISTINCT CASE WHEN ua_class = 'browser' AND internal = 0 THEN visitor END) AS people,
           sum(internal) AS internal,
           sum(ua_class = 'ai') AS ai,
           sum(ua_class = 'search') AS search,
           sum(ua_class IN ('bot', 'preview')) AS other_bots,
           sum(kind = 'nigel_chat') AS nigel_msgs,
           sum(kind = 'contact' AND status = 200) AS contacts
    FROM visits WHERE ts >= ${since(d)}
    GROUP BY day ORDER BY day DESC`,
  sql: () => arg,
};

if (!REPORTS[cmd] || (cmd === "sql" && !arg)) {
  console.error("usage: node scripts/visits.mjs people|crawlers|orgs|summary [days] | sql \"<query>\"  [--local]");
  process.exit(2);
}

const sql = REPORTS[cmd]().replace(/\s+/g, " ").trim();
const res = spawnSync(
  "npx",
  ["wrangler", "d1", "execute", "site-visits", local ? "--local" : "--remote", "--json", "--command", sql],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
if (res.status !== 0) {
  process.stderr.write(res.stderr || res.stdout);
  process.exit(res.status || 1);
}

let rows;
try {
  const out = JSON.parse(res.stdout);
  rows = (Array.isArray(out) ? out[out.length - 1] : out).results || [];
} catch {
  process.stdout.write(res.stdout);
  process.exit(0);
}
if (!rows.length) {
  console.log("(no rows)");
  process.exit(0);
}

const cols = Object.keys(rows[0]);
const cell = (v) => (v == null ? "" : String(v));
const width = cols.map((c) => Math.min(60, Math.max(c.length, ...rows.map((r) => cell(r[c]).length))));
const fit = (s, w) => (s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w));
console.log(cols.map((c, i) => fit(c, width[i])).join("  "));
console.log(width.map((w) => "-".repeat(w)).join("  "));
// The last column (the page sequence, in `people`) is printed whole.
const last = cols.length - 1;
for (const r of rows) console.log(cols.map((c, i) => (i === last ? cell(r[c]) : fit(cell(r[c]), width[i]))).join("  "));
console.log(`\n${rows.length} rows`);
