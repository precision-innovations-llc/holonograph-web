// POST /api/visit — reading time and scroll depth for one page view, from /sv-end.js.
//
// The page's request-record row (functions/_middleware.js) carries a random page-view id;
// this sets how long that page was visible and in focus and how far it was scrolled. It
// only ever updates a row from the last day with that id: it creates nothing. A row whose
// engaged_ms is set is a page whose script ran, which is what the dashboard counts as a visit.
// A report from a browser carrying the owner's mark (m: 1, see /sv-end.js) also files the row
// as the owner's own traffic. `in` says whether the visitor used the page (1) or not yet (0).

export async function onRequestPost({ request, env }) {
  if (!env.VISITS) return new Response(null, { status: 204 });
  const raw = await request.text();
  if (raw.length > 300) return new Response(null, { status: 413 });
  let m;
  try { m = JSON.parse(raw); } catch { return new Response(null, { status: 400 }); }
  const pv = m && typeof m.pv === "string" && /^[0-9a-f]{16}$/.test(m.pv) ? m.pv : null;
  if (!pv) return new Response(null, { status: 400 });
  const ms = Math.max(0, Math.min(Number(m.ms) || 0, 4 * 3600 * 1000));
  const sc = m.sc == null || !Number.isFinite(Number(m.sc)) ? null : Math.max(0, Math.min(Math.round(Number(m.sc)), 100));
  const mine = m.m === 1 ? 1 : 0;
  const used = m.in === 1 ? 1 : m.in === 0 ? 0 : null;
  const since = new Date(Date.now() - 86400000).toISOString();
  // The site name the middleware gives this host's rows.
  const host = new URL(request.url).host;
  const site = host === "holonograph.ai" || host === "www.holonograph.ai" ? "holonograph.ai" : host;
  try {
    await env.VISITS.prepare(
      "UPDATE visits SET engaged_ms = max(coalesce(engaged_ms, 0), ?1)," +
      " scroll_pct = CASE WHEN ?2 IS NULL THEN scroll_pct ELSE max(coalesce(scroll_pct, 0), ?2) END," +
      " internal = max(coalesce(internal, 0), ?6)," +
      " input = CASE WHEN ?7 IS NULL THEN input ELSE max(coalesce(input, 0), ?7) END" +
      " WHERE pv = ?3 AND site = ?4 AND source = 'edge' AND kind = 'page' AND ts >= ?5"
    ).bind(ms, sc, pv, site, since, mine, used).run();
  } catch {}
  return new Response(null, { status: 204 });
}
