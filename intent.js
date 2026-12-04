/* Holonograph — reader intent events for GA4, loaded by the Guide pages.
   Records what a reader did, never anything they typed. Nigel and the Guide search
   send their own events (nigel.js, guide/_assets/guide-search.js). */
(function () {
  function track(name, params) {
    if (!window.gtag) return;
    try { window.gtag('event', name, params); } catch (e) {}
  }

  /* Copying a code sample is the strongest sign a reader is trying the thing rather
     than reading about it. Sends the first line of the copied code (site content,
     at most 60 characters), its line count, and the section it sits under. */
  function sectionOf(el) {
    var heads = document.querySelectorAll('h2[id], h3[id]');
    var found = '';
    for (var i = 0; i < heads.length; i += 1) {
      if (heads[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) found = heads[i].id;
      else break;
    }
    return found;
  }

  document.addEventListener('copy', function () {
    var sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed) return;
    var node = sel.anchorNode;
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    var block = el && el.closest ? el.closest('pre, code') : null;
    if (!block) return;
    var text = String(sel).trim();
    if (!text) return;
    var lines = text.split('\n');
    track('code_copy', {
      snippet: lines[0].trim().slice(0, 60),
      lines: lines.length,
      section: sectionOf(block).slice(0, 80)
    });
  });
})();
