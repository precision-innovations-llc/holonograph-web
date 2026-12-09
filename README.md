# holonograph-web

Source for [**holonograph.ai**](https://holonograph.ai) — the public site for **Holonograph**, the observation layer for agentic AI systems.

Holonograph is a signed, self-hosted binary that decomposes evaluation drift in agentic AI systems into **four mutually exclusive sources** — substrate, light source, lens, and stochastic noise — and treats the evaluation apparatus itself as a first-class, versioned, independently attributable instrument. Implementation of **The Lens Architecture**.

> Patent-pending product of [Precision Innovations LLC](https://precision-innovations.us).

## About Holonograph

Holonograph sits as a bidirectional mediating gateway between an agentic system and the language models that drive its behavior, capturing every interaction at the wire-format boundary. Because it owns that boundary, it can run a single call against several models at once (*multiplex routing*) and compare them head-to-head on speed, price, and accuracy.

The novel layer is the **lens** — the operator-built evaluation surface (fixtures, baselines, cohort scheme, surface contracts) — treated as a first-class, versioned, independently attributable instrument. The lens is immutable within each version and replaced rather than mutated. Variance contributed by the apparatus becomes a known quantity rather than an unaccounted-for confounder.

- **Methodology overview & vocabulary:** [holonograph.ai/llms-full.txt](https://holonograph.ai/llms-full.txt)
- **Short index:** [holonograph.ai/llms.txt](https://holonograph.ai/llms.txt)

## What's in this repo

This is the marketing site only — a static page (`index.html`) plus a single Cloudflare Pages Function (`functions/api/contact.js`) for the contact form. The Holonograph product itself lives in a separate, private repository.

```
.
├── index.html                # the page (Three.js scene embedded inline)
├── holon.js                  # WebGL scene + interaction (clusters, slider, figures)
├── functions/api/contact.js  # contact form handler (Turnstile + Resend)
├── figures/                  # patent figures referenced from the site
│   ├── holonograph-fig1-mediating-apparatus.svg
│   ├── holonograph-fig3-attribution.svg
│   ├── holonograph-fig5-curation-loop.svg
│   └── holonograph-fig6-multiplex.svg
├── vendor/three/             # vendored Three.js (avoiding CDN dependency)
├── llms.txt                  # short site index for LLM consumers
├── llms-full.txt             # long-form methodology + vocabulary
└── _headers                  # Cloudflare Pages headers (caching, security)
```

## Stack

- **WebGL** scene rendered via Three.js (vendored, not CDN) — the spinning multidimensional grid + section clusters
- **Cloudflare Pages** static hosting
- **Cloudflare Pages Functions** for the contact API endpoint
- **Cloudflare Turnstile** for bot protection on the contact form
- **Cloudflare KV** for per-IP rate-limiting
- **Resend** for outbound mail from the contact form
- No build step — `index.html` is served as-is.

## Local development

```bash
# any static file server works; the repo includes a launch.json for Python's:
python3 -m http.server 8765
# then open http://localhost:8765
```

The contact form endpoint requires Cloudflare Pages Functions and several environment variables (Turnstile secret, Resend API key, etc.). For local UI work, the form will degrade gracefully when those aren't present.

## The Guide: build steps

`guide/_assets/chapters.json` is the chapter manifest: order, numbering, titles,
groups, status. Two scripts read it, and both must run after any chapter edit,
in this order:

```bash
node scripts/build-guide-search.mjs   # heading ids + guide/_assets/search-index.json
node scripts/build-guide-all.mjs      # guide/all.html + the llms-full.txt chapter block
```

Search first: it injects the `id` attributes on `<h2>`/`<h3>` that search results
land on, and `all.html` is built from the chapter files after that.

`build-guide-search.mjs --check` writes nothing and exits non-zero on drift. It
catches a chapter in the manifest with no file, a sidebar TOC that disagrees
with the manifest, missing heading ids, and a chapter with no Reference section
(set `"noReferenceSection": true` in the manifest where that is deliberate). It
also prints per-chapter section, endpoint and term counts, which is the cheapest
read on what the Guide actually covers.

Adding a chapter: write `guide/<slug>.html`, add the manifest entry, add it to
every chapter's sidebar `<ol>`, then run both scripts.

## Deploy

The Cloudflare Pages source is `None` (not git-wired). Every deploy is manual, from
`dist/` (which leaves out everything in `.assetsignore`), run from the repo root so
`functions/` and `wrangler.toml` are picked up:

```bash
node scripts/build-pages.mjs && node scripts/build-dist.mjs
npx wrangler pages deploy dist --project-name=holonograph --branch=main
```

Run both Guide build steps above before deploying if any chapter changed.

`wrangler.toml` holds the project's bindings (the `RATE_LIMIT` KV namespace and the
`VISITS` D1 database); the dashboard shows them read-only. Secrets live only in
Cloudflare: `npx wrangler pages secret put <NAME> --project-name=holonograph`.

## Request record

`functions/_middleware.js` writes one row per page view, `llms.txt` / `robots.txt` /
sitemap fetch, PDF download, Nigel message and contact submission to the D1 database
`site-visits`, which briankerrigan.us and precision-innovations.us also feed through a
cookieless script. The schema, that collector and the dashboard
(https://site-visits.brian-kerrigan.workers.dev/) live in the separate site-visits Worker. It stores no IP address: Cloudflare's
city, region, country and network operator, the user agent, referrer, campaign tags,
and a daily-rotating salted hash that groups one visit. Static assets skip Functions
via `_routes.json`. A Nigel message also writes one row to the `chats` table: the
message, Nigel's reply and the page it came from, with the same visitor hash, so the
dashboard shows each conversation beside its visit. Each HTML page also gets a random
page-view id (`<meta name="sv-pv">`) and `sv-end.js`, which reports reading time,
scroll depth and whether the page was used (`in`: a mouse move, touch, key or wheel) to
`functions/api/visit.js`; the dashboard counts a page view as a visit
only when that report arrived, i.e. the page's script ran. Preview traffic and scripted
tests (run mode eval) are flagged `internal = 1`, and so is a page view from a browser
carrying the owner's mark: opening any page with `#sv-mine` stores it (one localStorage
item, removed by `#sv-mine-off`) and `sv-end.js` then reports `m: 1`. Rows older than 90 days are
deleted, as the privacy policy says.

Secrets it reads: `VISIT_SALT` (without it, no visit hash) and `INTERNAL_IPS`
(comma-separated address prefixes of our own networks, flagged `internal = 1`).

```bash
node scripts/visits.mjs people      # last 7 days of human visits, pages in order
node scripts/visits.mjs crawlers    # AI agents and bots, llms.txt reads
node scripts/visits.mjs orgs        # network operators (companies) behind visits
node scripts/visits.mjs summary     # per day
```

A schema change belongs to the site-visits Worker's `migrations/`, not this repo.
`VISIT_SALT` here must equal the Worker's, so visitor ids line up across the sites.

Branch protection on `main` requires PR-via-feature-branch. Pull requests run through review then merge to main; production deploys ride on top of merged main.

## License

Site content (copy, figures, methodology vocabulary) and the Holonograph name & branding are © 2026 Precision Innovations LLC. All rights reserved. Patent pending.

The site's WebGL scene code is original and not licensed for re-use without permission.

The vendored Three.js library retains its original [MIT license](https://github.com/mrdoob/three.js/blob/master/LICENSE).

## Links

- **Website:** https://holonograph.ai
- **GitHub:** https://github.com/holonograph
- **X:** https://x.com/holonograph
- **Reddit:** https://www.reddit.com/user/holonograph/
- **Company:** https://precision-innovations.us
