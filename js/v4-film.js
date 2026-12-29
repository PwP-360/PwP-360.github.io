/* v4-film.js - the opening: the teaser film on the big screen.
 * Reads window.PWP_TEASER (data/teaser.js, written by the film's builder) when present; every field is optional:
 *   {src | video: "videos/teaser/pwp_teaser.mp4", src_720 | video_720 | small: phone source (<= 720 px screens),
 *    poster: image, poster_720: phone poster, w | width, h | height, fps, duration (s),
 *    chapters | marks: [{t | time | start (s) or frame, label | title | name}]}
 * Without it: videos/teaser/pwp_teaser.mp4, the poster in the markup, no chapter marks.
 * Autoplays muted and loops while the screen is on view (not under reduced motion, not after the viewer paused);
 * pauses off-screen and on hidden tabs.
 * The transport sits under the picture (never over the film's captions); the play plate sits in a corner.
 */
(function () {
  "use strict";
  var V4 = window.V4;
  if (!V4) return;

  function num(x) { return typeof x === "number" && isFinite(x) ? x : null; }
  function first() { for (var i = 0; i < arguments.length; i++) if (arguments[i]) return arguments[i]; return null; }
  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60);
  }

  V4.scene("top", function (root) {
    var T = window.PWP_TEASER || {};
    var fig = root.querySelector(".v4-film");
    var gate = fig.querySelector(".v4-gate");
    var v = fig.querySelector(".v4-film__video");
    var big = fig.querySelector(".v4-film__big");
    var play = fig.querySelector(".v4-film__ui .v4-play");
    var rail = fig.querySelector(".v4-chapters");
    var done = fig.querySelector(".v4-chapters__done");
    var time = fig.querySelector(".v4-film__time");
    var slate = fig.querySelector(".v4-film__slate");
    if (slate && T.slate) slate.textContent = String(T.slate);   // the film's own description of what it is made of
    var title = root.querySelector(".v4-title");
    if (title) V4.fitLine(title, { min: 56, max: 168, below: 720 });

    // sources
    var small = window.matchMedia && window.matchMedia("(max-width: 720px)").matches;
    var src = first(small && first(T.src_720, T.video_720, T.small), T.src, T.video, v.getAttribute("data-src"));
    var poster = first(small && T.poster_720, T.poster, v.getAttribute("poster"));
    if (poster) v.setAttribute("poster", poster);
    v.setAttribute("data-src", src);
    // the phone source is its own cut (portrait 4:5, every shot re-laid out for a narrow screen): its own aspect
    var smallSrc = small && !!first(T.src_720, T.video_720, T.small);
    var w = (smallSrc && num(T.w_720)) || num(T.w) || num(T.width), h = (smallSrc && num(T.h_720)) || num(T.h) || num(T.height);
    if (w && h) {
      fig.style.setProperty("--v4-film-ar", w + " / " + h);
      fig.style.setProperty("--v4-film-arn", (w / h).toFixed(4));
      v.setAttribute("width", String(w));
      v.setAttribute("height", String(h));
    }
    var fps = num(T.fps) || 30;

    // chapters
    var chapters = (T.chapters || T.marks || []).map(function (c) {
      var t = num(c.t); if (t == null) t = num(c.time); if (t == null) t = num(c.start); if (t == null) t = num(c.at);
      if (t == null && num(c.frame) != null) t = c.frame / fps;
      return { t: t, label: String(first(c.label, c.title, c.name) || "") };
    }).filter(function (c) { return c.t != null && c.label; }).sort(function (a, b) { return a.t - b.t; });
    var marks = [];

    var S = { visible: false, userPaused: false, auto: !V4.reduced(), missing: false, loaded: false, seeking: false };

    function dur() { return num(v.duration) || num(T.duration) || 0; }
    function load() {
      if (S.loaded) return;
      S.loaded = true;
      v.preload = "auto";
      v.src = v.getAttribute("data-src");
    }
    function want() { return S.visible && !S.userPaused && S.auto && !document.hidden && !S.missing; }
    function sync() {
      if (want()) {
        load();
        var p = V4.safePlay(v);
        if (p && p.catch) p.catch(function () { S.auto = false; ui(); });
      } else if (!v.paused) v.pause();
      ui();
    }
    function ui() {
      var playing = !v.paused && !v.ended;
      fig.classList.toggle("is-paused", !playing);
      if (play) {
        play.innerHTML = playing ? V4.icons.pause : V4.icons.play;
        play.setAttribute("aria-label", playing ? "Pause the film" : "Play the film");
      }
      big.hidden = playing || S.missing || (S.auto && !S.userPaused && S.visible);
      var d = dur(), t = v.currentTime || 0;
      if (done) fig.style.setProperty("--v4-film-p", (d ? t / d * 100 : 0).toFixed(2) + "%");
      if (time) time.textContent = fmt(t) + " / " + (d ? fmt(d) : "–:––");
      if (rail) {
        rail.setAttribute("aria-valuemax", String(Math.round(d)));
        rail.setAttribute("aria-valuenow", String(Math.round(t)));
        rail.setAttribute("aria-valuetext", fmt(t) + " of " + (d ? fmt(d) : "unknown") + (cur() ? ", " + cur().label : ""));
      }
      var c = cur();
      marks.forEach(function (m) { m.el.classList.toggle("is-now", c === m.c); });
      markStop(c);
    }
    // the chapter marks are one tab stop: the current chapter's mark (the first before the film has started); kept
    // while the focus moves along the marks
    function markStop(c) {
      if (!marks.length || marks.some(function (m) { return m.el === document.activeElement; })) return;
      var stop = c || chapters[0];
      marks.forEach(function (m) { m.el.tabIndex = m.c === stop ? 0 : -1; });
    }
    function cur() {
      var t = v.currentTime || 0, c = null;
      for (var i = 0; i < chapters.length; i++) if (chapters[i].t <= t + 0.05) c = chapters[i];
      return c;
    }
    function layoutMarks() {
      var d = dur();
      marks.forEach(function (m) {
        m.el.hidden = !d;
        if (d) m.el.style.left = (m.c.t / d * 100).toFixed(3) + "%";
      });
    }
    function toggle() {
      if (S.missing) return;
      load();
      if (v.paused || v.ended) {
        S.userPaused = false; S.auto = true;
        V4.safePlay(v);
      } else {
        S.userPaused = true;
        v.pause();
      }
      ui();
    }
    function seek(t) {
      var d = dur();
      if (!d) return;
      load();
      v.currentTime = V4.clamp(t, 0, d - 0.02);
      ui();
    }

    if (rail) {
      chapters.forEach(function (c) {
        var b = V4.el("button", "v4-chapters__mark", rail);
        b.type = "button";
        b.hidden = true;
        V4.el("span", null, b, c.label);
        b.setAttribute("aria-label", "Chapter: " + c.label);
        b.tabIndex = -1;
        b.addEventListener("click", function (e) { e.stopPropagation(); seek(c.t); });
        b.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
        // inside the marks the arrows, Home and End move the focus from mark to mark (the label shows); Enter or
        // Space jumps to that chapter. The keys stay here: the rail's own keys (seek by 2 s) are for the rail.
        b.addEventListener("keydown", function (e) {
          var k = e.key, n = marks.length, i = -1, j = -1;
          for (var x = 0; x < n; x++) if (marks[x].el === b) i = x;
          if (k === "ArrowRight" || k === "ArrowDown") j = Math.min(n - 1, i + 1);
          else if (k === "ArrowLeft" || k === "ArrowUp") j = Math.max(0, i - 1);
          else if (k === "Home") j = 0;
          else if (k === "End") j = n - 1;
          if (j < 0) return;                                // (Page Up / Down go on to the rail: next / previous chapter)
          e.preventDefault(); e.stopPropagation();
          marks.forEach(function (m, y) { m.el.tabIndex = y === j ? 0 : -1; });
          marks[j].el.focus();
        });
        marks.push({ el: b, c: c });
      });
      if (marks.length) marks[0].el.tabIndex = 0;
      rail.addEventListener("focusout", function (e) {   // leaving the marks: the tab stop goes back to the current chapter
        if (marks.some(function (m) { return m.el === e.relatedTarget; })) return;
        markStop(cur());
      });
      var dragging = false;
      var at = function (e) { var r = rail.getBoundingClientRect(); return V4.clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1) * dur(); };
      rail.addEventListener("pointerdown", function (e) {
        if (e.button) return;
        dragging = true;
        try { rail.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
        seek(at(e));
      });
      rail.addEventListener("pointermove", function (e) { if (dragging) seek(at(e)); });
      var stop = function () { dragging = false; };
      rail.addEventListener("pointerup", stop);
      rail.addEventListener("pointercancel", stop);
      rail.addEventListener("keydown", function (e) {
        var k = e.key, t = v.currentTime || 0;
        if (k === "ArrowRight" || k === "ArrowUp") seek(t + 2);
        else if (k === "ArrowLeft" || k === "ArrowDown") seek(t - 2);
        else if (k === "PageUp" || k === "PageDown") {
          var i = chapters.indexOf(cur());
          var nxt = chapters[V4.clamp(i + (k === "PageUp" ? 1 : -1), 0, chapters.length - 1)];
          if (nxt) seek(nxt.t);
        } else if (k === "Home") seek(0);
        else if (k === "End") seek(dur());
        else return;
        e.preventDefault();
      });
    }

    if (play) play.addEventListener("click", toggle);
    big.addEventListener("click", toggle);
    gate.addEventListener("click", function (e) {
      if (e.target === v || e.target === gate) toggle();
    });
    fig.addEventListener("keydown", function (e) {
      var tag = e.target && e.target.tagName;
      if (e.altKey || e.ctrlKey || e.metaKey || tag === "INPUT" || tag === "BUTTON") return;
      if (e.key === " " || e.key === "k" || e.key === "K") { e.preventDefault(); toggle(); }
    });


    ["play", "pause", "timeupdate", "seeked", "ended"].forEach(function (evt) { v.addEventListener(evt, ui); });
    v.addEventListener("loadedmetadata", function () { layoutMarks(); ui(); });
    v.addEventListener("play", function () { V4.bus.emit("film", { playing: true }); });
    v.addEventListener("pause", function () { V4.bus.emit("film", { playing: false }); });
    v.addEventListener("error", function () {
      // the film is not there (yet): keep the poster, hide the transport
      S.missing = true;
      fig.classList.add("is-missing");
      ui();
    });
    document.addEventListener("visibilitychange", sync);
    V4.bus.on("reduced", function (on) { if (on) { S.auto = false; } sync(); });
    // near the screen: fetch the film (under reduced motion only its metadata, for the chapter marks)
    V4.near(fig, function () {
      if (V4.reduced()) { if (!S.loaded) { v.preload = "metadata"; v.src = v.getAttribute("data-src"); S.loaded = true; } }
      else load();
    }, "200px");
    V4.view(fig, function (on) { S.visible = on; sync(); }, { share: 0.35 });
    ui();
  });
})();
