/* scene-input.js - a scene of the PwP page (v4): "Camera control".
 *
 * camctl   Opens on the scene with the right turn, the right turn selected (also after every scene change).
 *          On wide screens a pinned run: scrolling through it moves along the camera path (first the given input,
 *          then the drive, every frame of the clip); elsewhere the input shows for a beat, then the drive plays while
 *          on screen (not under reduced motion). Every video of the current scene (each path's output and, where one
 *          exists, the rendered point-cloud control) runs on one V4.Clock. A divider splits the screen into control
 *          input | PwP output for the paths that have a control render; the schematic top view shows the paths
 *          forking from one start.
 *          Data: window.PWP_CAMCTL (data/camctl.js), window.PWP_CAMCTL_STAGE (data/camctl-stage.js).
 * No frame numbers anywhere (shown or read aloud): the transports carry play and a position slider only.
 * No WebGL. Needs js/v4.js. Plain script.
 */
(function () {
  "use strict";
  var V4 = window.V4;
  if (!V4) return;

  var NS = "http://www.w3.org/2000/svg";
  var DEG = Math.PI / 180;
  var clamp = V4.clamp;

  // media paths in the data files are relative to the site root; this script's own src says where that root is
  // relative to the page ("" on index.html, "../" one folder down), so the DOM keeps relative URLs
  var ME = document.currentScript;
  var SRC = ME ? ME.getAttribute("src") || "" : "";
  var TAIL = /js\/scene-input\.js(?:[?#].*)?$/;
  var BASE = TAIL.test(SRC) ? SRC.replace(TAIL, "") : "";
  function url(p) { return !p || /^([a-z][a-z0-9+.-]*:|\/)/i.test(p) ? p : BASE + p; }

  function sv(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function f2(x) { return (Math.round(x * 100) / 100).toString(); }
  function pt(r, a) { return [r * Math.sin(a * DEG), -r * Math.cos(a * DEG)]; }
  function all(sel, root) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }
  function mkVideo(cls, src, poster, w, h, label) {
    var v = document.createElement("video");
    v.className = cls;
    v.setAttribute("data-src", url(src));
    if (poster) v.setAttribute("data-poster", url(poster));
    v.width = w || 1024;
    v.height = h || 512;
    v.muted = true;
    v.setAttribute("muted", "");
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("disablepictureinpicture", "");
    v.preload = "none";
    v.setAttribute("preload", "none");
    if (label) v.setAttribute("aria-label", label); else v.setAttribute("aria-hidden", "true");
    return v;
  }
  function dropVideo(v) {
    if (!v) return;
    try { v.pause(); } catch (e) { /* ignore */ }
    v.removeAttribute("src");
    try { v.load(); } catch (e) { /* ignore */ }
    if (v.parentNode) v.parentNode.removeChild(v);
  }
  // posters load only once the scene comes near
  function posterGate(root) {
    var on = false;
    function apply(v) {
      var p = v.getAttribute("data-poster");
      if (p) { v.poster = p; v.removeAttribute("data-poster"); }
    }
    V4.near(root, function () { on = true; all("video[data-poster]", root).forEach(apply); }, "1200px");
    return function (v) { if (on) apply(v); };
  }
  // a newly chosen clip that is not showing after 250 ms: a 2 px line along the picture's bottom edge
  // (.v4-input-wait, css/scene-input.css) until its video plays (or shows its frame while the clock is paused).
  // waitCue(box, clock) -> arm(getVideo), called after each choice the viewer makes.
  function waitCue(box, clock) {
    var bar = document.createElement("i");
    bar.className = "v4-input-wait";
    bar.setAttribute("aria-hidden", "true");
    box.appendChild(bar);
    var t = 0, iv = 0, t0 = 0, get = null;
    function ready() {
      var v = get && get();
      if (!v || v.error) return true;
      if (v.seeking || v.readyState < 2) return false;
      return !clock.playing() || (v.readyState >= 3 && !clock.state.waiting);
    }
    function stop() { clearTimeout(t); clearInterval(iv); t = iv = 0; box.classList.remove("is-waiting"); }
    return function arm(getVideo) {
      stop();
      get = getVideo;
      t0 = Date.now();
      t = setTimeout(function () {
        t = 0;
        if (ready()) return;
        box.classList.add("is-waiting");
        iv = setInterval(function () { if (ready() || Date.now() - t0 > 20000) stop(); }, 80);
      }, 250);
    };
  }

  /* ================================================================== Camera control */
  V4.scene("camctl", function (root, ctx) {
    var M = window.PWP_CAMCTL, G = window.PWP_CAMCTL_STAGE;
    if (!M || !G || !M.scenes || !G.scenes) return;
    var scenes = M.scenes.filter(function (s) { return G.scenes[s.id]; });
    if (!scenes.length) return;
    var FPS = M.fps || 10, W = M.w || 1024, H = M.h || 512;
    // each scene has its own length (sc.frames; a scene whose clips leave out their first source frames is shorter);
    // the clock caps it at the files' own length once their metadata is in, so the scroll run, the slider and the
    // car on the top view always end on the clip's last frame
    function framesOf(sc) { return (sc && sc.frames) || M.frames || 0; }
    function nFrames() { return clock.frames() || framesOf(S.sc) || 1; }
    var P_GIVEN = 0.08, P_F0 = 0.14, P_END = 0.95;   // scroll run: the given input, then frames 0..n-1 of the clip
    var ORDER = { left_turn: 0, straight: 1, recorded: 2 };   // left to right, as the paths fork on the top view
    // the default (on load, after every scene change, in the idle drive): the right turn, the most striking path
    function isDefault(tr) { return tr.id === "recorded" && /right/i.test(tr.label || ""); }
    var KEYS = { s: "straight", l: "left_turn", r: "recorded" };
    var WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    var PLACE = { scene_01: "at an intersection", scene_02: "on a city street", scene_03: "on a downtown street" };
    var PIN_MIN_W = 1100, PIN_MIN_H = 700;          // the scroll-driven run needs room for the whole stage

    var q = function (s) { return root.querySelector(s); };
    var run = q(".v4-camctl-run"), screen = q(".v4-camctl-screen"), gate = q(".v4-camctl-gate");
    var outsBox = q(".v4-camctl-outs"), ctlBox = q(".v4-camctl-ctlbox");
    var givenImg = q(".v4-camctl-given"), marks = q(".v4-camctl-marks");
    var tagOut = q(".v4-camctl-tag--out"), tagCtl = q(".v4-camctl-tag--ctl"), tagGiven = q(".v4-camctl-tag--given");
    var outName = q(".v4-camctl-tag__name"), givenText = q(".v4-camctl-tag__t .v4-camctl-tag__q"), cut = q(".v4-camctl-cut"), knob = q(".v4-camctl-knob");
    var mapSvg = q(".v4-camctl-map"), pathsBox = q(".v4-camctl-paths"), sceneGroup = q(".v4-camctl-scenes");
    var t0Btn = q(".v4-camctl-t0"), scrub = screen.querySelector(".v4-scrub"), what = q(".v4-camctl-what"), note = q(".v4-camctl-note");
    var stage = q(".v4-camctl-stage"), sayEl = q(".v4-camctl-say");
    // the sentence holds for a scene with several paths; a scene with one recorded path says so instead
    var SAY_MULTI = sayEl ? sayEl.textContent : "", SAY_ONE = "This scene has one path, the recorded drive.";

    var S = { si: 0, sc: null, sg: null, traj: null, vids: {}, ctls: {}, given: true, hasCtl: false, cut: 50, pinned: false, lastS: -1, map: {}, p: -1 };
    root.__camctl = S;
    var poster = posterGate(root);
    var clock = V4.Clock({ root: screen, fps: FPS, frames: framesOf(scenes[0]), autoplay: false, loop: true });
    S.clock = clock;
    var tp = V4.transport(screen, clock);     // play + position slider; js/v4.js shows no frame read-out

    /* ---------------------------------------------------------------- the given input (the cameras at the start) */
    function setGiven(on) {
      on = !!on;
      if (S.given === on) return;
      S.given = on;
      screen.classList.toggle("is-given", on);
      screen.classList.toggle("is-t0", on);             // the outlines belong to the given input only
      t0Btn.setAttribute("aria-pressed", on ? "true" : "false");
      if (on) {
        if (clock.playing()) clock.pause();
        clock.seekFrame(0);
      }
      tp.update();
      moveMarkers(true);
    }

    /* ---------------------------------------------------------------- outlines of the given slices + seams */
    function drawMarks(sg) {
      while (marks.firstChild) marks.removeChild(marks.firstChild);
      var y0 = H, y1 = 0;
      sg.slices.forEach(function (s) {
        sv("path", { d: s.d, "class": "v4-camctl-slice" }, marks);
        y0 = Math.min(y0, s.y0); y1 = Math.max(y1, s.y1);
      });
      var a = Math.max(0, y0 - 30), b = Math.min(H, y1 + 30);
      sg.seams.forEach(function (s) {
        var xs = s.x < 2 || s.x > W - 2 ? [1, W - 1] : [s.x];
        xs.forEach(function (x) { sv("line", { x1: x, x2: x, y1: a, y2: b, "class": "v4-camctl-seam" }, marks); });
      });
    }

    /* ---------------------------------------------------------------- schematic top view */
    // schematic only: a straight line, or a straight lead-in, a circular turn and a straight tail
    var CX = 150, CY = 192;
    function pathD(turn) {
      if (!turn) return "M" + CX + " " + CY + " L" + CX + " 34";
      var a = Math.abs(turn) * DEG, sg = turn > 0 ? 1 : -1;
      var L1 = 30, R = 90, L2 = 42;
      var xa = CX, ya = CY - L1, cx = xa + sg * R;
      var xe = cx - sg * R * Math.cos(a), ye = ya - R * Math.sin(a);
      var xt = xe + sg * Math.sin(a) * L2, yt = ye - Math.cos(a) * L2;
      return "M" + CX + " " + CY + " L" + xa + " " + ya + " A" + R + " " + R + " 0 0 " + (sg > 0 ? 1 : 0) + " " +
        f2(xe) + " " + f2(ye) + " L" + f2(xt) + " " + f2(yt);
    }
    function turnOf(tr) {
      if (tr.kind === "recorded" && tr.motion) {
        var y = tr.motion.yaw_deg;               // left positive
        return Math.abs(y) < 10 ? 0 : (y < 0 ? 60 : -60);
      }
      return tr.id === "left_turn" ? -60 : tr.id === "straight" ? 0 : null;
    }
    function drawMap(sc, sg) {
      while (mapSvg.firstChild) mapSvg.removeChild(mapSvg.firstChild);
      S.map = {};
      var g = sv("g", { "class": "v4-camctl-grid" }, mapSvg);
      // the dot field fills the drawing's width, so its outer columns are the drawing's left and right edges
      for (var x = 0; x <= 300; x += 30) for (var y = 22; y <= 212; y += 30) sv("circle", { cx: x, cy: y, r: 0.9 }, g);
      var multi = sc.trajectories.length > 1;
      sc.trajectories.forEach(function (tr) {
        var turn = turnOf(tr);
        if (turn === null) return;
        var grp = sv("g", { "class": "v4-camctl-route", "data-traj": tr.id }, mapSvg);
        var d = pathD(turn);
        sv("path", { d: d, "class": "v4-camctl-track" }, grp);
        var trail = sv("path", { d: d, "class": "v4-camctl-trail" }, grp);
        var hit = sv("path", { d: d, "class": "v4-camctl-hit" }, grp);
        hit.addEventListener("click", function () { pick(tr.id, true); });
        var len = trail.getTotalLength();
        var end = trail.getPointAtLength(len);
        var lab = sv("text", { "class": "v4-camctl-name", x: f2(end.x), y: f2(end.y - 10), "text-anchor": "middle" }, grp);
        lab.textContent = tr.label.toLowerCase();
        var car = sv("g", { "class": "v4-camctl-carg" }, grp);
        sv("rect", { x: -5, y: -8.5, width: 10, height: 17, rx: 2.6, "class": "v4-camctl-car" }, car);
        S.map[tr.id] = { grp: grp, trail: trail, len: len, car: car };
      });
      // the start: the camera ring of the given input (red-orange: longitudes a camera saw; magenta: seams)
      var ring = sv("g", { "class": "v4-camctl-ring", transform: "translate(" + CX + " " + (CY + 8) + ")" }, mapSvg);
      var r = 17;
      sv("circle", { r: r + 7, "class": "v4-camctl-ringbase" }, ring);
      sg.cams.forEach(function (c) {
        var p0 = pt(r, c[0]), p1 = pt(r, c[1]);
        var large = ((c[1] - c[0]) % 360 + 360) % 360 > 180 ? 1 : 0;
        sv("path", { d: "M" + f2(p0[0]) + " " + f2(p0[1]) + " A" + r + " " + r + " 0 " + large + " 1 " + f2(p1[0]) + " " + f2(p1[1]),
          "class": "v4-camctl-ringcam" }, ring);
      });
      sg.seams.forEach(function (s) {
        var p0 = pt(r - 4, s.lon), p1 = pt(r + 4, s.lon);
        sv("line", { x1: f2(p0[0]), y1: f2(p0[1]), x2: f2(p1[0]), y2: f2(p1[1]), "class": "v4-camctl-ringseam" }, ring);
      });
      sv("rect", { x: -3.5, y: -6, width: 7, height: 12, rx: 2, "class": "v4-camctl-start" }, ring);
      var t0 = sv("text", { "class": "v4-camctl-t0label", x: 31, y: 4 }, ring);
      t0.textContent = multi ? "same start" : "start";
      S.lastS = -1;
      markSel();
      moveMarkers(true);
    }
    function markSel() {
      Object.keys(S.map).forEach(function (id) { S.map[id].grp.classList.toggle("is-sel", id === S.traj); });
      var sel = S.map[S.traj];
      if (sel) mapSvg.appendChild(sel.grp);          // the chosen route on top
      var ring = mapSvg.querySelector(".v4-camctl-ring");
      if (ring) mapSvg.appendChild(ring);
    }
    function progressS() {
      if (S.given) return 0;
      var t = clock.playing() ? clock.time() : (clock.frame() + 0.5) / FPS;
      return clamp((t - 0.5 / FPS) * FPS / Math.max(1, nFrames() - 1), 0, 1);
    }
    function moveMarkers(force) {
      var s = progressS();
      if (!force && Math.abs(s - S.lastS) < 1e-4) return;
      S.lastS = s;
      Object.keys(S.map).forEach(function (id) {
        var m = S.map[id], l = m.len * s;
        var p = m.trail.getPointAtLength(l);
        var p2 = m.trail.getPointAtLength(Math.min(m.len, l + 1));
        var p1 = m.trail.getPointAtLength(Math.max(0, l - 1));
        var ang = Math.atan2(p2.x - p1.x, -(p2.y - p1.y)) / DEG;
        m.car.setAttribute("transform", "translate(" + f2(p.x) + " " + f2(p.y) + ") rotate(" + f2(ang) + ")");
        m.trail.style.strokeDasharray = f2(l) + " " + f2(m.len + 2);
        m.car.style.visibility = s > 0.004 ? "visible" : "hidden";
      });
    }

    /* ---------------------------------------------------------------- path buttons */
    function glyph(turn) {
      var s = sv("svg", { viewBox: "0 0 24 24", "class": "v4-camctl-glyph", "aria-hidden": "true", focusable: "false" }, null);
      var d = !turn ? "M12 21 L12 5 M7.5 9.5 L12 5 L16.5 9.5" :
        turn < 0 ? "M15 21 L15 14 Q15 8 9 8 L5 8 M8.5 4.5 L5 8 L8.5 11.5" : "M9 21 L9 14 Q9 8 15 8 L19 8 M15.5 4.5 L19 8 L15.5 11.5";
      sv("path", { d: d }, s);
      return s;
    }
    function buildPaths(sc) {
      pathsBox.textContent = "";
      var list = sc.trajectories.slice().sort(function (a, b) { return (ORDER[a.id] || 0) - (ORDER[b.id] || 0); });
      list.forEach(function (tr) {
        var b = V4.el("button", "v4-camctl-path", pathsBox);
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", tr.id === S.traj ? "true" : "false");
        b.tabIndex = tr.id === S.traj ? 0 : -1;
        b.setAttribute("data-traj", tr.id);
        var key = tr.id === "straight" ? "S" : tr.id === "left_turn" ? "L" : tr.id === "recorded" ? "R" : "";
        if (key && sc.trajectories.length > 1) b.setAttribute("aria-keyshortcuts", key);
        b.appendChild(glyph(turnOf(tr) || 0));
        var tx = V4.el("span", "v4-camctl-path__t", b);
        V4.el("b", null, tx, tr.label);
      });
      pathsBox.classList.toggle("is-single", list.length < 2);
    }

    /* ---------------------------------------------------------------- the divider (control | output) */
    function setCut(pct) {
      S.cut = clamp(pct, 0, 100);
      gate.style.setProperty("--v4-camctl-cut", S.cut.toFixed(2) + "%");
      var n = Math.round(S.cut);
      knob.setAttribute("aria-valuenow", String(n));
      knob.setAttribute("aria-valuetext", "control input on the left " + n + " percent, PwP output on the right");
      var w = gate.clientWidth || 1;
      fitTag(tagCtl, S.cut / 100 * w);
      fitTag(tagOut, (1 - S.cut / 100) * w);
    }
    // a tag on one side of the divider: full, then its first words only, then hidden as that side narrows
    function fitTag(tag, avail) {
      tag.classList.remove("is-short", "is-covered");
      var full = tag.offsetWidth;
      if (!full) return;
      if (avail < 64) tag.classList.add("is-covered");
      else if (avail < full + 28) tag.classList.add("is-short");
      if (tag.classList.contains("is-short") && avail < tag.offsetWidth + 20) { tag.classList.remove("is-short"); tag.classList.add("is-covered"); }
    }
    var drag = null;
    function cutFromX(x) { var r = gate.getBoundingClientRect(); return (x - r.left) / Math.max(1, r.width) * 100; }
    gate.addEventListener("pointerdown", function (e) {
      if (!S.hasCtl || S.given) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      var onKnob = !!e.target.closest(".v4-camctl-knob");
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, live: onKnob || e.pointerType === "mouse" };
      if (drag.live) {
        e.preventDefault();
        try { gate.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (!onKnob) setCut(cutFromX(e.clientX));
        screen.classList.add("is-cutting");
      }
    });
    gate.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.live) {
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          drag.live = true;
          try { gate.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          screen.classList.add("is-cutting");
        } else if (Math.abs(dy) > 10) { drag = null; return; }
      }
      if (drag && drag.live) setCut(cutFromX(e.clientX));
    });
    function endDrag(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      drag = null;
      screen.classList.remove("is-cutting");
    }
    gate.addEventListener("pointerup", endDrag);
    gate.addEventListener("pointercancel", endDrag);
    gate.addEventListener("lostpointercapture", endDrag);
    gate.addEventListener("dblclick", function () { if (S.hasCtl && !S.given) setCut(50); });
    knob.addEventListener("keydown", function (e) {
      var d = 0;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") d = -2;
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") d = 2;
      else if (e.key === "PageDown") d = -10;
      else if (e.key === "PageUp") d = 10;
      if (d) { e.preventDefault(); e.stopPropagation(); setCut(S.cut + d); return; }
      if (e.key === "Home" || e.key === "End") { e.preventDefault(); e.stopPropagation(); setCut(e.key === "Home" ? 0 : 100); }
    });
    knob.addEventListener("click", function (e) { e.preventDefault(); });

    /* ---------------------------------------------------------------- path choice */
    function ctlOf(id) { return S.sg && S.sg.controls && S.sg.controls[id] ? S.sg.controls[id] : null; }
    function trOf(id) { return S.sc.trajectories.filter(function (t) { return t.id === id; })[0] || null; }
    function noteText(tr, has) {
      if (has) return "Left: control input (point cloud). Right: PwP.";
      return "Prescribed path: " + tr.label.toLowerCase() + ".";
    }
    function pick(id, fromMap) {
      var tr = trOf(id);
      if (!tr) return;
      S.traj = id;
      Object.keys(S.vids).forEach(function (k) { S.vids[k].classList.toggle("is-on", k === id); });
      Object.keys(S.ctls).forEach(function (k) { S.ctls[k].classList.toggle("is-on", k === id); });
      if (front) front.use(S.vids[id]);
      var has = !!ctlOf(id);
      S.hasCtl = has;
      ctlBox.hidden = !has;
      cut.hidden = !has;
      tagCtl.hidden = !has;
      screen.classList.toggle("has-ctl", has);
      outName.textContent = tr.label.toLowerCase();
      note.textContent = noteText(tr, has);
      all('[role="radio"]', pathsBox).forEach(function (b) {
        var on = b.getAttribute("data-traj") === id;
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
      markSel();
      moveMarkers(true);
      if (has) setCut(S.cut);
      if (fromMap) {
        var btn = pathsBox.querySelector('[data-traj="' + id + '"]');
        if (btn && root.contains(document.activeElement)) btn.focus({ preventScroll: true });
      }
    }

    /* ---------------------------------------------------------------- the front view of the output
     * A 2D canvas shows the centre 100 degrees of the output on screen as a forward-facing camera would see it
     * (rectilinear, pitch -6 degrees) at <= 1 x the ERP's own pixel density, so a turn to the left, straight on or
     * to the right reads at a glance. It copies the very <video> the screen shows (so it is always on the clock's
     * frame) whenever that video presents a frame; no WebGL context. */
    var front = (function () {
      var cv = q(".v4-camctl-front__cv");
      if (!cv || !cv.getContext) return null;
      var FW = cv.width, FH = cv.height, HFOV = 100, PITCH = -6;
      var g = cv.getContext("2d", { alpha: false });
      var src = document.createElement("canvas");
      var sg = src.getContext("2d", { willReadFrequently: true });
      var img = g.createImageData(FW, FH);
      var T = null, cur = null, on = false, armed = false, token = 0;
      var HAS_RVFC = "requestVideoFrameCallback" in HTMLVideoElement.prototype;
      function build(ew, eh) {
        var f = (FW / 2) / Math.tan(HFOV * DEG / 2), cp = Math.cos(PITCH * DEG), spp = Math.sin(PITCH * DEG);
        var n = FW * FH, us = new Float32Array(n), vs = new Float32Array(n);
        var u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9, x, y, i;
        for (y = 0; y < FH; y++) for (x = 0; x < FW; x++) {
          var X = (x + 0.5 - FW / 2) / f, Y = -(y + 0.5 - FH / 2) / f;
          var Y2 = Y * cp + spp, Z2 = -Y * spp + cp;
          var lon = Math.atan2(X, Z2), lat = Math.atan2(Y2, Math.sqrt(X * X + Z2 * Z2));
          i = y * FW + x;
          us[i] = (lon / (2 * Math.PI) + 0.5) * ew - 0.5;
          vs[i] = (0.5 - lat / Math.PI) * eh - 0.5;
          u0 = Math.min(u0, us[i]); u1 = Math.max(u1, us[i]); v0 = Math.min(v0, vs[i]); v1 = Math.max(v1, vs[i]);
        }
        var bx = Math.max(0, Math.floor(u0) - 1), by = Math.max(0, Math.floor(v0) - 1);
        var bw = Math.min(ew, Math.ceil(u1) + 2) - bx, bh = Math.min(eh, Math.ceil(v1) + 2) - by;
        var tap = new Int32Array(n), fx = new Float32Array(n), fy = new Float32Array(n);
        for (i = 0; i < n; i++) {
          var u = clamp(us[i] - bx, 0, bw - 1.001), v = clamp(vs[i] - by, 0, bh - 1.001);
          var iu = Math.floor(u), iv = Math.floor(v);
          tap[i] = (iv * bw + iu) * 4; fx[i] = u - iu; fy[i] = v - iv;
        }
        src.width = bw; src.height = bh;
        T = { ew: ew, eh: eh, x: bx, y: by, w: bw, h: bh, tap: tap, fx: fx, fy: fy };
      }
      function draw() {
        var v = cur;
        if (!v || v.readyState < 2 || !v.videoWidth) return;
        if (!T || T.ew !== v.videoWidth || T.eh !== v.videoHeight) build(v.videoWidth, v.videoHeight);
        try {
          sg.drawImage(v, T.x, T.y, T.w, T.h, 0, 0, T.w, T.h);
          var s = sg.getImageData(0, 0, T.w, T.h).data, d = img.data, row = T.w * 4;
          for (var i = 0, o = 0, n = FW * FH; i < n; i++, o += 4) {
            var k = T.tap[i], a = T.fx[i], b = T.fy[i];
            var w00 = (1 - a) * (1 - b), w10 = a * (1 - b), w01 = (1 - a) * b, w11 = a * b;
            d[o] = s[k] * w00 + s[k + 4] * w10 + s[k + row] * w01 + s[k + row + 4] * w11;
            d[o + 1] = s[k + 1] * w00 + s[k + 5] * w10 + s[k + row + 1] * w01 + s[k + row + 5] * w11;
            d[o + 2] = s[k + 2] * w00 + s[k + 6] * w10 + s[k + row + 2] * w01 + s[k + row + 6] * w11;
            d[o + 3] = 255;
          }
          g.putImageData(img, 0, 0);
        } catch (e) { /* not decodable yet */ }
      }
      function arm() {
        if (!HAS_RVFC || armed || !on || !cur) return;
        armed = true;
        var t = token, v = cur;
        v.requestVideoFrameCallback(function () {
          armed = false;
          if (t !== token || v !== cur) return;
          draw();
          arm();
        });
      }
      function onFrame() { if (on) draw(); }
      function use(v) {
        if (cur === v) { if (on) draw(); return; }
        if (cur) { cur.removeEventListener("seeked", onFrame); cur.removeEventListener("loadeddata", onFrame); }
        cur = v; token++; armed = false;
        if (cur) { cur.addEventListener("seeked", onFrame); cur.addEventListener("loadeddata", onFrame); }
        if (on) { draw(); arm(); }
      }
      ctx.view(function (vis) { on = vis; if (on) { draw(); arm(); } }, { share: 0.05 });
      return { use: use, draw: onFrame, arm: arm, frameTick: function () { if (!HAS_RVFC) onFrame(); } };
    })();

    /* ---------------------------------------------------------------- scene */
    function describe(sc) {
      var n = sc.trajectories.length, cams = (G.scenes[sc.id].slices || []).length;
      var camW = WORDS[cams] || String(cams);
      what.textContent = "";
      V4.el("b", null, what, sc.dataset);
      what.appendChild(document.createTextNode(" · " + (PLACE[sc.id] ? PLACE[sc.id] + " · " : "") +
        (n > 1 ? WORDS[n] + " paths from the same initial observation" : "recorded path")));
      if (sayEl) sayEl.textContent = n > 1 ? SAY_MULTI : SAY_ONE;
      givenText.textContent = camW + " camera slices";   // after "Given at the start · " (the label's name)
      givenImg.alt = "What the " + camW + " cameras gave at the start: " + camW + " slices of the panorama; everything black was not given.";
    }
    function defaultTraj(sc) {
      var d = sc.trajectories.filter(isDefault)[0] || sc.trajectories.filter(function (t) { return t.id === "recorded"; })[0];
      return (d || sc.trajectories[0]).id;
    }
    function buildScene(i) {
      var sc = scenes[i], sg = G.scenes[sc.id];
      var same = S.sc === sc;
      S.si = i; S.sc = sc; S.sg = sg;
      // a scene change starts from the default path; a rebuild of the same scene (pinned <-> not) keeps the choice
      var keep = same && trOf(S.traj) ? S.traj : defaultTraj(sc);
      S.traj = keep;
      screen.setAttribute("data-scene", sc.id);
      Object.keys(S.vids).forEach(function (k) { dropVideo(S.vids[k]); });
      S.vids = {};
      sc.trajectories.forEach(function (tr) {
        var src = S.pinned && sg.videos && sg.videos[tr.id] ? sg.videos[tr.id].src : tr.video;
        var v = mkVideo("v4-camctl-out", src, tr.poster, W, H, "PwP output along the " + tr.label.toLowerCase() + " " +
          (tr.kind === "recorded" ? "recorded drive" : "prescribed path"));
        v.setAttribute("data-traj", tr.id);
        outsBox.appendChild(v);
        poster(v);
        S.vids[tr.id] = v;
      });
      var list = sc.trajectories.map(function (tr) { return S.vids[tr.id]; });
      // the rendered point-cloud control of every path that has one, in step with the outputs; the chosen path's shows
      Object.keys(S.ctls).forEach(function (k) { dropVideo(S.ctls[k]); });
      S.ctls = {};
      sc.trajectories.forEach(function (tr) {
        var c = sg.controls && sg.controls[tr.id];
        if (!c) return;
        var v = mkVideo("v4-camctl-ctl", S.pinned || !tr.control ? c.src : tr.control, tr.control_poster, W, H,
          "Control input: a point cloud reconstructed by a geometry foundation model, rendered along the " +
          tr.label.toLowerCase() + " " + (tr.kind === "recorded" ? "recorded drive" : "prescribed path"));
        v.setAttribute("data-traj", tr.id);
        ctlBox.appendChild(v);
        poster(v);
        S.ctls[tr.id] = v;
        list.push(v);
      });
      givenImg.src = url(sc.observed.image);
      drawMarks(sg);
      buildPaths(sc);
      describe(sc);
      clock.setVideos(list, { frames: framesOf(sc), keepTime: true });
      drawMap(sc, sg);
      pick(keep, false);
      if (S.given) clock.seekFrame(0);
    }

    /* ---------------------------------------------------------------- scroll = time (pinned run)
     * Pinned only on screens with room for the whole stage and without reduced motion; elsewhere the scene is in the
     * normal flow: it shows the given input for a beat, then plays (muted, looping) while on screen.
     * The stage is as tall as its content (css/scene-input.css centres it); its height goes to --v4-camctl-sh, which
     * sizes the run (stage + 150svh). The scroll only sets a target position; the picture follows it with a time
     * constant of TAU, so a wheel notch steps through the frames in between; no easing under reduced motion. */
    function stageHeight() {
      var h = stage ? stage.offsetHeight : 0;
      if (h > 0) run.style.setProperty("--v4-camctl-sh", h + "px");
    }
    if (stage && window.ResizeObserver) new ResizeObserver(stageHeight).observe(stage);
    stageHeight();
    var TAU = 0.09;
    var SM = { tgt: 0, x: 0, raf: 0, last: 0 };
    function showFrame(f) {
      if (f !== clock.frame() || Math.abs(clock.time() - (f + 0.5) / FPS) > 1e-6) clock.seekFrame(f);
    }
    function follow(now) {
      SM.raf = 0;
      if (!S.pinned || S.given || clock.playing()) return;
      var dt = clamp((now - SM.last) / 1000, 0, 0.1);
      SM.last = now;
      var d = SM.tgt - SM.x;
      SM.x = Math.abs(d) < 0.04 ? SM.tgt : SM.x + d * (1 - Math.exp(-dt / TAU));
      showFrame(Math.round(SM.x));
      if (SM.x !== SM.tgt) SM.raf = requestAnimationFrame(follow);
    }
    function fromScroll(p) {
      S.p = p;
      if (!S.pinned) return;
      if (p < P_GIVEN) {
        cancelAnimationFrame(SM.raf);
        SM.raf = 0; SM.x = SM.tgt = 0;
        setGiven(true);
        return;
      }
      var idle = !SM.raf;
      if (clock.playing()) clock.pause();
      if (S.given) { setGiven(false); SM.x = 0; }
      else if (idle) SM.x = clock.frame();        // start from the frame on screen (play / slider may have moved it)
      SM.tgt = clamp((p - P_F0) / (P_END - P_F0), 0, 1) * (nFrames() - 1);
      if (V4.reduced()) { SM.x = SM.tgt; showFrame(Math.round(SM.tgt)); return; }
      if (idle) { SM.last = performance.now(); SM.raf = requestAnimationFrame(follow); }
    }
    function wantPin() {
      return !V4.reduced() && (window.innerWidth || 0) >= PIN_MIN_W && (window.innerHeight || 0) >= PIN_MIN_H;
    }
    function setPinned(on) {
      on = !!on;
      var changed = on !== S.pinned;
      S.pinned = on;
      run.classList.toggle("is-pinned", on);
      screen.classList.toggle("is-scroll", on);
      if (changed && S.sc) {
        if (clock.playing()) clock.pause();
        buildScene(S.si);                      // scrub encodes for the run, the lighter encodes elsewhere
        if (on) {
          var r = run.getBoundingClientRect();
          fromScroll(clamp(-r.top / Math.max(1, r.height - (window.innerHeight || 800)), 0, 1));
        }
      }
    }
    ctx.pin(function (p) { if (S.pinned) fromScroll(p); }, run);
    var rzT = 0;
    window.addEventListener("resize", function () {
      if (S.hasCtl) setCut(S.cut);
      clearTimeout(rzT);
      rzT = setTimeout(function () { if (wantPin() !== S.pinned) setPinned(wantPin()); }, 180);
    });
    V4.bus.on("reduced", function () { setPinned(wantPin()); });
    // not pinned: a short look at the input, then the drive plays; any touch of the controls cancels that
    var touched = false, autoT = 0;
    function touch() { touched = true; clearTimeout(autoT); }
    ["pointerdown", "keydown"].forEach(function (t) { root.addEventListener(t, touch, { passive: true }); });
    ctx.view(function (on) {
      if (!on || S.pinned || S.autoDone || touched || V4.reduced()) return;
      S.autoDone = true;
      autoT = setTimeout(function () { if (!touched && !S.pinned && !V4.reduced()) clock.play(); }, 1500);
    }, { share: 0.45 });

    /* ---------------------------------------------------------------- clock hooks */
    clock.on("frame", function (f) {
      screen.classList.toggle("is-t0", S.given);      // never over the output: its first shown frame is generated
      if (S.given && f !== 0) setGiven(false);
      moveMarkers(false);
      if (front) front.frameTick();
    });
    clock.on("state", function (playing) { if (front && playing) front.arm(); });
    clock.on("state", function (playing) { if (playing && S.given) setGiven(false); });
    clock.on("tick", function () { if (clock.playing()) moveMarkers(false); });
    scrub.addEventListener("input", function () { if (S.given) setGiven(false); });
    t0Btn.addEventListener("click", function () { setGiven(!S.given); });

    /* ---------------------------------------------------------------- keys on the screen: L / S / R, G */
    screen.addEventListener("keydown", function (e) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      var t = e.target, tag = t && t.tagName;
      if (tag === "INPUT" && t.type !== "range") return;
      var k = (e.key || "").toLowerCase();
      if (KEYS[k] && S.sc && S.sc.trajectories.length > 1 && trOf(KEYS[k])) { e.preventDefault(); pick(KEYS[k], true); }
      else if (k === "g") { e.preventDefault(); setGiven(!S.given); }
    });

    var wait = waitCue(gate, clock);
    function shown() { return S.vids[S.traj]; }
    V4.radios(pathsBox, function (btn) { pick(btn.getAttribute("data-traj"), false); wait(shown); });   // items are read live
    if (sceneGroup) V4.radios(sceneGroup, function (b) {
      var id = b.getAttribute("data-scene");
      for (var i = 0; i < scenes.length; i++) if (scenes[i].id === id) { buildScene(i); wait(shown); break; }
    });

    S.pinned = wantPin();
    run.classList.toggle("is-pinned", S.pinned);
    screen.classList.toggle("is-scroll", S.pinned);
    // the scene that has the default path (the right turn) opens; its scene button is the checked one
    var s0 = 0;
    for (var k = 0; k < scenes.length; k++) if (scenes[k].trajectories.some(isDefault)) { s0 = k; break; }
    if (sceneGroup) all('[role="radio"]', sceneGroup).forEach(function (b) {
      var on = b.getAttribute("data-scene") === scenes[s0].id;
      b.setAttribute("aria-checked", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    });
    buildScene(s0);
    setCut(50);
    S.api = { pick: pick, setGiven: setGiven, buildScene: buildScene, setCut: setCut, front: front };
  });
})();
