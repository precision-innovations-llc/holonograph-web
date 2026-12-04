-- The site's own request record, written by functions/_middleware.js.
-- One row per page view, llms.txt / robots.txt / sitemap fetch, PDF download,
-- Nigel message and contact submission. Static assets are not recorded.
--
-- No IP address is stored. `visitor` is a one-way hash of the address, the user
-- agent and a secret that rotates daily: it groups one visit's requests and cannot
-- link a visitor across days. Rows older than 90 days are deleted (privacy policy).

CREATE TABLE IF NOT EXISTS visits (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ts           TEXT    NOT NULL,           -- ISO 8601 UTC
  host         TEXT,                       -- holonograph.ai, or a preview host
  method       TEXT,
  path         TEXT,
  status       INTEGER,
  kind         TEXT,                       -- page | llms | robots | sitemap | pdf | contact | nigel_chat
  visitor      TEXT,                       -- daily pseudonymous id, NULL without a salt or with GPC
  internal     INTEGER NOT NULL DEFAULT 0, -- 1 = from a network listed in INTERNAL_IPS
  ref_host     TEXT,                       -- referring site (no query string)
  ref_path     TEXT,
  utm          TEXT,                       -- utm_source/utm_medium/utm_campaign
  ref_code     TEXT,                       -- ?ref=
  country      TEXT,
  region       TEXT,
  city         TEXT,
  timezone     TEXT,
  asn          INTEGER,
  as_org       TEXT,                       -- network operator: an ISP, a company, a cloud
  colo         TEXT,
  ua           TEXT,
  ua_class     TEXT,                       -- browser | ai | search | preview | bot
  crawler      TEXT,                       -- the named crawler, when ua_class is not browser
  device       TEXT,                       -- mobile | desktop
  lang         TEXT                        -- first Accept-Language tag
);

CREATE INDEX IF NOT EXISTS visits_ts      ON visits (ts);
CREATE INDEX IF NOT EXISTS visits_visitor ON visits (visitor);
CREATE INDEX IF NOT EXISTS visits_class   ON visits (ua_class, ts);
