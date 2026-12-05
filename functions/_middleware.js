// Cloudflare Pages middleware — the site's own request record.
//
// GA sees only visitors who run its script and don't block it. This sees every
// request that reaches the site: the AI crawlers that never run JavaScript, the
// fetches of llms.txt, visitors whose browser or DNS blocks Google Analytics, Nigel
// messages and contact submissions. One row per meaningful request goes to the D1
// database bound as VISITS: site-visits, shared with briankerrigan.us and
// precision-innovations.us, whose schema, collector and dashboard live in the
// site-visits Worker. Rows here are site 'holonograph.ai', source 'edge'. VISIT_SALT
// is the same value the Worker holds, so one browser on one day has one visitor id
// across the three sites. Static assets are kept away from Functions by _routes.json.
//
// What is stored, and what is not (privacy policy, sections 3, 9 and 13):
//   - no IP address. Cloudflare derives city, region, country and the network
//     operator (asOrganization: an ISP, a company or a cloud) from it; those are kept.
//   - `visitor` = SHA-256(VISIT_SALT | UTC day | IP | user agent), 16 hex chars.
//     It groups one day's requests from one browser and rotates at midnight UTC, so
//     no visitor is recognised across days. Without VISIT_SALT, or when the browser
//     sends Global Privacy Control, it is left empty.
//   - `internal` = 1 when the address starts with one of the comma-separated
//     prefixes in the INTERNAL_IPS secret (our own networks). The address is only
//     compared, never stored.
//   - `pv`: each HTML page served gets a random page-view id, written into the page as
//     <meta name="sv-pv"> with /sv-end.js. That script reports, to functions/api/visit.js,
//     how long the page was visible and in focus and how far it was scrolled. A row with
//     engaged_ms set is a page whose script ran: the dashboard counts a visit only then.
//     ETag and Last-Modified are dropped from those pages so a revisit gets a new id.
//   - a Nigel message also writes one row to `chats`: the message, Nigel's reply, the
//     page it was sent from, and the same visitor id, location and network as above,
//     so the dashboard can show the conversation with the visit it belongs to.
//   - rows older than 90 days are deleted, a few at a time, as requests arrive.
//
// Recording never delays or breaks a response: it runs after the response is ready,
// inside waitUntil, and every failure is swallowed.

const RETENTION_DAYS = 90;

// Named crawlers, most specific first. [name, class, pattern]
const CRAWLERS = [
  ["ChatGPT-User", "ai", /ChatGPT-User/i],
  ["OAI-SearchBot", "ai", /OAI-SearchBot/i],
  ["GPTBot", "ai", /GPTBot/i],
  ["Claude-User", "ai", /Claude-User/i],
  ["Claude-SearchBot", "ai", /Claude-SearchBot/i],
  ["ClaudeBot", "ai", /ClaudeBot|anthropic-ai/i],
  ["Perplexity-User", "ai", /Perplexity-User/i],
  ["PerplexityBot", "ai", /PerplexityBot/i],
  ["Google-CloudVertexBot", "ai", /Google-CloudVertexBot/i],
  ["GoogleOther", "ai", /GoogleOther/i],
  ["Applebot-Extended", "ai", /Applebot-Extended/i],
  ["Amazonbot", "ai", /Amazonbot/i],
  ["Bytespider", "ai", /Bytespider/i],
  ["CCBot", "ai", /CCBot/i],
  ["meta-externalagent", "ai", /meta-external(agent|fetcher)/i],
  ["cohere-ai", "ai", /cohere-(ai|training)/i],
  ["MistralAI-User", "ai", /MistralAI-User/i],
  ["DuckAssistBot", "ai", /DuckAssistBot/i],
  ["YouBot", "ai", /YouBot/i],
  ["Diffbot", "ai", /Diffbot/i],
  ["Timpibot", "ai", /Timpibot/i],
  ["Googlebot", "search", /Googlebot|Google-InspectionTool|AdsBot-Google|Storebot-Google/i],
  ["Bingbot", "search", /bingbot|BingPreview|msnbot/i],
  ["Applebot", "search", /Applebot/i],
  ["DuckDuckBot", "search", /DuckDuckBot/i],
  ["YandexBot", "search", /YandexBot|YandexRenderResourcesBot/i],
  ["Baiduspider", "search", /Baiduspider/i],
  ["PetalBot", "search", /PetalBot/i],
  ["SeznamBot", "search", /SeznamBot/i],
  ["facebookexternalhit", "preview", /facebookexternalhit|facebookcatalog/i],
  ["LinkedInBot", "preview", /LinkedInBot/i],
  ["Twitterbot", "preview", /Twitterbot/i],
  ["Slackbot", "preview", /Slackbot/i],
  ["Discordbot", "preview", /Discordbot/i],
  ["TelegramBot", "preview", /TelegramBot/i],
  ["WhatsApp", "preview", /WhatsApp/i],
  ["redditbot", "preview", /redditbot/i],
  ["Embedly", "preview", /Embedly|Iframely/i],
  ["SemrushBot", "bot", /SemrushBot/i],
  ["AhrefsBot", "bot", /AhrefsBot/i],
  ["MJ12bot", "bot", /MJ12bot/i],
  ["DotBot", "bot", /DotBot/i],
  ["Palo Alto Xpanse", "bot", /paloaltonetworks|Cortex-Xpanse/i],
];
// Every browser's user agent names its rendering engine; one without is a script or tool.
const BROWSER_ENGINE = /AppleWebKit\/|Gecko\/|Trident\/|Presto\//;
const GENERIC_BOT = /bot\b|crawl|spider|slurp|headless|curl\/|wget\/|python-|python\/|go-http-client|okhttp|java\/|httpclient|axios\/|node-fetch|undici|scrapy|phantomjs|lighthouse|pagespeed|uptime|monitor/i;

export async function onRequest(context) {
  const response = await context.next();
  try {
    const kind = classifyRequest(context.request, response, context.data);
    if (kind && context.env.VISITS) {
      // A Nigel message: keep a copy of the reply to record with the question.
      const reply = kind === "nigel_chat" ? response.clone() : null;
      const pv = kind === "page" && context.request.method === "GET" && response.status === 200 ? pageViewId() : null;
      context.waitUntil(record(context, response, kind, reply, pv).catch(() => {}));
      if (pv) return withPageViewId(response, pv);
    }
  } catch {
    // recording must never affect the response
  }
  return response;
}

function pageViewId() {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The page carries its id and the script that reports reading time against it.
function withPageViewId(response, pv) {
  const out = new HTMLRewriter().on("head", {
    element(el) {
      el.append(`<meta name="sv-pv" content="${pv}"><script src="/sv-end.js?v=1" defer></script>`, { html: true });
    },
  }).transform(response);
  const headers = new Headers(out.headers);
  headers.delete("etag");
  headers.delete("last-modified");
  return new Response(out.body, { status: out.status, statusText: out.statusText, headers });
}

function classifyRequest(request, response, data) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (path.startsWith("/cdn-cgi/")) return null;

  if (path === "/api/contact") return method === "POST" ? "contact" : null;
  // Every page load asks Nigel for a transcript; only real messages are worth a row.
  // functions/api/nigel.js says which one this was.
  if (path === "/api/nigel") return data && data.visitKind === "nigel_chat" ? "nigel_chat" : null;
  if (method !== "GET" && method !== "HEAD") return null;

  if (path === "/llms.txt" || path === "/llms-full.txt") return "llms";
  if (path === "/robots.txt") return "robots";
  if (path === "/sitemap.xml") return "sitemap";
  if (path.toLowerCase().endsWith(".pdf")) return "pdf";
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) return "page";
  return null;
}

async function record({ request, env, data }, response, kind, reply, pv) {
  const url = new URL(request.url);
  const h = request.headers;
  const cf = request.cf || {};
  const ua = (h.get("user-agent") || "").slice(0, 400);
  const ip = h.get("cf-connecting-ip") || "";
  const now = new Date();
  const [uaClass, crawler] = classifyAgent(ua);

  let refHost = null;
  let refPath = null;
  const referer = h.get("referer");
  if (referer) {
    try {
      const r = new URL(referer);
      refHost = r.host === url.host ? "self" : r.host;
      refPath = r.pathname.slice(0, 300);
    } catch {}
  }

  const q = url.searchParams;
  const utmParts = ["utm_source", "utm_medium", "utm_campaign"].map((k) => (q.get(k) || "").slice(0, 80));
  const utm = utmParts.some(Boolean) ? utmParts.join("/") : null;
  const refCode = q.get("ref") ? q.get("ref").slice(0, 80) : null;

  const gpc = h.get("sec-gpc") === "1";
  const visitor = env.VISIT_SALT && ip && !gpc
    ? await dailyId(env.VISIT_SALT, now.toISOString().slice(0, 10), ip, ua)
    : null;

  const internal = (ip && env.INTERNAL_IPS
    ? env.INTERNAL_IPS.split(",").map((s) => s.trim()).filter(Boolean).some((p) => ip.startsWith(p))
    : false) || Boolean(data && data.visitTest);

  const lang = ((h.get("accept-language") || "").split(",")[0] || "").trim().slice(0, 20) || null;
  const mobileHint = h.get("sec-ch-ua-mobile");
  const device = mobileHint === "?1" || (mobileHint == null && /Mobi|Android|iPhone|iPad/i.test(ua)) ? "mobile" : "desktop";

  const site = url.host === "holonograph.ai" || url.host === "www.holonograph.ai" ? "holonograph.ai" : url.host;
  const row = [
    now.toISOString(), site, "edge", url.host, request.method, url.pathname.slice(0, 300), response.status, kind,
    visitor, internal ? 1 : 0, refHost, refPath, utm, refCode,
    cf.country || null, cf.region || null, cf.city || null, cf.timezone || null,
    cf.asn || null, cf.asOrganization || null, cf.colo || null,
    ua || null, uaClass, crawler, device, lang, pv,
  ];

  const insert = env.VISITS.prepare(
    "INSERT INTO visits (ts, site, source, host, method, path, status, kind, visitor, internal, ref_host, ref_path, utm, ref_code," +
    " country, region, city, timezone, asn, as_org, colo, ua, ua_class, crawler, device, lang, pv)" +
    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(...row);

  const writes = [insert];

  // A Nigel message is also one chat turn: what was asked, on which page, and Nigel's reply.
  if (kind === "nigel_chat" && data && data.visitQuestion) {
    let answer = null;
    try {
      const body = await reply.json();
      if (body && typeof body.reply === "string") answer = body.reply.slice(0, 8000);
    } catch {}
    writes.push(env.VISITS.prepare(
      "INSERT INTO chats (ts, site, source, surface, pv, path, visitor, internal, n, question, answer, status," +
      " country, region, city, as_org, device, lang) VALUES (?, ?, 'edge', 'nigel', NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      now.toISOString(), site, refHost === "self" ? refPath : null, visitor, internal ? 1 : 0,
      data.visitQuestion, answer, response.status,
      cf.country || null, cf.region || null, cf.city || null, cf.asOrganization || null, device, lang,
    ));
  }

  if (Math.random() < 0.02) {
    const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86400000).toISOString();
    writes.push(env.VISITS.prepare("DELETE FROM visits WHERE ts < ?").bind(cutoff));
    writes.push(env.VISITS.prepare("DELETE FROM chats WHERE ts < ?").bind(cutoff));
  }
  await (writes.length === 1 ? insert.run() : env.VISITS.batch(writes));
}

function classifyAgent(ua) {
  if (!ua) return ["bot", "no user agent"];
  for (const [name, cls, re] of CRAWLERS) if (re.test(ua)) return [cls, name];
  if (GENERIC_BOT.test(ua)) {
    const m = ua.match(/([A-Za-z][\w.-]*(?:bot|crawler|spider))/i) || ua.match(/^([\w.-]+)\//);
    return ["bot", m ? m[1].slice(0, 40) : "generic"];
  }
  if (!BROWSER_ENGINE.test(ua)) {
    const m = ua.match(/compatible;\s*([^;)]+)/i) || ua.match(/^([\w.-]+)/);
    return ["bot", m ? m[1].trim().slice(0, 40) : "generic"];
  }
  return ["browser", null];
}

async function dailyId(salt, day, ip, ua) {
  const bytes = new TextEncoder().encode(salt + "|" + day + "|" + ip + "|" + ua);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
