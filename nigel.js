/* Nigel — the site guide. Real agent, real backend, watched by his own lens.
 *
 * Replaces the scripted mock that used to live in three places (inline in home.html,
 * inline in value.html, and injected by site.js). One copy now, loaded by every page.
 *
 * Vanilla on purpose. The site is static on Cloudflare Pages with no build step, and
 * a plain fetch beats shipping the Firebase SDK to every visitor for one POST.
 *
 * The endpoint owns every limit. This file never enforces a cap, never counts runs,
 * and never decides what Nigel may say — it renders what the server sends. Client-side
 * limits on a public LLM endpoint are decoration; see NigelPR/docs/ABUSE-CONTROL.md.
 */
(function () {
  /* Endpoint. Set window.NIGEL_ENDPOINT before this script to override.
     On localhost we default to the local Nigel server (NigelPR: npm run serve:local)
     so the widget can be driven for real while the lens is still being cut.
     Everywhere else it is same-origin: /api/nigel is a Pages Function relaying to
     Cloud Run, so Nigel's session cookie is first-party. Called on *.run.app it was
     third-party, and Safari and Firefox dropped it between messages. */
  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var ENDPOINT =
    window.NIGEL_ENDPOINT ||
    (LOCAL
      ? 'http://localhost:8787'
      : '/api/nigel');

  var MARKUP =
    '<button class="nigel-fab" id="nigelFab" type="button" aria-label="Chat with Nigel" title="Chat with Nigel">N</button>' +
    '<div class="nigel" id="nigel" role="dialog" aria-label="Nigel" aria-modal="false">' +
      '<div class="nigel-head">' +
        '<span class="nigel-av">N</span>' +
        '<span class="nigel-id"><b>Nigel</b><span>Holonograph guide</span></span>' +
        '<span class="nigel-status" id="nigelStatus"><i></i>online</span>' +
        '<button class="nigel-x" id="nigelClose" type="button" aria-label="Close">&times;</button>' +
      '</div>' +
      '<div class="nigel-body" id="nigelBody" role="log" aria-live="polite"></div>' +
      '<p class="nigel-note">Messages may appear in the public lens. <a href="/terms.html">Terms</a> &middot; <a href="/privacy.html">Privacy</a></p>' +
      '<form class="nigel-foot" id="nigelForm">' +
        '<input class="nigel-input" id="nigelInput" type="text" autocomplete="off" ' +
          'maxlength="1200" placeholder="Ask Nigel anything…" aria-label="Message Nigel">' +
        '<button class="nigel-send" id="nigelSend" type="submit" aria-label="Send">&rarr;</button>' +
      '</form>' +
    '</div>';

  /* Idempotent: site.js injects on the secondary pages, home/value load this directly. */
  if (document.getElementById('nigel')) return;

  var mount = document.createElement('div');
  mount.innerHTML = MARKUP;
  while (mount.firstChild) document.body.appendChild(mount.firstChild);

  var fab = document.getElementById('nigelFab');
  var panel = document.getElementById('nigel');
  var closeBtn = document.getElementById('nigelClose');
  var body = document.getElementById('nigelBody');
  var form = document.getElementById('nigelForm');
  var input = document.getElementById('nigelInput');
  var send = document.getElementById('nigelSend');
  var status = document.getElementById('nigelStatus');

  var open = false, greeted = false, busy = false, spent = false, restored = false, userClosed = false;
  panel.inert = true;   // closed on load: keep its controls out of the tab order + a11y tree

  /* Panel state lives in sessionStorage so the widget survives a page change.
     Nigel can navigate the visitor, and a chat that vanished the moment he did
     would make the navigation feel like being shown the door. */
  var OPEN_KEY = 'nigel.open';
  function rememberOpen(v) { try { sessionStorage.setItem(OPEN_KEY, v ? '1' : '0'); } catch (e) {} }
  function wasOpen() { try { return sessionStorage.getItem(OPEN_KEY) === '1'; } catch (e) { return false; } }

  /* The N is always there. It used to fade in once the hero scrolled away, which
     meant the one thing on the page inviting you to talk to him was missing at the
     exact moment you landed. It hides only while the panel itself is open. */
  function updateFab() {
    fab.classList.toggle('show', !open);
    /* Docked and open, the panel already occupies its berth beside the lens, so
       the floating button is redundant chrome sitting over the page. Docked and
       CLOSED, the FAB is still the only way back, so it stays. */
    fab.classList.toggle(
      'docked-hidden',
      open && document.documentElement.classList.contains('nigel-docked')
    );
  }

  /* GA4 intent events. What a visitor did, never what they typed: an open, and the
     number of each message within the page. `how` says what opened the panel;
     a panel restored on the next page after a Nigel navigation is not a new open. */
  var sent = 0;
  function track(name, params) {
    if (!window.gtag) return;
    try { window.gtag('event', name, params); } catch (e) {}
  }

  function openPanel(how) {
    if (open) return;
    open = true;
    if (how && how !== 'restore') track('nigel_open', { how: how });
    panel.classList.add('open');
    panel.inert = false;
    rememberOpen(true);
    updateFab();
    greetOnce();
    /* Don't steal focus on touch — it pops the keyboard over the page. */
    /* preventScroll: focusing the composer must never move the page. It fought the
       cross-page scroll and won, which looked like the scroll simply not working. */
    if (!window.matchMedia('(max-width: 860px)').matches) {
      setTimeout(function () {
        try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
      }, 260);
    }
  }

  function closePanel() { open = false; userClosed = true; panel.classList.remove('open'); panel.inert = true; rememberOpen(false); updateFab(); if (fab && panel.contains(document.activeElement)) fab.focus(); }

  [].forEach.call(document.querySelectorAll('[data-nigel-open]'), function (el) {
    el.addEventListener('click', function (e) { e.preventDefault(); openPanel('link'); });
  });
  /* A jump to the lens opens Nigel even after a manual close: the visitor just asked to see him work. */
  [].forEach.call(document.querySelectorAll('[data-nigel-jump]'), function (el) {
    el.addEventListener('click', function () { openPanel('lens_jump'); });
  });
  fab.addEventListener('click', function () { open ? closePanel() : openPanel('button'); });
  if (closeBtn) closeBtn.addEventListener('click', closePanel);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) closePanel(); });

  updateFab();

  /* Auto-open once when a [data-nigel-autoopen] section (the live lens on the homepage) is scrolled
     into view. Respects a manual close: once the visitor closes Nigel, scrolling back in will not
     reopen him. */
  var autoTarget = document.querySelector('[data-nigel-autoopen]');
  if (autoTarget) {
    var autoDone = false;
    var maybeAutoOpen = function () {
      if (autoDone || open || userClosed) return;
      var r = autoTarget.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;   // target not rendered (the lens iframe is hidden < 860px)
      var vh = window.innerHeight || document.documentElement.clientHeight || 800;
      if (r.top <= vh * 0.85) {   // the TOP of the iframe has entered the viewport — fires even on short windows that can't scroll it fully up
        autoDone = true;
        window.removeEventListener('scroll', maybeAutoOpen);
        window.removeEventListener('resize', maybeAutoOpen);
        openPanel('auto');
      }
    };
    window.addEventListener('scroll', maybeAutoOpen, { passive: true });
    window.addEventListener('resize', maybeAutoOpen, { passive: true });
    maybeAutoOpen();
  }

  /* ── Docking beside the pinned lens stage (homepage only) ───────────────────
     While the lens stage is on screen, Nigel takes the empty .lens-dock column
     beside the dashboard rather than floating over it. The panel is never moved
     in the DOM and never leaves `position:fixed`; it only adopts the dock's rect
     through four custom properties, so docking and undocking are one class and
     there is no state to restore. Every other Nigel behaviour — open, close,
     Escape, the FAB, auto-open, send — is untouched by this.

     The dock is display:none below 861px (no iframe to sit beside), so this whole
     block idles on phones and on every page that has no stage. */
  var dock = document.getElementById('lens-dock');
  if (dock) {
    var root = document.documentElement;
    var stage = document.getElementById('lens-stage');
    var isDocked = false;
    var moveTimer = 0;
    var lastRect = '';

    var applyDock = function () {
      /* display:none (mobile) reports a zero box: never dock there. */
      var visible = dock.offsetWidth > 0 || dock.offsetHeight > 0;
      var r = visible ? dock.getBoundingClientRect() : null;
      var vh = window.innerHeight || document.documentElement.clientHeight || 800;
      /* Dock while the berth is genuinely on screen, with a margin at each edge so
         the panel does not flicker in and out as it grazes the fold. A proportional
         band does NOT work here: at 861–1059px the dock stacks BELOW the frame, so
         it enters the viewport low down, and a `top < 0.7 * vh` test never fired at
         960px (measured: dock top 735 against a 630 threshold). Fixed insets key on
         "is there a usable amount of the berth visible", which is the real question
         and is the same question in both layouts. */
      var want = !!r && r.bottom > 80 && r.top < vh - 120;

      if (want && r) {
        /* Write only on change. This is what makes a plain scroll handler cheap
           enough to run without rAF: while the stage is pinned the rect is
           constant, so the common case is a compare and nothing else. */
        var key = Math.round(r.top) + ':' + Math.round(r.left) + ':' +
                  Math.round(r.width) + ':' + Math.round(r.height);
        if (key !== lastRect) {
          lastRect = key;
          root.style.setProperty('--ndock-top', Math.round(r.top) + 'px');
          root.style.setProperty('--ndock-left', Math.round(r.left) + 'px');
          root.style.setProperty('--ndock-w', Math.round(r.width) + 'px');
          root.style.setProperty('--ndock-h', Math.round(r.height) + 'px');
        }
      }
      if (want !== isDocked) {
        isDocked = want;
        /* Ease the panel ONLY across the handoff. The dock rect is mirrored from a
           live element, so a standing transition on top/left/width/height makes the
           panel lag the dock on every scroll frame; see the comment on
           `.nigel-dock-move` in nigel.css. The class goes on for the length of the
           move and comes straight off, so taking the berth and leaving it are the
           only animated moments. */
        root.classList.add('nigel-dock-move');
        clearTimeout(moveTimer);
        moveTimer = setTimeout(function () {
          root.classList.remove('nigel-dock-move');
        }, 340);
        root.classList.toggle('nigel-docked', want);
        /* Docked AND open, the panel is already on screen and the FAB is just
           chrome over the page. Closed, the FAB is the only way back. */
        updateFab();
      }
      if (stage) {
        var sr = stage.getBoundingClientRect();
        var cs = window.getComputedStyle(stage);
        var pinned = cs.position === 'sticky' &&
          Math.abs(sr.top - (parseFloat(cs.top) || 0)) < 2;
        stage.classList.toggle('is-pinned', pinned);
      }
    };

    /* Deliberately NOT rAF-throttled. rAF does not run in a background tab, which
       leaves the dock state stale and, worse, silently untestable in any headless
       or hidden-pane harness. The change-guard above makes the steady state a
       string compare, so a direct passive listener is the cheaper contract. */
    window.addEventListener('scroll', applyDock, { passive: true });
    window.addEventListener('resize', applyDock, { passive: true });
    applyDock();
    /* The stage's height depends on the lazy iframe having laid out. */
    window.addEventListener('load', applyDock);
  }

  /* Restore the conversation on every page load. The transcript is server-side and
     keyed on the session cookie, so this is a read of what the visitor already said
     rather than anything the page has to carry across. Costs no run. */
  fetch(ENDPOINT, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'history' })
  })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      var msgs = (data && data.messages) || [];
      if (!msgs.length) return;
      restored = true;
      greeted = true;                       /* do not greet over an existing conversation */
      /* If the greeting won the race and is already on screen, take it back out.
         A restored transcript is the real conversation; the greeting is furniture. */
      body.innerHTML = '';
      msgs.forEach(function (m) {
        bubble(m.content, m.role === 'user' ? 'you' : 'them');
      });
      renderRunsLeft(data.runsLeft);
      if (wasOpen()) openPanel('restore');
    })
    .catch(function () { /* no server, no restore; the widget still works */ })
    .then(runPendingScroll);

  function scrollDown() { body.scrollTop = body.scrollHeight; }

  /* A turn is a labelled bubble. The label matters as much as the colour: a
     transcript has to stay readable in a screenshot, in a narrow column, and to
     someone who cannot tell iris from white. */
  function bubble(text, who) {
    var turn = document.createElement('div');
    turn.className = 'turn ' + (who === 'you' ? 'you' : 'them');

    var label = document.createElement('span');
    label.className = 'turn-who';
    label.textContent = who === 'you' ? 'You' : 'Nigel';

    var m = document.createElement('div');
    m.className = 'msg';
    m.textContent = text;

    turn.appendChild(label);
    turn.appendChild(m);
    body.appendChild(turn);
    scrollDown();
    return turn;
  }

  function typing() {
    var t = document.createElement('div');
    t.className = 'typing';
    t.innerHTML = '<i></i><i></i><i></i>';
    body.appendChild(t);
    scrollDown();
    return t;
  }

  /* The greeting is deferred, which means it can land AFTER a restore that arrives
     while it was waiting — producing "Hello, I look after this site" underneath a
     conversation already in progress. Setting `greeted` at schedule time is not
     enough; the queued callback has to re-check on the way out, because the thing
     that invalidates it happens during the wait. */
  function greetOnce() {
    if (greeted || restored) return;
    greeted = true;
    var t = typing();
    setTimeout(function () {
      t.remove();
      if (restored || body.querySelector('.turn')) return;   // a real turn arrived first
      bubble(document.getElementById('lens-view')
        ? 'Hello. I look after this site. Ask me about Holonograph, then watch my output appear in the Lens on this page.'
        : 'Hello. I look after this site. Ask me about Holonograph, then watch my output appear in the Lens on the home page.');
    }, 700);
  }

  function setBusy(on) {
    busy = on;
    input.disabled = on || spent;
    send.disabled = on || spent;
    panel.classList.toggle('is-busy', on);
  }

  /* The run counter is the server's number, not ours. We only render it. */
  function renderRunsLeft(left) {
    if (left === null || left === undefined) return;
    if (left > 3) { status.innerHTML = '<i></i>online'; return; }
    if (left > 0) {
      status.innerHTML = '<i></i>' + left + ' left';
      return;
    }
    spent = true;
    status.innerHTML = '<i class="out"></i>rested';
    input.disabled = true;
    send.disabled = true;
    input.placeholder = 'Nigel is done for now';
  }

  /* Carry out a navigation. The server has already validated the target against the
     site map, so anything arriving here names a real page or a real selector; the
     client's job is only to move.

     The pause is deliberate. Navigating the instant the reply paints means the
     visitor never reads it, and the page change reads as a glitch rather than as
     Nigel taking them somewhere. */
  function samePage(path) {
    return location.pathname.replace(/\/$/, '') === path.replace(/\/$/, '');
  }

  function act(nav) {
    if (nav.path && !samePage(nav.path)) {
      rememberOpen(true);                   /* reopen on the far side */
      if (nav.selector) {
        try { sessionStorage.setItem('nigel.scrollTo', nav.selector); } catch (e) {}
      }
      /* No fragment. An invented anchor like #nigel-target does nothing except make
         the URL look broken, and a REAL one would race the selector scroll. */
      setTimeout(function () { location.href = nav.path; }, 1100);
      return;
    }
    if (nav.selector) setTimeout(function () { scrollTo_(nav.selector, true); }, 700);
  }

  /* `smooth` is right for a scroll on a page the visitor is already looking at, and
     wrong immediately after a page load: the [data-reveal] entrance animations shift
     layout underneath it and the browser abandons the scroll partway. On arrival we
     jump, then let the reveals play. */
  function scrollTo_(selector, smooth) {
    var el;
    try { el = document.querySelector(selector); } catch (e) { return; }
    if (!el) return;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  }

  /* Settle the page BEFORE measuring where to scroll.
     The site fades sections in on scroll, and a section that has not revealed yet
     still shifts layout when it does. Scrolling first and revealing after meant
     measuring against a page that then moved under us, which is how the target
     ended up 900px off. Arriving by an instant jump makes the entrance
     choreography moot anyway, so reveal the lot, then scroll on the next frame. */
  function settlePage() {
    [].forEach.call(document.querySelectorAll('[data-reveal]'), function (e) {
      e.classList.add('is-in');
    });
  }

  /* A scroll requested on the previous page, carried across the navigation.
     Read here, applied only once the restore has settled: reopening the panel
     focuses the composer, and a focus landing after the scroll undoes it. */
  var pendingScroll = null;
  try {
    pendingScroll = sessionStorage.getItem('nigel.scrollTo');
    if (pendingScroll) {
      sessionStorage.removeItem('nigel.scrollTo');
      /* Stop the browser reinstating whatever scroll position it remembers for this
         URL. It was landing a thousand pixels past the target. */
      if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    }
  } catch (e) {}

  /* Land on the section, once, after everything that could move it has finished.
     Three things fight a cross-page scroll and all of them had to be handled:
       - the browser restoring its own previous scroll position for this URL
       - the [data-reveal] entrance animations changing layout under the scroll
       - the composer taking focus when the panel reopens
     So: disable scroll restoration, wait for load, then one instant jump. */
  function runPendingScroll() {
    if (!pendingScroll) return;
    var sel = pendingScroll;
    pendingScroll = null;

    function land() {
      settlePage();
      /* two frames: one for the class to apply, one for layout to settle */
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { scrollTo_(sel, false); });
      });
    }

    if (document.readyState === 'complete') setTimeout(land, 300);
    else window.addEventListener('load', function () { setTimeout(land, 300); }, { once: true });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var message = input.value.trim();
    if (!message || busy || spent) return;

    input.value = '';
    sent += 1;
    track('nigel_message', { message_number: sent });
    bubble(message, 'you');
    setBusy(true);
    var t = typing();

    fetch(ENDPOINT, {
      method: 'POST',
      credentials: 'include',          /* the session cookie is HttpOnly + server-minted */
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: message })
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        t.remove();
        bubble(data.reply || 'I seem to have lost my train of thought. Terribly sorry.');
        renderRunsLeft(data.runsLeft);
        if (data.nav) act(data.nav);
      })
      .catch(function () {
        t.remove();
        bubble('I cannot reach my own brain at the moment. Terribly sorry. Do try again.');
      })
      .then(function () {
        setBusy(false);
        if (!spent && !window.matchMedia('(max-width: 860px)').matches) {
          try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
        }
      });
  });
})();
