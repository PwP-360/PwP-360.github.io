/* showcase-reel.js - scene "showcase": PwP's 360-degree outputs as a panorama reel.
 *
 * Reads window.PWP_SHOWCASE_REEL (data/showcase-reel.js). The section holds
 *   - two full-bleed rows of tiles that drift slowly at different speeds (one row on phones) and hold still while
 *     the screen changes clip. Every tile is drawn from one shared source video (videos/showcase/reel/tiles.mp4,
 *     4 x 4 cells of 512 x 256; a tiles_s entry in the data, if there is one, is used on phones), so the rows cost a
 *     single decoder however many tiles they show; hovering a row stops it and lifts the tile; a tile puts its
 *     clip on the screen. The rows are out of the tab order: the clip marks (one tab stop, arrow keys inside)
 *     reach every clip;
 *   - one screen that plays one clip at a time and, between clips, curls the panorama into a closed ring (the
 *     whole 360 degrees at once), turns it, and unrolls the next clip (one WebGL context, created on view and
 *     dropped off view; without WebGL the two clips cross-fade). A change the viewer asks for is named at once and
 *     takes 0.9 s, the reel's own 2.2 s; a clip slow to come shows V4.loadCue's line. On landscape windows the
 *     headline and the sentence stand in a column beside it, one unit spanning the page frame
 *     (css/showcase-reel.css);
 *   - under reduced motion only (the still grid's tiles), a dialog with the clip at <= 1.1 x its size, a play button and a slider (V4.Clock + V4.transport; no frame
 *     read-out anywhere) that fades in and goes on from the screen's position in the clip; on phones the dialog is
 *     full width and shows the clip as a strip 260 px tall that the viewer drags (or turns with the arrow keys)
 *     round the whole 360 degrees.
 * Every clip's width, height and frame count come from the data (scene.w / .h / .frames, read from the file by the
 * builder), so a super-resolved file (2048 x 1024 or 3840 x 1920) under the same id is only a data change: the
 * screen's canvas, its textures and the dialog follow the clip's real size; a clip larger than the GPU's texture
 * limit is drawn through a canvas of the largest allowed size; minified clips are filtered over their footprint.
 * Under reduced motion the section is a still grid of posters; nothing plays until asked.
 * A link to #showcase centres the section's rows, screen and headline on the screen when they fit together, else
 * lands on the reel itself (the section's scroll-margin is set from its layout).
 * Media paths in the data are relative to the site root, the folder above this script's js/ folder (kept relative
 * in the page: "" for index.html).
 */
(function () {
  "use strict";

  var V4 = window.V4;
  var D = window.PWP_SHOWCASE_REEL;
  if (!V4 || !D || !D.scenes || !D.scenes.length) return;

  var BASE = (function () {                    // the site root (the folder above js/), relative to this page
    var s = document.currentScript && document.currentScript.src;
    if (!s || !/js\/[^\/]*$/.test(s)) return "";
    var top = s.replace(/js\/[^\/]*$/, "");
    var here = document.baseURI.replace(/[?#].*$/, "").replace(/[^\/]*$/, "");
    if (here.indexOf(top) !== 0) return top;
    return new Array(here.slice(top.length).split("/").filter(Boolean).length + 1).join("../");
  })();
  var PI = Math.PI;
  var OWNER = "showcase";
  var SPEED = [12, 8];                          // px / s: row 0 drifts left, row 1 drifts right (phones: one row, 9)
  // the change between two clips (s): curl into the ring, hold, unroll; spin = radians the ring turns meanwhile.
  // A change the viewer asked for answers at once (the curl starts fast) and takes 0.9 s; the reel's own, 2.2 s.
  var AUTO = { curl: 0.75, hold: 0.6, unroll: 0.85, spin: 2.0, quick: false };
  var HAND = { curl: 0.3, hold: 0.2, unroll: 0.4, spin: 1.0, quick: true };
  var LEAD = 0.7;                               // s before the end of a clip at which the curl starts
  var INTRO = 1.75;                             // first view: the ring unrolls into the first clip
  var BAND = 34;                                // px at the bottom edge taken by the page reel (nav#v4-reel)
  var PAPER = [0xf3 / 255, 0xf1 / 255, 0xec / 255];   // the page (--v4-paper): the ring sits on the page itself
  var ICON_PAUSE = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.6 2h2.4v8H2.6zM7 2h2.4v8H7z"/></svg>';
  var ICON_PLAY = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M3 1.8l7 4.2-7 4.2z"/></svg>';

  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function smooth(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  function easeIO(x) { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function easeOut(x) { x = clamp(x, 0, 1); return 1 - Math.pow(1 - x, 3); }
  function total(M) { return M.curl + M.hold + M.unroll; }
  function mod(a, n) { return ((a % n) + n) % n; }
  function all(sel, r) { return Array.prototype.slice.call(r.querySelectorAll(sel)); }
  function two(n) { return (n < 10 ? "0" : "") + n; }

  /* ------------------------------------------------------------ WebGL: the ring */
  var VS = "attribute vec2 aPos; varying vec2 vNdc; void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }";
  function fragmentSource() {
    return [
      "#ifdef GL_FRAGMENT_PRECISION_HIGH", "precision highp float;", "#else", "precision mediump float;", "#endif",
      "const float PI = 3.14159265358979;",
      "uniform sampler2D uA; uniform sampler2D uB;",
      "uniform vec2 uTexel; uniform vec2 uTexelB; uniform float uPx; uniform float uFootA; uniform float uFootB;",
      "uniform float uBend; uniform float uWipe; uniform float uPsiA; uniform float uPsiB;",
      "uniform float uZoom; uniform float uTilt; uniform float uLatMax; uniform float uSeed;",
      "uniform vec3 uPaper;",
      "varying vec2 vNdc;",
      V4.glsl.finish,
      // one sample of a clip. At up to 1.25 texels per drawing-buffer pixel: one sharpened bilinear tap. Above that
      // (a 2048 / 3840 wide clip, or a 1024 wide one on a small screen at density 1) the clip is minified: the taps
      // then cover the pixel's footprint (2 x 2 bilinear taps, 3 x 3 from 3 texels a pixel), so fine detail does
      // not alias
      "vec3 samp(sampler2D t, vec2 uv, vec2 px, float foot) {",
      "  if (foot <= 1.25) return v4Sharp(t, uv, px, 0.35);",
      "  if (foot <= 3.0) {",
      "    vec2 d = px * foot * 0.25;",
      "    return 0.25 * (v4Tex(t, uv + vec2(-d.x, -d.y)) + v4Tex(t, uv + vec2(d.x, -d.y)) +",
      "                   v4Tex(t, uv + vec2(-d.x, d.y)) + v4Tex(t, uv + vec2(d.x, d.y)));",
      "  }",
      "  vec2 e = px * foot / 3.0;",
      "  vec3 c = vec3(0.0);",
      "  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) c += v4Tex(t, uv + vec2(float(i), float(j)) * e);",
      "  return c / 9.0;",
      "}",
      // the next clip is wrapped onto the ring from its back seam (sheet position |s| = 1) round to the front (s = 0)
      "vec3 scene(float s, float lat) {",
      "  float v = 0.5 - lat / PI;",
      // one sharp wipe line (3 % of the sheet), darkened a little so it reads as a cut, not a double exposure
      "  float k = smoothstep(1.0 - uWipe * 1.16, 1.03 - uWipe * 1.16, abs(s));",
      "  vec3 c = k < 0.999 ? samp(uA, vec2((s * PI + uPsiA) / (2.0 * PI) + 0.5, v), uTexel, uFootA) : vec3(0.0);",
      "  if (k > 0.001) c = mix(c, samp(uB, vec2((s * PI + uPsiB) / (2.0 * PI) + 0.5, v), uTexelB, uFootB), k);",
      "  return c * (1.0 - 0.3 * 4.0 * k * (1.0 - k));",
      "}",
      "void main() {",
      "  vec2 S = vec2(vNdc.x, vNdc.y * 0.5);",            // the 2:1 screen: x in [-1, 1], y in [-0.5, 0.5]
      "  if (uBend < 0.0005) {",                         // flat: the ERP as it is
      "    vec3 f = scene(S.x, S.y * PI);",
      "    gl_FragColor = vec4(v4Grain(f, gl_FragCoord.xy, uSeed, 0.02), 1.0);",
      "    return;",
      "  }",
      // the panorama is a sheet of length 2 bent into an arc of radius rho (a closed ring at uBend = 1), seen from
      // the front and slightly above (uTilt); the ring's centre stays in the middle of the screen
      "  float X = S.x / uZoom, Y = S.y / uZoom;",
      "  float rho = 1.0 / (PI * uBend);",
      "  float hh = uLatMax / PI;",
      "  float ca = cos(uTilt), ta = tan(uTilt);",
      "  float zref = min(rho, 1.0);",
      "  float px = uPx / uZoom;",
      "  vec3 col = uPaper;",
      "  float img = 0.0;",
      "  if (ta > 0.002) {",                             // a soft contact shadow under the ring
      "    float yg = -hh - 0.02;",
      "    float zg = (Y / ca - yg) / ta + zref;",
      "    float d = length(vec2(X, zg - rho)) / rho;",
      "    col *= 1.0 - 0.17 * (1.0 - smoothstep(0.5, 1.4, d)) * smoothstep(0.35, 0.95, uBend);",
      "  }",
      "  if (abs(X) < rho + px) {",
      "    float xr = clamp(X / rho, -1.0, 1.0);",
      "    float cq = sqrt(max(1.0 - xr * xr, 0.0));",
      "    float q = rho * cq;",
      "    float as = asin(xr);",
      "    float edge = clamp((rho - abs(X)) / px + 0.5, 0.0, 1.0);",
      "    float zb = rho + q;",                            // far wall, seen from inside over the near rim
      "    float yb = Y / ca - (zb - zref) * ta;",
      "    float sb = (X < 0.0 ? -1.0 : 1.0) * rho * (PI - abs(as));",
      // the sheet's two ends meet at the back seam: from bend 0.8 the ends grow over the gap with the panorama's
      // own continuation (the ERP wraps) and close it by bend 0.92; a slit narrower than 12 px snaps shut (no
      // hairline of paper), plus 2 px against rounding
      "    float gap = 1.0 / max(uBend, 0.05) - 1.0;",
      "    float rest = gap * (1.0 - clamp((uBend - 0.8) / 0.12, 0.0, 1.0));",
      "    if (rest < 6.0 * px) rest = 0.0;",
      "    float ext = 2.0 * px + gap - rest;",
      "    if (abs(sb) > 1.0 && abs(sb) <= 1.0 + ext) sb -= 2.0 * (sb < 0.0 ? -1.0 : 1.0);",
      "    float cb = clamp((hh - abs(yb)) * ca / px + 0.5, 0.0, 1.0) * edge;",
      "    if (abs(sb) <= 1.0 && cb > 0.0) {",
      "      vec3 c = scene(sb, clamp(yb / hh, -1.0, 1.0) * uLatMax) * (0.6 + 0.12 * cq);",
      "      col = mix(col, c, cb); img = max(img, cb);",
      "    }",
      "    float zf = X * X / (rho + q + 1e-6);",           // near wall (= rho - q, without cancellation)
      "    float yf = Y / ca - (zf - zref) * ta;",
      "    float sf = rho * as;",
      "    float cf = clamp((hh - abs(yf)) * ca / px + 0.5, 0.0, 1.0) * edge;",
      "    if (abs(sf) <= 1.0 && cf > 0.0) {",
      "      vec3 c = scene(sf, clamp(yf / hh, -1.0, 1.0) * uLatMax) * (0.8 + 0.2 * cq);",
      "      col = mix(col, c, cf); img = max(img, cf);",
      "    }",
      "  }",
      "  col = mix(col, v4Grain(col, gl_FragCoord.xy, uSeed, 0.02), img);",
      "  gl_FragColor = vec4(col, 1.0);",
      "}"
    ].join("\n");
  }
  function getGL(canvas) {
    var attrs = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false,
      premultipliedAlpha: false, powerPreference: "low-power" };
    try { return canvas.getContext("webgl", attrs) || canvas.getContext("experimental-webgl", attrs); }
    catch (e) { return null; }
  }
  function loseGL(gl) {
    try { var x = gl && gl.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); } catch (e) { /* gone */ }
  }
  function makeProgram(gl) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(s)); return null; }
      return s;
    }
    var vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, fragmentSource());
    if (!vs || !fs) return null;
    var p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    gl.useProgram(p);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var a = gl.getAttribLocation(p, "aPos");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    var U = {};
    ["uA", "uB", "uTexel", "uTexelB", "uPx", "uFootA", "uFootB", "uBend", "uWipe", "uPsiA", "uPsiB", "uZoom", "uTilt",
      "uLatMax", "uSeed", "uPaper"]
      .forEach(function (n) { U[n] = gl.getUniformLocation(p, n); });
    gl.uniform1i(U.uA, 0);
    gl.uniform1i(U.uB, 1);
    gl.uniform3f(U.uPaper, PAPER[0], PAPER[1], PAPER[2]);
    return { p: p, U: U };
  }
  function pow2(n) { return n > 0 && (n & (n - 1)) === 0; }
  function texture(gl) {
    var t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);   // set per size in upload()
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return { tex: t, w: 0, h: 0, has: false };
  }
  // the texture takes the clip's own size (re-allocated only when the size changes). A clip larger than the GPU's
  // limit (maxTex) is first drawn into a canvas of the largest size allowed (scratch()), then uploaded.
  function upload(gl, T, v, maxTex, scratch) {
    if (!v || v.readyState < 2 || !v.videoWidth) return false;
    var vw = v.videoWidth, vh = v.videoHeight, k = Math.min(1, maxTex / vw, maxTex / vh);
    var w = vw, h = vh, src = v;
    if (k < 1) {
      w = Math.max(2, Math.floor(vw * k));
      h = Math.max(1, Math.floor(vh * k));
      src = scratch();
      if (src.width !== w || src.height !== h) { src.width = w; src.height = h; }
      try {
        var cx = src.getContext("2d", { alpha: false });
        cx.imageSmoothingEnabled = true;
        cx.imageSmoothingQuality = "high";
        cx.drawImage(v, 0, 0, w, h);
      } catch (e) { return false; }
    }
    gl.bindTexture(gl.TEXTURE_2D, T.tex);
    try {
      if (T.w !== w || T.h !== h) {
        // WebGL 1 repeats only power-of-two textures (1024 x 512, 2048 x 1024); another size (3840 x 1920) clamps:
        // the shader wraps the panorama itself (fract), only the blend across the back seam's last texel is lost
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, pow2(w) && pow2(h) ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
        T.w = w; T.h = h;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGB, gl.UNSIGNED_BYTE, src);
      }
    } catch (e) { return false; }
    T.has = true;
    return true;
  }

  /* ------------------------------------------------------------ new-frame flags for a video */
  function frameWatch(v, fps) {
    var W = { dirty: true, last: -1 };
    if (typeof v.requestVideoFrameCallback === "function") {
      var go = function () { W.dirty = true; try { v.requestVideoFrameCallback(go); } catch (e) { /* gone */ } };
      v.requestVideoFrameCallback(go);
      W.rvfc = true;
    }
    W.check = function () {                     // rVFC when there is one, and the frame index in any case
      var f = Math.floor(v.currentTime * fps + 1e-4);
      if (f !== W.last) { W.last = f; W.dirty = true; }
      var d = W.dirty;
      W.dirty = false;
      return d;
    };
    return W;
  }

  V4.scene("showcase", function (root, ctx) {
    var pre = BASE;
    var scenes = D.scenes;
    var N = scenes.length;
    var byId = {};
    scenes.forEach(function (s, i) { s.index = i; byId[s.id] = s; });
    var phoneMq = window.matchMedia("(max-width: 719px)");
    var rowEls = all(".v4-showcase-row", root);
    var gridWrap = root.querySelector(".v4-showcase-gridwrap");
    var grid = root.querySelector(".v4-showcase-grid");
    var tileSrc = root.querySelector(".v4-showcase-tilesrc");
    var gate = root.querySelector(".v4-showcase-gate");
    var poster = root.querySelector(".v4-showcase-poster");
    var vids = all(".v4-showcase-v", root);
    var canvas = root.querySelector(".v4-showcase-gl");
    var timeBox = root.querySelector(".v4-showcase-time");
    var whatEl = root.querySelector(".v4-showcase-what");
    var countEls = all(".v4-showcase-count", root);          // the slate's "nn / NN"
    var pauseBtn = root.querySelector(".v4-showcase-pause");
    var live = root.querySelector(".v4-showcase-live");
    // a clip's size and length: from the data (the builder reads them from the file); the video's own size wins
    // once it is known (a file swapped without a data update still draws right)
    function dims(i, v) {
      var sc = scenes[i] || {};
      if (v && v.videoWidth && v.getAttribute("data-scene") === String(i)) return { w: v.videoWidth, h: v.videoHeight };
      return { w: sc.w || D.w, h: sc.h || D.h };
    }
    function framesOf(i) { return (scenes[i] && scenes[i].frames) || D.frames; }

    var S = {
      mode: null, visible: false, near: false, paused: false, dlg: false, raf: 0, last: 0,
      rows: [], tiles: [], tileWatch: null, phone: phoneMq.matches, tileSet: null, flatEver: false
    };
    // the tile video for this screen: 256 x 128 cells on phones (a quarter of the bytes), 512 x 256 elsewhere
    function wantTiles() { return S.phone && D.tiles_s ? D.tiles_s : D.tiles; }
    function loadTiles() {
      var T = wantTiles();
      if (S.tileSet === T) return;
      S.tileSet = T;
      tileSrc.src = pre + T.video;
      S.tiles.forEach(function (t) { sizeTileCanvas(t, t.cssW || 0); });
    }

    /* ---------------------------------------------------------- labels */
    function fillWhat(elx, sc, full) {         // what it is: PwP's 360-degree video (the screen's slate says only that);
      elx.textContent = "";                    // full (the dialog's title): then where it is from and how it plays
      V4.el("b", null, elx, "PwP · 360° video");   // (never a frame count: "half speed" / "slowed" only)
      if (full) elx.appendChild(document.createTextNode(" · " + sc.dataset + (sc.pace ? " · " + sc.pace : "")));
    }
    function tileLabel(sc) {
      return sc.dataset + ": PwP’s 360° video, " + sc.from_text + (S.mode === "grid" ? ". Opens it larger." : ". Shows it on the screen.");
    }

    /* ---------------------------------------------------------- tiles */
    function makeTile(sc, copy, withCanvas) {
      var b = V4.el("button", "v4-showcase-tile");
      b.type = "button";
      b.setAttribute("data-id", sc.id);
      var img = V4.el("img", null, b);
      img.alt = "";
      img.width = D.tiles.cell_w;
      img.height = D.tiles.cell_h;
      img.decoding = "async";
      if (!withCanvas) img.loading = "lazy";      // the still grid (reduced motion): posters load as they near
      img.src = pre + sc.thumb;
      var T = { el: b, sc: sc, cv: null, cx: null, left: 0, copy: copy, live: false };
      if (withCanvas) {
        T.cv = V4.el("canvas", null, b);
        T.cv.setAttribute("aria-hidden", "true");
      }
      var tag = V4.el("span", "v4-showcase-tag", b);
      tag.setAttribute("aria-hidden", "true");
      V4.el("span", null, tag, sc.tag);
      // the drifting rows are out of the tab order (the clip marks under the screen and its open button reach
      // every clip from the keyboard, and focus never lands on a tile half out of view); the still grid's tiles
      // are the way in there and stay in it
      if (copy) { b.tabIndex = -1; b.setAttribute("aria-hidden", "true"); }
      else {
        b.setAttribute("aria-label", tileLabel(sc));
        if (withCanvas) b.tabIndex = -1;
      }
      b.addEventListener("click", function () { if (S.mode === "reel") go(sc.index, true); else openDlg(sc.index, b); });
      return T;
    }
    function sizeTileCanvas(T, cssW) {
      if (!T.cv) return;
      T.cssW = cssW;
      var dpr = window.devicePixelRatio || 1;
      var w = Math.round(clamp(cssW * dpr, 64, (S.tileSet || wantTiles()).cell_w));
      var h = Math.round(w / 2);
      if (T.cv.width !== w || T.cv.height !== h) { T.cv.width = w; T.cv.height = h; T.cx = null; T.live = false; T.el.classList.remove("is-live"); }
      if (!T.cx) T.cx = T.cv.getContext("2d", { alpha: false });
    }

    function buildRows() {
      S.rows.forEach(function (R) { R.track.textContent = ""; R.track.style.transform = ""; });
      S.rows = [];
      S.tiles = [];
      S.phone = phoneMq.matches;
      var lists = S.phone ? [[], D.rows[0].concat(D.rows[1])] : D.rows;
      rowEls.forEach(function (rowEl, ri) {
        var track = rowEl.querySelector(".v4-showcase-track");
        track.textContent = "";
        var ids = lists[ri] || [];
        if (!ids.length) return;
        var R = { el: rowEl, track: track, ids: ids, tiles: [], main: [], pos: 0, v: 0, goal: null, hover: false,
          focus: false, dir: ri === 0 || S.phone ? 1 : -1, speed: S.phone ? 9 : SPEED[ri], setW: 1, tileW: 1, copies: 0 };
        // [one copy before] [the main copy: focusable] [copies after, enough to cover the row]
        function addCopy(copy) {
          ids.forEach(function (id) {
            var T = makeTile(byId[id], copy, true);
            track.appendChild(T.el);
            R.tiles.push(T);
            S.tiles.push(T);
            if (!copy) R.main.push(T);
          });
          R.copies++;
        }
        addCopy(true);
        addCopy(false);
        S.rows.push(R);
        measureRow(R);
        var need = Math.ceil(rowEl.clientWidth / R.setW) + 1;
        for (var c = 0; c < need; c++) addCopy(true);
        measureRow(R);
        R.pos = ri === 0 ? R.setW * 0.18 : R.setW * 0.55;          // the two rows start out of step
        place(R);
        rowEl.__R = R;
      });
      updateOn();
      if (S.near) { loadTiles(); drawTiles(true); }   // a phone <-> wide change swaps the tile video
    }
    rowEls.forEach(function (rowEl) {           // once; they act on the row's current layout
      function R() { return rowEl.__R || {}; }
      rowEl.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") R().hover = true; });
      rowEl.addEventListener("pointerleave", function () { R().hover = false; });
      rowEl.addEventListener("focusin", function (e) {
        var r = R();
        r.focus = true;
        var T = (r.main || []).filter(function (t) { return t.el === e.target; })[0];
        if (T) reveal(r, T);
      });
      rowEl.addEventListener("focusout", function () { R().focus = false; });
    });
    function measureRow(R) {
      var first = R.tiles[0];
      if (!first) return;
      var r = first.el.getBoundingClientRect();
      var gap = parseFloat(getComputedStyle(R.track).columnGap) || 0;
      R.tileW = r.width || 1;
      R.setW = R.ids.length * (R.tileW + gap);
      R.rowW = R.el.clientWidth;
      R.tiles.forEach(function (T) { T.left = T.el.offsetLeft; sizeTileCanvas(T, R.tileW); });
    }
    function place(R) {
      R.track.style.transform = "translate3d(" + (-(R.setW + R.pos)).toFixed(2) + "px,0,0)";
    }
    function reveal(R, T) {                // keep a keyboard-focused tile inside the row
      var m = Math.max(24, R.rowW * 0.08);
      var x = T.left - R.setW - R.pos;      // its left edge on screen
      if (x < m) R.goal = T.left - R.setW - m;
      else if (x + R.tileW > R.rowW - m) R.goal = T.left - R.setW - (R.rowW - m - R.tileW);
    }
    function moveRows(dt) {
      var still = F.phase === "morph" || F.phase === "intro";   // one motion at a time: the rows wait for the ring
      S.rows.forEach(function (R) {
        var stop = still || R.hover || R.focus || S.paused || S.dlg || V4.reduced();
        var want = stop ? 0 : R.speed;
        R.v += (want - R.v) * Math.min(1, dt * (stop ? 7 : 1.6));
        if (R.goal !== null) {
          R.pos += (R.goal - R.pos) * Math.min(1, dt * 9);
          if (Math.abs(R.goal - R.pos) < 0.5) { R.pos = R.goal; R.goal = null; }
        } else {
          R.pos += R.v * dt * R.dir;
          if (!R.focus) R.pos = mod(R.pos, R.setW);
        }
        place(R);
      });
    }
    function drawTiles(force) {
      var v = tileSrc;
      if (!S.tileWatch || !S.tileSet || v.readyState < 2) return;
      if (!S.tileWatch.check() && !force) return;
      var cw = S.tileSet.cell_w, ch = S.tileSet.cell_h;
      if (v.videoWidth && v.videoWidth !== cw * S.tileSet.cols) return;   // the other tile video is still loaded
      S.rows.forEach(function (R) {
        var off = R.setW + R.pos;
        R.tiles.forEach(function (T) {
          var x = T.left - off;
          if (x > R.rowW + 4 || x + R.tileW < -4 || !T.cx) return;
          var c = T.sc.cell;
          try { T.cx.drawImage(v, c[0] * cw, c[1] * ch, cw, ch, 0, 0, T.cv.width, T.cv.height); } catch (e) { return; }
          if (!T.live) { T.live = true; T.el.classList.add("is-live"); }
        });
      });
    }
    function updateOn(idx) {
      var id = scenes[idx == null ? F.cur : idx].id;
      S.tiles.forEach(function (T) { T.el.classList.toggle("is-on", T.sc.id === id); });
    }

    /* ---------------------------------------------------------- the screen */
    var F = { cur: 0, next: 1, a: 0, phase: "idle", t: 0, queued: null, bStarted: false, gl: null, prog: null,
      tex: [null, null], watch: [null, null], drawn: false, seed: 0, flat: false, tempFlat: false, seen: false,
      maxTex: 0, scratch: null, fitW: 0, tm: AUTO, shown: 0 };
    var cue = V4.loadCue ? V4.loadCue(gate) : { set: function () {} };   // the 2 px line while a clip is slow to come
    function scratch() { return F.scratch || (F.scratch = document.createElement("canvas")); }
    function vA() { return vids[F.a]; }
    function vB() { return vids[1 - F.a]; }
    function setSrc(v, i) {
      var url = pre + scenes[i].video;
      v.setAttribute("data-scene", String(i));
      if (v.getAttribute("src") !== url) {
        try { v.pause(); } catch (e) { /* ignore */ }
        v.preload = "auto";
        v.src = url;
        v.__fresh = true;                         // its texture still holds the previous clip
      } else {
        try { v.currentTime = 0; } catch (e) { /* ignore */ }
      }
    }
    function readyFor(v, i) {
      return v.getAttribute("data-scene") === String(i) && v.readyState >= 2 && !v.seeking;
    }
    function loadFeature() {
      vids.forEach(function (v) { v.muted = true; v.playsInline = true; v.loop = false; });
      setSrc(vA(), F.cur);
      setSrc(vB(), F.next);
      F.phase = F.flat ? "play" : "intro";
      F.t = 0;
      root.setAttribute("data-phase", F.phase);
      F.watch = [frameWatch(vids[0], D.fps), frameWatch(vids[1], D.fps)];
    }
    // the slate's counter, the clip marks, the label and the tiles' ink bar name clip idx (default: the one showing).
    // A clip the viewer asks for is named at once, before the change to it has started.
    function sceneUI(user, idx) {
      var cur = idx == null ? F.cur : idx;
      var sc = scenes[cur];
      F.shown = cur;
      fillWhat(whatEl, sc);
      countEls.forEach(function (e) { e.textContent = two(cur + 1) + " / " + two(N); });
      var marks = all(".v4-showcase-seg", timeBox);
      var inside = timeBox.contains(document.activeElement);
      marks.forEach(function (b, i) {
        if (i === cur) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
        b.style.setProperty("--p", i < cur ? "100%" : "0%");
        if (!inside) b.tabIndex = i === cur ? 0 : -1;        // one tab stop: the current clip's mark
      });
      poster.src = pre + sc.poster;
      updateOn(cur);
      if (user) live.textContent = "Now showing: " + sc.dataset + ", " + sc.from_text + ".";
    }
    // the clip marks: one tab stop (the current clip's mark); the arrows, Home and End move along them, Enter or
    // Space shows the clip
    function buildTimeline() {
      timeBox.textContent = "";
      scenes.forEach(function (sc, i) {
        var b = V4.el("button", "v4-showcase-seg", timeBox);
        b.type = "button";
        b.tabIndex = i === F.shown ? 0 : -1;
        b.setAttribute("aria-label", "Video " + (i + 1) + " of " + N + ": " + sc.dataset);
        V4.el("span", null, b, sc.tag).setAttribute("aria-hidden", "true");
        b.addEventListener("click", function () { go(i, true); });
      });
    }
    timeBox.addEventListener("keydown", function (e) {
      var marks = all(".v4-showcase-seg", timeBox);
      var i = marks.indexOf(document.activeElement), j = -1;
      if (i < 0) return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") j = (i + 1) % N;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = (i - 1 + N) % N;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = N - 1;
      if (j < 0) return;
      e.preventDefault();
      marks.forEach(function (b, k) { b.tabIndex = k === j ? 0 : -1; });
      marks[j].focus();
    });
    timeBox.addEventListener("focusout", function (e) {   // leaving the marks: the tab stop goes back to the current clip
      if (timeBox.contains(e.relatedTarget)) return;
      all(".v4-showcase-seg", timeBox).forEach(function (b, k) { b.tabIndex = k === F.shown ? 0 : -1; });
    });
    function go(i, user) {
      i = mod(i, N);
      if (S.mode !== "reel") return;
      if (i === F.cur && F.phase !== "morph") { F.queued = null; if (F.shown !== i) sceneUI(!!user); return; }
      if (F.phase === "morph" && i === F.next) { F.queued = null; if (F.shown !== i) sceneUI(!!user, i); return; }
      F.queued = i;
      F.user = !!user;
      if (user) sceneUI(true, i);                    // the click answers at once; the picture follows
      if (S.paused && user) setPaused(false);
      if (F.phase === "play" && vB().getAttribute("data-scene") !== String(i)) setSrc(vB(), i);
    }
    // what prev/next count from: a clip already asked for, else the one coming in mid-change, else the one showing
    function goBase() { return F.queued !== null ? F.queued : (F.phase === "morph" ? F.next : F.cur); }
    function startChange() {
      F.next = Number(vB().getAttribute("data-scene"));
      F.queued = null;
      F.phase = "morph";
      F.tm = F.user ? HAND : AUTO;
      root.setAttribute("data-phase", "change");
      F.t = 0;
      F.named = F.shown === F.next;                 // a clip asked for is named already
      F.bStarted = false;
      try { vB().currentTime = 0; } catch (e) { /* ignore */ }
      if (F.flat) {                                 // no WebGL: a cross-fade
        V4.safePlay(vB());
        F.bStarted = true;
        vB().classList.add("is-front");
        vA().classList.remove("is-front");
      }
    }
    function endChange() {
      var old = vA();
      F.a = 1 - F.a;
      F.cur = F.next;
      F.next = mod(F.cur + 1, N);
      F.phase = "play";
      root.setAttribute("data-phase", "play");
      try { old.pause(); } catch (e) { /* ignore */ }
      setSrc(old, F.next);                          // the next clip loads into the video that just left
      if (F.queued === null && F.shown !== F.cur) sceneUI(F.user);
      if (F.flat) flatFront();
      fit();                                        // the new clip may have another size
      if (F.queued === null) F.user = false;        // (a clip asked for during the change keeps the quick timing)
      if (!F.bStarted && !S.paused) V4.safePlay(vA());
    }
    function updateFeature(dt) {
      var A = vA(), B = vB(), slow = false;
      if (F.phase === "play") {
        var dur = isFinite(A.duration) && A.duration > 0 ? A.duration : framesOf(F.cur) / D.fps;
        var seg = timeBox.children[F.cur];       // (not while the marks already name a clip asked for)
        if (seg && F.shown === F.cur) seg.style.setProperty("--p", (clamp(A.currentTime / dur, 0, 1) * 100).toFixed(1) + "%");
        if (!S.paused && !S.dlg) {
          if (A.paused && !A.ended && A.readyState >= 2 && A.currentTime < dur - LEAD) V4.safePlay(A);
          var due = F.queued !== null || A.ended || A.currentTime >= dur - LEAD;
          if (F.queued !== null && B.getAttribute("data-scene") !== String(F.queued)) setSrc(B, F.queued);
          if (due && readyFor(B, Number(B.getAttribute("data-scene")))) startChange();
          else slow = (due && F.queued !== null) || A.readyState < 3;
        }
      } else if (F.phase === "intro") {
        if (F.flat) F.t = INTRO;
        else if (F.drawn && F.seen && !S.paused && !S.dlg) F.t += dt;
        slow = !F.flat && F.seen && !F.drawn;
        if (F.t >= INTRO) {
          F.phase = "play";
          root.setAttribute("data-phase", "play");
          F.force = true;
          playMedia();
        }
      } else if (F.phase === "morph") {
        var M = F.tm;
        if (!S.paused && !S.dlg) F.t += dt;
        if (!F.named && F.t >= (F.flat ? 0.3 : M.curl + M.hold * 0.5)) { F.named = true; sceneUI(F.user, F.next); }
        if (!F.flat && !F.bStarted && F.t >= M.curl + M.hold && !S.paused) { V4.safePlay(B); F.bStarted = true; }
        if (F.t >= (F.flat ? (M.quick ? 0.6 : 1.0) : total(M))) endChange();
      }
      cue.set(slow && !S.paused && !S.dlg);
    }
    function morphState() {
      var t = F.phase === "morph" ? F.t : 0;
      var bend = 0, fade = 0, psi = 0;
      if (F.phase === "intro") {                      // the closed ring, then it unrolls into the first clip
        var u = F.t / INTRO;
        bend = 1 - easeIO((F.t - 0.3) / (INTRO - 0.3));
        psi = -1.6 * (1 - easeIO(u));
        return { bend: bend, fade: 0, psiA: psi, psiB: psi };
      }
      var M = F.tm;
      if (F.phase === "morph" && !F.flat) {
        // a change asked for starts at speed (ease-out curl); the reel's own eases in
        bend = t < M.curl ? (M.quick ? easeOut : easeIO)(t / M.curl) : t < M.curl + M.hold ? 1 :
          1 - easeIO((t - M.curl - M.hold) / M.unroll);
        fade = easeIO((t - M.curl * 0.86) / (M.hold + M.curl * 0.24));   // the wipe: back seam -> front
        psi = M.spin * (M.quick ? easeOut : easeIO)(t / total(M));
      }
      return { bend: bend, fade: fade, psiA: psi, psiB: psi - M.spin };
    }

    // WebGL life cycle: created on view, dropped off view (V4.gl budget)
    function glCreate() {
      if (F.gl || F.flat) return;
      // evicted by another scene's viewer: cross-fade until this screen comes into view again
      V4.gl.claim(OWNER, { evict: function () { glDestroy(); toFlat(true); } });
      var gl = getGL(canvas);
      var P = gl && makeProgram(gl);
      if (!gl || !P) { if (gl) loseGL(gl); V4.gl.drop(OWNER); toFlat(); return; }
      F.gl = gl;
      F.prog = P;
      F.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
      F.tex = [texture(gl), texture(gl)];
      F.drawn = false;
      root.classList.add("is-gl");
      fit();
      canvas.addEventListener("webglcontextlost", onLost);
    }
    function onLost(e) { e.preventDefault(); glDestroy(); toFlat(); }
    function glDestroy() {
      if (!F.gl) return;
      canvas.removeEventListener("webglcontextlost", onLost);
      loseGL(F.gl);
      var fresh = canvas.cloneNode(false);          // a lost context cannot be had again from the same canvas
      fresh.classList.remove("is-drawn");
      canvas.parentNode.replaceChild(fresh, canvas);
      canvas = fresh;
      F.gl = null;
      F.prog = null;
      F.tex = [null, null];                         // (the context's loss frees the textures)
      if (F.scratch) { F.scratch.width = 0; F.scratch.height = 0; F.scratch = null; }
      F.fitW = 0;
      F.drawn = false;
      canvas.classList.remove("is-drawn");
      V4.gl.drop(OWNER);
    }
    function toFlat(temporary) {
      F.flat = true;
      F.tempFlat = !!temporary;
      S.flatEver = true;                            // true once the cross-fade fallback has been used
      root.classList.remove("is-gl");
      root.classList.add("is-flat");
      flatFront();
    }
    function flatFront() { vids.forEach(function (v, i) { v.classList.toggle("is-front", i === F.a); }); }
    function backToGL() {
      if (!F.tempFlat || F.phase === "morph") return;
      F.flat = false;
      F.tempFlat = false;
      root.classList.remove("is-flat");
      vids.forEach(function (v) { v.classList.remove("is-front"); });
    }
    // the drawing buffer follows the clip on the screen: <= 1.3 x its own density, <= devicePixelRatio (V4.fitCanvas)
    function fit() {
      if (!F.gl) return;
      var T = F.tex[F.a];                           // the texture's width once it holds the clip, else the data's
      var w = T && T.has ? T.w : Math.min(dims(F.cur, vA()).w || canvas.getBoundingClientRect().width,
        F.maxTex || Infinity);
      F.fitW = w;
      V4.fitCanvas(canvas, w);
      F.gl.viewport(0, 0, canvas.width, canvas.height);
      F.force = true;
    }
    function render() {
      var gl = F.gl;
      if (!gl) return;
      var m = morphState();
      var ia = F.a, ib = 1 - F.a;
      var newA = !!(F.watch[ia] && F.watch[ia].check()) || !!vids[ia].__fresh;
      var newB = m.fade > 0 && (!!(F.watch[ib] && F.watch[ib].check()) || !!vids[ib].__fresh);
      if ((newA || !F.tex[ia].has) && upload(gl, F.tex[ia], vids[ia], F.maxTex, scratch)) vids[ia].__fresh = false;
      if (m.fade > 0 && (newB || !F.tex[ib].has) && upload(gl, F.tex[ib], vids[ib], F.maxTex, scratch)) vids[ib].__fresh = false;
      if (!F.tex[ia].has) return;
      if (F.tex[ia].w !== F.fitW && F.phase !== "morph") fit();   // the file's real size differs from the data
      if (!(newA || newB || F.force || F.phase === "morph" || F.phase === "intro")) return;
      F.force = false;
      if (newA || newB) F.seed = (F.seed + 1) % 97;
      var U = F.prog.U;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, F.tex[ia].tex);
      gl.activeTexture(gl.TEXTURE1);
      var TA = F.tex[ia], TB = F.tex[ib].has ? F.tex[ib] : F.tex[ia];
      gl.bindTexture(gl.TEXTURE_2D, TB.tex);
      gl.uniform2f(U.uTexel, 1 / TA.w, 1 / TA.h);
      gl.uniform2f(U.uTexelB, 1 / TB.w, 1 / TB.h);
      gl.uniform1f(U.uPx, 2 / Math.max(1, canvas.width));
      var e = smooth(m.bend);
      gl.uniform1f(U.uBend, m.bend);
      gl.uniform1f(U.uWipe, F.tex[ib].has ? m.fade : 0);
      gl.uniform1f(U.uPsiA, m.psiA);
      gl.uniform1f(U.uPsiB, m.psiB);
      // the ring's front centre is drawn at zoom x the flat screen's density: <= 1.28 x the clip's own (and <= 1.3 x)
      var zmax = clamp(1.28 * TA.w / Math.max(1, canvas.getBoundingClientRect().width), 1, 1.3);
      var zoom = 1 + (zmax - 1) * e;
      gl.uniform1f(U.uZoom, zoom);
      // texels per drawn pixel at the front of the sheet (> 1.25: a minified clip, filtered over its footprint)
      gl.uniform1f(U.uFootA, TA.w / Math.max(1, canvas.width) / zoom);
      gl.uniform1f(U.uFootB, TB.w / Math.max(1, canvas.width) / zoom);
      gl.uniform1f(U.uTilt, 24 * PI / 180 * Math.pow(e, 1.5));
      gl.uniform1f(U.uLatMax, (90 - 44 * e) * PI / 180);
      gl.uniform1f(U.uSeed, F.seed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!F.drawn) { F.drawn = true; canvas.classList.add("is-drawn"); }
    }

    /* ---------------------------------------------------------- the loop */
    function frame(now) {
      S.raf = 0;
      if (!S.visible || document.hidden || S.mode !== "reel") return;
      var dt = S.last ? Math.min(0.05, (now - S.last) / 1000) : 0;
      S.last = now;
      moveRows(dt);
      drawTiles(false);
      updateFeature(dt);
      render();
      S.raf = requestAnimationFrame(frame);
    }
    function kick() { if (!S.raf && S.visible && !document.hidden && S.mode === "reel") { S.last = 0; S.raf = requestAnimationFrame(frame); } }

    function playMedia() {
      if (S.mode !== "reel" || S.paused || S.dlg || !S.visible || document.hidden) return;
      if (tileSrc.getAttribute("src")) V4.safePlay(tileSrc);
      if (F.phase === "play" && vA().readyState >= 1) V4.safePlay(vA());
      if (F.phase === "morph" && F.bStarted) V4.safePlay(vB());
    }
    function pauseMedia() {
      [tileSrc].concat(vids).forEach(function (v) { try { v.pause(); } catch (e) { /* ignore */ } });
    }
    function setPaused(on) {
      S.paused = on;
      pauseBtn.setAttribute("aria-pressed", on ? "true" : "false");
      pauseBtn.setAttribute("aria-label", on ? "Play the reel" : "Pause the reel");
      pauseBtn.innerHTML = on ? ICON_PLAY : ICON_PAUSE;
      root.classList.toggle("is-paused", on);
      if (on) pauseMedia(); else playMedia();
      kick();
    }

    function loadMedia() {
      if (S.near) return;
      S.near = true;
      tileSrc.muted = true;
      tileSrc.loop = true;
      tileSrc.playsInline = true;
      tileSrc.preload = "auto";
      loadTiles();
      S.tileWatch = frameWatch(tileSrc, D.fps);
      tileSrc.addEventListener("loadeddata", function () { drawTiles(true); playMedia(); });
      loadFeature();
      vids.forEach(function (v) {
        v.addEventListener("loadeddata", function () {
          if (v === vA()) { F.force = true; playMedia(); }
        });
      });
    }

    /* ---------------------------------------------------------- the dialog */
    var dlg = root.querySelector(".v4-showcase-dlg");
    var dlgT = dlg.querySelector(".v4-showcase-dlg__t");
    var dlgV = dlg.querySelector(".v4-showcase-dlg__v");
    var dlgFig = dlg.querySelector(".v4-showcase-dlg__fig");
    var dlgClock = null, dlgIdx = 0, dlgFrom = null;

    /* phones: the clip as a strip 260 px tall (css: 520 px for the whole 360 degrees) across the full width; it is
       dragged (or turned with the arrow keys) round and wraps at the back seam. The turn (PN.off: the strip's left
       edge) is kept as a share of the panorama's width, so the poster and a video of any size line up */
    var pan = dlg.querySelector(".v4-showcase-dlg__pan");
    var PN = { cx: null, off: null, raf: 0, dirty: true, drag: null, img: new Image(), watch: null };
    PN.img.decoding = "async";
    PN.img.addEventListener("load", function () { PN.dirty = true; panStart(); });
    function panOn() { return !!pan && dlg.open && phoneMq.matches; }
    function panSrc() {
      if (dlgV.readyState >= 2 && dlgV.videoWidth) return { el: dlgV, w: dlgV.videoWidth, h: dlgV.videoHeight };
      if (PN.img.complete && PN.img.naturalWidth) return { el: PN.img, w: PN.img.naturalWidth, h: PN.img.naturalHeight };
      return null;
    }
    function panShare() {                      // the share of the 360 degrees the strip shows
      var r = pan.getBoundingClientRect(), d = dims(dlgIdx, null);
      var src = panSrc() || { w: d.w || 2, h: d.h || 1 };
      return r.width * src.h / Math.max(1, r.height) / src.w;
    }
    function panAria() {
      var c = PN.off == null ? 0.5 : PN.off + panShare() / 2;
      var yaw = mod(c * 360, 360) - 180;                  // the ERP's centre column faces ahead (yaw 0)
      pan.setAttribute("aria-valuenow", String(Math.round(yaw)));
      pan.setAttribute("aria-valuetext", Math.abs(Math.round(yaw)) < 1 ? "facing ahead" : "turned " + V4.deg(yaw));
    }
    function panPaint() {
      var src = panSrc();
      if (!src) return;
      var r = pan.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      V4.fitCanvas(pan, r.width * src.h / r.height);       // buffer <= 1.3 x the source density, <= devicePixelRatio
      if (!PN.cx) PN.cx = pan.getContext("2d", { alpha: false });
      var bw = pan.width, bh = pan.height, spb = src.h / bh;   // source pixels per buffer pixel
      if (PN.off == null) PN.off = (1 - bw * spb / src.w) / 2; // opens facing ahead (the ERP's centre)
      var x0 = mod(PN.off * src.w, src.w);
      var d1 = Math.min(bw, Math.floor((src.w - x0) / spb));
      PN.cx.imageSmoothingEnabled = true;
      PN.cx.imageSmoothingQuality = "high";
      try {
        if (d1 > 0) PN.cx.drawImage(src.el, x0, 0, d1 * spb, src.h, 0, 0, d1, bh);
        if (d1 < bw) PN.cx.drawImage(src.el, 0, 0, (bw - d1) * spb, src.h, d1, 0, bw - d1, bh);
      } catch (e) { return; }
      panAria();
    }
    function panLoop() {
      PN.raf = 0;
      if (!panOn() || document.hidden) return;
      if (PN.dirty || (PN.watch && PN.watch.check())) { PN.dirty = false; panPaint(); }
      PN.raf = requestAnimationFrame(panLoop);
    }
    function panStart() {
      if (!panOn()) return;
      if (!PN.watch) PN.watch = frameWatch(dlgV, D.fps);
      PN.dirty = true;
      if (!PN.raf) PN.raf = requestAnimationFrame(panLoop);
    }
    function panBy(share) {                    // turn by a share of the 360 degrees
      if (PN.off == null) return;
      PN.off = mod(PN.off + share, 1);
      PN.dirty = true;
      dlg.classList.add("is-turned");
    }
    if (pan) {
      ["loadeddata", "seeked", "emptied"].forEach(function (n) {
        dlgV.addEventListener(n, function () { PN.dirty = true; });
      });
      pan.addEventListener("pointerdown", function (e) {
        if (e.button > 0) return;
        PN.drag = { x: e.clientX, id: e.pointerId };
        try { pan.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      });
      pan.addEventListener("pointermove", function (e) {
        if (!PN.drag || e.pointerId !== PN.drag.id) return;
        var r = pan.getBoundingClientRect();     // the strip shows panShare() of the panorama across r.width
        panBy(-(e.clientX - PN.drag.x) / Math.max(1, r.width) * panShare());
        PN.drag.x = e.clientX;
      });
      var up = function () { PN.drag = null; };
      pan.addEventListener("pointerup", up);
      pan.addEventListener("pointercancel", up);
      pan.addEventListener("keydown", function (e) {          // (before the transport's frame keys on the figure)
        var d = 0;                               // 10 degrees an arrow, 90 a page
        if (e.key === "ArrowLeft") d = -1 / 36;
        else if (e.key === "ArrowRight") d = 1 / 36;
        else if (e.key === "PageUp") d = -1 / 4;
        else if (e.key === "PageDown") d = 1 / 4;
        else if (e.key === "Home") { e.preventDefault(); e.stopPropagation(); PN.off = null; PN.dirty = true; return; }
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        panBy(d);
      });
      window.addEventListener("resize", function () { PN.dirty = true; panStart(); });
      document.addEventListener("visibilitychange", function () { if (!document.hidden) panStart(); });
    }

    function fillDlg(from) {                   // from: s into the clip to start at (the screen's own position)
      var sc = scenes[dlgIdx], d = dims(dlgIdx, null);
      fillWhat(dlgT, sc, true);
      if (pan) { PN.off = null; PN.img.src = pre + sc.poster; PN.dirty = true; }
      // the larger view: <= 1.1 x the clip's own width (css), whatever its size
      if (d.w) dlg.style.setProperty("--sc-src-w", d.w + "px");
      if (d.w && d.h) { dlgV.width = d.w; dlgV.height = d.h; }
      dlgV.poster = pre + sc.poster;
      dlgV.setAttribute("data-src", pre + sc.video);
      dlgV.setAttribute("aria-label", "PwP’s 360° video, " + sc.dataset + ", shown as a flat 360° frame");
      if (!dlgClock) {
        dlgClock = V4.Clock({ videos: [dlgV], fps: D.fps, frames: framesOf(dlgIdx) });
        // play and a slider only: V4.transport shows no read-out and speaks the position as a time
        V4.transport(dlg.querySelector(".v4-showcase-dlg__tp"), dlgClock, { name: "Playback position" });
        if (V4.loadCue) V4.loadCue(dlg.querySelector(".v4-gate")).follow(dlgClock);
      } else {
        dlgClock.setVideos([dlgV], { frames: framesOf(dlgIdx) });
        if (!V4.reduced()) dlgClock.play();
      }
      if (from > 0) dlgClock.seekFrame(Math.floor(from * D.fps + 1e-4));
      dlgClock.setVisible(true);
    }
    // where the screen is in clip i (s), so the larger view goes on from there; 0 for a clip not on the screen
    function screenTime(i) {
      var v = F.phase === "play" && i === F.cur ? vA() : F.phase === "morph" && F.bStarted && i === F.next ? vB() : null;
      return v && v.getAttribute("data-scene") === String(i) && v.readyState >= 1 ? v.currentTime || 0 : 0;
    }
    function openDlg(i, from) {
      dlgIdx = mod(i, N);
      dlgFrom = from || document.activeElement;
      var at = screenTime(dlgIdx);
      S.dlg = true;
      dlg.classList.remove("is-turned");                // the strip's "drag to turn" hint, until it is turned
      dlg.classList.remove("is-closing");
      clearTimeout(dlgShut);
      pauseMedia();
      fillDlg(at);
      if (typeof dlg.showModal === "function") { if (!dlg.open) dlg.showModal(); }
      else dlg.setAttribute("open", "");
      var pb = dlg.querySelector(".v4-play");        // Space plays / pauses, the arrows step frames from here
      if (pb) pb.focus({ preventScroll: true });
      panStart();
    }
    // closing fades the dialog out (css: .is-closing, 160 ms) and closes it when the fade ends (a timer as a
    // fallback, for a tab that renders no frames); at once under reduced motion
    var dlgShut = 0;
    function closeDlg() {
      if (!dlg.open) { dlg.removeAttribute("open"); return; }
      if (V4.reduced() || typeof dlg.close !== "function") { finishClose(); return; }
      if (dlg.classList.contains("is-closing")) return;
      dlg.classList.add("is-closing");
      dlgShut = setTimeout(finishClose, 450);
    }
    dlg.addEventListener("animationend", function (e) {
      if (e.target === dlg && e.animationName === "sc-dlg-out" && dlg.classList.contains("is-closing")) finishClose();
    });
    function finishClose() {
      clearTimeout(dlgShut);
      dlg.classList.remove("is-closing");
      if (dlg.open && typeof dlg.close === "function") dlg.close();
      else dlg.removeAttribute("open");
    }
    dlg.addEventListener("cancel", function (e) {    // Escape: the same fade
      if (V4.reduced()) return;
      e.preventDefault();
      closeDlg();
    });
    dlg.addEventListener("close", function () {
      clearTimeout(dlgShut);
      dlg.classList.remove("is-closing");
      S.dlg = false;
      if (PN.raf) { cancelAnimationFrame(PN.raf); PN.raf = 0; }
      PN.drag = null;
      if (dlgClock) { dlgClock.pause(); dlgClock.setVisible(false); }
      try { dlgV.pause(); } catch (e) { /* ignore */ }
      // let the decoder go (a 3840-wide clip holds a lot of memory); the next open loads it again from data-src
      if (dlgV.getAttribute("src")) { dlgV.removeAttribute("src"); try { dlgV.load(); } catch (e) { /* ignore */ } }
      if (dlgFrom && document.contains(dlgFrom)) { try { dlgFrom.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
      playMedia();
      kick();
    });
    dlg.querySelector(".v4-showcase-dlg__x").addEventListener("click", closeDlg);
    dlg.addEventListener("click", function (e) {             // a click on the backdrop closes
      if (e.target !== dlg) return;
      var r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeDlg();
    });
    all("[data-dlg-go]", dlg).forEach(function (b) {
      b.addEventListener("click", function () {
        dlgIdx = mod(dlgIdx + Number(b.getAttribute("data-dlg-go")), N);
        fillDlg();
        panStart();
      });
    });

    /* ---------------------------------------------------------- reduced motion: a still grid */
    function buildGrid() {
      grid.textContent = "";
      scenes.forEach(function (sc) { grid.appendChild(makeTile(sc, false, false).el); });
    }

    /* ---------------------------------------------------------- modes */
    function setMode(mode) {
      if (S.mode === mode) return;
      S.mode = mode;
      root.classList.toggle("is-grid", mode === "grid");
      gridWrap.hidden = mode !== "grid";
      if (mode === "grid") {
        pauseMedia();
        glDestroy();
        buildGrid();
        landing();
        return;
      }
      grid.textContent = "";
      buildRows();
      landing();
      if (S.visible) { loadMedia(); glCreate(); playMedia(); kick(); }
    }

    buildTimeline();
    sceneUI(false);
    pauseBtn.innerHTML = ICON_PAUSE;
    pauseBtn.addEventListener("click", function () { setPaused(!S.paused); });
    all("[data-go]", root).forEach(function (b) {
      b.addEventListener("click", function () { go(goBase() + Number(b.getAttribute("data-go")), true); });
    });
    setMode(V4.reduced() ? "grid" : "reel");

    ctx.near(function () { if (S.mode === "reel") loadMedia(); }, "500px");
    // the ring unrolls once the screen itself is in view (not when the row above it peeks in)
    // (0.5 is one of V4.view's observer thresholds: a share between two thresholds is only seen at the next one)
    V4.view(gate, function (on) { if (on) F.seen = true; }, { share: 0.5 });
    ctx.view(function (on) {
      S.visible = on;
      if (S.mode !== "reel") return;
      if (on) { loadMedia(); backToGL(); glCreate(); playMedia(); kick(); }
      else { pauseMedia(); glDestroy(); }
    }, { share: 0.12 });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) pauseMedia(); else { playMedia(); kick(); }
    });
    V4.bus.on("reduced", function (on) { setMode(on ? "grid" : "reel"); });

    /* ---------------------------------------------------------- landing
     * A jump to #showcase (skip link, the opening's scroll cue, the reel). Headline beside the screen (landscape):
     * the rows, the screen and the headline centred in the room above the page reel's band (the tiles' top edge
     * at least 8 px down); if they do not fit, the first row's tiles at the top. Headline above the stage (the
     * column): the headline AIR px from the top, or with less air above it (>= 8 px) where that is what makes the
     * whole fit; else the sentence at the top, the headline just out of view. (The page's own scroll-padding-top is
     * 0: every other jump lands on its section's top; it is still read, so the margin stays right if it changes.) */
    var stage = root.querySelector(".v4-showcase-stage");
    var head = root.querySelector(".v4-showcase-head");
    var say = root.querySelector(".v4-showcase-say");
    function landing() {
      if (S.mode !== "reel" || !stage || !head || !say) { root.style.scrollMarginTop = ""; return; }
      var vh = window.innerHeight || 800;
      var pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0, AIR = 24;
      var top = root.getBoundingClientRect().top;
      var h = head.getBoundingClientRect();
      var s = stage.getBoundingClientRect();
      var r0 = rowEls.filter(function (e) { return e.getClientRects().length; })[0];
      var rr = r0 && r0.getBoundingClientRect();
      // (a row's padding is only room for a lifted tile's shadow: it may pass under the band or the top edge)
      var tail = rowEls.length ? parseFloat(getComputedStyle(rowEls[rowEls.length - 1]).paddingBottom) || 0 : 0;
      var c1 = s.bottom - top - tail;
      var room = vh - BAND;
      var want, need;
      if (rr && h.top >= rr.bottom - 1) {                 // the headline stands beside the screen
        var c0 = rr.top - top + (parseFloat(getComputedStyle(r0).paddingTop) || 0);
        need = c1 - c0;
        want = c0 - (need + 16 <= room ? (room - need) / 2 : 8);
      } else {
        var h0 = h.top - top;
        need = c1 - h0;
        want = need + AIR <= room ? h0 - AIR : need + 8 <= room ? h0 - (room - need) : say.getBoundingClientRect().top - top - 4;
      }
      root.style.scrollMarginTop = (-Math.round(want) - pad) + "px";
    }
    root.__v4Showcase = { S: S, F: F, scenes: scenes, landing: landing };
    landing();
    if ("ResizeObserver" in window) new ResizeObserver(function () { landing(); }).observe(root);

    var rz = 0;
    window.addEventListener("resize", function () {
      if (rz) return;
      rz = requestAnimationFrame(function () {
        rz = 0;
        landing();
        if (S.mode !== "reel") return;
        var rebuild = phoneMq.matches !== S.phone || S.rows.some(function (R) {
          return R.copies < Math.ceil(R.el.clientWidth / R.setW) + 2;
        });
        if (rebuild) buildRows();
        else S.rows.forEach(function (R) { measureRow(R); R.pos = mod(R.pos, R.setW); place(R); });
        fit();
        drawTiles(true);
      });
    });
  });
})();
