/* holonograph.ai: reading time and scroll depth for this page's request-record entry.
 * functions/_middleware.js puts the page-view id in <meta name="sv-pv"> and loads this.
 * Sends to /api/visit (same origin): once two seconds after load, then each time the page
 * is hidden or left, how long it has been visible and in focus and how far it was scrolled.
 * Stores nothing in the browser. Mirrors the site-visits snippet (snippet/visits.js).
 */
(function () {
  "use strict";
  var meta = document.querySelector('meta[name="sv-pv"]');
  var pv = meta && meta.getAttribute("content");
  if (!pv || !/^[0-9a-f]{16}$/.test(pv)) return;

  var shownAt = 0, visibleMs = 0, maxScroll = null;
  function active() { return document.visibilityState === "visible" && document.hasFocus(); }
  function tick() {
    if (shownAt) { visibleMs += Date.now() - shownAt; shownAt = 0; }
    if (active()) shownAt = Date.now();
  }
  function send() {
    var body = JSON.stringify({ pv: pv, ms: visibleMs, sc: maxScroll });
    try { if (navigator.sendBeacon && navigator.sendBeacon("/api/visit", body)) return; } catch (e) {}
    try { fetch("/api/visit", { method: "POST", body: body, keepalive: true }); } catch (e) {}
  }
  // The deepest point reached in the document, or in a panel that scrolls its own text.
  // A page that doesn't scroll and where nothing was scrolled reports no depth.
  function note(pct) { if (maxScroll == null || pct > maxScroll) maxScroll = Math.min(100, pct); }
  function scrolled(e) {
    var t = e && e.target;
    if (t && t.nodeType === 1 && t.scrollHeight > t.clientHeight + 20) {
      note(Math.round(((t.scrollTop + t.clientHeight) / t.scrollHeight) * 100));
      return;
    }
    var el = document.documentElement, body = document.body;
    var h = Math.max(el.scrollHeight, body ? body.scrollHeight : 0);
    if (h <= window.innerHeight + 20) return;
    note(Math.round((((window.scrollY || el.scrollTop || 0) + window.innerHeight) / h) * 100));
  }
  function end() { tick(); send(); }

  shownAt = active() ? Date.now() : 0;
  setTimeout(function () { scrolled(); tick(); send(); }, 2000);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") end(); else tick(); });
  window.addEventListener("focus", tick);
  window.addEventListener("blur", tick);
  window.addEventListener("pagehide", end);
  document.addEventListener("scroll", scrolled, { capture: true, passive: true });
})();
