'use strict';
try {
  const config = document.currentScript.dataset;
  const now = () => performance.now();
  const secs = ms => Math.min(1800, Math.max(0, Math.floor(ms / 1000)));
  const safe = fn => (...args) => { try { fn(...args); } catch (_) {} };
  const listen = (target, type, fn, capture = false) =>
    target.addEventListener(type, safe(fn), { passive: true, capture });
  const widget = '[data-track-widget]';
  const key = value => /^[a-z0-9_-]{1,40}$/i.test(value || '') ? value : '';
  const domain = (host, name) => host === name || host.endsWith('.' + name);

  const personal = 'louisonlu.github.io';
  const scholar = host => host.startsWith('scholar.google.');
  function source() {
    let host = '';
    try { host = new URL(document.referrer).hostname; } catch (_) {}
    const utm = new URLSearchParams(location.search).get('utm_source');
    if (host && host === location.hostname) return 'internal';
    if (host === personal) return 'personal';
    if (scholar(host)) return 'scholar';
    if (host === 'pwp-360.github.io') return 'pwp_page';
    if (host === 'heaveho-humanoid.github.io') return 'heaveho_page';
    for (const site of ['google', 'arxiv', 'linkedin', 'github']) {
      if (domain(host, site + '.com') || domain(host, site + '.org')) return site;
    }
    if (/^(personal|scholar|google|arxiv|linkedin|github|pwp_page|heaveho_page)$/i.test(utm)) return utm.toLowerCase();
    return host || utm ? 'other' : 'direct';
  }

  const src = source(), queue = [];
  const coarse = matchMedia('(pointer: coarse)');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let ret = 'new';
  try {
    if (localStorage.getItem('track_seen')) ret = 'returning';
    else localStorage.setItem('track_seen', '1');
  } catch (_) {}
  function flush() {
    if (typeof window.umami?.track !== 'function') return;
    for (const [name, data] of queue.splice(0)) {
      try { window.umami.track(name, data); } catch (_) {}
    }
  }
  function send(name, data) {
    if (now() > 30000 && !window.umami?.track) return;
    if (queue.length >= 64) queue.shift();
    const dev = innerWidth < 768 ? 'mobile' : innerWidth < 1100 && coarse.matches ? 'tablet' : 'desktop';
    const theme = document.documentElement.dataset.theme ||
      (dark.matches ? 'dark' : 'light');
    queue.push([name, { dev, theme: theme === 'dark' ? 'dark' : 'light', ret, src, ...data }]);
    flush();
  }
  const retry = setInterval(safe(flush), 2000);
  setTimeout(safe(() => {
    clearInterval(retry);
    flush();
    queue.length = 0;
  }), 30000);

  function linkBucket(a) {
    const { hostname: host, pathname } = new URL(a.href, document.baseURI);
    if (host && host === location.hostname) return 'internal';
    if (domain(host, 'arxiv.org')) return 'arxiv';
    if (host === 'github.com' && /^\/pwp-360(?:\/|$)/i.test(pathname)) return 'code';
    if (domain(host, 'huggingface.co')) return 'hf';
    if (host === personal) return 'personal';
    if (scholar(host) || domain(host, 'linkedin.com')) return 'author';
    return 'other_out';
  }

  const sections = config.sections === 'auto' ? [...document.querySelectorAll('section[id]')] : [];
  const dwell = new Map(sections.map(el => [el, { total: 0, sent: 0 }]));
  const plays = new Map(), previous = new Map(), videos = new Map();
  const intersecting = new Set(), armed = new WeakSet();
  let current, since = now(), last = '', depth = -1, part = 0, ended = document.hidden;
  let drag, movedAt = -Infinity, dead = 0, rage = 0, clicks = [];
  const section = el => el.closest('section[id]');
  const totalAt = (el, t) => dwell.get(el).total + (el === current ? t - since : 0);
  function finish(w, t) {
    const s = plays.get(w);
    clearTimeout(s.timer);
    plays.delete(w);
    const elapsed = s.videoMs + (s.videoCount ? t - s.videoSince : 0);
    const sec = secs(Math.max(s.last - s.first, elapsed));
    if (sec < 1) return;
    const nth = (previous.get(w)?.nth || 0) + 1;
    previous.set(w, { nth, times: sections.map(el => totalAt(el, t)) });
    send('play', { w, sec, nth, returned: s.returned, after_sec: secs(s.first) });
  }
  function session(box, t) {
    const w = key(box.dataset.trackWidget);
    if (!w || ended || document.hidden) return;
    const sec = section(box);
    let s = plays.get(w);
    if (s && s.section !== sec) { finish(w, t); s = null; }
    if (!s) {
      const prior = previous.get(w);
      const returned = !!prior && sections.some((el, i) => el !== sec && totalAt(el, t) - prior.times[i] >= 3000);
      s = { w, section: sec, first: t, last: t, returned, videoMs: 0, videoCount: 0 };
      plays.set(w, s);
    }
    return s;
  }
  function idle(s) {
    clearTimeout(s.timer);
    if (!s.videoCount) s.timer = setTimeout(safe(() => finish(s.w, now())), 3000);
  }
  function input(box) {
    const t = now(), s = session(box, t);
    if (!s) return;
    s.last = t;
    idle(s);
  }

  // Count overlapping playback once per widget.
  function startVideo(v, state, t) {
    const sec = section(state.box);
    if (!v.isConnected) { videos.delete(v); return; }
    if ((dwell.has(sec) && current !== sec) || v.paused) return;
    const s = session(state.box, t);
    if (!s || state.play === s) return;
    state.play = s;
    if (++s.videoCount === 1) s.videoSince = t;
    idle(s);
  }
  function media(e) {
    const v = e.target;
    if (v.tagName !== 'VIDEO') return;
    const t = now();
    if (e.type === 'playing') {
      const box = v.closest(widget);
      if (!box || v.closest('[data-track-video="ignore"]')) return;
      if (box.dataset.trackVideo === 'manual' && !armed.has(box)) return;
      const state = videos.get(v) || { box };
      videos.set(v, state);
      startVideo(v, state, t);
    } else {
      const state = videos.get(v);
      videos.delete(v);
      const s = state?.play;
      if (!s || plays.get(s.w) !== s || --s.videoCount) return;
      s.videoMs += t - s.videoSince;
      if (e.type === 'pause' || e.type === 'ended' || e.type === 'emptied') finish(s.w, t);
      else idle(s);
    }
  }
  for (const type of ['playing', 'waiting', 'seeking', 'pause', 'ended', 'emptied', 'error']) {
    listen(document, type, media, true);
  }

  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(safe(entries => {
    if (ended || document.hidden) return;
    entries.forEach(e => {
      if (e.isIntersecting) intersecting.add(e.target);
      else intersecting.delete(e.target);
    });
    const next = intersecting.has(current) ? current : intersecting.values().next().value;
    if (next === current) return;
    const t = now();
    if (current) dwell.get(current).total += t - since;
    since = t;
    for (const [w, s] of plays) if (current && s.section === current) finish(w, t);
    current = next;
    if (!current) return;
    last = current.id;
    depth = Math.max(depth, sections.indexOf(current));
    for (const [v, state] of videos) startVideo(v, state, t);
  }), { rootMargin: '-50% 0px -50% 0px' }) : null;
  if (observer) sections.forEach(el => observer.observe(el));

  function leave() {
    if (ended) return;
    ended = true;
    const t = now();
    if (current) dwell.get(current).total += t - since;
    current = drag = undefined;
    intersecting.clear();
    for (const w of plays.keys()) finish(w, t);
    const data = { maxdepth: sections[depth]?.id || '', last };
    for (const [el, state] of dwell) {
      const total = Math.floor(state.total / 1000);
      data['s_' + el.id] = Math.min(1800, total - state.sent);
      state.sent = total;
    }
    if (++part > 1) data.part = part;
    send('dwell', data);
  }
  function resume() {
    if (!ended || document.hidden) return;
    ended = false;
    observer?.disconnect();
    if (observer) sections.forEach(el => observer.observe(el));
    for (const [v, state] of videos) startVideo(v, state, now());
  }
  listen(window, 'pagehide', leave);
  listen(window, 'pageshow', resume);
  listen(document, 'visibilitychange', () => { if (document.hidden) leave(); else resume(); });

  listen(document, 'pointerdown', e => {
    const box = e.target.closest(widget);
    if (!box || !e.isPrimary || e.button !== 0) return;
    drag = { box, id: e.pointerId };
    movedAt = now();
    input(box);
  }, true);
  listen(document, 'pointermove', e => {
    if (drag?.id !== e.pointerId || now() - movedAt < 200) return;
    movedAt = now();
    input(drag.box);
  }, true);
  const clearDrag = e => { if (drag?.id === e.pointerId) drag = undefined; };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(window, type, clearDrag, true);
  listen(document, 'input', e => {
    const box = e.target.matches('input[type="range"]') && e.target.closest(widget);
    if (box) input(box);
  }, true);

  listen(document, 'click', e => {
    const el = e.target;
    const from = section(el)?.id || '';
    const tag = el.localName;
    if (rage < 3 && e.detail) {
      const t = now();
      clicks = clicks.filter(c => t - c.t <= 800);
      clicks.push({ t, x: e.clientX, y: e.clientY });
      if (clicks.length >= 3 && clicks.slice(-3).every(c => Math.hypot(c.x - e.clientX, c.y - e.clientY) <= 30)) {
        rage++;
        clicks = [];
        send('rage_click', { from, tag });
      }
    }
    const box = el.closest(widget);
    if (box && el.closest('button,[role="button"]')) {
      if (el.closest('[data-track-play]')) armed.add(box);
      input(box);
    }
    const a = el.closest('a[href]');
    const to = a ? key(a.dataset.trackLink) || linkBucket(a) :
      key(el.closest('[data-track-click]')?.dataset.trackClick);
    if (to) send('click', { to, from });
    else if (!box && dead < 10 && !el.closest('a,button,input,video,canvas,[role="button"],label')) {
      dead++;
      send('dead_click', { from, tag, cls: key(el.classList[0]) });
    }
  }, true);

  let lcp = 0, longtasks = 0, errors = 0;
  function observe(type, fn) {
    try {
      const observer = new PerformanceObserver(safe(list => list.getEntries().forEach(fn)));
      observer.observe({ type, buffered: true });
      return observer;
    } catch (_) { return null; }
  }
  observe('largest-contentful-paint', e => { lcp = Math.round(e.startTime); });
  const tasks = observe('longtask', e => { if (e.startTime < 10000) longtasks++; });
  listen(window, 'error', e => {
    if (errors++ < 3) send('js_error', { msg: e.error instanceof TypeError ? 'TypeError' : 'error' });
  });
  const frames = [];
  let lastFrame = 0;
  const frame = safe(t => {
    if (t >= 10000) return;
    if (lastFrame) frames.push(t - lastFrame);
    lastFrame = t;
    requestAnimationFrame(frame);
  });
  setTimeout(safe(() => requestAnimationFrame(frame)), Math.max(0, 2000 - now()));
  setTimeout(safe(() => {
    tasks?.disconnect();
    const nav = performance.getEntriesByType('navigation')[0] || {};
    frames.sort((a, b) => a - b);
    send('perf', {
      ttfb: Math.round(nav.responseStart || 0), dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0), lcp,
      fps: frames.length ? Math.round(1000 / frames[Math.floor(frames.length / 2)]) : 0,
      longtasks
    });
  }), Math.max(0, 12000 - now()));

} catch (_) {}
