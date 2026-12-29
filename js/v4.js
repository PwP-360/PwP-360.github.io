/* v4.js - runtime of the PwP page, version 4. Plain browser script, no dependencies; load it first (defer).
 *
 * window.V4 = {
 *   reduced()                      true while prefers-reduced-motion: reduce (html gets .v4-reduced)
 *   touch()                        true on a coarse pointer (html gets .v4-touch)
 *   bus.on(evt, fn) / off / emit   tiny event bus. Page events: "scene" ({id}) when the current scene changes,
 *                                  "reduced" (bool), "film" ({playing}) from the opening film
 *   el(tag, cls, parent, text), clamp(x, a, b), lerp(a, b, t)
 *   near(el, fn, margin)           fn() once, when el comes within margin (default "600px") of the viewport
 *   view(el, fn, opts)             fn(isVisible, entry) whenever el enters / leaves the viewport (>= 20 % of it or of
 *                                  the screen); returns a function that stops watching
 *   radios(group, onPick)          role="radiogroup" of role="radio" buttons: roving tabindex, arrows, Home / End
 *   Clock(opts)                    frame-exact multi-video clock (below; length from data / video)
 *   transport(el, clock, opts)     wires .v4-play / .v4-scrub / [data-v4-speed] to a clock (no frame read-out)
 *   scene(id, init)                register a scene script: init(root, ctx) runs once, when the DOM is ready;
 *                                  ctx = {id, root, near(fn, margin), view(fn), pin(fn), reduced()}
 *   pin(el, fn)                    scroll progress 0..1 of a pinned run (.v4-pin): sets --v4-p on el, calls fn(p)
 *   words(el)                      split a statement into words that rise one by one ([data-v4-words] is automatic)
 *   loadCue(box, {delay})          2 px line along a screen's foot while its media take > 250 ms to come:
 *                                  {set(on), watch(video), follow(clock)} (below)
 *   magnetic(el, strength)         a control that leans towards the pointer ([data-v4-magnetic] is automatic)
 *   idle(opts)                     gentle auto-motion that yields to the user: {bump(), value(dt)}
 *   fitCanvas(canvas, srcAcross)   size a canvas' drawing buffer by the resolution rule (<= 1.3 x source density)
 *   glsl.finish                    GLSL snippet: unsharp mask + film grain + vignette for 360 viewers
 *   gl.claim(owner, {evict}) / gl.drop(owner) / gl.count()   WebGL budget: at most 2 live contexts
 *   band(host, rows, opts)         360-degree coverage band (SVG) in the given / generated grammar
 *   deg(x), lookText(yaw, pitch, fov), icons.play / .pause
 * }
 * window.PwP is an alias of V4 (PwP.section == V4.scene).
 *
 * Clock(opts): one shared time for N <video> elements that must show the same frame.
 *   opts = {videos: HTMLVideoElement[], fps, frames, root: element (lazy load near it, run only while it is on
 *           screen), autoplay (default: true unless reduced motion), loop (default true), rate (default 1)}
 *   frames is optional: without it the length is the videos' own (shortest duration x fps); with it, the videos'
 *   length still caps it once their metadata is in (a stale count in data never runs past the last frame).
 *   While playing, the shared time is the median of the videos' own positions; a video more than one frame away is
 *   re-seeked, smaller offsets are trimmed with the playback rate; if any video is buffering or seeking all of
 *   them hold. While paused / scrubbing / stepping the shared time is authoritative and every video sits on
 *   exactly the same frame. Videos whose src is in data-src get it only when the root comes near the viewport.
 *   -> {play(), pause(), toggle(), playing(), step(d), seekFrame(f), frame(), time(), frames(), fps(),
 *       setRate(r), rate(), setVideos(videos, {fps, frames, keepTime}), load(), setVisible(bool),
 *       scrubStart(), scrubTo(frameFloat), scrubEnd(), on("frame" | "tick" | "state", fn), destroy(), state}
 */
(function () {
  "use strict";

  var doc = document;
  var html = doc.documentElement;
  html.classList.add("v4-js");

  /* ------------------------------------------------------------ basics */
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function el(tag, cls, parent, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function median(xs) {
    var a = xs.slice().sort(function (x, y) { return x - y; });
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function safePlay(v) {
    var p = v.play();
    if (p && typeof p.catch === "function") p.catch(function () { /* refused: stays paused */ });
    return p;
  }
  function onReady(fn) {
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", fn);
    else fn();
  }
  function all(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }

  /* ------------------------------------------------------------ reduced motion, pointer kind */
  var rmq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  var cmq = window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;
  function reduced() { return !!(rmq && rmq.matches); }
  function touch() { return !!(cmq && cmq.matches); }
  html.classList.toggle("v4-reduced", reduced());
  html.classList.toggle("v4-touch", touch());

  /* ------------------------------------------------------------ event bus */
  var handlers = {};
  var bus = {
    on: function (evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); return fn; },
    off: function (evt, fn) { var l = handlers[evt]; if (l) handlers[evt] = l.filter(function (f) { return f !== fn; }); },
    emit: function (evt, data) {
      (handlers[evt] || []).slice().forEach(function (fn) {
        try { fn(data); } catch (e) { console.error(e); }
      });
    }
  };
  function listen(mq, fn) {
    if (!mq) return;
    if (mq.addEventListener) mq.addEventListener("change", fn);
    else if (mq.addListener) mq.addListener(fn);
  }
  listen(rmq, function () { html.classList.toggle("v4-reduced", reduced()); bus.emit("reduced", reduced()); });
  listen(cmq, function () { html.classList.toggle("v4-touch", touch()); });

  /* ------------------------------------------------------------ viewport helpers */
  var HAS_IO = "IntersectionObserver" in window;
  function near(target, fn, margin) {
    if (!HAS_IO) { fn(); return function () {}; }
    var done = false;
    var io = new IntersectionObserver(function (es) {
      if (done) return;
      for (var i = 0; i < es.length; i++) {
        if (es[i].isIntersecting) { done = true; io.disconnect(); fn(); return; }
      }
    }, { rootMargin: (margin || "600px") + " 0px " + (margin || "600px") + " 0px" });
    io.observe(target);
    return function () { done = true; io.disconnect(); };
  }
  function view(target, fn, opts) {
    opts = opts || {};
    if (!HAS_IO) { fn(true, null); return function () {}; }
    var share = opts.share == null ? 0.2 : opts.share;
    var last = null;
    var io = new IntersectionObserver(function (es) {
      var en = es[es.length - 1];
      var vh = window.innerHeight || 800;
      var on = en.isIntersecting &&
        en.intersectionRect.height >= Math.min(en.boundingClientRect.height * share, vh * share) - 0.5;
      if (on !== last) { last = on; fn(on, en); }
    }, { threshold: [0, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1], rootMargin: opts.margin || "0px" });
    io.observe(target);
    return function () { io.disconnect(); };
  }

  /* ------------------------------------------------------------ radio groups */
  function radios(group, onPick) {
    function items() { return all('[role="radio"]', group); }
    function select(btn, focus, silent) {
      items().forEach(function (b) {
        var on = b === btn;
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
      if (focus) btn.focus();
      if (!silent && onPick) onPick(btn);
    }
    group.addEventListener("click", function (e) {
      var b = e.target.closest('[role="radio"]');
      if (b && group.contains(b) && !b.disabled) select(b, false);
    });
    group.addEventListener("keydown", function (e) {
      var list = items().filter(function (b) { return !b.disabled; });
      var i = list.indexOf(doc.activeElement);
      if (i < 0) return;
      var j = -1;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") j = (i + 1) % list.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = (i - 1 + list.length) % list.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = list.length - 1;
      if (j < 0) return;
      e.preventDefault();
      e.stopPropagation();
      select(list[j], true);
    });
    var cur = items().filter(function (b) { return b.getAttribute("aria-checked") === "true"; })[0] || items()[0];
    items().forEach(function (b) { b.tabIndex = b === cur ? 0 : -1; if (b !== cur) b.setAttribute("aria-checked", "false"); });
    if (cur) cur.setAttribute("aria-checked", "true");
    return { select: function (btn, silent) { select(btn, false, silent); } };
  }

  /* ------------------------------------------------------------ the frame-exact clock */
  function usable(v) { return v && v.getAttribute("src") && !v.error; }
  function prep(v) {
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.loop = false;
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    if (!v.getAttribute("src") && !v.getAttribute("preload")) v.preload = "none";
  }

  function Clock(o) {
    o = o || {};
    // frames: the length the data declares (o.frames / setVideos' frames), never a built-in count. Once the videos'
    // metadata is in, the clip's own length (duration x fps of the shortest video) caps it, so a stale count in a
    // data file cannot run the clock past the last frame. Until a length is known, S.frames is 0 (no upper bound).
    var S = {
      videos: [], fps: o.fps || 10, want: o.frames || 0, frames: o.frames || 0, dur: Infinity, t: 0, rate: o.rate || 1,
      intent: o.autoplay == null ? !reduced() : !!o.autoplay,
      visible: !o.root, near: !o.root, loaded: false, scrubbing: false, waiting: false,
      loop: o.loop !== false, raf: 0, lastFrame: -1, destroyed: false
    };
    var ls = { frame: [], tick: [], state: [] };
    var stops = [];
    function fire(evt, arg) { ls[evt].forEach(function (fn) { try { fn(arg, api); } catch (e) { console.error(e); } }); }

    function last() { return S.frames > 0 ? S.frames - 1 : Infinity; }
    function frameOf(t) { return clamp(Math.floor(t * S.fps + 1e-6), 0, last()); }
    function frameCenter(f) { return (clamp(f, 0, last()) + 0.5) / S.fps; }

    function measure() {
      var durs = S.videos.map(function (v) { return isFinite(v.duration) && v.duration > 0 ? v.duration : null; })
        .filter(function (d) { return d !== null; });
      var d = durs.length ? Math.min.apply(null, durs) : 0;
      var n = S.want;
      if (d) {
        var m = Math.max(1, Math.round(d * S.fps));
        n = n ? Math.min(n, m) : m;
      }
      S.frames = n;
      S.dur = n ? (d ? Math.min(n / S.fps, d) : n / S.fps) : Infinity;
    }
    function onMeta() { measure(); kick(); }
    function onErr() { kick(); }
    function bind(v, on) {
      var f = on ? "addEventListener" : "removeEventListener";
      v[f]("loadedmetadata", onMeta);
      v[f]("durationchange", onMeta);
      v[f]("error", onErr);
      v[f]("canplay", kick);
      v[f]("seeked", kick);
    }

    function load() {
      var any = false;
      S.videos.forEach(function (v) {
        var ds = v.getAttribute("data-src");
        if (ds && v.getAttribute("src") !== ds) { v.preload = "auto"; v.src = ds; }
        else if (v.getAttribute("src")) v.preload = "auto";
        if (v.getAttribute("src")) any = true;
      });
      S.loaded = any;
      kick();
    }

    function setVideos(list, opts) {
      opts = opts || {};
      var next = (list || []).filter(Boolean);
      S.videos.forEach(function (v) {
        bind(v, false);
        if (next.indexOf(v) < 0) { try { v.pause(); } catch (e) { /* ignore */ } }   // a dropped video stops too
      });
      S.videos = next;
      S.videos.forEach(function (v) { prep(v); bind(v, true); });
      if (opts.fps) S.fps = opts.fps;
      if (opts.frames) S.want = opts.frames;
      measure();
      if (!opts.keepTime) S.t = 0;
      else S.t = frameCenter(frameOf(S.t));
      S.lastFrame = -1;
      S.loaded = false;
      if (S.near) load();
      kick();
    }

    function running() { return S.intent && S.visible && S.loaded && !S.scrubbing && !doc.hidden; }

    function tick() {
      S.raf = 0;
      if (S.destroyed) return;
      var vids = S.videos.filter(usable);
      var run = running() && vids.length > 0;
      var waiting = false;
      vids.forEach(function (v) { if (v.seeking || v.readyState < 3) waiting = true; });
      S.waiting = run && waiting;
      var go = run && !waiting;
      var tol = 1 / S.fps;
      if (go) {
        var ended = vids.some(function (v) { return v.ended; });
        var active = vids.filter(function (v) { return !v.paused && !v.ended; }).map(function (v) { return v.currentTime; });
        if (active.length) S.t = median(active);
        if (ended || S.t >= S.dur - 0.125 / S.fps) {
          if (S.loop) {
            S.t = 0;
            vids.forEach(function (v) { v.currentTime = 0; });
          } else {
            S.intent = false;
            if (S.frames) S.t = frameCenter(S.frames - 1);
            fire("state", false);
          }
        } else {
          vids.forEach(function (v) {
            if (v.paused && !v.ended) {
              // a video that became ready while the shared time was set elsewhere (seekFrame before it loaded)
              // starts from the shared time, not from wherever it sits
              if (Math.abs(v.currentTime - S.t) > tol) v.currentTime = S.t;
              v.playbackRate = S.rate; safePlay(v); return;
            }
            var d = v.currentTime - S.t;
            if (Math.abs(d) > tol) {
              v.currentTime = S.t;
            } else {
              var want = Math.abs(d) > tol * 0.15 ? S.rate * (1 - clamp(d * 2, -0.15, 0.15)) : S.rate;
              if (Math.abs(v.playbackRate - want) > 0.004) v.playbackRate = want;
            }
          });
        }
      } else {
        // hold: every video paused on exactly the shared frame
        var ptol = run ? tol : 0.3 / S.fps;
        vids.forEach(function (v) {
          if (!v.paused) v.pause();
          if (v.playbackRate !== S.rate) v.playbackRate = S.rate;
          if (!v.seeking && v.readyState >= 1 && Math.abs(v.currentTime - S.t) > ptol) v.currentTime = S.t;
        });
      }
      var f = frameOf(S.t);
      if (f !== S.lastFrame) { S.lastFrame = f; fire("frame", f); }
      fire("tick", S);
      if ((S.visible && !doc.hidden) || S.scrubbing) S.raf = window.requestAnimationFrame(tick);
    }
    function kick() { if (!S.raf && !S.destroyed) S.raf = window.requestAnimationFrame(tick); }

    function setIntent(on) {
      if (S.intent === on) return;
      S.intent = on;
      if (!on) S.t = frameCenter(frameOf(S.t));
      if (on && !S.loaded) load();
      fire("state", on);
      kick();
    }

    var api = {
      state: S,
      play: function () { setIntent(true); },
      pause: function () { setIntent(false); },
      toggle: function () { setIntent(!S.intent); },
      playing: function () { return S.intent; },
      step: function (d) {
        if (S.intent) { S.intent = false; fire("state", false); }
        S.t = frameCenter(frameOf(S.t) + (d || 0));
        kick();
      },
      seekFrame: function (f) { S.t = frameCenter(f); kick(); },
      frame: function () { return frameOf(S.t); },
      time: function () { return S.t; },
      frames: function () { return S.frames; },
      fps: function () { return S.fps; },
      setRate: function (r) {
        S.rate = r || 1;
        S.videos.forEach(function (v) { v.playbackRate = S.rate; });
        kick();
      },
      rate: function () { return S.rate; },
      setVideos: setVideos,
      load: function () { S.near = true; load(); },
      setVisible: function (on) { S.visible = !!on; kick(); },
      scrubStart: function () { S.scrubbing = true; if (!S.loaded) load(); kick(); },
      scrubTo: function (ff) { S.t = (clamp(ff, 0, last()) + 0.5) / S.fps; kick(); },   // head position ff = frame index (see ui)
      scrubEnd: function () {
        if (!S.scrubbing) return;
        S.scrubbing = false;
        S.t = frameCenter(frameOf(S.t));
        kick();
      },
      on: function (evt, fn) { if (ls[evt]) ls[evt].push(fn); return api; },
      kick: kick,
      destroy: function () {
        S.destroyed = true;
        if (S.raf) cancelAnimationFrame(S.raf);
        S.videos.forEach(function (v) { bind(v, false); try { v.pause(); } catch (e) { /* ignore */ } });
        stops.forEach(function (s) { s(); });
      }
    };

    if (o.root) {
      stops.push(near(o.root, function () { S.near = true; load(); }, o.margin || "600px"));
      stops.push(view(o.root, function (on) { S.visible = on; kick(); }));
    }
    doc.addEventListener("visibilitychange", kick);
    setVideos(o.videos || []);
    return api;
  }

  /* ------------------------------------------------------------ transport */
  var ICON = {
    play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.2l9.5 5.8L4 13.8z"/></svg>',
    pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h3.2v11H3.5zM9.3 2.5h3.2v11H9.3z"/></svg>'
  };
  /* transport(box, clock, opts): play / pause and the slider; no frame read-out. opts = {keys, name};
   * opts.label / sourceFrames / sourceTotal are ignored. A .v4-readout in the box is emptied and hidden; css/v4.css
   * hides every .v4-transport .v4-readout for viewers without JS too. The slider's accessible value is the playback position in seconds ("3.4 of 9.2 seconds"), its name opts.name or "Playback position"
   * when the markup named it after frames. */
  function transport(box, clock, opts) {
    opts = opts || {};
    var playBtn = box.querySelector(".v4-play, .pwp-play");
    var scrub = box.querySelector(".v4-scrub, .pwp-scrub");
    var out = box.querySelector(".v4-readout, .pwp-readout");
    var speed = box.querySelector("[data-v4-speed], [data-pwp-speed]");
    var keys = opts.keys || box.closest("[data-v4-keys], [data-pwp-keys]") || box;
    if (out) {
      out.textContent = "";
      out.hidden = true;
      out.setAttribute("aria-hidden", "true");
    }
    if (scrub) {
      var nm = scrub.getAttribute("aria-label") || "";
      if (opts.name) scrub.setAttribute("aria-label", opts.name);
      else if (!nm || /frame/i.test(nm)) scrub.setAttribute("aria-label", "Playback position");
    }
    function secs(x) { return (Math.round(x * 10) / 10).toFixed(1); }
    function posText() {
      var n = clock.frames(), fps = clock.fps() || 10;
      if (!n) return "start";
      var d = n / fps;
      return secs(clamp(clock.state.t, 0, d)) + " of " + secs(d) + " seconds";
    }
    var shown = { intent: null, txt: "" };
    function ui(force) {
      var st = clock.state;
      if (playBtn && (force || shown.intent !== st.intent)) {
        shown.intent = st.intent;
        playBtn.innerHTML = st.intent ? ICON.pause : ICON.play;
        playBtn.setAttribute("aria-label", st.intent ? "Pause" : "Play");
      }
      if (scrub) {
        var top = Math.max(0, clock.frames() - 1);
        scrub.max = String(top);
        if (!st.scrubbing) scrub.value = String(clamp(st.t * clock.fps() - 0.5, 0, top));   // frame f is shown at its centre (f + 0.5) / fps: the head sits at f, so the first frame is at the very start of the bar
        var pos = clamp(parseFloat(scrub.value) || 0, 0, top);
        scrub.style.setProperty("--p", (top > 0 ? pos / top * 100 : 0).toFixed(2) + "%");
        var txt = posText();
        if (force || txt !== shown.txt) { shown.txt = txt; scrub.setAttribute("aria-valuetext", txt); }
      }
    }
    clock.on("tick", function () { ui(false); });
    clock.on("state", function () { ui(false); });
    if (playBtn) playBtn.addEventListener("click", function () { clock.toggle(); ui(false); });
    if (scrub) {
      scrub.step = "any";
      scrub.addEventListener("pointerdown", function () { clock.scrubStart(); });
      scrub.addEventListener("input", function () {
        if (!clock.state.scrubbing) clock.scrubStart();
        if (clock.playing()) clock.pause();
        clock.scrubTo(parseFloat(scrub.value) || 0);
      });
      var end = function () { clock.scrubEnd(); ui(true); };
      scrub.addEventListener("change", end);
      scrub.addEventListener("pointerup", end);
      scrub.addEventListener("pointercancel", end);
      scrub.addEventListener("keydown", function (e) {
        var d = 0, k = e.key;
        if (k === "ArrowRight" || k === "ArrowUp") d = 1;
        else if (k === "ArrowLeft" || k === "ArrowDown") d = -1;
        else if (k === "PageUp") d = 5;
        else if (k === "PageDown") d = -5;
        if (d) { e.preventDefault(); e.stopPropagation(); clock.step(d); return; }
        if (k === "Home" || k === "End") {
          e.preventDefault(); e.stopPropagation();
          clock.pause();
          clock.seekFrame(k === "Home" ? 0 : clock.frames() - 1);
        }
      });
    }
    if (speed) radios(speed, function (b) { clock.setRate(parseFloat(b.getAttribute("data-rate")) || 1); });
    if (keys && !keys.__v4Keys) {
      keys.__v4Keys = true;
      if (!keys.hasAttribute("tabindex") && !/^(BUTTON|A|INPUT)$/.test(keys.tagName)) keys.tabIndex = -1;
      keys.addEventListener("keydown", function (e) {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
        var t = e.target, tag = t && t.tagName;
        var role = t && t.getAttribute && t.getAttribute("role");
        if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || role === "radio" || role === "tab") return;
        if (e.key === "k" || e.key === "K" || (e.key === " " && tag !== "BUTTON" && tag !== "A")) {
          e.preventDefault(); clock.toggle(); ui(false);
        } else if (e.key === "ArrowRight" || e.key === ".") { e.preventDefault(); clock.step(1); }
        else if (e.key === "ArrowLeft" || e.key === ",") { e.preventDefault(); clock.step(-1); }
      });
    }
    ui(true);
    return { update: function () { ui(true); } };
  }

  /* ------------------------------------------------------------ pinned scroll runs */
  var pins = [];
  var pinRaf = 0;
  function pinTick() {
    pinRaf = 0;
    var vh = window.innerHeight || 800;
    pins.forEach(function (P) {
      if (!P.on) return;
      var r = P.el.getBoundingClientRect();
      var run = Math.max(1, r.height - vh);
      var p = reduced() ? 1 : clamp(-r.top / run, 0, 1);
      if (Math.abs(p - P.p) < 0.0005) return;
      P.p = p;
      P.el.style.setProperty("--v4-p", p.toFixed(4));
      try { P.fn(p); } catch (e) { console.error(e); }
    });
  }
  function pinKick() { if (!pinRaf) pinRaf = requestAnimationFrame(pinTick); }
  window.addEventListener("scroll", pinKick, { passive: true });
  window.addEventListener("resize", pinKick);
  function pin(target, fn) {
    var P = { el: target, fn: fn || function () {}, p: -1, on: false };
    pins.push(P);
    var stop = view(target, function (on) { P.on = on; if (on) pinKick(); }, { share: 0.01 });
    pinKick();
    return function () { stop(); pins = pins.filter(function (x) { return x !== P; }); };
  }

  /* ------------------------------------------------------------ word-by-word statements */
  function words(root) {
    if (!root || root.__v4Words) return;
    root.__v4Words = true;
    var i = 0;
    function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (n) {
        if (n.nodeType === 3) {
          var parts = n.nodeValue.split(/(\s+)/);
          if (parts.length === 1 && !parts[0].trim()) return;
          var frag = doc.createDocumentFragment();
          parts.forEach(function (w) {
            if (!w) return;
            if (!w.trim()) { frag.appendChild(doc.createTextNode(w)); return; }
            var s = el("span", "v4-w", frag, w);
            s.style.setProperty("--i", String(i++));
          });
          node.replaceChild(frag, n);
        } else if (n.nodeType === 1 && !n.classList.contains("v4-w") && n.tagName !== "BR" && !n.hasAttribute("data-v4-whole")) {
          walk(n);
        } else if (n.nodeType === 1 && n.hasAttribute("data-v4-whole")) {
          n.classList.add("v4-w");
          n.style.setProperty("--i", String(i++));
        }
      });
    }
    walk(root);
    if (reduced() || !HAS_IO) { root.classList.add("is-shown"); return; }
    // starts just before the headline enters (4 % of the window below its foot), so a jump or a fast scroll never
    // lands on an empty headline; css/v4.css times it (--v4-t-words, --v4-stagger-words)
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (en) { if (en.isIntersecting) { root.classList.add("is-shown"); io.disconnect(); } });
    }, { rootMargin: "0px 0px 4% 0px" });
    io.observe(root);
  }

  /* ------------------------------------------------------------ loading cue
   * loadCue(box, {delay}): a 2 px line along the foot of box (a screen's .v4-gate) while its media take longer than
   * delay (250 ms) to come; box gets .is-loading while the line shows (css/v4.css .v4-loadline).
   *   -> {set(on): arm (on) / clear (off) the cue; it shows only if still armed after the delay,
   *       watch(video): drive it from a video's own events (on: loadstart, waiting; off: playing, canplay, seeked,
   *                     error, emptied), returns a function that stops watching,
   *       follow(clock): drive it from a V4.Clock (on while the clock wants to play and a video holds it back)} */
  function loadCue(box, o) {
    o = o || {};
    var delay = o.delay == null ? 250 : o.delay;
    var line = null;
    for (var c = box.firstElementChild; c; c = c.nextElementSibling) if (c.classList.contains("v4-loadline")) line = c;
    if (!line) { line = el("i", "v4-loadline", box); line.setAttribute("aria-hidden", "true"); }
    var timer = 0, want = false;
    function set(on) {
      on = !!on;
      if (on === want) return;
      want = on;
      if (timer) { clearTimeout(timer); timer = 0; }
      if (on) timer = setTimeout(function () { timer = 0; if (want) box.classList.add("is-loading"); }, delay);
      else box.classList.remove("is-loading");
    }
    var ON = ["loadstart", "waiting"], OFF = ["playing", "canplay", "seeked", "error", "emptied", "abort"];
    function watch(v) {
      function a() { set(true); }
      function b() { set(false); }
      ON.forEach(function (n) { v.addEventListener(n, a); });
      OFF.forEach(function (n) { v.addEventListener(n, b); });
      return function () {
        ON.forEach(function (n) { v.removeEventListener(n, a); });
        OFF.forEach(function (n) { v.removeEventListener(n, b); });
        set(false);
      };
    }
    function follow(clock) {
      clock.on("tick", function (st) { set(!!st.waiting); });
      clock.on("state", function (on) { if (!on) set(false); });
    }
    return { set: set, watch: watch, follow: follow, el: line };
  }

  /* ------------------------------------------------------------ magnetic controls */
  function magnetic(target, strength) {
    if (!target || target.__v4Mag) return;
    target.__v4Mag = true;
    var k = strength || 0.22, raf = 0, tx = 0, ty = 0, x = 0, y = 0;
    function frame() {
      raf = 0;
      x = lerp(x, tx, 0.25); y = lerp(y, ty, 0.25);
      target.style.transform = Math.abs(x) + Math.abs(y) < 0.05 ? "" : "translate(" + x.toFixed(2) + "px," + y.toFixed(2) + "px)";
      if (Math.abs(x - tx) + Math.abs(y - ty) > 0.05) raf = requestAnimationFrame(frame);
    }
    function go() { if (!raf) raf = requestAnimationFrame(frame); }
    doc.addEventListener("pointermove", function (e) {
      if (reduced() || e.pointerType !== "mouse") return;
      var r = target.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      var dx = e.clientX - cx, dy = e.clientY - cy;
      var reach = Math.max(r.width, r.height) * 0.5 + 44;
      if (Math.abs(dx) < reach && Math.abs(dy) < reach) { tx = clamp(dx * k, -9, 9); ty = clamp(dy * k, -7, 7); }
      else { tx = 0; ty = 0; }
      go();
    }, { passive: true });
    doc.addEventListener("pointerleave", function () { tx = 0; ty = 0; go(); });
  }

  /* ------------------------------------------------------------ idle auto-motion that yields to the user
   * idle({delay: ms of calm before it resumes (3500), speed: units per second (3), ease: s to reach speed (1.2)})
   *   -> {bump(): the user acted, value(dt seconds): how far to move now (0 under reduced motion / while held)} */
  function idle(o) {
    o = o || {};
    var delay = o.delay == null ? 3500 : o.delay, speed = o.speed == null ? 3 : o.speed, ease = o.ease || 1.2;
    var last = -1e9, v = 0;
    return {
      bump: function () { last = performance.now(); v = 0; },
      value: function (dt) {
        if (reduced()) return 0;
        var calm = performance.now() - last > delay;
        v = calm ? Math.min(speed, v + speed * dt / ease) : 0;
        return v * dt;
      }
    };
  }

  /* ------------------------------------------------------------ resolution rule for canvases
   * fitCanvas(canvas, srcAcross): srcAcross = source pixels the view spans horizontally (e.g. an ERP of width W
   * shown with a horizontal field of view F: W * F / 360). The drawing buffer gets at most 1.3 x that density and
   * never less than one buffer pixel per CSS pixel: the browser downsamples, it does not invent detail.
   * Returns {w, h, k} (k = buffer pixels per CSS pixel). */
  function fitCanvas(canvas, srcAcross) {
    var r = canvas.getBoundingClientRect();
    var cw = Math.max(1, r.width), ch = Math.max(1, r.height);
    var dpr = window.devicePixelRatio || 1;
    var k = clamp((srcAcross || cw) * 1.3 / cw, 1, dpr);
    var w = Math.max(1, Math.round(cw * k)), h = Math.max(1, Math.round(ch * k));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    return { w: w, h: h, k: k };
  }

  /* ------------------------------------------------------------ GLSL finish for 360 viewers (GLSL ES 1.0)
   * Paste V4.glsl.finish after the precision line of a fragment shader and call
   *   v4Finish(uTex, uv, uTexel, gl_FragCoord.xy, q, uSeed)
   * uv: ERP texture coordinate; uTexel: 1 / texture size; q: -1..1 across the viewport (for the vignette);
   * uSeed: a float that changes per video frame (grain moves with the picture, not faster). */
  var GLSL_FINISH = [
    "vec3 v4Tex(sampler2D t, vec2 uv) { return texture2D(t, vec2(fract(uv.x), clamp(uv.y, 0.0, 1.0))).rgb; }",
    "vec3 v4Sharp(sampler2D t, vec2 uv, vec2 px, float amt) {",
    "  vec3 c = v4Tex(t, uv);",
    "  vec3 b = 0.25 * (v4Tex(t, uv + vec2(px.x, 0.0)) + v4Tex(t, uv - vec2(px.x, 0.0)) +",
    "                   v4Tex(t, uv + vec2(0.0, px.y)) + v4Tex(t, uv - vec2(0.0, px.y)));",
    "  return clamp(c + (c - b) * amt, 0.0, 1.0);",
    "}",
    "float v4Hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }",
    "vec3 v4Grain(vec3 c, vec2 frag, float seed, float amt) {",
    "  float n = v4Hash(frag + seed * 17.0) + v4Hash(frag * 1.37 + seed * 11.0) - 1.0;",
    "  float l = dot(c, vec3(0.299, 0.587, 0.114));",
    "  return clamp(c + n * amt * (0.4 + 2.4 * l * (1.0 - l)), 0.0, 1.0);",
    "}",
    "vec3 v4Vignette(vec3 c, vec2 q, float amt) {",
    "  float d = dot(q * vec2(0.85, 1.0), q * vec2(0.85, 1.0));",
    "  return c * (1.0 - amt * smoothstep(0.3, 1.6, d));",
    "}",
    "vec3 v4Finish(sampler2D t, vec2 uv, vec2 px, vec2 frag, vec2 q, float seed) {",
    "  vec3 c = v4Sharp(t, uv, px, 0.42);",
    "  c = v4Vignette(c, q, 0.24);",
    "  return v4Grain(c, frag, seed, 0.032);",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------ scene registry */
  var regs = {}, isReady = false;
  function ctxFor(root, id) {
    return {
      id: id, root: root, reduced: reduced,
      near: function (fn, margin) { return near(root, fn, margin); },
      view: function (fn, opts) { return view(root, fn, opts); },
      pin: function (fn, target) { return pin(target || root.querySelector(".v4-pin") || root, fn); }
    };
  }
  function runScene(id) {
    var root = doc.getElementById(id);
    if (!root || root.__v4Init || !regs[id]) return;
    root.__v4Init = true;
    try { regs[id](root, ctxFor(root, id)); } catch (e) { console.error("scene " + id + ": ", e); }
  }
  function scene(id, init) {
    regs[id] = init;
    if (isReady) runScene(id);
  }

  /* ------------------------------------------------------------ WebGL context budget (advisory, max 2) */
  var MAX_GL = 2;
  var claims = [];
  var gl = {
    claim: function (owner, opts) {
      claims = claims.filter(function (c) { return c.owner !== owner; });
      claims.push({ owner: owner, evict: opts && opts.evict });
      while (claims.length > MAX_GL) {
        var victim = null;
        for (var i = 0; i < claims.length - 1; i++) if (claims[i].evict) { victim = claims[i]; break; }
        if (!victim) break;
        claims = claims.filter(function (c) { return c !== victim; });
        try { victim.evict(); } catch (e) { console.error(e); }
      }
      return true;
    },
    drop: function (owner) { claims = claims.filter(function (c) { return c.owner !== owner; }); },
    count: function () { return claims.length; },
    owners: function () { return claims.map(function (c) { return c.owner; }); }
  };

  /* ------------------------------------------------------------ coverage band (SVG) */
  var NS = "http://www.w3.org/2000/svg";
  function sv(tag, attrs, parent) {
    var e = doc.createElementNS(NS, tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  var bandId = 0;
  /* rows: [{base: "void"|"sup"|"gen"|"given", segs: [[lon0, lon1, kind], ...]}] (lon in degrees, -180..180);
   * opts: {rowH: 14, gap: 8, seams: [lon...], images: {given: url, gen: url}, label}. Returns the <svg>. */
  function band(host, rows, opts) {
    opts = opts || {};
    var rh = opts.rowH || 14, gap = opts.gap || 8, n = rows.length;
    var H = n * rh + (n - 1) * gap;
    var svg = sv("svg", { viewBox: "-180 -2 360 " + (H + 4), "class": "v4-bandsvg", role: "img" }, null);
    svg.setAttribute("aria-label", opts.label || "360-degree coverage");
    var defs = sv("defs", {}, svg);
    var id = "v4b" + (++bandId);
    function paint(kind, x0, x1, y, key) {
      var w = Math.max(0, x1 - x0);
      if (!w) return;
      if ((kind === "gen" || kind === "given") && opts.images && opts.images[kind]) {
        var cid = id + "c" + key;
        var cp = sv("clipPath", { id: cid }, defs);
        sv("rect", { x: x0, y: y, width: w, height: rh }, cp);
        sv("image", { href: opts.images[kind], x: -180, y: y + rh / 2 - 90, width: 360, height: 180,
          preserveAspectRatio: "none", "clip-path": "url(#" + cid + ")" }, svg);
      } else {
        var fill = kind === "sup" ? "var(--v4-sup)" : kind === "gen" ? "var(--v4-ink)" : kind === "given" ? "rgba(255,90,54,0.22)" : "var(--v4-void)";
        sv("rect", { x: x0, y: y, width: w, height: rh, fill: fill }, svg);
      }
      if (kind === "given") {
        sv("rect", { x: x0, y: y, width: w, height: rh, fill: "none", stroke: "var(--v4-obs)", "stroke-width": 1.5,
          "stroke-dasharray": "5 3", "vector-effect": "non-scaling-stroke" }, svg);
      }
    }
    rows.forEach(function (r, i) {
      var y = i * (rh + gap);
      paint(r.base || "void", -180, 180, y, i + "b");
      (r.segs || []).forEach(function (s, j) {
        var a0 = s[0], a1 = s[1];
        if (a1 < a0) { paint(s[2], a0, 180, y, i + "_" + j + "a"); paint(s[2], -180, a1, y, i + "_" + j + "b"); }
        else paint(s[2], a0, a1, y, i + "_" + j);
      });
      sv("rect", { x: -180, y: y, width: 360, height: rh, fill: "none", stroke: "var(--v4-line-2)", "stroke-width": 1,
        "vector-effect": "non-scaling-stroke" }, svg);
      (opts.seams || []).forEach(function (lon) {
        sv("line", { x1: lon, x2: lon, y1: y - 1.5, y2: y + rh + 1.5, stroke: "var(--v4-seam)", "stroke-width": 1.6,
          "stroke-dasharray": "3 2", "vector-effect": "non-scaling-stroke" }, svg);
      });
    });
    svg.style.width = "100%";
    svg.style.height = "auto";
    svg.style.overflow = "visible";
    host.appendChild(svg);
    return svg;
  }

  /* ------------------------------------------------------------ reveal on scroll */
  function reveal() {
    var els = all(".v4-rise");
    if (reduced() || !HAS_IO) { els.forEach(function (e) { e.classList.add("is-shown"); }); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("is-shown"); io.unobserve(en.target); }
      });
    }, { rootMargin: "0px 0px -14% 0px", threshold: 0 });
    els.forEach(function (e) { io.observe(e); });
    bus.on("reduced", function (on) {
      if (on) all(".v4-rise, [data-v4-words]").forEach(function (e) { e.classList.add("is-shown"); });
    });
  }

  /* ------------------------------------------------------------ lazy images: <img data-v4-src> */
  function lazyImages() {
    all("img[data-v4-src], img[data-pwp-src]").forEach(function (img) {
      var attr = img.hasAttribute("data-v4-src") ? "data-v4-src" : "data-pwp-src";
      near(img, function () { img.src = img.getAttribute(attr); img.removeAttribute(attr); }, "800px");
    });
  }

  /* ------------------------------------------------------------ wide tables: know when the scroller reached its end */
  function tables() {
    all(".v4-tablewrap").forEach(function (w) {
      function edge() {
        if (!w.clientWidth) { w.classList.remove("is-end"); return; }
        w.classList.toggle("is-end", w.scrollLeft + w.clientWidth >= w.scrollWidth - 2);
      }
      w.addEventListener("scroll", edge, { passive: true });
      window.addEventListener("resize", edge);
      edge();
    });
  }

  /* ------------------------------------------------------------ the reel: the page as a film timeline
   * <nav class="v4-reel" id="v4-reel"><ol class="v4-reel__list"><li class="v4-reel__seg"><a class="v4-reel__a"
   * href="#scene"><span class="v4-reel__name">Name</span></a></li>...</ol></nav>
   * Segment widths follow the scenes' heights; the current one fills as it is read; the gaps are camera seams.
   * Click / Enter jumps to a scene; dragging along the reel scrubs through the page. */
  function reel() {
    var nav = doc.getElementById("v4-reel");
    if (!nav) return;
    var list = nav.querySelector(".v4-reel__list");
    var segs = all(".v4-reel__seg", nav);
    var links = segs.map(function (s) { return s.querySelector("a"); });
    var secs = links.map(function (a) { return doc.getElementById((a.getAttribute("href") || "").slice(1)); });
    var opening = doc.querySelector(".v4-open");
    var cur = -1;
    function layout() {
      var vh = window.innerHeight || 800;
      segs.forEach(function (s, i) {
        var h = secs[i] ? secs[i].offsetHeight : vh;
        s.style.flexGrow = String(Math.max(h, vh * 0.7).toFixed(0));
      });
    }
    function spot(i, f) {                       // page y that puts fraction f of scene i at the reading line
      var s = secs[i];
      if (!s) return 0;
      var top = s.getBoundingClientRect().top + window.scrollY;
      return top + f * s.offsetHeight - (window.innerHeight || 800) * 0.45;
    }
    function measure() {
      var vh = window.innerHeight || 800;
      var line = vh * 0.45;
      var i = -1, f = 0;
      for (var k = 0; k < secs.length; k++) {
        if (!secs[k]) continue;
        var r = secs[k].getBoundingClientRect();
        if (r.top <= line) { i = k; f = clamp((line - r.top) / Math.max(1, r.height), 0, 1); }
      }
      segs.forEach(function (s, k) {
        s.classList.toggle("is-past", k < i);
        s.classList.toggle("is-now", k === i);
        links[k].style.setProperty("--f", k === i ? (f * 100).toFixed(1) + "%" : "");
        if (k === i) links[k].setAttribute("aria-current", "step"); else links[k].removeAttribute("aria-current");
      });
      var inOpen = opening && opening.getBoundingClientRect().bottom > vh * 0.62;
      nav.classList.toggle("is-away", !!inOpen && !nav.contains(doc.activeElement));
      if (i !== cur) {                         // names show on hover / focus only: a flag on every scene change
        cur = i;                               // would sit on the content for a moment
        bus.emit("scene", { id: i >= 0 && secs[i] ? secs[i].id : null });
      }
    }
    var raf = 0;
    function kick() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; measure(); }); }
    window.addEventListener("scroll", kick, { passive: true });
    window.addEventListener("resize", function () { layout(); kick(); });
    nav.addEventListener("focusin", kick);
    nav.addEventListener("focusout", function () { setTimeout(kick, 0); });
    if ("ResizeObserver" in window) {
      var ro = new ResizeObserver(function () { layout(); kick(); });
      secs.forEach(function (s) { if (s) ro.observe(s); });
    }
    links.forEach(function (a, i) {
      a.addEventListener("click", function (e) {
        if (nav.__v4Dragged) { e.preventDefault(); nav.__v4Dragged = false; return; }
        if (!secs[i]) return;
        e.preventDefault();
        secs[i].scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
        if (history.replaceState) history.replaceState(null, "", "#" + secs[i].id);
      });
    });
    // scrub: drag along the reel
    var drag = null;
    function at(x) {
      var rs = segs.map(function (s) { return s.getBoundingClientRect(); });
      for (var k = 0; k < rs.length; k++) {
        if (x <= rs[k].right + 2.5 || k === rs.length - 1) return { i: k, f: clamp((x - rs[k].left) / Math.max(1, rs[k].width), 0, 1) };
      }
      return { i: 0, f: 0 };
    }
    list.addEventListener("pointerdown", function (e) {
      if (e.button) return;
      drag = { x: e.clientX, id: e.pointerId, moved: false };
    });
    list.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.abs(e.clientX - drag.x) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        nav.classList.add("is-scrubbing");
        try { list.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
      }
      var a = at(e.clientX);
      window.scrollTo(0, Math.max(0, spot(a.i, a.f)));
    });
    function end(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      if (drag.moved) { nav.__v4Dragged = true; setTimeout(function () { nav.__v4Dragged = false; }, 60); }
      nav.classList.remove("is-scrubbing");
      drag = null;
    }
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", end);
    layout();
    measure();
  }

  /* ------------------------------------------------------------ fit a one-line display title to its column
   * fitLine(el, {min, max, below}): font-size so the line fills el's width (min / max in px; below: viewport
   * width under which the CSS size is kept). html gets .v4-fit while it applies. */
  function fitLine(target, o) {
    o = o || {};
    var raf = 0;
    function fit() {
      raf = 0;
      var narrow = window.innerWidth < (o.below || 720);
      html.classList.toggle("v4-fit", !narrow);
      target.style.fontSize = "";
      if (narrow) return;
      var avail = target.clientWidth;
      var l = Infinity, r = -Infinity;             // the line's own boxes (hidden text and notes excluded)
      Array.prototype.forEach.call(target.children, function (c) {
        if (c.classList.contains("v4-sr") || getComputedStyle(c).position === "absolute") return;
        var b = c.getBoundingClientRect();
        if (b.width) { l = Math.min(l, b.left); r = Math.max(r, b.right); }
      });
      var used = r - l;
      if (!avail || !(used > 0)) return;
      var cur = parseFloat(getComputedStyle(target).fontSize) || 100;
      var px = clamp(cur * avail / used * 0.997, o.min || 40, o.max || 200);
      target.style.fontSize = px.toFixed(2) + "px";
    }
    function go() { if (!raf) raf = requestAnimationFrame(fit); }
    window.addEventListener("resize", go);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(go);
    fit();
    return go;
  }

  /* ------------------------------------------------------------ one wording for every look-around readout */
  function deg(x) {
    var r = Math.round(x);
    return (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r) + "°";
  }
  function lookText(yaw, pitch, fov) {
    var y = ((yaw + 180) % 360 + 360) % 360 - 180;
    return "yaw " + deg(y) + " · pitch " + deg(pitch) + " · " + Math.round(fov) + "° view";
  }

  /* ------------------------------------------------------------ boot */
  var V4 = {
    reduced: reduced, touch: touch, bus: bus, el: el, clamp: clamp, lerp: lerp, near: near, view: view,
    radios: radios, Clock: Clock, transport: transport, scene: scene, section: scene, pin: pin, words: words,
    magnetic: magnetic, idle: idle, fitCanvas: fitCanvas, fitLine: fitLine, glsl: { finish: GLSL_FINISH }, gl: gl,
    band: band, icons: ICON, deg: deg, lookText: lookText, safePlay: safePlay, loadCue: loadCue
  };
  window.V4 = V4;
  if (!window.PwP) window.PwP = V4;
  onReady(function () {
    isReady = true;
    all("[data-v4-words]").forEach(words);
    all("[data-v4-magnetic]").forEach(function (b) { magnetic(b); });
    reveal();
    lazyImages();
    tables();
    reel();
    Object.keys(regs).forEach(runScene);
  });
})();
