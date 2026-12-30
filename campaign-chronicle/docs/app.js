/* Campaign Chronicle: gallery, slideshow and workshop. No build step, no dependencies. */
(() => {
  'use strict';

  /* ------------------------------------------------------------ utilities */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  /* "2026-11-21" -> "21 November 2026" (falls back to the raw text) */
  const fmtDate = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return String(iso || '');
    try { return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); }
    catch { return String(iso); }
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = { base: '' };   // folder prefix inside the repository, from site.json (repo_path)
  const money = (n) => '$' + (Number(n) || 0).toFixed(2);

  const mem = {};
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return mem[k] ?? null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { mem[k] = v; } },
    del(k) { try { localStorage.removeItem(k); } catch { delete mem[k]; } },
  };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = true;
      else if (k === 'disabled') el.disabled = true;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'session';

  async function getJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.json();
  }

  /* ------------------------------------------------------------ settings */
  const S = {
    get repo() { return store.get('dnd_repo') || ''; },
    get token() { return store.get('dnd_token') || ''; },
    get branch() { return store.get('dnd_branch') || 'main'; },
  };

  /* ------------------------------------------------------------ GitHub API (workshop only) */
  /* ---- bold and italics in write-ups: kept in the plain text as **bold**, *italic* and ***both*** ---- */
  function formatted(text) {                          // text to elements; never HTML
    const out = [], re = /(\*{1,3})([^\s*](?:[^]*?[^\s*])?)\1(?!\*)/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      out.push(text.slice(last, m.index));
      const inner = formatted(m[2]);
      out.push(m[1].length === 1 ? h('em', null, inner) : m[1].length === 2 ? h('strong', null, inner) : h('strong', null, h('em', null, inner)));
      last = re.lastIndex;
    }
    out.push(text.slice(last));
    return out.filter((x) => x !== '');
  }
  /* what was copied from Google Docs, Word or a web page, as plain text with those marks; null if nothing in it is bold, italic or a list */
  function pastedText(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');          // inert: runs no scripts and loads nothing
    const lines = [[]];
    let any = false;
    const BLOCK = /^(P|DIV|LI|UL|OL|H[1-6]|TR|TABLE|BLOCKQUOTE|SECTION|ARTICLE)$/, GAP = /^(P|H[1-6]|UL|OL|BLOCKQUOTE)$/;
    const newLine = (gap) => { if (lines[lines.length - 1].length) lines.push([]); if (gap && lines.length > 1 && lines[lines.length - 2].length) lines.splice(-1, 0, []); };
    const walk = (node, bold, italic, inList, heading) => {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) {
          const t = n.nodeValue.replace(/\s+/g, ' '), runs = lines[lines.length - 1], prev = runs[runs.length - 1];
          if (!t || (t === ' ' && !runs.length)) continue;
          if (prev && prev.bold === bold && prev.italic === italic) prev.t += t; else runs.push({ t, bold, italic });
        } else if (n.nodeType === 1 && !/^(STYLE|SCRIPT|META|TITLE)$/.test(n.tagName)) {
          if (n.tagName === 'BR') { lines.push([]); continue; }
          let b = bold || /^(B|STRONG|H[1-6])$/.test(n.tagName), i = italic || /^(I|EM)$/.test(n.tagName);
          const w = n.style.fontWeight, s = n.style.fontStyle;               // Google Docs says it with styles, even <b style="font-weight:normal">
          if (w && !heading) b = w === 'bold' || w === 'bolder' || parseInt(w, 10) >= 600;
          if (s) i = s !== 'normal';
          const li = n.tagName === 'LI', block = BLOCK.test(n.tagName), gap = GAP.test(n.tagName) && !inList;
          if (block && !(inList && n.tagName === 'P' && node.tagName === 'LI')) newLine(gap);
          if (li) {
            any = true;
            const items = [...node.children].filter((c) => c.tagName === 'LI');
            lines[lines.length - 1].push({ t: node.tagName === 'OL' ? `${(node.start || 1) + items.indexOf(n)}. ` : '• ', bold: false, italic: false });
          }
          walk(n, b, i, inList || /^(UL|OL)$/.test(n.tagName), heading || /^H[1-6]$/.test(n.tagName));    // (Docs marks the text inside a heading as normal weight)
          if (block) newLine(gap);
        }
      }
    };
    walk(doc.body, false, false, false, false);
    const text = lines.map((runs) => runs.map(({ t, bold, italic }) => {
      const mark = (bold ? '**' : '') + (italic ? '*' : ''), core = t.trim();
      if (!mark || !core || core.includes('*')) return t;
      any = true;
      const at = t.indexOf(core);
      return t.slice(0, at) + mark + core + mark + t.slice(at + core.length);      // marks hug the words, spaces stay outside
    }).join('').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return any ? text : null;
  }
  function keepFormatting(box) {
    box.addEventListener('paste', (e) => {
      const html = e.clipboardData && e.clipboardData.getData('text/html');
      const text = html ? pastedText(html) : null;
      if (text == null) return;                       // nothing to keep: let the browser paste as usual
      e.preventDefault();
      if (!document.execCommand('insertText', false, text)) {                // (the browser's own insert keeps Undo working)
        box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end');
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    return box;
  }
  /* under a write-up box: the tip, and what the story will look like once there is any formatting to show */
  function formatPreview(box) {
    const body = h('div', { class: 'wu-preview-text', tabindex: '0' });
    const wrap = h('div', { class: 'wu-preview' }, h('div', { class: 'muted small' }, 'How it will look in the story'), body);
    const draw = () => {
      const paras = box.value.trim().split(/\n\s*\n/).map((p) => h('p', null, formatted(p.trim())));
      wrap.hidden = !paras.some((p) => p.querySelector('strong, em'));
      body.replaceChildren(...paras);
    };
    box.addEventListener('input', draw);
    draw();
    return h('div', null, h('p', { class: 'muted small' }, 'Bold, italics, headings and lists are kept when you paste. The box shows bold as **bold** and italics as *italic*; the story shows them properly.'), wrap);
  }

  async function api(path, opts = {}) {
    return fetch('https://api.github.com' + path, {
      ...opts,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: `Bearer ${S.token}`,
        ...(opts.headers || {}),
      },
    });
  }

  async function repoText(path) {
    const res = await api(`/repos/${S.repo}/contents/${path}?ref=${encodeURIComponent(S.branch)}`,
      { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub returned ${res.status} while reading ${path}`);
    return res.text();
  }
  async function repoJson(path) {
    const t = await repoText(path);
    return t == null ? null : JSON.parse(t);
  }
  async function repoDir(path) {                     // one listing of a folder: the names of its files
    const res = await api(`/repos/${S.repo}/contents/${path}?ref=${encodeURIComponent(S.branch)}`);
    if (!res.ok) return [];
    const j = await res.json();
    return Array.isArray(j) ? j.filter((f) => f.type === 'file').map((f) => f.name) : [];
  }
  const blobUrls = new Map();
  async function repoImage(path) {
    if (blobUrls.has(path)) return blobUrls.get(path);
    const res = await api(`/repos/${S.repo}/contents/${path}?ref=${encodeURIComponent(S.branch)}`,
      { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (!res.ok) throw new Error('image not available yet');
    const url = URL.createObjectURL(await res.blob());
    blobUrls.set(path, url);
    return url;
  }

  /* ------------------------------------------------------------ site chrome */
  async function loadSite() {
    try {
      const site = await getJson('site.json');
      $('#site-title').textContent = site.title || 'Campaign Chronicle';
      $('#site-sub').textContent = site.subtitle || '';
      document.title = site.title || 'Campaign Chronicle';
      P.base = site.repo_path ? String(site.repo_path).replace(/^\/+|\/+$/g, '') + '/' : '';
    } catch { /* defaults stay */ }
  }

  function setNav(name) {
    $$('nav a').forEach((a) => {
      if (a.dataset.nav === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      a.classList.toggle('active', a.dataset.nav === name);
    });
  }

  /* ------------------------------------------------------------ gallery */
  let galleryShown = false;
  /* start fetching the list straight away, in parallel with site.json, instead of after it */
  let indexReady = getJson('data/index.json');
  indexReady.catch(() => {});

  /* A session is a test when its title starts with "TEST", optionally numbered ("TEST2 - Dudgeon Manor"; not "Test of Courage").
     Tests stay out of the gallery unless you ask for them with the small link at the bottom; this browser remembers. */
  const isTest = (s) => /^test(\s*\d+\b|\s*[-:\u2013\u2014(]|\s*$)/i.test(String(s.title || '').trim());
  /* back in time: newest session date first, tests after the real ones */
  const byTime = (list) => [...list].sort((a, b) => (isTest(a) - isTest(b))
    || String(b.date || '').localeCompare(String(a.date || '')) || String(b.updated || '').localeCompare(String(a.updated || '')));

  /* a row of the session's other pictures under its card; each opens the slideshow there, the last one says how many are left */
  function moreStrip(s) {
    if (!s.more || !s.more.length) return null;
    const left = s.count - 1 - s.more.length;             // not shown at all
    return h('div', { class: 'more' }, s.more.map((m, i) => {
      const rest = left > 0 && i === s.more.length - 1 ? left + 1 : 0;
      return h('a', { href: `#/s/${s.id}/${m.n}`, 'aria-label': rest ? `${rest} more pictures from ${s.title}` : `Picture ${m.n} of ${s.count} from ${s.title}` },
        h('img', { src: m.thumb, alt: '', loading: 'lazy', decoding: 'async', width: '320', height: '213' }),
        rest ? h('span', { 'aria-hidden': 'true' }, `+${rest}`) : null);
    }));
  }
  function timelineItem(s, flip) {
    return h('li', { class: 'tl-item' + (flip ? ' flip' : '') },
      h('div', { class: 'tl-side' },
        h('span', { class: 'sess-date' }, fmtDate(s.date)),
        s.teaser ? h('div', { class: 'tl-story' },             // only sessions with a public write-up have one (publish.py)
          h('p', null, s.teaser),
          h('a', { class: 'btn small read-story', href: `#/s/${s.id}/story`, 'aria-label': `Read the story of ${s.title}` }, '📖 Read the story')) : null),
      h('div', { class: 'tl-card' },
        /* two more of its pictures peek out from behind the card, like a pile of prints */
        (s.more || []).slice(0, 2).map((m) => h('img', { class: 'peek', src: m.thumb, alt: '', 'aria-hidden': 'true', decoding: 'async' })),
        h('a', { class: 'sess', href: `#/s/${s.id}` },
        s.cover ? h('img', { src: s.thumb || s.cover, alt: '', loading: 'lazy', decoding: 'async', width: '640', height: '427' }) : null,
        h('span', { class: 'badge' }, `🖼️ ${s.count} ${s.count === 1 ? 'picture' : 'pictures'}`),
        h('div', { class: 'sess-meta' }, h('h3', null, s.title))),
        moreStrip(s)));
  }
  /* what a one-off picture can look like on the timeline (dnd.py and publish.py have the same list) */
  const ICONS = ['❄️', '🎄', '⭐', '🎲', '🎃', '🎂', '🔥', '🐉'];
  const iconOf = (s) => (ICONS.includes(s.icon) ? s.icon : '⭐');
  /* a one-off picture: just an icon on the line. A mouse or the keyboard brings up a small preview; phones get the title beside it. */
  function sparkItem(s) {
    const link = h('a', { class: 'spark', href: `#/s/${s.id}`, 'aria-label': `${s.title}, a one-off picture` },
        h('span', { class: 'spark-icon', 'aria-hidden': 'true' }, iconOf(s)),
        h('span', { class: 'spark-title', 'aria-hidden': 'true' }, s.title),
        h('span', { class: 'spark-pop', 'aria-hidden': 'true' },
          s.cover ? h('img', { src: s.thumb || s.cover, alt: '', loading: 'lazy', decoding: 'async', width: '640', height: '427' }) : null,
          h('b', null, s.title), h('small', null, fmtDate(s.date))));
    // it pops in the first time it is scrolled to
    if (window.IntersectionObserver) {
      const seen = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { link.classList.add('in'); seen.disconnect(); } }, { threshold: .6 });
      seen.observe(link);
    } else link.classList.add('in');
    return h('li', { class: 'tl-spark' }, link);
  }
  function timeline(list) {
    const items = [];
    let year = null, n = 0;
    for (const s of list) {
      const y = String(s.date || '').slice(0, 4);
      if (y !== year) { year = y; items.push(h('li', { class: 'tl-year' }, h('span', null, y || 'Undated'))); }
      items.push(s.oneoff ? sparkItem(s) : timelineItem(s, n++ % 2 === 1));
    }
    return h('ol', { class: 'timeline' }, items);
  }

  async function showGallery() {
    setNav('gallery');
    if (galleryShown) return;
    const app = $('#app');
    app.replaceChildren(h('div', { class: 'wrap' }, h('p', { class: 'muted' }, 'Unrolling the scrolls…')));
    let list = [];
    try { const got = indexReady || getJson('data/index.json'); indexReady = null;      // the head start is used once; later visits fetch fresh
      list = byTime((await got).sessions.filter((s) => s.count > 0)); }
    catch { /* shows empty state */ }
    const tests = list.filter(isTest), real = list.filter((s) => !isTest(s));
    const tales = h('div', { id: 'tales' });
    const toggle = tests.length ? h('button', { class: 'tests-toggle', id: 'tests-toggle', type: 'button', onclick: () => {
      store.set('dnd_show_tests', store.get('dnd_show_tests') === '1' ? '0' : '1'); draw();
    } }) : null;
    function draw() {
      const on = store.get('dnd_show_tests') === '1';
      tales.replaceChildren(...[
        real.length ? timeline(real) : h('div', { class: 'empty' },
          h('p', null, 'The scrolls are still blank. No tales have been illustrated yet.'),
          h('a', { href: '#/workshop' }, 'Visit the workshop to conjure the first one')),
        on && tests.length ? h('section', { id: 'tests', 'aria-label': 'Test sessions' }, h('h2', { class: 'tests-head' }, 'Test sessions'), timeline(tests)) : null,
      ].filter(Boolean));
      if (toggle) { toggle.textContent = on ? 'hide tests' : 'show tests'; toggle.setAttribute('aria-expanded', String(on)); }
    }
    draw();
    app.replaceChildren(h('div', { class: 'wrap' },
      h('div', { class: 'hero' }, h('h1', null, 'The Chronicle'),
        h('p', null, 'Travel back through our tales. Pick one to relive it as a slideshow.'),
        h('div', { class: 'flourish', 'aria-hidden': 'true' }, h('span', null, '✦'))),
      tales,
      h('p', { class: 'gallery-foot' }, 'Told from memory, as the best tales are. Details of events may differ from how they truly unfolded.'),
      toggle));
    galleryShown = true;
  }

  /* ------------------------------------------------------------ slideshow viewer */
  const V = { open: false, session: null, i: 0, timer: null, idle: null, returnFocus: null };

  /* Snow for a wintry one-off. The canvas lies behind the picture, so it only ever shows in the black around it. */
  const SNOWY = ['🎄', '❄️'];
  function snowfall() {
    const el = h('canvas', { class: 'v-snow', 'aria-hidden': 'true' }), ctx = el.getContext('2d');
    let w = 0, high = 0, last = 0, flakes = [];
    const flake = (y) => { const near = Math.random();      // near flakes are bigger, brighter and faster
      return { x: Math.random() * w, y, r: 0.8 + near * 2, v: 18 + near * 34, a: 0.35 + near * 0.5, p: Math.random() * 7, s: 6 + Math.random() * 12 }; };
    function fit() {
      const d = Math.min(window.devicePixelRatio || 1, 2);
      w = el.clientWidth; high = el.clientHeight;
      el.width = w * d; el.height = high * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.fillStyle = '#fff';
      flakes = Array.from({ length: Math.min(260, Math.round(w * high / 5000)) }, () => flake(Math.random() * high));
    }
    function frame(now) {
      if (!el.isConnected) return;                          // the viewer was closed
      if (el.clientWidth !== w || el.clientHeight !== high) fit();
      const dt = Math.min((now - last) / 1000, 0.05); last = now;
      ctx.clearRect(0, 0, w, high);
      for (const f of flakes) {
        f.y += f.v * dt; f.p += dt * 0.7;
        if (f.y > high + 4) Object.assign(f, flake(-4));
        ctx.globalAlpha = f.a;
        ctx.beginPath(); ctx.arc(f.x + Math.sin(f.p) * f.s, f.y, f.r, 0, 6.3); ctx.fill();
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    return el;
  }

  async function openViewer(sid, start, story) {
    const box = $('#viewer');
    let session;
    try { session = await getJson(`data/sessions/${sid}/session.json`); }
    catch {
      location.hash = '#/';
      return;
    }
    if (!session.images || !session.images.length) { location.hash = '#/'; return; }
    V.session = session;
    V.open = true;
    V.returnFocus = document.activeElement;
    box.hidden = false;
    document.body.style.overflow = 'hidden';
    box.classList.toggle('single', session.images.length === 1);      // nothing to go back or on to
    box.replaceChildren(
      h('div', { class: 'v-top' },
        h('h2', null, session.title, session.date ? h('span', { class: 'v-date' }, fmtDate(session.date)) : null),
        h('span', { class: 'v-count', id: 'v-count', 'aria-live': 'polite' }),
        h('button', { class: 'btn primary small', id: 'v-story-btn', hidden: true, 'aria-expanded': 'false', title: 'Read the write-up (r)', onclick: toggleStory }, storyLabel(false)),
        h('button', { class: 'icon-btn', id: 'v-play', 'aria-label': 'Autoplay', 'aria-pressed': 'false', title: 'Autoplay (space)', onclick: toggleAuto }, '▶'),
        h('button', { class: 'icon-btn', 'aria-label': 'Full screen', title: 'Full screen (f)', onclick: toggleFull }, '⛶'),
        h('button', { class: 'icon-btn', id: 'v-close', 'aria-label': 'Close slideshow', title: 'Close (esc)', onclick: closeViewer }, '✕')),
      h('div', { class: 'v-stage', id: 'v-stage' },
        h('img', { id: 'v-img', alt: '' }),
        h('p', { class: 'v-err', id: 'v-err', hidden: true, role: 'status' }, 'This picture could not be loaded. Check your connection, then press the arrow or reload the page.'),
        h('button', { class: 'icon-btn v-nav prev', 'aria-label': 'Previous image', onclick: () => go(-1) }, '‹'),
        h('button', { class: 'icon-btn v-nav next', 'aria-label': 'Next image', onclick: () => go(1) }, '›')),
      h('div', { class: 'v-cap' }, h('p', { id: 'v-text' }), h('div', { class: 'v-dots', id: 'v-dots' })));
    if (session.oneoff && SNOWY.includes(session.icon) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) box.prepend(snowfall());
    show(Math.min(Math.max(start || 0, 0), session.images.length - 1), true);
    loadStory(session, story);
    $('#v-close').focus();
    document.addEventListener('keydown', onKey);
    box.addEventListener('mousemove', wake);
    box.addEventListener('touchstart', onTouchStart, { passive: true });
    box.addEventListener('touchend', onTouchEnd, { passive: true });
    wake();
  }

  function show(i, instant) {
    const imgs = V.session.images;
    V.i = (i + imgs.length) % imgs.length;
    const im = imgs[V.i];
    const el = $('#v-img'), err = $('#v-err');
    /* Only swap the picture in once the new one has really loaded. Until then the stage is blank (never the previous
       picture under the new caption), and a picture that fails to load says so instead of silently showing the old one. */
    const token = V.token = (V.token || 0) + 1;
    el.classList.add('fade');
    err.hidden = true;
    const loaded = new Promise((ok, no) => { const t = new Image(); t.onload = ok; t.onerror = no; t.src = im.file; });
    Promise.all([loaded, sleep(instant ? 0 : 220)]).then(() => {
      if (token !== V.token || !V.open) return;
      el.src = im.file;
      el.alt = im.caption || V.session.title;
      el.classList.remove('fade');
    }).catch(() => {
      if (token !== V.token || !V.open) return;
      el.removeAttribute('src');
      el.alt = '';
      err.hidden = false;
    });
    $('#v-text').textContent = im.caption || '';
    $('#v-count').textContent = `${V.i + 1} / ${imgs.length}`;
    const dots = $('#v-dots');
    dots.replaceChildren(...(imgs.length > 1 && imgs.length <= 20 ? imgs.map((_, n) =>
      h('button', { 'aria-label': `Go to image ${n + 1}`, 'aria-current': String(n === V.i), onclick: () => show(n) })) : []));
    history.replaceState(null, '', `#/s/${V.session.id}/${V.i + 1}`);
    const nxt = imgs[(V.i + 1) % imgs.length];
    if (nxt) new Image().src = nxt.file;
  }

  const go = (d) => { if (V.session.images.length < 2) return; show(V.i + d); restartAuto(); };

  /* the session write-up, published next to session.json; the Story button only appears if it exists */
  const storyLabel = (open) => (open ? `🖼️ See ${V.session.images.length === 1 ? 'the picture' : V.session.images.length + ' pictures'}` : '📖 Read the story');
  async function loadStory(session, openNow) {
    if (session.writeup_public !== true) return;
    try {
      const res = await fetch(`data/sessions/${session.id}/writeup.md`, { cache: 'no-store' });
      if (!res.ok) return;
      const text = (await res.text()).trim();
      if (!text || !V.open || V.session !== session) return;
      const paras = text.split(/\n\s*\n/).map((p) => h('p', null, formatted(p.trim())));
      $('#viewer').append(h('div', { class: 'v-story', id: 'v-story', hidden: true, role: 'region', 'aria-label': 'Session write-up' },
        h('div', { class: 'v-story-inner' }, h('h2', null, session.title), h('p', { class: 'muted small' }, 'The write-up this session was illustrated from.'), paras,
        h('div', { class: 'v-story-end' }, h('button', { class: 'btn primary', id: 'v-story-end', type: 'button', onclick: () => { toggleStory(false); $('#v-story-btn').focus(); } }, storyLabel(true))))));
      $('#v-story-btn').hidden = false;
      if (openNow) toggleStory(true);
    } catch { /* no write-up: no button */ }
  }
  function toggleStory(force) {
    const panel = $('#v-story'), btn = $('#v-story-btn');
    if (!panel) return false;
    const open = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !open;
    $('#viewer').classList.toggle('reading', open);          // the title bar, with the way to the pictures, stays put while reading
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = storyLabel(open);
    if (open) panel.querySelector('.v-story-inner').scrollTop = 0;
    return open;
  }

  function toggleAuto() {
    const btn = $('#v-play');
    if (V.timer) { clearInterval(V.timer); V.timer = null; btn.setAttribute('aria-pressed', 'false'); btn.textContent = '▶'; wake(); return; }
    btn.setAttribute('aria-pressed', 'true'); btn.textContent = '❚❚';
    V.timer = setInterval(() => show(V.i + 1), 7000);
    wake();
  }
  function restartAuto() {
    if (!V.timer) return;
    clearInterval(V.timer);
    V.timer = setInterval(() => show(V.i + 1), 7000);
  }
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen();
    else $('#viewer').requestFullscreen?.().catch(() => {});
  }
  function wake() {
    const box = $('#viewer');
    box.classList.remove('idle');
    clearTimeout(V.idle);
    /* the title bar and caption only fade during autoplay, and never while the mouse rests on a control; the arrows never do */
    if (V.timer) V.idle = setTimeout(() => (box.querySelector('.v-top:hover, .v-nav:hover, .v-cap:hover') ? wake() : box.classList.add('idle')), 3500);
  }
  /* phones: swipe, or tap the left or right half of the picture. Left alone: pinches, a zoomed-in page, long presses, buttons and the story. */
  let touch = null;
  const onTouchStart = (e) => {
    wake();
    const t = e.changedTouches[0], zoomed = window.visualViewport && window.visualViewport.scale > 1.05;
    touch = e.touches.length > 1 || zoomed || $('#viewer').classList.contains('reading') || e.target.closest('button') ? null
      : { x: t.clientX, y: t.clientY, at: Date.now(), onPicture: !!e.target.closest('.v-stage') };
  };
  const onTouchEnd = (e) => {
    if (!touch) return;
    const from = touch, t = e.changedTouches[0], dx = t.clientX - from.x, dy = t.clientY - from.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    else if (from.onPicture && Math.abs(dx) < 12 && Math.abs(dy) < 12 && Date.now() - from.at < 500) go(t.clientX < window.innerWidth / 2 ? -1 : 1);
  };
  function onKey(e) {
    if (!V.open) return;
    wake();
    if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'Escape') { const p = $('#v-story'); if (p && !p.hidden) toggleStory(false); else closeViewer(); }
    else if (e.key.toLowerCase() === 'r' && $('#v-story')) toggleStory();
    else if (e.key === ' ' && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); toggleAuto(); }
    else if (e.key.toLowerCase() === 'f') toggleFull();
  }
  function teardownViewer() {
    if (!V.open) return;
    V.open = false;
    clearInterval(V.timer); V.timer = null;
    clearTimeout(V.idle);
    const box = $('#viewer');
    box.hidden = true;
    box.replaceChildren();
    box.classList.remove('idle', 'reading');
    box.removeEventListener('mousemove', wake);
    box.removeEventListener('touchstart', onTouchStart);
    box.removeEventListener('touchend', onTouchEnd);
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = '';
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    V.returnFocus?.focus?.();
  }
  function closeViewer() {
    teardownViewer();
    if (location.hash.startsWith('#/s/')) location.hash = '#/';
  }

  /* ------------------------------------------------------------ settings dialog */
  function openSettings() {
    const dlg = $('#settings');
    $('#s-repo').value = S.repo;
    $('#s-token').value = S.token;
    setMsg('', '');
    dlg.showModal();
  }
  function setMsg(text, kind) {
    const m = $('#s-msg');
    m.textContent = text;
    m.className = 'note ' + (kind || '');
  }
  async function saveSettings() {
    const repo = $('#s-repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
    const token = $('#s-token').value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { setMsg('Enter the repository as owner/repo and paste the token.', 'err'); return; }
    store.set('dnd_repo', repo); store.set('dnd_token', token);
    setMsg('Testing…', '');
    try {
      const r = await api(`/repos/${repo}`);
      if (r.status === 401) throw new Error('GitHub rejected the token.');
      if (!r.ok) throw new Error(`Cannot see the repository (HTTP ${r.status}). Check the name and the token's repository access.`);
      const info = await r.json();
      store.set('dnd_branch', info.default_branch || 'main');
      const w = await api(`/repos/${repo}/actions/workflows/dnd.yml`);
      if (!w.ok) throw new Error('The repository is reachable, but the "DnD pipeline" workflow was not found or the token lacks Actions permission.');
      const c = await api(`/repos/${repo}/contents/${P.base}config.json?ref=${encodeURIComponent(info.default_branch || 'main')}`);
      if (!c.ok) throw new Error('Could not read config.json: give the token Contents: Read-only.');
      setMsg('Connected.', 'ok');
      setTimeout(() => { $('#settings').close(); if (location.hash.startsWith('#/workshop')) route(true); }, 600);
    } catch (e) { setMsg(e.message || String(e), 'err'); }
  }
  function wireSettings() {
    $('#settings-form').addEventListener('submit', (e) => { e.preventDefault(); saveSettings(); });
    $('#s-save').addEventListener('click', saveSettings);
    $('#s-close').addEventListener('click', () => $('#settings').close());
    $('#s-forget').addEventListener('click', () => {
      store.del('dnd_token'); $('#s-token').value = ''; setMsg('Token removed from this browser.', 'ok');
      if (location.hash.startsWith('#/workshop')) route(true);
    });
  }

  /* ------------------------------------------------------------ workshop */
  const W = { cfg: null, usage: null, index: null, refs: [], sid: null, session: null, stage: 'scenes',
              selected: new Set(), busy: false, banner: null, dry: false, loadedFor: null, view: null };

  const refCost = () => W.cfg.prices.reference_image_usd || 0;

  /* reference pictures live in references/<folder>/<name>.png; the ids used everywhere are "folder/name.png" */
  const refFolders = (cfg) => cfg.reference_folders || { 'player-characters': 'player character', npcs: 'NPC' };
  const dropRefPictures = () => { for (const k of [...blobUrls.keys()]) if (k.startsWith(`${P.base}references/`)) { URL.revokeObjectURL(blobUrls.get(k)); blobUrls.delete(k); } };
  async function listRefs(cfg) {
    /* already-downloaded pictures are kept (dropRefPictures runs after a reference change), so reopening the Workshop is quick */
    const folders = Object.keys(refFolders(cfg));
    const dirs = await Promise.all(folders.map((f) => repoDir(`${P.base}references/${f}`).catch(() => [])));
    const lists = dirs.map((names, i) => names.filter((n) => /\.(png|jpe?g|webp)$/i.test(n)).map((n) => `${folders[i]}/${n}`));
    /* descriptions: references/<folder>/<subject>.md, one per subject, shared by all its pictures */
    const mds = dirs.flatMap((names, i) => names.filter((n) => /\.md$/i.test(n)).map((n) => `${folders[i]}/${n}`));
    W.labels = (await repoJson(`${P.base}references/labels.json`).catch(() => null)) || {};
    W.descs = {};
    await Promise.all(mds.map(async (id) => { W.descs[id] = ((await repoText(`${P.base}references/${id}`).catch(() => '')) || '').trim(); }));
    return lists.flat();
  }
  const subjectBase = (id) => id.split('/').pop().replace(/\.[^.]+$/, '').replace(/-\d+$/, '');
  const descFor = (folder, base) => W.descs && W.descs[`${folder}/${base}.md`] || '';
  /* Shrink a picture in the browser so it fits in a workflow input (about 40 KB). The token cannot write to the repo,
     so the picture travels inside the run request; bigger originals can still be added on GitHub. */
  const blobToB64 = (blob) => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => no(new Error('Could not read the picture.'));
    r.readAsDataURL(blob);
  });
  async function shrinkImage(file, limit = 52000) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { throw new Error('That file is not a picture this browser can read.'); }
    for (const maxDim of [768, 640, 512, 448, 384, 320, 256]) {
      const k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k)), hh = Math.max(1, Math.round(bmp.height * k));
      const c = document.createElement('canvas'); c.width = w; c.height = hh;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(bmp, 0, 0, w, hh);
      for (const q of [0.88, 0.8, 0.7, 0.6, 0.5]) {
        const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
        const data = blob ? await blobToB64(blob) : '';
        if (data && data.length <= limit) return { data, w, h: hh, kb: Math.max(1, Math.round(blob.size / 1024)) };
      }
    }
    throw new Error('That picture is too detailed to shrink enough. Try a simpler or smaller one, or add it on GitHub.');
  }
  const refSlug = (t) => String(t).toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

  const refName = (id) => id.split('/').pop().replace(/\.[^.]+$/, '').replace(/-\d+$/, '').replace(/[-_]+/g, ' ');
  const refKind = (id) => refFolders(W.cfg)[id.split('/')[0]] || id.split('/')[0];
  /* what a picture shows ("close-up", "full body"...), set in the reference editor; pictures of one subject share a name */
  const refView = (id) => (W.labels && W.labels[id]) || '';
  const refNum = (id) => { const m = id.split('/').pop().replace(/\.[^.]+$/, '').match(/-(\d+)$/); return m ? m[1] : ''; };
  const refShort = (id) => refName(id) + (refView(id) ? ` · ${refView(id)}` : refNum(id) ? ` (${refNum(id)})` : '');
  /* a tick box with a small picture, so pictures of the same character can be told apart */
  function refChoice(id, checked, onchange, extra) {
    const img = h('img', { alt: refShort(id), class: 'ref-thumb', loading: 'lazy' });
    repoImage(`${P.base}references/${id}`).then((u) => { img.src = u; }).catch(() => {});
    return h('label', { class: 'check ref-choice', title: refShort(id) },
      h('input', Object.assign({ type: 'checkbox', checked: !!checked, onchange }, extra || {})), img,
      h('span', null, h('span', { style: 'text-transform:capitalize' }, refName(id)), ' ', h('span', { class: 'muted small' }, `(${refKind(id)})`),
        refView(id) ? h('span', { class: 'view-tag' }, refView(id)) : refNum(id) ? h('span', { class: 'muted small' }, ` #${refNum(id)}`) : null));
  }

  /* quiet: refresh what we know about the session without redrawing the page */
  async function showWorkshop(sid, force, quiet) {
    setNav('workshop');
    galleryShown = false;
    const app = $('#app');
    if (!S.repo || !S.token) {
      app.replaceChildren(h('div', { class: 'wrap' },
        h('div', { class: 'panel' },
          h('h1', null, 'Workshop'),
          h('p', { class: 'muted' }, 'Connect this page to your repository to turn session write-ups into illustrations. You only need to do this once per browser.'),
          h('button', { class: 'btn primary', onclick: openSettings }, 'Connect to GitHub'))));
      return;
    }
    if (W.busy && !force) return;
    if (!quiet) app.replaceChildren(h('div', { class: 'wrap' }, h('p', { class: 'muted' }, 'Loading workshop…')));
    try {
      const [cfg, usage, index, balance] = await Promise.all([
        repoJson(P.base + 'config.json'), repoJson(P.base + 'docs/data/usage.json'), repoJson(P.base + 'docs/data/index.json'),
        repoJson(P.base + 'docs/data/balance.json').catch(() => null)]);
      W.balance = balance || {};
      if (!cfg) throw new Error('config.json was not found in the repository.');
      W.cfg = cfg; W.usage = usage || { spent_usd: 0, budget_usd: cfg.caps.monthly_budget_usd };
      W.index = index || { sessions: [] };
      indexReady = null;                                // the gallery should fetch its list afresh after a visit here
      W.refs = await listRefs(cfg);
      if (sid) {
        const knownIds = new Set(W.loadedFor === sid && W.session ? W.session.scenes.map((x) => x.id) : []);
        W.session = await repoJson(`${P.base}docs/data/sessions/${sid}/session.json`);
        if (!W.session) throw new Error('That session was not found.');
        if (W.loadedFor === sid) {                      // scenes you just added come ticked; keep your other ticks as they are
          const fresh = W.session.scenes.filter((x) => !knownIds.has(x.id));
          if (fresh.length && (W.session.images || []).length) {
            // you added a moment to a session that already has pictures: tick just the new one, so the existing pictures stay as they are
            W.selected = new Set(fresh.map((x) => x.id));
          } else fresh.forEach((x) => W.selected.add(x.id));
          for (const id of [...W.selected]) if (!W.session.scenes.some((x) => x.id === id)) W.selected.delete(id);
        }
        if (W.loadedFor !== sid) {
          W.view = null;
          W.stage = { scenes: 'scenes', prompts: 'prompts', done: 'images' }[W.session.status] || 'scenes';
          W.selected = new Set(W.session.selected && W.session.selected.length ? W.session.selected : W.session.scenes.map((s) => s.id));
        }
      } else { W.session = null; }
      W.sid = sid || null;
      W.loadedFor = sid || null;
      if (sid) {
        basketLoad(sid);
        if (B.sent && !W.busy) {                         // sent before a reload, or contact was lost: see what became of it
          await basketSettle().catch(() => null);
          if (B.sent && Date.now() - B.sent.at > 40 * 60 * 1000) { B.sent = null; basketSave(); }      // no run can still be going by then
        }
        const gone = basketFix(W.session);
        if (gone) setBanner('err', `${gone} waiting change${gone === 1 ? ' was' : 's were'} taken out of the basket, because the picture is no longer there.`);
      }
      if (quiet) drawBasket(); else paint();
    } catch (e) {
      if (quiet) return;
      app.replaceChildren(h('div', { class: 'wrap' }, h('div', { class: 'panel' },
        h('h2', null, 'Could not load the workshop'),
        h('p', { class: 'note err' }, e.message || String(e)),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: openSettings }, 'Connection settings'),
          h('button', { class: 'btn ghost', onclick: () => showWorkshop(sid, true) }, 'Try again')))));
    }
  }

  function paint() {
    $('#app').replaceChildren(h('div', { class: 'wrap' }, strip(), banner(), W.sid ? sessionView() : homeView()));
    W.typed = false;
    updateBanner();
    if (W.sid) drawBasket();
    if (W.busy) setBusy(true);                          // buttons drawn while a run is going start off disabled
  }

  function strip() {
    const spent = W.usage.spent_usd || 0, budget = W.usage.budget_usd || W.cfg.caps.monthly_budget_usd;
    const pct = Math.min(100, (spent / budget) * 100);
    return h('div', { class: 'strip' },
      h('div', { class: 'meter' },
        h('div', { class: 'meter-top' }, h('span', null, 'Spent this month'), h('span', null, `${money(spent)} of ${money(budget)}`)),
        h('div', { class: 'meter-bar', role: 'img', 'aria-label': `${Math.round(pct)}% of the monthly budget used` },
          h('i', { class: pct > 80 ? 'hot' : '', style: `width:${pct}%` }))),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: W.dry, onchange: (e) => { W.dry = e.target.checked; drawBasket(); } }),
        'Test mode (fake results, no spend)'),
      h('button', { class: 'btn ghost', onclick: openSettings }, 'Connection'));
  }

  function banner() { return h('div', { class: 'banner', id: 'banner', role: 'status', hidden: true }); }
  function updateBanner() {
    const el = $('#banner');
    if (!el) return;
    const b = W.banner;
    if (!b) { el.hidden = true; return; }
    el.hidden = false;
    el.className = 'banner ' + (b.kind || '');
    el.replaceChildren(...[
      b.kind === 'busy' ? h('span', { class: 'spin' }) : null,
      h('span', null, b.text),
      b.link ? h('a', { href: b.link, target: '_blank', rel: 'noopener' }, 'View run') : null,
      b.action ? h('button', { class: 'btn small', type: 'button', onclick: b.action.run }, b.action.label) : null,
    ].filter(Boolean));
  }
  function setBanner(kind, text, link, action) { W.banner = text ? { kind, text, link, action } : null; updateBanner(); }
  function setBusy(b) {
    W.busy = b;
    $$('#app .act').forEach((el) => { el.disabled = b || el.dataset.off === '1'; });
    drawBasket();
  }

  /* ------------------------------------------------------------ the basket
     Changes to one session wait here and go to GitHub together, as one "batch" run. Kept in localStorage per session, so a
     reload loses nothing. Each item: key (unique), slot (one item per slot: "details", "captions", "cover", "writeup" or
     "img:<file>"), step + payload (what the pipeline gets), and label/detail/cost/file for showing it.
     B.sent remembers what is on its way: those items stay locked until the run's results say what happened to each, so a
     reload or a lost connection can't make the same paid change twice. */
  const B = { sid: null, items: [], sent: null, open: false };
  const BATCH_ORDER = { edit: 0, writeup: 1, version: 2, reprompt: 3 };
  const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  const baseName = (f) => String(f || '').split('/').pop();
  const isSending = (it) => !!B.sent && B.sent.keys.includes(it.key);
  const pending = (slot) => B.items.find((it) => it.slot === slot && !isSending(it));
  const makesPicture = (it) => it.step === 'refine_image' || it.step === 'generate';

  function basketLoad(sid) {
    if (B.sid === sid) return;
    let got = null;
    try { got = JSON.parse(store.get('dnd_basket_' + sid) || 'null'); } catch { /* start empty */ }
    B.sid = sid; B.items = (got && got.items) || []; B.sent = (got && got.sent) || null; B.open = false;
  }
  function basketSave() {
    if (B.items.length || B.sent) store.set('dnd_basket_' + B.sid, JSON.stringify({ items: B.items, sent: B.sent }));
    else store.del('dnd_basket_' + B.sid);
  }
  /* what a picture is called now: a refine, redo or switch gives its slot a new file and keeps the old one as an alternative */
  function currentName(s, name) {
    const im = (s.images || []).find((x) => baseName(x.file) === name || (x.versions || []).some((v) => baseName(v.file) === name));
    return im ? baseName(im.file) : null;
  }
  /* bring waiting changes in line with the session as it is now; drops those whose picture is gone */
  function basketFix(s) {
    let dropped = 0;
    B.items = B.items.filter((it) => {
      if (isSending(it)) return true;
      const p = it.payload;
      if (it.slot === 'captions') {
        p.captions = Object.fromEntries(Object.entries(p.captions).map(([n, c]) => [currentName(s, n), c]).filter(([n]) => n));
        p.order = p.order.map((n) => currentName(s, n)).filter(Boolean);
        return p.order.length > 0;
      }
      if (!it.file) return true;
      const old = it.file, now = currentName(s, old);
      if (!now || (it.step === 'version' && p.version === now)) { dropped++; return false; }
      if (now === old) return true;
      if (it.step === 'refine_image') { p.file = now; if (!p.from) p.from = old; }        // still starts from the picture you were looking at
      else if (it.step === 'generate') p.prompts[0].replaces = now;
      else if (it.step === 'version') p.file = now;
      else if (it.step === 'reprompt') p.items[0].file = now;
      else if (p.image_prompts) p.image_prompts = { [now]: p.image_prompts[old] };
      else if (p.cover) p.cover = now;
      else if (p.link_preview) p.link_preview = now;
      it.file = now;
      if (it.slot.startsWith('img:')) it.slot = 'img:' + now;
      return true;
    });
    B.items = B.items.filter((it, k) => isSending(it) || !B.items.some((x, j) => j > k && x.slot === it.slot && !isSending(x)));   // the newest wins
    basketSave();
    return dropped;
  }
  function basketAdd(item) {
    const had = pending(item.slot);
    const it = Object.assign({ key: newKey(), cost: 0 }, item);
    if (had) B.items[B.items.indexOf(had)] = it; else B.items.push(it);
    basketFix(W.session);                              // the page may be showing a picture a run has just replaced
    W.typed = false;
    drawBasket();
    if (!W.busy) setBanner('ok', had ? 'Updated in the basket: it replaces the change that was waiting there.' : 'Added to the basket. Add more, or send it when you are ready.');
  }
  function basketDrop(slot) {
    const it = pending(slot);
    if (it) { B.items.splice(B.items.indexOf(it), 1); basketSave(); drawBasket(); }
    return !!it;
  }

  /* After a run: take out what was done, keep what failed (with the reason). Returns the results, or null if there are none
     for this basket yet. Throws if GitHub can't be reached, in which case nothing is assumed. */
  async function basketSettle() {
    if (!B.sent) return null;
    const r = await repoJson(`${P.base}docs/data/batches/${B.sid}.json`);
    if (!r || r.id !== B.sent.id) return null;
    const by = new Map((r.results || []).map((x) => [x.key, x]));
    B.items = B.items.filter((it) => !(isSending(it) && by.get(it.key) && by.get(it.key).ok));
    for (const it of B.items) if (isSending(it)) it.error = (by.get(it.key) || {}).error || 'This one was not reached. Send it again.';
    B.sent = null;
    basketSave();
    return r;
  }

  function basketTotals() {
    const open = B.items.filter((it) => !isSending(it)), C = W.cfg.caps;
    const cost = open.reduce((n, it) => n + (it.cost || 0), 0), pictures = open.filter(makesPicture).length;
    const left = (W.usage.budget_usd || C.monthly_budget_usd) - (W.usage.spent_usd || 0);
    let stop = '';
    if (pictures > C.max_images_per_run) stop = `At most ${C.max_images_per_run} pictures can be made in one go. Take ${pictures - C.max_images_per_run} out and send them next time.`;
    else if (!W.dry && cost > C.per_run_budget_usd) stop = `That is over the ${money(C.per_run_budget_usd)} limit for one send. Take something out, or lower a quality.`;
    else if (!W.dry && cost > left) stop = `That is more than what is left of this month's budget (${money(left)}).`;
    return { open, cost, pictures, stop };
  }

  async function basketSend() {
    if (W.busy || B.sent) return;
    const { open, stop } = basketTotals();
    if (!open.length || stop) return;
    const ops = [...open].sort((a, b) => (BATCH_ORDER[a.step] ?? 9) - (BATCH_ORDER[b.step] ?? 9)).map(({ key, step, payload }) => ({ key, step, payload }));
    const payload = { id: newKey(), ops };
    if (JSON.stringify(payload).length > 58000) { setBanner('err', 'The basket is too big to send in one go. Take something out (a long write-up takes the most room).'); return; }
    B.sent = { id: payload.id, at: Date.now(), keys: ops.map((o) => o.key) };
    for (const it of open) delete it.error;
    basketSave(); drawBasket();
    await runStep('batch', B.sid, payload, `Sending ${ops.length} change${ops.length === 1 ? '' : 's'}`);
    drawBasket();
  }

  function basketRow(it) {
    const busy = isSending(it);
    let pic = h('span', { class: 'b-icon', 'aria-hidden': 'true' }, it.step === 'writeup' ? '✎' : '✦');
    if (it.picture) {
      pic = h('img', { class: 'b-thumb', alt: '' });
      const img = pic;
      repoImage(P.base + 'docs/' + it.picture).then((u) => { img.src = u; }).catch(() => {});
    }
    return h('li', { class: 'b-item' + (busy ? ' sending' : '') + (it.error ? ' failed' : ''), 'data-slot': it.slot }, pic,
      h('div', { class: 'b-text' }, h('b', null, it.label), it.detail ? h('div', { class: 'muted small b-detail' }, it.detail) : null,
        it.error ? h('div', { class: 'note err small' }, `Failed: ${it.error}`) : null),
      h('span', { class: 'muted small b-cost' }, it.cost ? money(it.cost) : 'free'),
      busy ? h('span', { class: 'spin', role: 'img', 'aria-label': 'Sending' })
        : h('button', { class: 'b-x', type: 'button', 'aria-label': `Take out: ${it.label}`, title: 'Take out of the basket',
          onclick: () => {
            B.items = B.items.filter((x) => x !== it); basketSave();
            if (['captions', 'cover', 'preview', 'writeup', 'details'].includes(it.slot) && !W.typed) paint(); else drawBasket();
          } }, '✕'));
  }
  function drawBasket() {
    const box = $('#basket');
    if (!box) return;
    const { open, cost, pictures, stop } = basketTotals();
    box.hidden = !B.items.length;
    box.closest('.work').classList.toggle('has-basket', !!B.items.length);
    if (!B.items.length) { box.replaceChildren(); return; }
    box.classList.toggle('open', B.open);
    const lost = B.sent && !W.busy;                    // sent earlier, outcome not known yet (the page was reloaded or lost contact)
    const blocked = W.busy || !!B.sent || !open.length || !!stop;
    const total = `${open.length} change${open.length === 1 ? '' : 's'} waiting · ${cost ? 'about ' + money(cost) : 'free'}`;
    box.replaceChildren(
      h('button', { class: 'b-head', type: 'button', 'aria-expanded': String(B.open), onclick: () => { B.open = !B.open; drawBasket(); } },
        h('h2', null, 'Basket'), h('span', { class: 'muted small', id: 'basket-total' }, total)),
      h('div', { class: 'b-body' },
        h('ul', { class: 'b-list' }, B.items.map(basketRow)),
        lost ? h('div', { class: 'note small' }, 'An earlier send may still be running, so it is locked to avoid paying twice. ',
          h('button', { class: 'btn small', id: 'basket-check', type: 'button', onclick: () => showWorkshop(B.sid, true) }, 'Check again')) : null,
        stop ? h('p', { class: 'note err small', id: 'basket-stop' }, stop) : null,
        W.busy && open.length ? h('p', { class: 'muted small' }, 'You can keep adding while this runs, then send the next lot.') : null),
      h('div', { class: 'b-foot' },
        h('button', { class: 'btn primary', id: 'basket-send', type: 'button', disabled: blocked, onclick: basketSend },
          `Send ${open.length} change${open.length === 1 ? '' : 's'}${cost ? ` (about ${money(cost)})` : ''}`),
        pictures ? h('span', { class: 'muted small' }, `${pictures} new picture${pictures === 1 ? '' : 's'}`) : null));
  }

  /* ---- running a pipeline step through GitHub Actions ---- */
  async function listRuns() {
    const res = await api(`/repos/${S.repo}/actions/workflows/dnd.yml/runs?event=workflow_dispatch&per_page=15`);
    if (!res.ok) throw new Error(`Could not read workflow runs (HTTP ${res.status}).`);
    return (await res.json()).workflow_runs || [];
  }

  /* The work is done once the job called "run" ends; publishing to the public site carries on for another 20 seconds or so,
     and there is no need to wait for that. Null if it can't be read: then the whole run is waited for instead. */
  async function workJob(id) {
    try {
      const res = await api(`/repos/${S.repo}/actions/runs/${id}/jobs`);
      if (!res.ok) return null;
      return ((await res.json()).jobs || []).find((j) => j.name === 'run') || null;
    } catch { return null; }
  }

  const PAID_STEPS = new Set(['parse', 'refine', 'prompts', 'generate', 'reprompt', 'refine_image', 'batch']);
  let unsure = null;   // a paid run that may still be going after the page lost contact with GitHub
  async function runStep(step, sid, payload, label) {
    if (W.busy) return false;
    if (unsure && PAID_STEPS.has(step) && PAID_STEPS.has(unsure.step) && unsure.sid === sid && Date.now() - unsure.at < 20 * 60 * 1000
        && !confirm('A earlier request for this session may still be running on GitHub (this page lost contact with it). '
          + 'Starting another could charge you twice. Reload the page first to see whether it finished.\n\nStart another anyway?')) return false;
    setBusy(true);
    setBanner('busy', `${label}: sending to GitHub…`);
    let sent = false, conclusion = null;
    try {
      const before = new Set((await listRuns()).map((r) => r.id));
      sent = true;   // from here on the request may have reached GitHub even if this page never hears back
      const res = await api(`/repos/${S.repo}/actions/workflows/dnd.yml/dispatches`, {
        method: 'POST',
        body: JSON.stringify({ ref: S.branch, inputs: { step, session_id: sid, payload: JSON.stringify(payload), dry_run: String(!!W.dry) } }),
      });
      if (res.status !== 204) {
        const why = { 401: 'The token was rejected.', 403: 'The token cannot run workflows (needs Actions: Read and write).',
                      404: 'Workflow not found, or the token has no access to this repository.', 422: 'GitHub refused the request (is the workflow on the default branch?).' }[res.status];
        if (step === 'batch' && res.status < 500) { B.sent = null; basketSave(); }      // GitHub said no: nothing is running
        throw new Error(why || `GitHub returned HTTP ${res.status}.`);
      }
      const t0 = Date.now();
      let run = null;
      let misses = 0;
      while (Date.now() - t0 < 15 * 60 * 1000) {
        await sleep(3000);
        let runs;
        try { runs = await listRuns(); misses = 0; } catch (e) {
          // a brief network drop must not abandon a run that is still going on GitHub's side
          if (++misses > 10) throw new Error('Lost contact with GitHub. The run may still be going: reload the page in a minute and check before starting it again.');
          setBanner('busy', `${label}: connection hiccup, retrying… (${misses})`);
          continue;
        }
        run = runs.find((r) => !before.has(r.id) && (r.display_title || r.name || '').startsWith(step + ' ') && (r.display_title || r.name || '').includes(sid)) || null;
        const secs = Math.round((Date.now() - t0) / 1000);
        if (!run) {
          if (secs > 120) throw new Error('The workflow run did not appear. Check the Actions tab of the repository.');
          setBanner('busy', `${label}: waiting for GitHub to start… (${secs}s)`);
          continue;
        }
        if (run.status === 'completed') { conclusion = run.conclusion; break; }
        const job = await workJob(run.id);
        if (job && job.status === 'completed') { conclusion = job.conclusion; break; }
        setBanner('busy', `${label}: running… (${secs}s)`, run.html_url);
      }
      if (!conclusion) throw new Error('Timed out waiting for the run. It may still finish; check the Actions tab.');
      let results = null;
      if (step === 'batch') {
        try { results = await basketSettle(); } catch { /* handled just below */ }
        if (!results && conclusion === 'success') throw new Error('Your changes were made, but this page could not read the results. Press "Check again" in the basket.');
        if (!results) { B.sent = null; basketSave(); }          // refused as a whole: everything stays in the basket
      }
      if (conclusion === 'success') {
        unsure = null;
        const bad = results ? results.results.filter((r) => !r.ok).length : 0;
        if (bad) setBanner('err', `${results.results.length - bad} of ${results.results.length} changes made. ${bad === 1 ? 'The one that failed is' : 'Those that failed are'} still in the basket, with the reason.`, run.html_url);
        else setBanner('ok', `${label}: done.`);
        setBusy(false);
        if (step === 'batch' && (W.typed || W.sid !== sid)) {       // you are in the middle of writing something, or elsewhere: don't pull the page away
          if (W.sid === sid) {
            await showWorkshop(sid, true, true);
            setBanner(W.banner.kind, W.banner.text, W.banner.link, { label: 'Show the updated page', run: () => showWorkshop(sid, true) });
          }
          return true;
        }
        if (step === 'delete') location.hash = '#/workshop';
        else if (step === 'reference' || step === 'balance') { if (step === 'reference') dropRefPictures(); await showWorkshop(null, true); }
        else if (step !== 'parse') await showWorkshop(sid, true);   // a new session loads via the hash change
        return true;
      }
      let msg = 'The run failed. Open the run log for details.';
      try { const e = await repoJson(`${P.base}docs/data/errors/${sid}.json`); if (e && e.message) msg = e.message; } catch { /* keep generic */ }
      setBanner('err', `${label} failed: ${msg}`, run.html_url);
      setBusy(false);
      return false;
    } catch (e) {
      const lost = sent && /failed to fetch|networkerror|load failed|lost contact/i.test(String(e.message || e));
      if (lost) unsure = { step, sid, at: Date.now() };
      setBanner('err', lost && !/lost contact/i.test(String(e.message || e))
        ? `${label}: lost contact with GitHub, but the run may still be going. Reload the page in a minute and check before starting it again.`
        : `${label} failed: ${e.message || e}`);
      setBusy(false);
      return false;
    }
  }

  /* ---- home view ---- */
  function homeView() {
    const max = W.cfg.caps.max_writeup_chars;
    const draft = W.draft || (W.draft = { title: '', date: new Date().toISOString().slice(0, 10), text: '' });   // survives switching tabs
    const title = h('input', { type: 'text', id: 'f-title', maxlength: '100', placeholder: 'e.g. The Siege of Karrowmere', value: draft.title });
    const date = h('input', { type: 'date', id: 'f-date', value: draft.date });
    const text = h('textarea', { id: 'f-text', rows: '12', placeholder: 'Paste the session write-up here…', style: 'min-height:220px', value: draft.text });
    keepFormatting(text);
    const counter = h('div', { class: 'counter' }, `${draft.text.length} / ${max}`);
    title.addEventListener('input', () => { draft.title = title.value; });
    date.addEventListener('input', () => { draft.date = date.value; });
    text.addEventListener('input', () => {
      draft.text = text.value;
      counter.textContent = `${text.value.length} / ${max}`;
      counter.classList.toggle('over', text.value.length > max);
    });
    const go = h('button', { class: 'btn primary act', onclick: async () => {
      const t = title.value.trim(), w = text.value.trim();
      if (!t) { setBanner('err', 'Give the session a title.'); return; }
      if (w.length < 200) { setBanner('err', 'The write-up needs at least 200 characters.'); return; }
      if (w.length > max) { setBanner('err', `The write-up is over the ${max} character limit.`); return; }
      const sid = `${date.value || new Date().toISOString().slice(0, 10)}-${slug(t)}-${Math.random().toString(36).slice(2, 6)}`;
      const ok = await runStep('parse', sid, { title: t, date: date.value, writeup: w }, 'Finding scenes');
      if (ok) { W.draft = null; W.homeTab = 'sessions'; location.hash = `#/workshop/${sid}`; }
    } }, `Find ${W.cfg.caps.max_scenes} scenes`);
    const sessions = W.index.sessions;
    const tab = W.homeTab || (sessions.length ? 'sessions' : 'new');
    const tabBtn = (key, label) => h('button', { type: 'button', role: 'tab', 'data-tab': key, 'aria-selected': tab === key ? 'true' : 'false',
      onclick: () => { W.homeTab = key; paint(); } }, label);
    const newPanel = h('div', { class: 'panel' },
      h('h1', null, 'New session'),
      h('p', { class: 'muted' }, 'Paste a write-up. Claude picks the most picturesque moments; you choose and refine them before any image is made.'),
      h('div', { class: 'two' }, h('label', null, 'Title', title), h('label', null, 'Session date', date)),
      h('label', null, 'Write-up', text), counter, formatPreview(text),
      h('div', { class: 'row' }, go, h('span', { class: 'muted small' }, 'Costs a few cents. No images are made yet.')));
    return h('div', null,
      h('div', { class: 'tabs home-tabs', role: 'tablist' },
        tabBtn('new', 'New session'), tabBtn('oneoff', 'One-off picture'), tabBtn('sessions', `Sessions (${sessions.length})`), tabBtn('references', 'Reference pictures'), tabBtn('spending', 'Spending')),
      tab === 'new' ? newPanel
        : tab === 'oneoff' ? oneoffPanel()
        : tab === 'references' ? charsPanel()
          : tab === 'spending' ? spendingPanel()
          : sessions.length ? sessionsPanel(sessions)
            : h('div', { class: 'panel' }, h('h2', null, 'Sessions'), h('p', { class: 'muted' }, 'No sessions yet. Start one under "New session".')));
  }

  /* ---- Spending tab: balances you copy from the billing pages, our estimate since, and the providers' own figures ---- */
  const PROVIDER_INFO = {
    anthropic: { name: 'Claude (Anthropic)', where: 'Claude Console → Settings → Billing', key: 'ANTHROPIC_ADMIN_KEY',
                 prices: 'claude_input_per_mtok and claude_output_per_mtok' },
    openai: { name: 'OpenAI (images)', where: 'OpenAI Platform → Settings → Billing', key: 'OPENAI_ADMIN_KEY',
              prices: 'the image prices' },
  };
  const pctOff = (r) => Math.round(Math.abs(r - 1) * 100);
  /* real ÷ estimate over every finished period and the provider's whole days, weighted by money */
  function overallRatio(provider, b) {
    let real = 0, est = 0;
    for (const row of (W.balance.history || [])) if (row.provider === provider && row.ratio != null) { real += row.real_usd; est += row.estimated_usd; }
    if (est > 0) return { ratio: real / est, from: 'your saved balances' };
    if (b && b.live_ratio != null) return { ratio: b.live_ratio, from: `${PROVIDER_INFO[provider].name.split(' ')[0]}'s cost report` };
    return null;
  }
  function advice(provider, r) {
    if (!r) return h('p', { class: 'muted small' }, 'Not enough spending yet to compare. Save the balance again after a few sessions (or add the admin key below).');
    const info = PROVIDER_INFO[provider];
    const x = `Real cost is ${r.ratio.toFixed(2)}× our estimate (from ${r.from}). `;
    if (r.ratio > 1.05) return h('p', { class: 'note err' }, x + `The estimates are too low, so the budget caps let through more than they should. Raise ${info.prices} in config.json by about ${pctOff(r.ratio)}%.`);
    if (r.ratio < 0.95) return h('p', { class: 'note ok' }, x + `The estimates are about ${pctOff(r.ratio)}% on the cautious side, which is the safe direction. Lower ${info.prices} in config.json only if the caps get in your way.`);
    return h('p', { class: 'note ok' }, x + 'The estimates are close. Nothing to change.');
  }
  function providerCard(provider) {
    const info = PROVIDER_INFO[provider];
    const b = W.balance[provider];
    const act = (b && b.actual) || {};
    const real = act.status === 'ok' ? act.since_usd : null;
    const facts = !b ? [h('p', { class: 'muted' }, 'No balance saved yet.')] : [
      h('div', { class: 'two' },
        h('div', null, h('div', { class: 'muted small' }, 'Saved balance'), h('b', null, money(b.saved_usd)), ' ',
          h('span', { class: 'muted small' }, when(b.saved_at) + (b.note ? ` · ${b.note}` : ''))),
        h('div', null, h('div', { class: 'muted small' }, 'Estimated left'), h('b', { class: b.left_usd < 2 ? 'warn-text' : '' }, money(b.left_usd)))),
      h('div', { class: 'two', style: 'margin-top:8px' },
        h('div', null, h('div', { class: 'muted small' }, 'Spent since (our estimate)'), h('b', null, money(b.estimated_since_usd))),
        h('div', null, h('div', { class: 'muted small' }, `Spent since (${info.name.split(' ')[0]}'s own figure)`),
          real != null ? h('span', null, h('b', null, money(real)), ' ', h('span', { class: 'muted small' }, `checked ${when(act.checked_at)}`))
            : act.status === 'error' ? h('span', { class: 'note err small' }, `Check failed: ${act.error || 'unknown error'}`)
              : act.status === 'no_key' ? h('span', { class: 'muted small' }, `Not set up: add the ${info.key} secret (see the README).`)
                : h('span', { class: 'muted small' }, 'Not checked yet.'))),
      advice(provider, overallRatio(provider, b)),
    ];
    const bal = h('input', { type: 'number', min: '0', step: '0.01', inputmode: 'decimal', placeholder: '0.00', 'aria-label': `${info.name} balance now` });
    const added = h('input', { type: 'number', min: '0', step: '0.01', inputmode: 'decimal', placeholder: '0.00', 'aria-label': `${info.name} credit added since last save` });
    const note = h('input', { type: 'text', maxlength: '80', placeholder: 'optional, e.g. after $10 top-up', 'aria-label': 'Note' });
    const save = h('button', { class: 'btn primary act', type: 'button', onclick: async () => {
      const v = bal.value.trim();
      if (v === '' || !(Number(v) >= 0)) { setBanner('err', `Enter the ${info.name} balance shown on its billing page.`); return; }
      if (b && !added.value.trim() && Number(v) > b.left_usd + 0.5
          && !confirm('That is more than the estimated balance left. If you topped up, put the amount under "Added since last save" so the comparison stays right.\n\nSave anyway?')) return;
      await runStep('balance', 'balance', { action: 'save', provider, balance_usd: v, added_usd: added.value.trim(), note: note.value.trim() }, `Saving ${info.name} balance`);
    } }, 'Save balance');
    return h('div', { class: 'panel', 'data-provider': provider },
      h('h2', null, info.name), ...facts,
      h('h3', { style: 'margin:14px 0 6px' }, 'Save the current balance'),
      h('p', { class: 'muted small' }, `Copy the credit balance from ${info.where}. Best right after a top-up, or before and after a session.`),
      h('div', { class: 'two' }, h('label', null, 'Balance now ($)', bal), b ? h('label', null, 'Added since last save ($)', added) : h('span')),
      h('label', null, 'Note', note),
      h('div', { class: 'row' }, save));
  }
  function spendingPanel() {
    const rows = (W.balance.history || []).slice(-10).reverse();
    const months = Object.entries(W.usage.months || {}).sort().reverse().slice(0, 12);
    const check = h('button', { class: 'btn ghost act', type: 'button',
      onclick: () => runStep('balance', 'balance', { action: 'check' }, 'Checking real costs') }, 'Check real costs now');
    return h('div', null,
      h('div', { class: 'panel' }, h('h2', null, 'Spending'),
        h('p', { class: 'muted small' }, 'The budget caps work from our own estimates. Save your real balances here now and then, and the Workshop compares what was really charged with what it estimated, so the prices in config.json can be corrected. '
          + 'After each paid run it also asks the providers for their own figures, if their admin keys are set up. Those figures can lag by a few minutes to a few hours, and include anything else using the same account.'),
        h('div', { class: 'row' }, check, h('span', { class: 'muted small' }, 'Free.')),
        months.length ? h('p', { class: 'muted small', id: 'spend-months', style: 'margin:14px 0 0' }, 'Earlier months: ', months.map(([m, usd]) => `${m} ${money(usd)}`).join(' · ')) : null),
      providerCard('anthropic'), providerCard('openai'),
      rows.length ? h('div', { class: 'panel' }, h('h2', null, 'Between saved balances'),
        h('div', { class: 'list', id: 'balance-history' }, rows.map((r) => h('div', { class: 'sess-row' },
          h('span', null, h('b', null, PROVIDER_INFO[r.provider] ? PROVIDER_INFO[r.provider].name.split(' ')[0] : r.provider), ' ',
            h('span', { class: 'muted small' }, `${when(r.from)} → ${when(r.to)}`)),
          h('span', { class: 'muted small' }, `real ${money(r.real_usd)} · estimated ${money(r.estimated_usd)}`
            + (r.ratio != null ? ` · ${r.ratio.toFixed(2)}×` : ''))))) ) : null);
  }

  /* the sessions list, in the same order as the gallery's timeline */
  function iconPicker(value) {
    const name = 'icon-' + newKey();
    const node = h('div', { class: 'icon-pick', role: 'radiogroup', 'aria-label': 'Icon on the timeline' }, ICONS.map((i) =>
      h('label', null, h('input', { type: 'radio', name, value: i, checked: i === value, 'aria-label': i }), h('span', { 'aria-hidden': 'true' }, i))));
    return { node, value: () => (node.querySelector('input:checked') || {}).value || value };
  }

  /* one picture that belongs to no session; after this it goes through the same scene, prompt and picture steps */
  function oneoffPanel() {
    const max = W.cfg.caps.max_oneoff_chars || 1000;
    const draft = W.oneoff || (W.oneoff = { title: '', date: new Date().toISOString().slice(0, 10), text: '', icon: ICONS[0] });
    const title = h('input', { type: 'text', id: 'o-title', maxlength: '100', placeholder: 'e.g. Midwinter at Falcon\'s Lodge', value: draft.title });
    const date = h('input', { type: 'date', id: 'o-date', value: draft.date });
    const text = h('textarea', { id: 'o-text', rows: '5', maxlength: String(max), value: draft.text,
      placeholder: 'e.g. Imrick, Farq, Dander, Magnus and Vitrum squeezed around the fire at Falcon\'s Lodge, paper crowns on, Terry asleep in a stocking' });
    const icon = iconPicker(draft.icon);
    const keep = () => Object.assign(draft, { title: title.value, date: date.value, text: text.value, icon: icon.value() });
    const go = h('button', { class: 'btn primary act', id: 'o-go', onclick: async () => {
      keep();
      const t = title.value.trim(), w = text.value.trim();
      if (!t) { setBanner('err', 'Give the picture a title.'); return; }
      if (w.length < 10) { setBanner('err', 'Describe the picture in a sentence or two.'); return; }
      const day = date.value || new Date().toISOString().slice(0, 10);
      const sid = `${day}-${slug(t)}-${Math.random().toString(36).slice(2, 6)}`;
      const ok = await runStep('parse', sid, { oneoff: true, title: t, date: day, writeup: w, icon: icon.value() }, 'Setting the scene');
      if (ok) { W.oneoff = null; W.homeTab = 'sessions'; location.hash = `#/workshop/${sid}`; }
    } }, 'Set the scene');
    const panel = h('div', { class: 'panel' },
      h('h1', null, 'One-off picture'),
      h('p', { class: 'muted' }, 'A single picture that isn\'t from a session: a festive scene, a group portrait, a birthday. It sits on the timeline as a small icon that opens the picture.'),
      h('div', { class: 'two' }, h('label', null, 'Title', title), h('label', null, 'Date (its place on the timeline)', date)),
      h('label', null, 'What should it show?', text),
      h('p', { class: 'muted small' }, `Name everyone you want in it, so their reference pictures are used (up to ${refCap({ oneoff: true })} in one picture). Your description stays private.`),
      h('div', { class: 'icon-label' }, 'Icon on the timeline'), icon.node,
      h('div', { class: 'row' }, go, h('span', { class: 'muted small' }, 'Costs about a cent. You check the scene and the prompt before any picture is made.')));
    panel.addEventListener('input', keep);
    return panel;
  }

  function sessionsPanel(sessions) {
    return h('div', { class: 'panel' }, h('h2', null, 'Sessions'),
      h('p', { class: 'muted small' }, 'Newest session date first, like the gallery\'s timeline. To move a session, open it and press "Rename / change date". A title starting with "TEST" keeps a session out of the gallery unless someone presses "show tests" at the bottom of it.'),
      h('div', { class: 'list' }, byTime(sessions).map((x) => h('div', { class: 'sess-row', 'data-id': x.id },
        h('a', { href: `#/workshop/${x.id}` },
          h('span', null, x.oneoff ? iconOf(x) + ' ' : null, h('b', null, x.title), ' ', h('span', { class: 'muted small' }, fmtDate(x.date))),
          h('span', { class: 'chip ' + (x.count ? 'gold' : '') }, x.oneoff ? (x.count ? 'one-off' : 'one-off, no picture yet') : x.count ? `${x.count} images` : x.status))))));
  }

  function charsPanel() {
    const dir = `${P.base}references/`;
    const folders = refFolders(W.cfg);
    const sections = Object.entries(folders).map(([folder, kind]) => {
      const ids = W.refs.filter((r) => r.startsWith(folder + '/'));
      const pictured = new Set(ids.map(subjectBase));
      const textOnly = Object.keys(W.descs || {}).filter((d) => d.startsWith(folder + '/') && !pictured.has(subjectBase(d)));
      const textTiles = textOnly.map((id) => h('figure', { class: 'ref-tile text-only', tabindex: '0', role: 'button', 'data-ref': id,
        'aria-label': `Edit ${refName(id)}`, style: 'margin:0;cursor:pointer', onclick: () => selectRef(id),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRef(id); } } },
        h('div', { class: 'ref-nopic' }, 'no picture'),
        h('figcaption', { class: 'muted small', style: 'text-align:center;text-transform:capitalize' }, refName(id))));
      const tiles = ids.map((id) => {
        const img = h('img', { alt: refName(id), loading: 'lazy', style: 'width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;background:var(--card2)' });
        repoImage(dir + id).then((u) => { img.src = u; }).catch(() => {});
        return h('figure', { class: 'ref-tile', tabindex: '0', role: 'button', 'data-ref': id, 'aria-label': `Edit ${refName(id)}`,
          style: 'margin:0;cursor:pointer', onclick: () => selectRef(id), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRef(id); } } }, img,
          h('figcaption', { class: 'muted small', style: 'text-align:center;text-transform:capitalize' }, refShort(id)));
      });
      return h('div', { class: 'ref-group', 'data-folder': folder },
        h('h3', { style: 'margin:0 0 8px' }, h('span', { style: 'text-transform:capitalize' }, `${kind}s`), ' ',
          h('span', { class: 'muted small', style: 'font-family:var(--sans);font-weight:400' }, `references/${folder}/`)),
        tiles.length || textTiles.length ? h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:12px' }, [...tiles, ...textTiles])
          : h('p', { class: 'muted small' }, 'None yet.'));
    });
    const viewSuggestions = () => h('datalist', { id: 'view-suggestions' }, ['close-up', 'full body', 'portrait', 'action pose', 'back view', 'side view'].map((v) => h('option', { value: v })));
    const editor = h('div', { class: 'ref-editor', id: 'ref-editor', hidden: true });
    const folderSelect = (value) => h('select', { 'aria-label': 'Folder' }, Object.entries(folders).map(([f, k]) =>
      h('option', Object.assign({ value: f }, f === value ? { selected: true } : {}), `${k}s`)));
    function selectRef(id) {
      $$('.ref-tile', document).forEach((t) => t.classList.toggle('on', t.dataset.ref === id));
      const [folder, file] = id.split('/');
      const stem = file.replace(/\.[^.]+$/, '');
      const isText = /\.md$/i.test(file);
      const base = subjectBase(id);
      const maxDesc = (W.cfg.caps && W.cfg.caps.max_description_chars) || 600;
      const desc = h('textarea', { id: 'ref-desc', rows: '4', maxlength: String(maxDesc), 'aria-label': 'Description',
        placeholder: 'Fixed looks and details, e.g. tall half-orc, braided red beard, scarred left cheek, patched green cloak' });
      desc.value = descFor(folder, base);
      const count = h('span', { class: 'muted small' }, '');
      const upCount = () => { count.textContent = `${desc.value.length}/${maxDesc}`; };
      desc.addEventListener('input', upCount); upCount();
      const saveDesc = h('button', { class: 'btn act', id: 'ref-desc-save', type: 'button', onclick: async () => {
        await runStep('reference', 'references', { action: 'describe', folder, name: base, text: desc.value }, 'Saving description');
      } }, desc.value ? 'Save description' : 'Save description');
      const view = h('input', { type: 'text', id: 'ref-label', value: refView(id), maxlength: '30', list: 'view-suggestions', 'aria-label': 'What this picture shows',
        placeholder: 'e.g. close-up, full body' });
      const saveView = h('button', { class: 'btn act', id: 'ref-label-save', type: 'button', onclick: async () => {
        await runStep('reference', 'references', { action: 'label', file: id, label: view.value.trim() }, 'Saving label');
      } }, 'Save label');
      const name = h('input', { type: 'text', value: stem, maxlength: '60', 'aria-label': 'Name' });
      const where = folderSelect(folder);
      const save = h('button', { class: 'btn primary act', type: 'button', onclick: async () => {
        const n = refSlug(name.value);
        if (!n) { setBanner('err', 'Give the picture a name, using letters and numbers.'); return; }
        if (n === stem && where.value === folder) { setBanner('err', 'Change the name or the folder first.'); return; }
        await runStep('reference', 'references', { action: 'move', from: id, folder: where.value, name: n }, 'Saving changes');
      } }, 'Save changes');
      const del = h('button', { class: 'btn danger act', type: 'button', onclick: async () => {
        if (!confirm(isText ? `Delete the description of ${refName(id)}?` : `Delete ${refName(id)} (${refKind(id)}) from the reference pictures? Its description, if any, is kept.`)) return;
        await runStep('reference', 'references', { action: 'delete', file: id }, 'Deleting');
      } }, isText ? 'Delete description' : 'Delete picture');
      editor.hidden = false;
      editor.replaceChildren(h('h3', { style: 'margin:0 0 8px' }, 'Edit ', h('span', { style: 'text-transform:capitalize' }, refName(id))),
        h('div', { class: 'two' }, h('label', null, 'Name', name), h('label', null, 'Folder', where)),
        isText ? null : h('div', null,
          h('label', null, 'What this picture shows', view),
          h('div', { class: 'row', style: 'margin:6px 0 10px' }, saveView,
            h('span', { class: 'muted small' }, 'If a character has several pictures, a label lets the app send the right one: a close-up for scenes about the face, a full-body picture otherwise. Words like "close-up", "face" or "portrait" count as close-ups; "full body" or "action" as body shots.'))),
        h('label', null, 'Description ', count, desc),
        h('p', { class: 'muted small' }, 'Used whenever this ', h('b', null, refKind(id)), ' is in a scene: the prompt writer is told to follow it exactly. '
          + 'Shared by every picture of the same name, so thorn and thorn-2 use one description. Leave it empty and save to remove it.'),
        h('div', { class: 'row' }, saveDesc, save, del, h('button', { class: 'btn ghost', type: 'button', onclick: () => {
          editor.hidden = true; $$('.ref-tile', document).forEach((t) => t.classList.remove('on')); } }, 'Close')),
        h('p', { class: 'muted small' }, 'Renaming changes which characters, places or objects it matches. Pictures already used in finished images are unaffected.'));
      editor.scrollIntoView?.({ block: 'nearest' });
    }

    /* add a picture */
    let ready = null;
    const addName = h('input', { type: 'text', id: 'ref-name', maxlength: '60', placeholder: 'e.g. lord-voss', 'aria-label': 'New picture name' });
    const addFolder = folderSelect('player-characters');
    const info = h('p', { class: 'muted small', id: 'ref-info' }, 'Choose a picture. It is shrunk in your browser to fit (about 40 KB); for sharper originals, add them on GitHub instead.');
    const addView = h('input', { type: 'text', id: 'ref-add-label', maxlength: '30', list: 'view-suggestions', 'aria-label': 'What the new picture shows',
      placeholder: 'Optional: close-up, full body...' });
    const addDesc = h('textarea', { id: 'ref-add-desc', rows: '3', maxlength: String((W.cfg.caps && W.cfg.caps.max_description_chars) || 600),
      'aria-label': 'New description', placeholder: 'Optional. Fixed looks and details. You can add a description without a picture.' });
    const addBtn = h('button', { class: 'btn primary act', id: 'ref-add', type: 'button', onclick: async () => {
      const n = refSlug(addName.value);
      const text = addDesc.value.trim();
      if (!n || (!ready && !text)) { setBanner('err', 'Give it a name, then choose a picture, write a description, or both.'); return; }
      if (!ready) {
        if (descFor(addFolder.value, n.replace(/-\d+$/, '')) && !confirm(`${n} already has a description. Replace it?`)) return;
        await runStep('reference', 'references', { action: 'describe', folder: addFolder.value, name: n, text }, 'Saving description');
        return;
      }
      const exists = W.refs.some((r) => r.startsWith(`${addFolder.value}/${n}.`));
      if (exists && !confirm(`${n} already exists in that folder. Replace it?`)) return;
      await runStep('reference', 'references', { action: 'add', folder: addFolder.value, name: n, data: ready.data, replace: exists, description: text, label: addView.value.trim() }, 'Adding');
    } }, 'Add');
    const fileIn = h('input', { type: 'file', id: 'ref-file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Picture file',
      onchange: async (e) => {
        ready = null;
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        info.textContent = 'Shrinking…';
        try {
          ready = await shrinkImage(f);
          if (!addName.value.trim()) addName.value = refSlug(f.name);
          info.textContent = `Ready: ${ready.w}×${ready.h} JPEG, ${ready.kb} KB.`;
        } catch (err) { info.textContent = err.message || String(err); }
      } });
    const addForm = h('div', { class: 'ref-add' }, h('h3', { style: 'margin:18px 0 8px' }, 'Add a picture or description'),
      h('div', { class: 'two' }, h('label', null, 'Folder', addFolder), h('label', null, 'Name', addName)),
      h('label', null, 'Picture', fileIn), info, h('label', null, 'What it shows', addView),
      h('p', { class: 'muted small' }, 'Adding a second picture of the same character? Name it with a number, for example imrick-2, and label what it shows.'),
      h('label', null, 'Description', addDesc), addBtn);

    const off = W.cfg.use_references === false;
    return h('div', { class: 'panel' }, h('h2', null, 'Reference pictures'),
      h('p', { class: 'muted' }, 'Pictures in these folders are sent to the image model with any scene that features them, '
        + 'to keep characters, places and objects looking the same. Name each file after what it shows, for example '
        + 'thorn or dudgeon-manor. Add, rename, move and delete them here; click a picture to edit it. Pictures added here are shrunk to fit, '
        + 'so for sharper originals use GitHub (Add file, then Upload files) under ', h('code', null, dir), '.'),
      off ? h('p', { class: 'note err' }, 'Reference images are switched off in config.json (use_references).') : null,
      sections, editor, addForm, viewSuggestions(),
      W.refs.length ? null : h('p', { class: 'note' }, 'No reference pictures yet. Until you add some, each image is made from the text prompt alone. Pictures you add here are sent to the image model (OpenAI) together with the prompt, for scenes that feature them.'));
  }

  /* ---- session view ---- */
  function sessionView() {
    const s = W.session;
    const stepBtn = (key, n, label, enabled) => h('button', {
      'aria-current': W.stage === key ? 'step' : null, disabled: !enabled,
      onclick: () => { W.stage = key; paint(); },
    }, h('b', null, n), label);
    return h('div', { class: 'work' }, h('div', { class: 'work-main', oninput: () => { W.typed = true; } },
      h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
        h('div', null, h('h1', { style: 'margin:0' }, s.oneoff ? iconOf(s) + ' ' : null, s.title), h('span', { class: 'muted small' }, s.date)),
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost', id: 'rename-btn', onclick: () => { const f = $('#rename-form'); f.hidden = !f.hidden; } }, s.oneoff ? 'Change title, date or icon' : 'Rename / change date'),
          s.images.length ? h('a', { class: 'btn', href: `#/s/${s.id}`, style: 'text-decoration:none' }, 'View slideshow') : null,
          h('a', { class: 'btn ghost', href: '#/workshop', style: 'text-decoration:none' }, 'All sessions'))),
      renameForm(),
      h('div', { class: 'steps' },
        stepBtn('scenes', 1, s.oneoff ? 'Scene' : 'Scenes', true),
        stepBtn('prompts', 2, s.oneoff ? 'Prompt' : 'Prompts', s.prompts.length > 0),
        stepBtn('images', 3, s.oneoff ? 'Picture' : 'Images', s.images.length > 0),
        s.oneoff ? null : stepBtn('writeup', 4, 'Write-up', true),
        stepBtn('manage', s.oneoff ? 4 : 5, 'Manage', true)),
      W.stage === 'scenes' ? scenesStage() : W.stage === 'prompts' ? promptsStage() : W.stage === 'writeup' ? writeupStage() : W.stage === 'manage' ? manageStage() : imagesStage()),
      h('aside', { class: 'basket', id: 'basket', 'aria-label': 'Basket of changes', hidden: true }));
  }

  function manageStage() {
    const s = W.session;
    return h('div', null,
      h('div', { class: 'panel danger-zone' },
        h('h2', null, 'Delete this session'),
        h('p', { class: 'muted' }, 'Removes the session, all of its images and the stored write-up from the repository, and from the public slideshow. This cannot be undone.'),
        h('button', { class: 'btn danger act', onclick: async () => {
          if (!confirm(`Delete "${s.title}" and all of its images? This cannot be undone.`)) return;
          await runStep('delete', s.id, { confirm: true }, 'Deleting session');
        } }, 'Delete session')));
  }

  const refCap = (s) => (s.oneoff && W.cfg.caps.max_references_oneoff) || W.cfg.caps.max_references_per_image;

  function renameForm() {
    const s = W.session;
    const now = (pending('details') || { payload: s }).payload;
    const title = h('input', { type: 'text', maxlength: '100', value: now.title, 'aria-label': 'Session title' });
    const date = h('input', { type: 'date', value: now.date, 'aria-label': 'Session date' });
    const icon = s.oneoff ? iconPicker(now.icon || iconOf(s)) : null;
    return h('form', { class: 'panel', id: 'rename-form', hidden: true, onsubmit: (e) => {
      e.preventDefault();
      if (!title.value.trim()) { setBanner('err', 'The title can\'t be empty.'); return; }
      const t = title.value.trim(), d = date.value;
      $('#rename-form').hidden = true;
      if (t === s.title && d === s.date && (!icon || icon.value() === iconOf(s))) { basketDrop('details'); return; }
      basketAdd({ slot: 'details', step: 'edit', payload: Object.assign({ title: t, date: d }, icon ? { icon: icon.value() } : {}),
        label: icon ? 'Title, date and icon' : 'Title and date', detail: `${icon ? icon.value() + ' ' : ''}${t} · ${fmtDate(d)}` });
    } },
      h('div', { class: 'two' }, h('label', null, 'Title', title), h('label', null, 'Session date', date)),
      icon ? icon.node : null,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Add to basket'),
        h('span', { class: 'muted small' }, 'The web address of the session stays the same, so existing links keep working.')));
  }

  function scenesStage() {
    const s = W.session, max = W.cfg.caps.max_images_per_run;
    const pictured = new Set((s.images || []).map((im) => im.scene_id));
    const cards = s.scenes.map((sc) => {
      const pick = h('input', { type: 'checkbox', 'aria-label': `Use scene ${sc.title}`, checked: W.selected.has(sc.id),
        onchange: (e) => { e.target.checked ? W.selected.add(sc.id) : W.selected.delete(sc.id); card.classList.toggle('picked', e.target.checked); sync(); } });
      const note = h('textarea', { rows: '2', maxlength: String(W.cfg.caps.max_note_chars), placeholder: 'Tweak this scene: e.g. “make it raining”, “focus on the rogue”…' });
      const reroll = h('input', { type: 'checkbox' });
      const card = h('div', { class: 'scene' + (W.selected.has(sc.id) ? ' picked' : ''), 'data-id': sc.id },
        h('div', { class: 'scene-head' }, pick,
          h('div', null, h('h3', null, sc.title), h('p', null, sc.moment))),
        h('p', { class: 'muted small' }, sc.setting),
        h('div', { class: 'chips' }, sc.characters.map((c) => h('span', { class: 'chip' }, c)),
          (sc.locations || []).map((c) => h('span', { class: 'chip', title: 'Location' }, '⌂ ' + c)),
          (sc.objects || []).map((c) => h('span', { class: 'chip', title: 'Object' }, '◆ ' + c)), sc.mood ? h('span', { class: 'chip gold' }, sc.mood) : null,
          pictured.has(sc.id) ? h('span', { class: 'chip has-pic', title: 'A picture was already made from this scene' }, '✓ has a picture') : null),
        h('div', { class: 'scene-tools' },
          h('label', { class: 'grow' }, 'Notes for Claude', note),
          s.oneoff ? null : h('label', { class: 'check' }, reroll, 'Swap for a different moment (Claude picks)')));
      card._note = note; card._reroll = reroll;
      return card;
    });
    /* "+ Add a moment here": describe your own moment and Claude writes the scene, placed where you clicked */
    const maxTotal = W.cfg.caps.max_scenes_total || 12, maxText = W.cfg.caps.max_note_chars;
    const slot = (after) => {
      const box = h('div', { class: 'add-slot', 'data-after': after || '' });
      const open = h('button', { class: 'btn ghost act add-open', type: 'button', onclick: () => {
        const text = h('textarea', { rows: '3', maxlength: String(maxText), 'aria-label': 'Describe the moment',
          placeholder: 'Describe the moment in your own words, e.g. “Thorn carries the wounded gnome out of the burning chapel”' });
        const go = h('button', { class: 'btn primary act', type: 'button', onclick: async () => {
          const t = text.value.trim();
          if (!t) { setBanner('err', 'Describe the moment first.'); return; }
          const notes = {}, reroll = [];
          cards.forEach((c) => { const n = c._note.value.trim(); if (n) notes[c.dataset.id] = n; if (c._reroll.checked) reroll.push(c.dataset.id); });
          await runStep('refine', s.id, { notes, reroll, add: [{ after: after || '@start', text: t }] }, 'Adding your moment');
        } }, 'Add this moment');
        box.replaceChildren(h('label', null, 'Your moment', text),
          h('div', { class: 'row' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => box.replaceChildren(open) }, 'Cancel'),
            h('span', { class: 'muted small' }, 'Costs a cent or two. Any notes or swaps you have marked above are applied in the same go.')));
        text.focus();
      } }, '+ Add a moment here');
      box.append(open);
      return box;
    };
    const room = s.scenes.length < maxTotal && !s.oneoff;
    const stream = [];
    if (room) stream.push(slot(null));
    cards.forEach((c, i) => { stream.push(c); if (room) stream.push(slot(s.scenes[i].id)); });
    const refineBtn = h('button', { class: 'btn act', onclick: async () => {
      const notes = {}, reroll = [];
      cards.forEach((c) => { const n = c._note.value.trim(); if (n) notes[c.dataset.id] = n; if (c._reroll.checked) reroll.push(c.dataset.id); });
      if (!Object.keys(notes).length && !reroll.length) { setBanner('err', s.oneoff ? 'Write a note about what to change first.' : 'Add a note to a scene, or tick “Replace” on one, then refine.'); return; }
      await runStep('refine', s.id, { notes, reroll }, 'Refining scenes');
    } }, s.oneoff ? 'Apply my note' : 'Refine marked scenes');
    const nextBtn = h('button', { class: 'btn primary act', onclick: async () => {
      const ids = s.scenes.map((x) => x.id).filter((id) => W.selected.has(id));
      if (!ids.length) { setBanner('err', 'Choose at least one scene.'); return; }
      if (ids.length > max) { setBanner('err', `Choose at most ${max} scenes per run.`); return; }
      const ok = await runStep('prompts', s.id, { selected: ids }, 'Writing prompts');
      if (ok) { W.stage = 'prompts'; paint(); }
    } });
    const hint = h('span', { class: 'muted small' });
    function sync() {
      const n = W.selected.size;
      nextBtn.textContent = `Write prompts for ${n} scene${n === 1 ? '' : 's'} →`;
      hint.textContent = n > max ? `Over the limit of ${max} per run.` : '';
    }
    sync();
    return h('div', { class: 'panel' },
      h('h2', null, s.oneoff ? 'Check the scene' : 'Choose and refine the scenes'),
      pictured.size && !s.oneoff ? h('p', { class: 'note' }, `${pictured.size} of these scenes already have pictures, and they are safe: writing prompts and making images only adds new pictures. Tick just the new moment(s), then write prompts for them. Existing pictures are on the Images tab, where you can also reorder them.`) : null,
      h('p', { class: 'muted' }, s.oneoff ? 'This is how Claude read your description. Everyone listed is matched to their reference picture. Add a note to change something (about a cent), or carry on to the prompt.'
        : `Tick the moments you want illustrated (up to ${max}). Add notes or ask for a replacement, then refine, or use "+ Add a moment here" to describe one of your own. Each costs a cent or two.`),
      stream,
      h('div', { class: 'sticky-bar' }, h('div', { class: 'row' }, refineBtn, hint), nextBtn));
  }

  function promptsStage() {
    const s = W.session, cap = W.cfg.caps.max_prompt_chars, room = W.cfg.caps.max_images_per_session - s.images.length;
    const items = s.prompts.map((p) => {
      const cap_ = h('input', { type: 'text', maxlength: '200', value: p.caption || '' });
      const ta = h('textarea', { rows: '7', maxlength: String(cap), value: p.prompt });
      const count = h('div', { class: 'counter' }, `${p.prompt.length} / ${cap}`);
      ta.addEventListener('input', () => { count.textContent = `${ta.value.length} / ${cap}`; });
      const scene = s.scenes.find((x) => x.id === p.scene_id);
      const chosen = p.references || [];
      const subjects = new Set(chosen.map((f) => `${f.split('/')[0]}/${subjectBase(f)}`));
      const options = [...chosen, ...W.refs.filter((f) => !chosen.includes(f) && subjects.has(`${f.split('/')[0]}/${subjectBase(f)}`))];
      const refBoxes = options.map((f) => refChoice(f, chosen.includes(f), null, { 'data-file': f }));
      const card = h('div', { class: 'scene' }, h('h3', null, scene ? scene.title : 'Image'),
        h('label', null, 'Slideshow caption', cap_), h('label', null, 'Image prompt', ta), count,
        refBoxes.length ? h('div', null,
          h('div', { class: 'muted small', style: 'margin-bottom:6px' }, 'Reference pictures sent with this prompt (each adds a little to the cost). Other pictures of the same character are listed too, in case a different view suits this scene better:'),
          h('div', { class: 'row' }, refBoxes)) : null);
      card._get = () => ({ scene_id: p.scene_id, caption: cap_.value.trim(), prompt: ta.value.trim(),
        references: $$('input[data-file]', card).filter((b) => b.checked).map((b) => b.dataset.file) });
      return card;
    });
    let upd = () => {};
    const gopts = imageControls('gen', () => upd());
    const totalNow = () => items.reduce((n, c) => n + gopts.unit() + refCost() * c._get().references.length, 0);
    const gen = h('button', { class: 'btn primary act', id: 'gen-go', onclick: async () => {
      const prompts = items.map((c) => c._get()).filter((p) => p.prompt);
      if (!prompts.length) { setBanner('err', 'There is nothing to generate.'); return; }
      if (prompts.length > room) { setBanner('err', `Only ${room} more image(s) fit in this session. Remove some first.`); return; }
      const ok = await runStep('generate', s.id, Object.assign({ prompts }, gopts.values()), `Generating ${prompts.length} image${prompts.length === 1 ? '' : 's'}`);
      if (ok) { W.stage = 'images'; paint(); }
    } }, '');
    upd = () => { gen.textContent = `Generate ${items.length} image${items.length === 1 ? '' : 's'} (about ${money(totalNow())})`; };
    const panel = h('div', { class: 'panel' },
      h('h2', null, 'Edit the prompts'),
      h('p', { class: 'muted' }, 'These are sent to the image model exactly as written, so change anything you like. Characters and style come from style-guide.md in the repository.'),
      items,
      h('div', { class: 'scene' }, h('h3', null, 'Image settings for this run'), gopts.node),
      h('div', { class: 'sticky-bar' },
        h('button', { class: 'btn ghost act', onclick: () => { W.stage = 'scenes'; paint(); } }, '← Back to scenes'), gen));
    panel.addEventListener('change', upd);                  // ticking a reference picture changes the price
    upd();
    return panel;
  }

  /* ---- enlarge a picture: click it, then click again to see it at full size; arrows/Esc work ---- */
  function openLightbox(list, start) {
    if (!list.length) return;
    const from = document.activeElement;
    let i = start || 0, token = 0;
    const img = h('img', { alt: '' });
    const cap = h('div', { class: 'lb-cap' });
    const stage = h('div', { class: 'lb-stage' }, img);
    const box = h('div', { class: 'lightbox', id: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Enlarged picture' });
    const close = () => { document.removeEventListener('keydown', onKey, true); box.remove(); if (from && from.focus) from.focus(); };
    const go = async (n) => {
      i = (n + list.length) % list.length;
      const mine = ++token;
      cap.textContent = list[i].caption || '';
      img.classList.remove('zoom'); stage.scrollTo(0, 0); img.removeAttribute('src');
      try { const u = await list[i].url(); if (mine === token) img.src = u; } catch { if (mine === token) cap.textContent = 'This picture could not be loaded.'; }
    };
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowLeft' && list.length > 1) { e.stopPropagation(); go(i - 1); }
      else if (e.key === 'ArrowRight' && list.length > 1) { e.stopPropagation(); go(i + 1); }
    }
    img.addEventListener('click', () => img.classList.toggle('zoom'));
    box.addEventListener('click', (e) => { if (e.target === box || e.target === stage) close(); });
    const closeBtn = h('button', { class: 'btn lb-close', type: 'button', 'aria-label': 'Close', onclick: close }, '✕ Close');
    box.append(stage, cap, closeBtn);
    if (list.length > 1) {
      box.append(h('button', { class: 'btn ghost lb-nav lb-prev', type: 'button', 'aria-label': 'Previous picture', onclick: () => go(i - 1) }, '‹'),
        h('button', { class: 'btn ghost lb-nav lb-next', type: 'button', 'aria-label': 'Next picture', onclick: () => go(i + 1) }, '›'));
    }
    document.addEventListener('keydown', onKey, true);
    document.body.append(box);
    closeBtn.focus();
    go(i);
  }
  const imageUrl = (file) => () => repoImage(P.base + 'docs/' + file);
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

  /* model, quality and compression dropdowns with prices. kind 'refine' or 'gen' picks the defaults from config.json;
     ids are refine-model/refine-quality/refine-compression or gen-model/... */
  function imageControls(kind, onchange) {
    const gen = kind === 'gen', C = W.cfg;
    const defModel = gen ? C.image_model : (C.refine_model || C.image_model);
    const defQuality = gen ? C.image_quality : C.refine_quality;
    const defComp = gen ? (C.image_compression ?? 85) : (C.refine_compression ?? 100);
    const models = [...new Set([defModel, ...((gen ? C.generate_models : C.refine_models) || []), C.image_model])];
    const priceOf = (m) => (C.prices.image_usd_by_model || {})[m] || C.prices.image_usd;
    const levels = (m) => Object.keys(priceOf(m)).filter((k) => k[0] !== '_');
    const model = h('select', { id: `${kind}-model`, 'aria-label': 'Image model' }, models.map((m) =>
      h('option', Object.assign({ value: m }, m === defModel ? { selected: true } : {}), m)));
    const q = h('select', { id: `${kind}-quality`, 'aria-label': 'Quality' });
    const fill = (keep) => {
      const prices = priceOf(model.value);
      const want = keep && prices[keep] != null ? keep : (prices[defQuality] != null ? defQuality : levels(model.value)[0]);
      q.replaceChildren(...levels(model.value).map((k) => h('option', Object.assign({ value: k }, k === want ? { selected: true } : {}), `${k} · ${money(prices[k])}`)));
      q.value = want;
    };
    fill(null);
    const comp = h('select', { id: `${kind}-compression`, 'aria-label': 'Compression' }, [[100, '100 · none (sharpest)'], [95, '95 · barely any'], [90, '90 · light'], [85, '85 · as normal']].map(([v, t]) =>
      h('option', Object.assign({ value: String(v) }, v === defComp ? { selected: true } : {}), t)));
    q.addEventListener('change', () => onchange && onchange());
    comp.addEventListener('change', () => onchange && onchange());
    model.addEventListener('change', () => { fill(q.value); if (onchange) onchange(); });
    return {
      unit: () => priceOf(model.value)[q.value] || 0.1,
      values: () => ({ model: model.value, quality: q.value, compression: Number(comp.value) }),
      node: h('div', { class: 'img-options' },
        h('div', { class: 'two' }, h('label', null, 'Image model', model), h('label', null, 'Quality (price per picture)', q)),
        h('div', { class: 'two' }, h('label', null, 'Compression', comp), h('span', null)),
        h('p', { class: 'muted small' }, `Prices are estimates, set a little high (plus about ${money(refCost())} for each picture sent along). What a picture really cost is shown under Alternatives once it is made. `
          + 'Higher quality and less compression keep more detail. Different models can give different results.')),
    };
  }

  function imagesStage() {
    const s = W.session;
    const picks = new Set();
    const items = s.images.map((im) => ({ name: im.file.split('/').pop(), file: im.file, caption: im.caption || '',
      scene_id: im.scene_id || '', prompt: im.prompt || '', refs: [...(im.references || [])], note: im.note || '', made: im.made || '', usd: im.usd, cover: im.cover === true, preview: im.link_preview === true,
      versions: (im.versions || []).map((v) => ({ name: v.file.split('/').pop(), file: v.file, note: v.note || '', made: v.made || '', usd: v.usd })) }));
    const reordered = pending('captions');             // show captions and order the way they will be
    if (reordered) {
      const at = (n) => { const k = reordered.payload.order.indexOf(n); return k < 0 ? 999 : k; };
      items.forEach((it) => { it.caption = reordered.payload.captions[it.name] ?? it.caption; });
      items.sort((a, b) => at(a.name) - at(b.name));
    }
    if (W.view && !items[W.view.idx]) W.view = null;
    const waitCover = pending('cover');
    const waitPreview = pending('preview');
    const previewName = waitPreview ? waitPreview.file : (items.find((x) => x.preview) || {}).name;
    const setPreview = (name) => {
      if (!unsavedGuard()) return;
      const i = items.findIndex((x) => x.name === name);
      basketAdd({ slot: 'preview', step: 'edit', payload: { link_preview: name }, file: name, picture: items[i].file, label: 'Link preview', detail: 'Shown in chats when someone shares the site\'s link' });
      paint();
    };
    const previewMark = (it) => (it.name === previewName ? h('div', { class: 'cover-tag preview-tag' }, '🔗 Link preview')
      : h('button', { class: 'btn ghost small set-preview', type: 'button', title: 'Show this picture in WhatsApp, Discord and so on when someone shares the site\'s link', onclick: () => setPreview(it.name) }, '🔗 Use as link preview'));
    const coverName = waitCover ? waitCover.file : (items.find((x) => x.cover) || items[0] || {}).name;
    const setCover = (name) => {
      if (!unsavedGuard()) return;
      const i = items.findIndex((x) => x.name === name);
      basketAdd({ slot: 'cover', step: 'edit', payload: { cover: name }, file: name, picture: items[i].file, label: 'Gallery picture', detail: items[i].caption || `Image ${i + 1}` });
      paint();
    };
    /* what every change to one picture has in common; only one change per picture can wait, and a newer one replaces it */
    const addForPicture = (it, item) => basketAdd(Object.assign({ slot: 'img:' + it.name, file: it.name, picture: it.file }, item));
    const nth = (it) => `image ${items.indexOf(it) + 1}`;
    const orig = JSON.stringify(items.map((i) => [i.name, i.caption]));
    const isDirty = () => JSON.stringify(items.map((i) => [i.name, i.caption])) !== orig;
    const panel = h('div', { class: 'panel' });
    const unsavedGuard = () => {
      if (isDirty()) { setBanner('err', 'Add your caption and order changes to the basket first.'); return false; }
      return true;
    };

    /* ---------- one image, with its own tabs ---------- */
    function detail() {
      const i = W.view.idx, it = items[i];
      const tab = W.view.tab || 'refine';
      const big = h('img', { alt: it.caption || `Image ${i + 1}`, class: 'big', title: 'Click to enlarge' });
      repoImage(P.base + 'docs/' + it.file).then((u) => { big.src = u; }).catch(() => { big.src = it.file; });
      big.addEventListener('click', () => openLightbox(items.map((x) => ({ url: imageUrl(x.file), caption: x.caption })), i));
      const tabBtn = (key, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': tab === key ? 'true' : 'false', 'data-tab': key,
        onclick: () => { W.view.tab = key; paint(); } }, label);
      const body = tab === 'alts' ? altsTab(it, i) : tab === 'prompt' ? promptTab(it) : refineTab(it);
      return h('div', { class: 'img-detail' },
        h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:10px' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => { W.view = null; paint(); } }, '← All images'),
          h('span', { class: 'muted small' }, `Image ${i + 1} of ${items.length}`),
          h('div', { class: 'row' },
            h('button', { class: 'btn ghost small', type: 'button', disabled: i === 0, 'aria-label': 'Previous image', onclick: () => { W.view = { idx: i - 1, tab }; paint(); } }, '‹ Prev'),
            h('button', { class: 'btn ghost small', type: 'button', disabled: i === items.length - 1, 'aria-label': 'Next image', onclick: () => { W.view = { idx: i + 1, tab }; paint(); } }, 'Next ›'))),
        h('div', { class: 'detail-grid' },
          h('div', null, big, h('p', { class: 'muted small' }, it.caption || 'No caption', ' · click the picture to enlarge')),
          h('div', null,
            h('div', { class: 'tabs', role: 'tablist' }, tabBtn('refine', 'Refine'), tabBtn('alts', `Alternatives (${it.versions.length})`), tabBtn('prompt', 'Prompt & redo')),
            body,
            h('div', { class: 'row', style: 'margin-top:14px' },
              it.name === coverName ? h('span', { class: 'cover-tag' }, '★ Gallery picture')
                : h('button', { class: 'btn small set-cover', type: 'button', onclick: () => setCover(it.name) }, '☆ Use as gallery picture'),
              previewMark(it),
              h('button', { class: 'btn danger small act', type: 'button', onclick: async () => {
                if (!confirm(`Delete this image and its ${it.versions.length} alternative(s)? This deletes the files and cannot be undone.`)) return;
                W.view = null;
                await runStep('remove', s.id, { files: [it.name] }, 'Deleting image');
              } }, 'Delete this image'),
              h('span', { class: 'muted small' }, 'Or just pick an older version under Alternatives.')))));
    }

    function refineTab(it) {
      const max = W.cfg.caps.max_refine_chars || 600;
      const PREFIX = 'Change only: ';
      const ta = h('textarea', { rows: '4', maxlength: String(max), id: 'refine-text', 'aria-label': 'What should change',
        placeholder: 'e.g. “the barbarian wears a red cloak” or “it is night time”', value: PREFIX });
      ta.addEventListener('focus', () => { if (ta.value === PREFIX) ta.setSelectionRange(PREFIX.length, PREFIX.length); }, { once: true });
      const chosen = new Set();
      let upd = () => {};
      const opts = imageControls('refine', () => upd());
      const from = it.versions.length ? h('select', { id: 'refine-from', 'aria-label': 'Start from' },
        h('option', { value: '' }, 'The current picture'),
        [...it.versions].reverse().map((v) => h('option', { value: v.name }, `Earlier picture${v.made ? ' · ' + when(v.made) : ''}${v.note ? ' · ' + v.note.slice(0, 40) : ''}`))) : null;
      const cost = () => opts.unit() + refCost() * (chosen.size + 1);          // the picture itself is sent too
      const go = h('button', { class: 'btn primary', type: 'button', id: 'refine-go', onclick: () => {
        if (!unsavedGuard()) return;
        const text = ta.value.trim();
        if (!text.replace(/^(\s*change only( this)?\s*[:\-]?\s*)+/i, '')) { setBanner('err', 'Say what should change after "Change only:".'); return; }
        const payload = Object.assign({ file: it.name, instruction: text, references: [...chosen] }, opts.values());
        if (from && from.value) payload.from = from.value;
        addForPicture(it, { step: 'refine_image', payload, cost: cost(), label: `Refine ${nth(it)}`,
          detail: `${text.replace(/^(\s*change only( this)?\s*[:\-]?\s*)+/i, '')} · ${payload.quality}` });
      } }, '');
      upd = () => { go.textContent = `Add refine to basket (about ${money(cost())})`; };
      const refBoxes = W.refs.map((f) => refChoice(f, false, (e) => { e.target.checked ? chosen.add(f) : chosen.delete(f); upd(); }));
      upd();
      return h('div', { class: 'redo' },
        h('p', { class: 'muted small' }, 'Changes only what you ask. The picture itself is sent to the image model (OpenAI) with your instruction. One change at a time works best, and each pass slightly softens the picture, so if a refine goes wrong, start again from an earlier picture rather than refining the result.'),
        h('label', null, 'What should change?', ta),
        opts.node,
        from ? h('label', null, 'Start from', from) : null,
        refBoxes.length ? h('div', null, h('div', { class: 'muted small', style: 'margin:8px 0' }, `Optional: also send reference pictures (up to ${refCap(s)}) to copy a look from:`),
          h('div', { class: 'row' }, refBoxes)) : null,
        h('div', { class: 'row', style: 'margin-top:10px' }, go),
        h('p', { class: 'muted small' }, 'The current picture is kept under Alternatives, so you can go back if the result is worse.'));
    }

    function altsTab(it, i) {
      const everyone = [{ name: it.name, file: it.file, note: it.note, made: it.made, usd: it.usd, current: true }, ...[...it.versions].reverse()];
      const lightList = everyone.map((v) => ({ url: imageUrl(v.file), caption: v.current ? 'Current picture' : (v.note || 'Earlier picture') }));
      const tiles = everyone.map((v, k) => {
        const img = h('img', { alt: v.current ? 'Current picture' : 'Earlier picture', title: 'Click to enlarge', loading: 'lazy' });
        repoImage(P.base + 'docs/' + v.file).then((u) => { img.src = u; }).catch(() => { img.src = v.file; });
        img.addEventListener('click', () => openLightbox(lightList, k));
        return h('figure', { class: 'alt' + (v.current ? ' current' : ''), 'data-file': v.name, style: 'margin:0' }, img,
          h('figcaption', null,
            h('div', { class: 'small' }, v.current ? h('b', null, 'Current') : 'Earlier', v.made ? h('span', { class: 'muted' }, ` · ${when(v.made)}`) : null, v.usd ? h('span', { class: 'muted' }, ` · cost ${money(v.usd)}`) : null),
            v.note ? h('div', { class: 'muted small' }, `Change asked: ${v.note}`) : null,
            v.current ? null : h('div', { class: 'row', style: 'margin-top:6px' },
              h('button', { class: 'btn small use-version', type: 'button', onclick: () => {
                if (!unsavedGuard()) return;
                addForPicture(it, { step: 'version', payload: { file: it.name, action: 'use', version: v.name }, picture: v.file, label: `Switch ${nth(it)}`, detail: 'Use this earlier picture' });
              } }, 'Use this one'),
              h('button', { class: 'btn ghost small act del-version', type: 'button', onclick: async () => {
                if (!confirm('Delete this alternative? The file is removed and this cannot be undone.')) return;
                await runStep('version', s.id, { file: it.name, action: 'delete', version: v.name }, 'Deleting alternative');
              } }, 'Delete'))));
      });
      const limit = W.cfg.caps.max_versions_per_image || 5;
      return h('div', null,
        h('p', { class: 'muted small' }, `Every time you refine or redo a picture, the one it replaces is kept here (the newest ${limit}). Choosing one swaps it into the slideshow; the one you swap out becomes an alternative. Free, no new picture is made.`),
        it.versions.length ? h('div', { class: 'alts' }, tiles) : h('p', { class: 'muted' }, 'No alternatives yet. Refine or redo this picture and the earlier one will appear here.'));
    }

    function promptTab(it) {
      const cap = W.cfg.caps.max_prompt_chars;
      const ta = h('textarea', { rows: '8', maxlength: String(cap), value: it.prompt, 'aria-label': 'Image prompt' });
      const count = h('div', { class: 'counter' }, `${it.prompt.length} / ${cap}`);
      ta.addEventListener('input', () => { it.prompt = ta.value; count.textContent = `${ta.value.length} / ${cap}`; });
      const files = [...new Set([...W.refs, ...it.refs])];
      const refBoxes = files.map((f) => refChoice(f, it.refs.includes(f),
        (e) => { it.refs = e.target.checked ? [...it.refs, f] : it.refs.filter((x) => x !== f); updRedo(); }));
      const guard = () => {
        if (!unsavedGuard()) return false;
        if (!it.prompt.trim()) { setBanner('err', 'The prompt can\'t be empty.'); return false; }
        return true;
      };
      let updRedo = () => {};
      const gopts = imageControls('gen', () => updRedo());
      const cost = () => gopts.unit() + refCost() * it.refs.length;
      const wish = h('input', { type: 'text', maxlength: String(W.cfg.caps.max_note_chars), 'aria-label': 'What should change in the prompt',
        placeholder: 'Optional: what should change, e.g. “make Farq the focus”' });
      const redoBtn = h('button', { class: 'btn primary', type: 'button', id: 'redo-go', onclick: () => {
        if (!guard()) return;
        addForPicture(it, { step: 'generate', cost: cost(), label: `Redo ${nth(it)}`, detail: `${it.caption || 'From its prompt'} · ${gopts.values().quality}`,
          payload: Object.assign({ prompts: [{ scene_id: it.scene_id, prompt: it.prompt.trim(), references: [...it.refs], replaces: it.name }] }, gopts.values()) });
      } }, '');
      updRedo = () => { redoBtn.textContent = `Add redo to basket (about ${money(cost())})`; };
      updRedo();
      return h('div', { class: 'redo' },
        h('div', { class: 'rewrite' },
          h('div', { class: 'muted small', style: 'margin-bottom:4px' }, 'Have Claude write a new prompt for this scene, using your current character descriptions and pictures. It does not make a picture; use Redo for that.'),
          wish,
          h('div', { class: 'row', style: 'margin-top:6px' },
            h('button', { class: 'btn rewrite-btn', type: 'button', onclick: () => {
              if (!unsavedGuard()) return;
              addForPicture(it, { step: 'reprompt', payload: { items: [{ file: it.name, note: wish.value.trim() }] }, cost: 0.02, label: `Rewrite prompt of ${nth(it)}`, detail: wish.value.trim() || 'By Claude' });
            } }, 'Rewrite prompt with Claude'),
            h('span', { class: 'muted small' }, 'A cent or two. Any prompt edits below are replaced.'))),
        h('label', null, 'Prompt used for this image', ta), count,
        refBoxes.length ? h('div', null, h('div', { class: 'muted small', style: 'margin:6px 0' }, 'Reference pictures to send:'), h('div', { class: 'row' }, refBoxes)) : null,
        gopts.node,
        h('div', { class: 'row', style: 'margin-top:10px' },
          h('button', { class: 'btn', type: 'button', onclick: () => {
            if (!guard()) return;
            addForPicture(it, { step: 'edit', payload: { image_prompts: { [it.name]: it.prompt.trim() } }, label: `Prompt of ${nth(it)}`, detail: it.prompt.trim().slice(0, 80) });
          } }, 'Add prompt change only'),
          redoBtn),
        h('p', { class: 'muted small' }, 'Redo makes a brand-new picture from the prompt (it does not look at the current one; use Refine for a small change). The old picture is kept under Alternatives.'));
    }

    /* ---------- the grid of all images ---------- */
    const grid = h('div', { class: 'imgs' });
    const removeBtn = h('button', { class: 'btn act', 'data-off': '1', disabled: true, onclick: async () => {
      if (!picks.size) return;
      if (!confirm(`Remove ${picks.size} image(s) from this session? This deletes the files, including their alternatives.`)) return;
      await runStep('remove', s.id, { files: [...picks] }, 'Removing images');
    } }, 'Remove selected');
    const saveBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => {
      const captions = {};
      items.forEach((i) => { captions[i.name] = i.caption; });
      const same = s.images.every((im, k) => items[k] && baseName(im.file) === items[k].name && (im.caption || '') === items[k].caption);
      if (same) basketDrop('captions');                // back to how it was: nothing to send
      else basketAdd({ slot: 'captions', step: 'edit', payload: { captions, order: items.map((i) => i.name) }, label: 'Captions and order', detail: 'Of the images in this session' });
      paint();
    } }, 'Add captions & order to basket');
    function dirty() {
      const d = isDirty();
      saveBtn.disabled = !d;
    }
    function move(i, d) {
      const j = i + d;
      if (j < 0 || j >= items.length) return;
      [items[i], items[j]] = [items[j], items[i]];
      draw(); dirty();
    }
    function draw() {
      grid.replaceChildren(...items.map((it, i) => {
        const img = h('img', { alt: it.caption || 'Generated image', loading: 'lazy', title: 'Click to enlarge' });
        repoImage(P.base + 'docs/' + it.file).then((u) => { img.src = u; }).catch(() => { img.src = it.file; });
        img.addEventListener('click', () => openLightbox(items.map((x) => ({ url: imageUrl(x.file), caption: x.caption })), i));
        const cap = h('input', { type: 'text', maxlength: '200', value: it.caption, placeholder: 'Caption', 'aria-label': `Caption for image ${i + 1}`,
          oninput: (e) => { it.caption = e.target.value; dirty(); } });
        return h('figure', { class: 'img', style: 'margin:0' }, img,
          h('label', { class: 'check pick' }, h('input', { type: 'checkbox', 'aria-label': `Select image ${i + 1}`, checked: picks.has(it.name),
            onchange: (e) => { e.target.checked ? picks.add(it.name) : picks.delete(it.name);
              removeBtn.dataset.off = picks.size ? '0' : '1'; removeBtn.disabled = W.busy || !picks.size; } }), 'Select'),
          it.versions.length ? h('span', { class: 'alt-count', title: 'Earlier versions kept' }, `${it.versions.length} alt`) : null,
          h('figcaption', null, cap,
            it.name === coverName ? h('div', { class: 'cover-tag' }, '★ Gallery picture')
              : h('button', { class: 'btn ghost small set-cover', type: 'button', onclick: () => setCover(it.name) }, '☆ Use as gallery picture'),
            previewMark(it),
            h('button', { class: 'btn small open-image', type: 'button', onclick: () => {
              if (!unsavedGuard()) return;
              W.view = { idx: i, tab: 'refine' }; paint();
            } }, 'Open: refine, alternatives, prompt'),
            h('div', { class: 'row mover' },
              h('button', { class: 'btn ghost small', type: 'button', disabled: i === 0, 'aria-label': 'Move earlier', onclick: () => move(i, -1) }, '←'),
              h('span', { class: 'muted small' }, `${i + 1} of ${items.length}`),
              h('button', { class: 'btn ghost small', type: 'button', disabled: i === items.length - 1, 'aria-label': 'Move later', onclick: () => move(i, 1) }, '→'))));
      }));
    }
    draw();
    if (W.view) {
      panel.replaceChildren(h('h2', null, 'Images'), detail());
    } else {
      panel.replaceChildren(h('h2', null, 'Images'),
        h('p', { class: 'muted' }, 'Edit captions and reorder, then add them to the basket. The first image is the session\'s cover. The public slideshow updates about a minute after you send the basket. Click a picture to enlarge it. Press "Open" on a picture to refine it, bring back an earlier version, or change its prompt.'),
        grid,
        h('div', { class: 'sticky-bar' }, h('div', { class: 'row' }, saveBtn, removeBtn),
          h('button', { class: 'btn act', 'data-off': s.prompts.length ? null : '1', onclick: () => { W.stage = 'prompts'; paint(); }, disabled: !s.prompts.length }, 'Edit prompts / make more')));
    }
    return panel;
  }

  function writeupStage() {
    const s = W.session, max = W.cfg.caps.max_writeup_chars;
    const panel = h('div', { class: 'panel' }, h('h2', null, 'Write-up'),
      h('p', { class: 'muted' }, 'Loading the stored write-up…'));
    repoText(`${P.base}docs/data/sessions/${s.id}/writeup.md`).then((t) => t ?? repoText(`${P.base}sessions/${s.id}/writeup.md`)).then((text) => {
      const waiting = (pending('writeup') || {}).payload;
      const ta = h('textarea', { rows: '16', style: 'min-height:260px', maxlength: String(max), value: waiting ? waiting.text : (text || '').trim(), 'aria-label': 'Session write-up' });
      keepFormatting(ta);
      const count = h('div', { class: 'counter' }, '');
      let orig = ta.value, was = waiting ? waiting.public : s.writeup_public === true;
      const pub = h('input', { type: 'checkbox', id: 'wu-public', checked: was });
      const save = h('button', { class: 'btn primary', disabled: true, onclick: () => {
        const t = ta.value.trim();
        if (t.length < 200) { setBanner('err', 'The write-up needs at least 200 characters.'); return; }
        basketAdd({ slot: 'writeup', step: 'writeup', payload: { text: t, public: pub.checked }, label: 'Write-up', detail: pub.checked ? 'Shown in the public gallery' : 'Private' });
        orig = ta.value; was = pub.checked; sync();
      } }, 'Add write-up to basket');
      const sync = () => {
        count.textContent = `${ta.value.length} / ${max}`; count.classList.toggle('over', ta.value.length > max);
        const ok = (ta.value !== orig || pub.checked !== was) && ta.value.length <= max;
        save.disabled = !ok;
      };
      ta.addEventListener('input', sync); pub.addEventListener('change', sync); sync();
      panel.replaceChildren(h('h2', null, 'Write-up'),
        h('p', { class: 'muted' }, 'The original text this session was made from. Editing it is free and does not change the scenes or images already made. It is used the next time you refine scenes. '
          + 'It stays private in the studio repository unless you tick the box below.'),
        h('label', null, 'Write-up text', ta), count, formatPreview(ta),
        h('label', { class: 'check', style: 'margin:0 0 6px' }, pub, 'Show this write-up in the public gallery (its opening lines on the timeline, and a "Read the story" button)'),
        h('p', { class: 'muted small' }, 'Once published it stays in the public repository\'s history, even if you untick this later.'),
        h('div', { class: 'sticky-bar' }, save));
    }).catch(() => {
      panel.replaceChildren(h('h2', null, 'Write-up'), h('p', { class: 'note err' }, 'The stored write-up could not be loaded.'));
    });
    return panel;
  }

  /* ------------------------------------------------------------ router */
  let lastKey = null;
  function route(force) {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    if (parts[0] === 's' && parts[1]) {
      teardownViewer();
      showGallery().then(() => openViewer(parts[1], (parseInt(parts[2], 10) || 1) - 1, parts[2] === 'story'));
      return;
    }
    teardownViewer();
    if (parts[0] === 'workshop') {
      const key = 'w/' + (parts[1] || '');
      if (!force && key === lastKey) return;
      lastKey = key;
      showWorkshop(parts[1] || null, !!force);
    } else {
      lastKey = 'g';
      showGallery();
    }
  }

  window.addEventListener('hashchange', () => route(false));
  wireSettings();
  loadSite().then(() => route(true));
})();
