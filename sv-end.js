/* holonograph.ai: reading time and scroll depth for this page's request-record entry.
 * functions/_middleware.js puts the page-view id in <meta name="sv-pv"> and loads this.
 * Sends to /api/visit (same origin): once two seconds after load, then each time the page
 * is hidden or left, how long it has been visible and in focus, how far it was scrolled and
 * whether the visitor used the page (moved the mouse, touched, pressed a key or turned the
 * wheel); also the first time that happens.
 * Stores nothing in a visitor's browser. Mirrors the site-visits snippet (snippet/visits.js),
 * the owner's mark included: opening a page with #sv-mine marks this browser (one
 * localStorage item, removed by #sv-mine-off), and its page views are then filed as the
 * owner's own traffic on any network.
 */
(function () {
  "use strict";
  var meta = document.querySelector('meta[name="sv-pv"]');
  var pv = meta && meta.getAttribute("content");
  if (!pv || !/^[0-9a-f]{16}$/.test(pv)) return;

  var mine = 0;
  function mark() {
    try {
      var hash = location.hash, on = hash === "#sv-mine", off = hash === "#sv-mine-off";
      if (on) localStorage.setItem("sv_mine", "1");
      if (off) localStorage.removeItem("sv_mine");
      mine = localStorage.getItem("sv_mine") ? 1 : 0;
      if (!on && !off) return;
      history.replaceState(history.state, "", location.pathname + location.search);
      var box = document.createElement("div");
      box.textContent = mine ? "This browser is now left out of this site's visit counts." : "This browser is counted again.";
      box.setAttribute("role", "status");
      box.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;max-width:90vw;padding:12px 18px;border-radius:10px;background:#16131f;color:#fff;font:500 15px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)";
      (document.body || document.documentElement).appendChild(box);
      setTimeout(function () { box.remove(); }, 6000);
    } catch (e) {}
  }
  mark();
  window.addEventListener("hashchange", mark);

  var shownAt = 0, visibleMs = 0, maxScroll = null, input = 0;
  function active() { return document.visibilityState === "visible" && document.hasFocus(); }
  function tick() {
    if (shownAt) { visibleMs += Date.now() - shownAt; shownAt = 0; }
    if (active()) shownAt = Date.now();
  }
  function send() {
    var msg = { pv: pv, ms: visibleMs, sc: maxScroll, in: input };
    if (mine) msg.m = 1;
    var body = JSON.stringify(msg);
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
  // Time in focus alone doesn't show a person: an automated browser can hold a page open. A
  // mouse move counts only with movement, since a browser also reports one for a still
  // pointer when the page moves under it.
  function used(e) {
    if (input || e.isTrusted === false) return;
    if (e.type === "pointermove" && (e.pointerType !== "mouse" || !(e.movementX || e.movementY))) return;
    input = 1;
    end();
  }

  shownAt = active() ? Date.now() : 0;
  setTimeout(function () { scrolled(); tick(); send(); }, 2000);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") end(); else tick(); });
  window.addEventListener("focus", tick);
  window.addEventListener("blur", tick);
  window.addEventListener("pagehide", end);
  document.addEventListener("scroll", scrolled, { capture: true, passive: true });
  ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"].forEach(function (n) {
    window.addEventListener(n, used, { capture: true, passive: true });
  });
})();
