/* scene-look.js - two scenes of the PwP page, version 4 (plain browser script, defer, after js/v4.js and
 * data/look.js = window.PWP_LOOK).
 *
 * "Step inside" (#inside): a real 360-degree world. One of PwP's complete 360-degree clips (10 fps; the page's
 *   showcase files, any width: 1024, 2048 or 3840 px, and any length, both given per clip in data/look.js) is
 *   decoded once by a small visible <video> (the "map": the whole ERP frame, far below its native size) and drawn
 *   by one WebGL canvas into a window of 480 x 320 (for every clip, whatever its width). A drag turns
 *   the view with the hand (the longitude under the pointer stays under it) and coasts for at most a quarter of the
 *   drag; the read-out is empty at rest and shows the angles only while the viewer turns or zooms. Projections:
 *   Perspective (rectilinear, 110 degree view, zoom-in
 *   limited by the density rule), Fisheye and Little planet (stereographic: they compress pixels), with animated
 *   morphs between them; on its first entrance the world arrives as a little planet and the camera steps down into
 *   the street.
 *   Resolution rules: drawing buffer <= 1.3 x source density (V4.fitCanvas), unsharp mask,
 *   vignette and per-frame grain in the shader (V4.glsl.finish; the grain for 1024-px clips only), gentle idle pan
 *   (V4.idle). The source density is the clip's own (a 1024, 2048 or 3840 px wide ERP); a wider clip that the view
 *   shrinks a lot is drawn with N x N samples per pixel (SS_MIN). The WebGL context
 *   exists only while the scene is on screen. Scene chooser: a filmstrip (drag with inertia, arrow keys).
 * "Versus" (#versus): the comparisons with the baselines as one player with two tabs, Video -> 360 degrees and
 *   Image -> 360 degrees (a camera-crop tab, data-kind "persp", is drawn too when data/look.js carries one and the
 *   markup has its tab). 24 sampled evaluation frames at 5 fps on one frame-exact V4.Clock; every panel is named by
 *   its method only, the clips by their number only; the panels show the generated videos only. Plain <video>
 *   panels, no WebGL.
 * Media paths in data/look.js are relative to the page root; they are resolved against this script's folder, so a
 * test copy one folder down works too. Reduced motion: no autoplay, no intro, no idle pan, no morph animation.
 * No frame numbers anywhere: the transports are play + slider only, and the slider's spoken value is
 * the playback time.
 */
(function () {
  "use strict";
  var V4 = window.V4;
  var D = window.PWP_LOOK;
  if (!V4 || !D) return;

  var doc = document;
  var DEG = Math.PI / 180;
  // a view's centre never shows the ERP at more than 1.1 x its own pixel density. The density is
  // the clip's own: W / 2 pi px per radian for a W-px-wide ERP (1024 px, or 2048 px for some Step inside clips);
  // ERP_W is the width assumed while no frame of a clip is known
  var DENS_MAX = 1.1, ERP_W = 1024;
  function pxPerRad(w) { return (w || ERP_W) / (2 * Math.PI); }
  var NS = "http://www.w3.org/2000/svg";
  var HAS_RVFC = typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype;
  var BASE = (function () {
    var s = doc.currentScript && doc.currentScript.getAttribute("src");
    var m = s && s.match(/^(.*?)js\/scene-look\.js/);
    return m ? m[1] : "";
  })();
  function url(p) { return p ? BASE + p : ""; }
  var clamp = V4.clamp, lerp = V4.lerp, el = V4.el;
  function qa(root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }
  function wrap180(y) { return ((y + 180) % 360 + 360) % 360 - 180; }
  function ease(u) { return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  // a projection change answers at once: an ease-out shaped as a critically damped spring (up to speed within ~50 ms,
  // no jump on the first frame), 91 % of the way after a quarter of the time, then it settles. A picture is only "half
  // way" once the view is close to the new one, so the curve has to arrive early.
  var EASE_OUT_A = 16;
  function easeOut(u) {
    if (u >= 1) return 1;
    var a = EASE_OUT_A;
    return (1 - (1 + a * u) * Math.exp(-a * u)) / (1 - (1 + a) * Math.exp(-a));
  }
  function sv(tag, attrs, parent) {
    var e = doc.createElementNS(NS, tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  // what the slider says to assistive technology: the playback time, never a frame number
  function playText(clock) {
    return function (f) {
      var fps = clock.fps() || 10;
      return (f / fps).toFixed(1) + " of " + (clock.frames() / fps).toFixed(1) + " seconds";
    };
  }
  // V4.loadCue on a screen that shows several videos: the line stays while any of them is still coming
  function cueVideos(box, vids) {
    if (!V4.loadCue) return;
    var cue = V4.loadCue(box), wait = vids.map(function () { return false; });
    vids.forEach(function (v, i) {
      function on(x) { return function () { wait[i] = x; cue.set(wait.some(Boolean)); }; }
      ["loadstart", "waiting"].forEach(function (n) { v.addEventListener(n, on(true)); });
      ["playing", "canplay", "seeked", "error", "emptied", "abort"].forEach(function (n) { v.addEventListener(n, on(false)); });
    });
  }
  function prepVideo(v) {
    v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = "none";
    v.setAttribute("muted", ""); v.setAttribute("playsinline", ""); v.setAttribute("disablepictureinpicture", "");
    v.removeAttribute("tabindex");            // a click on a panel focuses the player around it, not the video
  }
  // R = Ry(yaw) * Rx(pitch), column-major; camera x right, y up, z forward
  function rotation(yaw, pitch) {
    var y = yaw * DEG, p = pitch * DEG;
    var cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p);
    return [cy, 0, -sy, -sy * sp, cp, -cy * sp, sy * cp, sp, cy * cp];
  }

  /* ------------------------------------------------------------ WebGL helpers */
  function getGL(canvas, alpha) {
    var attrs = { alpha: !!alpha, premultipliedAlpha: !!alpha, antialias: false, depth: false, stencil: false,
      preserveDrawingBuffer: false };
    try { return canvas.getContext("webgl", attrs) || canvas.getContext("experimental-webgl", attrs); }
    catch (e) { return null; }
  }
  function loseGL(gl) {
    try { var x = gl && gl.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); } catch (e) { /* gone */ }
  }
  function program(gl, vsrc, fsrc) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    }
    var vs = sh(gl.VERTEX_SHADER, vsrc), fs = sh(gl.FRAGMENT_SHADER, fsrc);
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
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(p, "uTex"), 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    return p;
  }
  function erpTexture(gl) {
    var t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }
  // upload an image / video frame; a power-of-two ERP repeats horizontally, which closes the seam at the back
  function texUpload(gl, T, src, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, T.tex);
    try {
      if (w !== T.w || h !== T.h) {
        var pow2 = (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, pow2 ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
        if (gl.getError() !== gl.NO_ERROR) return false;
        T.w = w; T.h = h;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGB, gl.UNSIGNED_BYTE, src);
      }
    } catch (e) { return false; }
    T.has = true;
    return true;
  }
  var VS = "attribute vec2 aPos; varying vec2 vNdc; void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }";
  var FS_HEAD = ["#ifdef GL_FRAGMENT_PRECISION_HIGH", "precision highp float;", "#else", "precision mediump float;",
    "#endif", "const float PI = 3.14159265358979;"].join("\n");

  /* ------------------------------------------------------------ a horizontal chooser strip
   * host: an overflow-x container of role="radio" buttons. Mouse: drag with inertia (a drag never also picks);
   * touch: native scrolling; keyboard: V4.radios (arrows) keeps the chosen one in view. */
  function stripScroller(host) {
    var st = null, vel = 0, raf = 0, swallow = false;
    function glide(ts0) {
      var last = ts0;
      function step(ts) {
        var dt = Math.min(0.05, (ts - last) / 1000); last = ts;
        host.scrollLeft -= vel * dt;
        vel *= Math.pow(0.9, dt * 60);
        if (Math.abs(vel) > 12) raf = requestAnimationFrame(step); else raf = 0;
      }
      raf = requestAnimationFrame(step);
    }
    host.addEventListener("pointerdown", function (e) {
      if (e.pointerType !== "mouse" || e.button) return;
      cancelAnimationFrame(raf); raf = 0; vel = 0;
      st = { id: e.pointerId, x: e.clientX, left: host.scrollLeft, lx: e.clientX, lt: performance.now(), moved: false };
    });
    host.addEventListener("pointermove", function (e) {
      if (!st || e.pointerId !== st.id) return;
      var dx = e.clientX - st.x;
      if (!st.moved) {
        if (Math.abs(dx) < 6) return;
        st.moved = true;
        host.classList.add("is-dragging");
        try { host.setPointerCapture(e.pointerId); } catch (er) { /* gone */ }
      }
      host.scrollLeft = st.left - dx;
      var now = performance.now(), dt = Math.max(1, now - st.lt) / 1000;
      vel = lerp(vel, (e.clientX - st.lx) / dt, 0.4);
      st.lx = e.clientX; st.lt = now;
    });
    function end(e) {
      if (!st || e.pointerId !== st.id) return;
      var moved = st.moved;
      st = null;
      host.classList.remove("is-dragging");
      if (moved) {
        swallow = true;
        setTimeout(function () { swallow = false; }, 0);
        if (!V4.reduced() && Math.abs(vel) > 40) glide(performance.now());
      }
    }
    host.addEventListener("pointerup", end);
    host.addEventListener("pointercancel", end);
    host.addEventListener("click", function (e) {
      if (!swallow) return;
      swallow = false; e.preventDefault(); e.stopPropagation();
    }, true);
    host.addEventListener("dragstart", function (e) { e.preventDefault(); });
    // soft edges where more frames wait beyond the visible part
    var edgeRaf = 0;
    function edges() {
      edgeRaf = 0;
      var more = host.scrollWidth > host.clientWidth + 2;
      host.classList.toggle("is-more-l", more && host.scrollLeft > 2);
      host.classList.toggle("is-more-r", more && host.scrollLeft < host.scrollWidth - host.clientWidth - 2);
    }
    function kickEdges() { if (!edgeRaf) edgeRaf = requestAnimationFrame(edges); }
    host.addEventListener("scroll", kickEdges, { passive: true });
    window.addEventListener("resize", kickEdges);
    if (window.MutationObserver) new MutationObserver(kickEdges).observe(host, { childList: true });
    kickEdges();
    return {
      edges: kickEdges,
      // bring a child into view without moving the page vertically
      show: function (child, smooth) {
        if (!child || host.scrollWidth <= host.clientWidth + 1) return;
        var hr = host.getBoundingClientRect(), cr = child.getBoundingClientRect();
        var target = host.scrollLeft + (cr.left - hr.left) - (hr.width - cr.width) / 2;
        target = clamp(target, 0, host.scrollWidth - host.clientWidth);
        if (Math.abs(target - host.scrollLeft) < 2) return;
        if (smooth && !V4.reduced() && host.scrollTo) host.scrollTo({ left: target, behavior: "smooth" });
        else host.scrollLeft = target;
      }
    };
  }

  /* ================================================================== STEP INSIDE */
  /* general perspective projection of the unit sphere from the point (0, 0, -d) onto the plane z = 1:
   * d = 0 rectilinear (a window), d = 1 stereographic (fisheye / little planet). fov spans the longer side. */
  /* uSS = N samples per axis, N > 1 only for an ERP wider than ERP_W that the view shrinks a lot (see SS_MIN): N x N
   * samples per drawing buffer pixel on a grid that spans 1.5 pixels (N = 2: +-3/8 of a pixel from its centre;
   * uPx = one buffer pixel in vNdc units; measured on sub-pixel pans, +-3/8 flickers a little less than
   * +-1/4 and is as sharp to the eye), averaged before the vignette and the grain; this is v4Finish (V4.glsl.finish)
   * with the sharpening averaged over the samples, same amounts. N = 3 or 4 for 3840-px clips, which a
   * 480 px window shrinks up to ~6 x. Otherwise one sample.
   * uGrain: the grain's amount, 0.032 (V4.glsl.finish) for clips of ERP_W px, 0 for wider ones (2048 / 3840 px): the
   * grain hides the softness of an enlarged 1024-px picture; a wider clip is shown at or below its own size, sharp,
   * with no softness to hide. There the grain shows as "snow" with vertical streaks: its hash multiplies
   * gl_FragCoord + seed x 17 (up to ~3000) by ~440 in float32, so only 3-4 bits of the fraction are left and whole
   * columns come out lighter or darker. Against an area-filtered render of the same 3840 frame: grain on 38-39 dB,
   * off 45-56 dB (the rest is the N x N grid's 1.5 px span and the unsharp mask, not aliasing; a mip-mapped WebGL 2
   * texture read with textureGrad measures the same, +-0.1 dB). */
  var ERP_LINES = [
    "vec2 erpUV(vec2 q) {",
    "  vec3 v = vec3(q.x * uHalf.x, q.y * uHalf.y, 1.0 + uD);",
    "  float vv = dot(v, v);",
    "  float ev = -uD * (1.0 + uD);",
    "  float t = (-ev + sqrt(max(ev * ev - vv * (uD * uD - 1.0), 0.0))) / vv;",
    "  vec3 d = uRot * normalize(vec3(0.0, 0.0, -uD) + t * v);",
    "  float lon = atan(d.x, d.z);",
    "  float lat = asin(clamp(d.y, -1.0, 1.0));",
    "  return vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);",
    "}"];
  var FS_INSIDE = [FS_HEAD,
    "uniform sampler2D uTex;",
    "uniform mat3 uRot;",
    "uniform vec2 uHalf;",
    "uniform float uD;",
    "uniform vec2 uTexel;",
    "uniform float uSeed;",
    "uniform float uSS;",
    "uniform vec2 uPx;",
    "uniform float uGrain;",
    "varying vec2 vNdc;",
    V4.glsl.finish].concat(ERP_LINES, [
    "void main() {",
    "  vec3 c = vec3(0.0);",
    "  if (uSS > 1.5) {",
    "    for (int i = 0; i < 4; i++) {",
    "      if (float(i) >= uSS) break;",
    "      for (int j = 0; j < 4; j++) {",
    "        if (float(j) >= uSS) break;",
    "        vec2 o = 1.5 * ((vec2(float(i), float(j)) + 0.5) / uSS - 0.5);",
    "        c += v4Sharp(uTex, erpUV(vNdc + o * uPx), uTexel, 0.42);",
    "      }",
    "    }",
    "    c /= uSS * uSS;",
    "  } else {",
    "    c = v4Sharp(uTex, erpUV(vNdc), uTexel, 0.42);",
    "  }",
    "  c = v4Vignette(c, vNdc, 0.24);",
    "  if (uGrain > 0.0) c = v4Grain(c, gl_FragCoord.xy, uSeed, uGrain);",
    "  gl_FragColor = vec4(c, 1.0);",
    "}"]).join("\n");

  // a 480 px window: at the default 110 degrees a Perspective view draws a 1024-px ERP's centre
  // at 1.03 x its own pixel density; zooming in stops where the centre reaches DENS_MAX x (about 106.5 degrees in
  // 480 px; a 2048-px ERP: at `min`, never below it); fisheye (the default) and little planet compress pixels
  var MODES = {
    perspective: { fov: 110, min: 90, max: 120, d: 0, pitch: 3, label: "perspective" },
    fisheye: { fov: 196, min: 170, max: 220, d: 1, pitch: 0, label: "fisheye" },
    planet: { fov: 250, min: 220, max: 290, d: 1, pitch: -90, label: "little planet" }
  };
  var HOME = "fisheye";                 // the projection the scene settles in
  var MORPH_MS = 800;                   // a projection change (easeOut): >= half the picture's change within 0.3 s
  var YAW_IDLE = 120;                   // the idle pan turns back here: it never rests on the ERP's back seam (yaw 180)
  // N x N samples per pixel (FS_INSIDE uSS) when the ERP is wider than ERP_W and the view's centre shrinks it by more
  // than this (ERP px per drawing buffer px; a 1024-px ERP in the home view at devicePixelRatio 1: about 1.56):
  // N = ceil(shrink / SS_MIN), 2..SS_MAX, so per sample a 2048- or 3840-px ERP shrinks no more than a 1024-px one does
  // with one sample in the same view (2048 px: N = 2 in the default views; 3840 px at dpr 1, fisheye: 5.9 x -> 4 in a
  // 480 px window, 3.9 x -> 3 in 720 px; Perspective 110 degrees in 480 px: 3.6 x -> 3); ERPs of ERP_W px are always
  // drawn with one sample
  var SS_MIN = 1.6, SS_MAX = 4;
  // the window is 480 x 320 for every clip, 3840-px ones too; the zoom limit and the sampling follow the window's
  // real width, so the density rule holds at any size. Grain: 0.032 for clips of ERP_W px, none for wider ones
  // (FS_INSIDE).
  var GRAIN = 0.032;
  // drag: inertia after release adds at most this share of the drag's own turn
  var COAST_MAX = 0.25, COAST_DECAY = 0.08;     // glide speed x COAST_DECAY per second
  var LIVE_MS = 1000;                           // the view angles stay in the read-out this long after the last input
  function samplesFor(texW, shrink) {
    return texW > ERP_W && shrink > SS_MIN ? clamp(Math.ceil(shrink / SS_MIN), 2, SS_MAX) : 1;
  }
  function maxFov(d) { return 2 * Math.acos(-clamp(d, 0, 1)) / DEG - 14; }
  function halfExtent(fov, d) {
    var a = Math.min(fov, maxFov(d)) * DEG / 2;
    return Math.sin(a) * (1 + d) / (Math.cos(a) + d);
  }
  // zoom-in limit: at the centre of a view one plane unit is one radian (every d), so a view whose longer side is L
  // CSS px draws (L / 2) / halfExtent px per radian there; keep that <= DENS_MAX x the ERP's own W / 2 pi (W = texW,
  // the clip's width)
  function fovFloor(M, L, texW) {
    var need = L / 2 / (DENS_MAX * pxPerRad(texW));
    if (!L || halfExtent(M.min, M.d) >= need) return M.min;
    if (halfExtent(M.max, M.d) < need) return M.max;
    var lo = M.min, hi = M.max;
    for (var i = 0; i < 32; i++) { var mid = (lo + hi) / 2; if (halfExtent(mid, M.d) >= need) hi = mid; else lo = mid; }
    return Math.ceil(hi * 10) / 10;
  }
  // the world direction (lon, lat in degrees) of a point of the view (nx, ny in -1..1)
  function dirAt(nx, ny, P) {
    var vx = nx * P.hx, vy = ny * P.hy, vz = 1 + P.d;
    var vv = vx * vx + vy * vy + vz * vz, ev = -P.d * (1 + P.d);
    var t = (-ev + Math.sqrt(Math.max(ev * ev - vv * (P.d * P.d - 1), 0))) / vv;
    var px = t * vx, py = t * vy, pz = -P.d + t * vz;
    var n = Math.sqrt(px * px + py * py + pz * pz) || 1;
    px /= n; py /= n; pz /= n;
    var m = P.rot;
    var wx = m[0] * px + m[3] * py + m[6] * pz, wy = m[1] * px + m[4] * py + m[7] * pz, wz = m[2] * px + m[5] * py + m[8] * pz;
    return [Math.atan2(wx, wz) / DEG, Math.asin(clamp(wy, -1, 1)) / DEG];
  }

  V4.scene("inside", function (root) {
    var I = D.inside;
    if (!I || !I.scenes || !I.scenes.length) return;
    var stage = root.querySelector(".v4-inside-stage");
    var win = root.querySelector(".v4-inside-win");
    var flat = root.querySelector(".v4-inside-flat");
    var hint = root.querySelector(".v4-inside-hint");
    var video = root.querySelector(".v4-inside-src");
    var mapBox = root.querySelector(".v4-inside-map");
    var foot = root.querySelector(".v4-inside-foot path");
    var what = root.querySelector(".v4-inside-what");
    var lookEl = root.querySelector(".v4-inside-look");
    var live = root.querySelector(".v4-inside-live");
    var modeGroup = root.querySelector(".v4-inside-mode");
    var stripHost = root.querySelector(".v4-inside-strip");
    var transportBox = root.querySelector(".v4-inside-transport");
    if (!stage || !win || !video) return;
    var FPS = I.fps;
    // each clip has its own length (sc.frames, read from the file by the data tool; clips that drop their first
    // source frames are shorter) and its own poster frame (sc.poster_frame: the frame its poster shows and the clock
    // seeks to when it is chosen); I.frames / I.poster_frame are only the defaults. The clock also caps the length at
    // the file's own once its metadata is in.
    function framesOf(sc) { return (sc && sc.frames) || I.frames || 0; }
    function posterFrame(sc) {
      var pf = sc && sc.poster_frame != null ? sc.poster_frame : (I.poster_frame || 0), n = framesOf(sc);
      return n ? Math.max(0, Math.min(pf, n - 1)) : pf;
    }
    var OWNER = "inside";

    var S = {
      i: 0, mode: HOME, yaw: 0, pitch: MODES[HOME].pitch, fov: MODES[HOME].fov, d: MODES[HOME].d, pan: 1,
      tw: null, glide: 0, drag: null, visible: false, raf: 0, last: 0, dirty: true, used: false,
      intro: false, introDone: false, G: null, glFail: false, dropT: 0, draws: 0, uploads: 0, frame: posterFrame(I.scenes[0]),
      posterImg: null, fromVideo: false, vfc: false, lastT: -1, cut: 0, liveT: 0
    };
    var idle = V4.idle({ delay: 3500, speed: 3 });
    // the grain by the clip's own width (data/look.js), so it does not come and go while a clip's 1024-px poster
    // stands in for its first frame
    function grainOf(i) { var sc = I.scenes[i]; return ((sc && sc.w) || I.w || ERP_W) > ERP_W ? 0 : GRAIN; }
    // the read-out: empty at rest (the pressed projection button names the view); the view's angles only while the
    // viewer turns or zooms
    var lookAng = null;
    if (lookEl) {
      lookEl.textContent = "";
      lookAng = el("span", "v4-inside-look__a", lookEl);
    }
    // a 2 px line along the window's foot while a clip takes longer than 250 ms to come (V4.loadCue)
    if (V4.loadCue) V4.loadCue(win).watch(video);

    /* ---- clock + transport (the map's <video> is the one decoder) */
    prepVideo(video);
    var clock = V4.Clock({ root: stage, videos: [video], fps: FPS, frames: framesOf(I.scenes[0]) });
    V4.transport(transportBox, clock, { keys: transportBox, label: playText(clock) });
    clock.on("frame", function (f) { S.frame = f; });
    clock.on("state", function (on) { if (on) kick(); });

    /* ---- the WebGL window */
    function glCreate() {
      if (S.G || S.glFail || !S.visible) return;
      if ((location.protocol === "file:" && !(window.PWP_OFFLINE_MEDIA && window.PWP_OFFLINE_MEDIA.packaged === true))) { noGL(); return; }
      V4.gl.claim(OWNER, { evict: glDestroy });
      var cv = el("canvas", "v4-inside-cv", null);
      cv.setAttribute("aria-hidden", "true");
      var gl = getGL(cv, false);
      var prog = gl && program(gl, VS, FS_INSIDE);
      if (!gl || !prog) { if (gl) loseGL(gl); V4.gl.drop(OWNER); noGL(); return; }
      win.insertBefore(cv, hint);
      S.G = {
        gl: gl, cv: cv, T: { tex: erpTexture(gl), w: 0, h: 0, has: false },
        u: {
          rot: gl.getUniformLocation(prog, "uRot"), half: gl.getUniformLocation(prog, "uHalf"),
          d: gl.getUniformLocation(prog, "uD"), texel: gl.getUniformLocation(prog, "uTexel"),
          seed: gl.getUniformLocation(prog, "uSeed"), ss: gl.getUniformLocation(prog, "uSS"),
          px: gl.getUniformLocation(prog, "uPx"), grain: gl.getUniformLocation(prog, "uGrain")
        },
        ss: false
      };
      cv.addEventListener("webglcontextlost", function (e) { e.preventDefault(); glDestroy(); });
      S.fromVideo = false;
      if (!uploadVideo()) uploadPoster();
      armVfc();
      win.classList.add("has-gl");
      S.dirty = true;
      kick();
    }
    function glDestroy() {
      clearTimeout(S.dropT);
      if (!S.G) return;
      var G = S.G;
      S.G = null;
      loseGL(G.gl);
      if (G.cv.parentNode) G.cv.parentNode.removeChild(G.cv);
      V4.gl.drop(OWNER);
      win.classList.remove("has-gl", "is-drawn");
    }
    function noGL() {
      S.glFail = true;
      win.classList.add("is-flat");
      qa(modeGroup, '[role="radio"]').forEach(function (b) { b.disabled = true; });
      if (hint) hint.lastChild.textContent = "The 360° view needs WebGL";
    }
    function uploadVideo() {
      var G = S.G;
      if (!G || video.readyState < 2 || !video.videoWidth) return false;
      if (!texUpload(G.gl, G.T, video, video.videoWidth, video.videoHeight)) { glDestroy(); noGL(); return false; }
      S.fromVideo = true;
      S.lastT = video.currentTime;
      S.uploads++;
      S.dirty = true;
      return true;
    }
    function uploadPoster() {
      var G = S.G, img = S.posterImg;
      if (!G || S.fromVideo || !img || !img.complete || !img.naturalWidth) return;
      if (texUpload(G.gl, G.T, img, img.naturalWidth, img.naturalHeight)) { S.dirty = true; kick(); }
    }
    function armVfc() {
      if (!HAS_RVFC || S.vfc || !S.G) return;
      S.vfc = true;
      video.requestVideoFrameCallback(function () {
        S.vfc = false;
        if (!S.G) return;
        if (uploadVideo()) kick();
        armVfc();
      });
    }
    ["loadeddata", "seeked"].forEach(function (ev) {
      video.addEventListener(ev, function () { if (uploadVideo()) kick(); armVfc(); });
    });
    video.addEventListener("play", armVfc);

    function params() {
      var cw = win.clientWidth || 1, ch = win.clientHeight || 1;
      var X = halfExtent(S.fov, S.d);
      return { rot: rotation(S.yaw, S.pitch), d: S.d, hx: cw >= ch ? X : X * cw / ch, hy: cw >= ch ? X * ch / cw : X,
        cw: cw, ch: ch };
    }
    function draw() {
      S.dirty = false;
      var G = S.G;
      if (!S.tw && MODES[S.mode]) { var fm = fovMin(); if (S.fov < fm) S.fov = fm; }   // the window grew (resize)
      drawFoot();
      readout();
      if (!G || !G.T.has) return;
      var gl = G.gl;
      if (gl.isContextLost()) return;
      // resolution rule: <= 1.3 x the source pixels this view spans, never above devicePixelRatio
      var span = Math.min(360, Math.min(S.fov, maxFov(S.d)));
      var fit = V4.fitCanvas(G.cv, G.T.w * span / 360);
      var P = params();
      // the view's centre: P.hx plane units (= radians there) across fit.w / 2 buffer px; the ERP: T.w / 2 pi px per radian
      var nss = samplesFor(G.T.w, G.T.w * P.hx / (Math.PI * fit.w));
      G.ss = nss > 1 ? nss : false;
      gl.viewport(0, 0, fit.w, fit.h);
      gl.uniformMatrix3fv(G.u.rot, false, new Float32Array(P.rot));
      gl.uniform2f(G.u.half, P.hx, P.hy);
      gl.uniform1f(G.u.d, S.d);
      gl.uniform2f(G.u.texel, 1 / G.T.w, 1 / G.T.h);
      gl.uniform1f(G.u.ss, nss);
      gl.uniform2f(G.u.px, 2 / fit.w, 2 / fit.h);
      gl.uniform1f(G.u.seed, (S.frame % 97) + 0.5 + S.i * 0.13);
      gl.uniform1f(G.u.grain, grainOf(S.i));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      S.draws++;
      if (!G.drawn) { G.drawn = true; win.classList.add("is-drawn"); }
    }

    /* ---- the footprint of the view on the map */
    function drawFoot() {
      if (!foot) return;
      if (S.d > 0.5 && S.pitch < -60) { foot.setAttribute("d", ""); mapBox.classList.add("is-all"); return; }
      mapBox.classList.remove("is-all");
      var P = params(), pts = [], N = 22, i;
      for (i = 0; i < N; i++) pts.push([-1 + 2 * i / N, 1]);
      for (i = 0; i < N; i++) pts.push([1, 1 - 2 * i / N]);
      for (i = 0; i < N; i++) pts.push([1 - 2 * i / N, -1]);
      for (i = 0; i < N; i++) pts.push([-1, -1 + 2 * i / N]);
      var d = "", prev = null;
      pts.forEach(function (q, k) {
        var ll = dirAt(q[0], q[1], P);
        var x = (ll[0] / 360 + 0.5) * 1024, y = (0.5 - ll[1] / 180) * 512;
        var jump = prev !== null && Math.abs(x - prev) > 512;
        d += (k === 0 || jump ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1);
        prev = x;
      });
      foot.setAttribute("d", d.indexOf("M", 1) < 0 ? d + "Z" : d);
    }
    var lastRead = "", lastAng = "";
    function readout() {
      var ang = S.mode === "planet" ? "heading " + V4.deg(S.yaw) : V4.lookText(S.yaw, S.pitch, S.fov);
      // spoken on arrow keys; named after the pressed button (during the entrance the view is still a little planet
      // while Fisheye is already pressed: never a name the button contradicts)
      var shown = S.intro ? HOME : S.mode;
      lastRead = shown === "planet" ? "little planet · " + ang : ang + " · " + MODES[shown].label;
      if (!lookEl) return;
      // the angles change on every frame of the idle pan: written only while they are shown
      if (lookEl.classList.contains("is-live") && ang !== lastAng) { lastAng = ang; lookAng.textContent = ang; }
    }
    // the viewer turned or zoomed: show the angles now, fade them out LIVE_MS after the last input (and after a glide)
    function liveRead() {
      if (!lookEl) return;
      lookEl.classList.add("is-live");
      clearTimeout(S.liveT);
      S.liveT = setTimeout(function rest() {
        if (S.drag || S.glide) { S.liveT = setTimeout(rest, LIVE_MS); return; }
        lookEl.classList.remove("is-live");
        // once faded, the empty span holds no room: the name keeps its place on the slate's line
        S.liveT = setTimeout(function () { lastAng = ""; lookAng.textContent = ""; }, 600);
      }, LIVE_MS);
      S.dirty = true;
    }
    function say(t) { if (live) live.textContent = t; }

    /* ---- motion: tweens (mode morphs, the intro, look-there), drag inertia, idle pan */
    // ez: the easing (default: ease in-out, for the entrance and look-there; a projection change passes easeOut)
    function tweenTo(to, dur, ez) {
      var from = { yaw: S.yaw, pitch: S.pitch, fov: S.fov, d: S.d };
      if (to.yaw != null) to.yaw = from.yaw + wrap180(to.yaw - from.yaw);
      if (V4.reduced() || !dur) {
        if (to.yaw != null) S.yaw = wrap180(to.yaw);
        if (to.pitch != null) S.pitch = to.pitch;
        if (to.fov != null) S.fov = to.fov;
        if (to.d != null) S.d = to.d;
        S.tw = null; S.dirty = true; kick();
        return;
      }
      S.tw = { from: from, to: to, t0: performance.now(), dur: dur, ease: ez || ease };
      kick();
    }
    function stepTween(now) {
      var T = S.tw;
      var u = clamp((now - T.t0) / T.dur, 0, 1), k = T.ease(u);
      ["yaw", "pitch", "fov", "d"].forEach(function (p) { if (T.to[p] != null) S[p] = lerp(T.from[p], T.to[p], k); });
      // keep the rectilinear view inside what it can show while it morphs
      if (S.d < 0.999) S.fov = Math.min(S.fov, maxFov(S.d));
      S.yaw = wrap180(S.yaw);
      if (u >= 1) S.tw = null;
      S.dirty = true;
    }
    // a user turn during a tween shifts both ends, so the morph goes on under the hand
    function turn(dyaw, dpitch) {
      var M = MODES[S.mode];
      S.yaw = wrap180(S.yaw + dyaw);
      if (S.tw) { S.tw.from.yaw += dyaw; if (S.tw.to.yaw != null) S.tw.to.yaw += dyaw; }
      if (dpitch && S.mode !== "planet") {
        var lim = S.mode === "perspective" ? 80 : 60;
        var np = clamp(S.pitch + dpitch, -lim, lim);
        if (S.tw) { S.tw.from.pitch += np - S.pitch; if (S.tw.to.pitch != null) S.tw.to.pitch = clamp(S.tw.to.pitch + np - S.pitch, -lim, lim); }
        S.pitch = np;
      }
      if (M && !S.tw) S.fov = clamp(S.fov, fovMin(), M.max);
      S.dirty = true;
      liveRead();
      kick();
    }
    // the narrowest view this window may show in the current mode (the zoom-in limit), by the clip's own width: its
    // decoded frames once they are on the texture, else its data entry (w), else ERP_W
    function srcW() {
      var sc = I.scenes[S.i];
      return (S.G && S.fromVideo && S.G.T.w) || (sc && sc.w) || I.w || ERP_W;
    }
    function fovMin() {
      var M = MODES[S.mode];
      return fovFloor(M, Math.max(win.clientWidth || 0, win.clientHeight || 0), srcW());
    }
    function zoom(f) {
      var M = MODES[S.mode];
      if (S.tw) return;
      var n = clamp(f, fovMin(), M.max);
      if (n === S.fov) return;
      S.fov = n; S.dirty = true; liveRead(); kick();
    }
    function touched() {
      idle.bump();
      if (!S.used) { S.used = true; win.classList.add("is-used"); }
    }

    function frame(ts) {
      S.raf = 0;
      if (!S.visible || doc.hidden) return;
      var dt = S.last ? Math.min(0.05, (ts - S.last) / 1000) : 0.016;
      S.last = ts;
      var busy = false;
      if (S.tw) { stepTween(ts); busy = true; }
      if (S.glide && !S.drag) {
        // the exact integral of the decaying speed over this step, so the whole glide is speed / ln(1 / COAST_DECAY)
        var decay = Math.pow(COAST_DECAY, dt);
        S.yaw = wrap180(S.yaw + S.glide * (1 - decay) / Math.log(1 / COAST_DECAY));
        S.glide *= decay;
        if (Math.abs(S.glide) < 0.6) S.glide = 0;
        S.dirty = true; busy = true;
      }
      if (!S.drag && !S.tw && !S.glide) {
        var a = idle.value(dt);
        if (a) {
          // back and forth within +-120 degrees (a view left beyond that drifts back towards the front)
          if (S.mode !== "planet") {
            if (S.yaw > YAW_IDLE) S.pan = -1;
            else if (S.yaw < -YAW_IDLE) S.pan = 1;
          }
          S.yaw = wrap180(S.yaw + (S.mode === "planet" ? a * 1.6 : a * S.pan));
          if (S.mode !== "planet") S.pitch += (MODES[S.mode].pitch - S.pitch) * Math.min(1, dt * 0.6);
          S.dirty = true;
        }
      }
      if (!HAS_RVFC && S.G && !video.paused && video.currentTime !== S.lastT) uploadVideo();
      if (S.dirty) draw();
      var keep = busy || !!S.drag || !V4.reduced() || !video.paused;
      if (keep) S.raf = requestAnimationFrame(frame);
    }
    function kick() { if (!S.raf && S.visible && !doc.hidden) S.raf = requestAnimationFrame(frame); }
    doc.addEventListener("visibilitychange", function () { S.last = 0; kick(); });

    /* ---- projection modes */
    function setMode(m, instant) {
      if (!MODES[m] || S.glFail) return;
      var M = MODES[m], was = S.mode;
      S.intro = false;
      S.mode = m;
      stage.setAttribute("data-mode", m);
      var to = { fov: M.fov, d: M.d };
      if (m === "planet") to.pitch = -90;
      else if (was === "planet") to.pitch = M.pitch;
      else to.pitch = clamp(S.pitch, m === "perspective" ? -80 : -60, m === "perspective" ? 80 : 60);
      tweenTo(to, instant ? 0 : MORPH_MS, easeOut);   // the entrance (1.6 s) and look-there (650 / 700 ms) keep theirs
      say("Projection: " + M.label + ".");
    }
    var modes = V4.radios(modeGroup, function (b) { touched(); setMode(b.getAttribute("data-mode")); });
    function pickMode(m) {
      var b = modeGroup.querySelector('[data-mode="' + m + '"]');
      if (b) modes.select(b, true);
    }

    /* ---- pointer on the window: drag turns (grab style), short inertia; wheel zooms once engaged; double-click resets */
    // the picture's degrees per CSS px at the view's centre (one plane unit is one radian there, for every d)
    function degPerPx() { var P = params(); return 2 * P.hx / P.cw / DEG; }
    // grab style for the turn: the longitude under the pointer stays under it. A yaw turn shifts every longitude by the
    // same angle in every projection, so the turn for a move from a to b is lon(a) - lon(b), both read in the current
    // view: exact wherever the view was taken (fisheye and perspective are not uniform: their edges are magnified,
    // so a fixed centre ratio would outrun the hand off the centre). Capped at 3 x the centre ratio (near a pole).
    // Little planet looks straight down and a turn spins it about the window's centre, where a sideways move along
    // the middle would not turn it at all: there the hand's sideways move is an arc on the horizon ring (the near,
    // lower half of the ring follows the hand exactly), the same turn wherever the planet is taken.
    function grabTurn(x0, y0, x1, y1) {
      var r = win.getBoundingClientRect();
      if (!r.width || !r.height) return 0;
      var k = degPerPx(), cap = 3 * k * Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)), d;
      if (S.mode === "planet") {
        var P = params();
        // the horizon (90 degrees off the view's axis) lies (1 + d) / d plane units from the centre
        var ring = (1 + S.d) / Math.max(S.d, 0.05) * (P.cw / 2) / P.hx;
        ring = clamp(ring, 0.25 * Math.min(P.cw, P.ch), 0.6 * Math.min(P.cw, P.ch));
        d = (x1 - x0) / ring / DEG;
      } else {
        var Q = params();
        var a = dirAt((x0 - r.left) / r.width * 2 - 1, 1 - (y0 - r.top) / r.height * 2, Q);
        var b = dirAt((x1 - r.left) / r.width * 2 - 1, 1 - (y1 - r.top) / r.height * 2, Q);
        d = wrap180(a[0] - b[0]);
      }
      return clamp(d, -cap, cap);
    }
    win.addEventListener("pointerdown", function (e) {
      if (S.glFail || (e.pointerType === "mouse" && e.button !== 0)) return;
      touched();
      S.glide = 0;
      S.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now(), v: 0,
        type: e.pointerType, moved: false, sum: 0 };
      if (e.pointerType === "mouse") { try { win.setPointerCapture(e.pointerId); } catch (er) { /* gone */ } }
      kick();
    });
    win.addEventListener("pointermove", function (e) {
      var g = S.drag;
      if (!g || e.pointerId !== g.id) return;
      var px = g.x, py = g.y, dy = e.clientY - g.y;
      g.x = e.clientX; g.y = e.clientY;
      if (!g.moved) {
        if (Math.abs(e.clientX - g.x0) + Math.abs(e.clientY - g.y0) < 4) return;
        g.moved = true;
        win.classList.add("is-dragging");
      }
      var touch = g.type === "touch";
      // touch turns only (vertical swipes scroll the page); the little planet turns with both directions of the hand
      var dyaw = grabTurn(px, touch && S.mode !== "planet" ? e.clientY : py, e.clientX, e.clientY);
      turn(dyaw, touch || S.mode === "planet" ? 0 : dy * degPerPx());
      var now = performance.now(), dt = Math.max(1, now - g.t) / 1000;
      g.v = lerp(g.v, dyaw / dt, 0.35);
      g.sum += Math.abs(dyaw);
      g.t = now;
      idle.bump();
    });
    function endDrag(e) {
      var g = S.drag;
      if (!g || e.pointerId !== g.id) return;
      S.drag = null;
      win.classList.remove("is-dragging");
      // a glide of speed v covers v / ln(1 / COAST_DECAY) degrees: capped to COAST_MAX of the drag's own turn
      if (g.moved && e.type === "pointerup" && !V4.reduced() && performance.now() - g.t < 90) {
        var vmax = Math.min(240, COAST_MAX * g.sum * Math.log(1 / COAST_DECAY));
        S.glide = clamp(g.v, -vmax, vmax);
      }
      idle.bump();
      kick();
    }
    win.addEventListener("pointerup", endDrag);
    win.addEventListener("pointercancel", endDrag);
    win.addEventListener("lostpointercapture", endDrag);
    win.addEventListener("dragstart", function (e) { e.preventDefault(); });
    win.addEventListener("wheel", function (e) {
      if (S.glFail) return;
      var engaged = doc.activeElement === win || e.ctrlKey;
      if (!engaged) return;
      e.preventDefault();
      touched();
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      zoom(S.fov * Math.exp(dy * (e.ctrlKey ? 0.01 : 0.001)));
    }, { passive: false });
    win.addEventListener("dblclick", function (e) { e.preventDefault(); touched(); resetView(); });
    function resetView() {
      var M = MODES[S.mode];
      liveRead();
      tweenTo({ yaw: 0, pitch: M.pitch, fov: M.fov, d: M.d }, 700);
      say("View reset: " + (S.mode === "planet" ? "little planet" : V4.lookText(0, M.pitch, M.fov)) + ".");
    }

    /* ---- keyboard on the window */
    win.addEventListener("keydown", function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.target !== win) return;
      var k = e.key, step = e.shiftKey ? 30 : 10, done = true;
      if (k === "ArrowLeft") turn(-step, 0);
      else if (k === "ArrowRight") turn(step, 0);
      else if (k === "ArrowUp") turn(0, step);
      else if (k === "ArrowDown") turn(0, -step);
      else if (k === "+" || k === "=") zoom(S.fov - 5);
      else if (k === "-" || k === "_") zoom(S.fov + 5);
      else if (k === "0" || k === "Home") resetView();
      else if (k === " " || k === "k" || k === "K") clock.toggle();
      else done = false;
      if (!done) return;
      e.preventDefault();
      touched();
      if (k.indexOf("Arrow") === 0 || k === "+" || k === "=" || k === "-" || k === "_") say(lastRead);
    });

    /* ---- the map: press (or drag) to look there */
    var mdrag = null;
    function mapLook(e, animate) {
      var r = mapBox.getBoundingClientRect();
      if (!r.width) return;
      var lon = ((e.clientX - r.left) / r.width - 0.5) * 360;
      var lat = (0.5 - (e.clientY - r.top) / r.height) * 180;
      var to = { yaw: lon };
      liveRead();
      if (S.mode !== "planet") to.pitch = clamp(lat, S.mode === "perspective" ? -60 : -45, S.mode === "perspective" ? 60 : 45);
      if (animate) tweenTo(to, 650);
      else {
        S.tw = null;
        S.yaw = wrap180(lon);
        if (to.pitch != null) S.pitch = to.pitch;
        S.dirty = true; kick();
      }
    }
    mapBox.addEventListener("pointerdown", function (e) {
      if (S.glFail || (e.pointerType === "mouse" && e.button !== 0)) return;
      touched(); S.glide = 0;
      e.preventDefault();
      try { win.focus({ preventScroll: true }); } catch (er) { /* old browsers */ }
      mdrag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      if (e.pointerType === "mouse") { try { mapBox.setPointerCapture(e.pointerId); } catch (er) { /* gone */ } }
    });
    mapBox.addEventListener("pointermove", function (e) {
      if (!mdrag || e.pointerId !== mdrag.id) return;
      if (!mdrag.moved && Math.abs(e.clientX - mdrag.x) + Math.abs(e.clientY - mdrag.y) < 5) return;
      mdrag.moved = true;
      mapLook(e, false);
      idle.bump();
    });
    function mapEnd(e) {
      if (!mdrag || e.pointerId !== mdrag.id) return;
      var m = mdrag;
      mdrag = null;
      if (e.type === "pointerup" && !m.moved) mapLook(e, true);
      idle.bump();
    }
    mapBox.addEventListener("pointerup", mapEnd);
    mapBox.addEventListener("pointercancel", mapEnd);

    /* ---- scenes: the filmstrip */
    var picks = I.scenes.map(function (sc, i) {
      var b = el("button", "v4-inside-pick", stripHost);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", i === 0 ? "true" : "false");
      b.setAttribute("aria-label", sc.label);        // a thumbnail names its clip only
      b.setAttribute("data-i", String(i));
      var ph = el("span", "v4-inside-pick__ph", b);
      ph.setAttribute("aria-hidden", "true");
      var roll = el("span", "v4-inside-pick__roll", ph);
      roll.style.backgroundImage = "url(\"" + url(sc.thumb) + "\")";
      var cap = el("span", "v4-inside-pick__cap", b);
      cap.setAttribute("aria-hidden", "true");
      el("b", null, cap, sc.label);
      return b;
    });
    var strip = stripScroller(stripHost);
    V4.radios(stripHost, function (b) {
      touched();
      setScene(parseInt(b.getAttribute("data-i"), 10) || 0);
      strip.show(b, true);
    });
    function setScene(i) {
      var sc = I.scenes[i];
      if (!sc) return;
      var first = S.posterImg === null;
      S.i = i;
      what.textContent = "";
      el("b", null, what, sc.dataset);
      win.setAttribute("aria-label", "PwP’s 360° video, " + sc.dataset + ". Drag or use the arrow keys to look around, plus and minus to zoom, 0 to reset, Space to play or pause.");
      video.setAttribute("data-src", url(sc.video));
      video.width = sc.w || I.w || ERP_W;              // the clip's own size (1024, 2048 or 3840 px wide)
      video.height = sc.h || I.h || ERP_W / 2;
      video.poster = url(sc.poster);
      if (flat) flat.src = url(sc.poster);
      S.fromVideo = false;
      S.posterImg = new Image();
      S.posterImg.decoding = "async";
      S.posterImg.onload = uploadPoster;
      S.posterImg.src = url(sc.poster);
      var pf = posterFrame(sc);
      clock.setVideos([video], { fps: FPS, frames: framesOf(sc) });
      clock.seekFrame(pf);
      S.frame = pf;
      if (!first && !V4.reduced()) {
        stage.classList.remove("is-cut");
        void stage.offsetWidth;
        stage.classList.add("is-cut");
        clearTimeout(S.cut);
        S.cut = setTimeout(function () { stage.classList.remove("is-cut"); }, 700);
      }
      if (!first) say(sc.dataset + ".");
      S.dirty = true;
      kick();
    }

    /* ---- on / off screen: the WebGL context lives only while the stage is (nearly) visible */
    V4.view(stage, function (on) {
      S.visible = on;
      S.last = 0;
      clearTimeout(S.dropT);
      if (on) { glCreate(); kick(); }
      else if (S.G) S.dropT = setTimeout(function () { if (!S.visible) glDestroy(); }, 1500);
    }, { share: 0.05 });
    // the entrance: the world waits as a little planet; once the window is well on screen (300 ms later), the camera
    // steps down into the street in 1.6 s (the projection switch already shows where it is going: Fisheye; the
    // read-out names no projection, so nothing contradicts it meanwhile)
    if (!V4.reduced() && "IntersectionObserver" in window) {
      S.intro = true;
      S.mode = "planet";
      S.yaw = -70; S.pitch = -90; S.fov = MODES.planet.fov; S.d = 1;
    }
    V4.view(win, function (on) {
      if (!on || S.introDone) return;
      S.introDone = true;
      if (!S.intro) return;
      setTimeout(function () {
        if (!S.intro) return;
        S.intro = false;
        S.mode = HOME;
        stage.setAttribute("data-mode", HOME);
        tweenTo({ yaw: 0, pitch: MODES[HOME].pitch, fov: MODES[HOME].fov, d: MODES[HOME].d }, V4.reduced() ? 0 : 1600);
      }, 300);
      kick();
    }, { share: 0.6 });
    V4.bus.on("reduced", function (r) {
      if (r) {
        S.glide = 0;
        if (S.intro) { S.intro = false; S.mode = HOME; stage.setAttribute("data-mode", HOME); tweenTo({ yaw: 0, pitch: MODES[HOME].pitch, fov: MODES[HOME].fov, d: MODES[HOME].d }, 0); }
        else if (S.tw) tweenTo(S.tw.to, 0);
      }
      kick();
    });
    if ("ResizeObserver" in window) new ResizeObserver(function () { S.dirty = true; kick(); }).observe(win);
    else window.addEventListener("resize", function () { S.dirty = true; kick(); });

    stage.setAttribute("data-mode", S.mode);
    if (V4.touch() && hint) hint.lastChild.textContent = "Swipe to look around";
    setScene(0);
    draw();
    // a handle on the viewer for automated checks
    root.__v4Inside = {
      clock: clock, video: video, state: S, setScene: setScene,
      setMode: function (m) { if (m === "window") m = "perspective"; pickMode(m); setMode(m); },   // "window" = perspective
      view: function () { return { yaw: S.yaw, pitch: S.pitch, fov: S.fov, d: S.d, mode: S.mode }; },
      canvas: function () { return S.G ? { w: S.G.cv.width, h: S.G.cv.height, cw: S.G.cv.clientWidth, ch: S.G.cv.clientHeight, tex: S.G.T.w, ss: S.G.ss, grain: grainOf(S.i) } : null; },
      srcW: srcW, fovMin: fovMin
    };
  });

  /* ================================================================== VERSUS */
  function drawRig(svg, cam, name) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!cam) return;
    var R = 76, Rs = R / (cam.wedge_r || 1.25);
    var g = sv("g", { transform: "translate(0 6)" }, svg);
    function p(r, a) { return [r * Math.sin(a * DEG), -r * Math.cos(a * DEG)]; }
    function f(x) { return x.toFixed(2); }
    sv("circle", { r: f(Rs), "class": "v4-versus-rig__orbit" }, g);
    var spokes = (cam.spokes || []).slice();
    if (!spokes.some(function (a) { return Math.abs(wrap180(a - cam.wedge_center)) < 12; })) spokes.push(cam.wedge_center);
    spokes.forEach(function (a) {
      if (Math.abs(wrap180(a)) < 4) return;
      var q0 = p(17, a), q1 = p(Rs, a);
      sv("line", { x1: f(q0[0]), y1: f(q0[1]), x2: f(q1[0]), y2: f(q1[1]), "class": "v4-versus-rig__spoke" }, g);
    });
    var a0 = cam.wedge[0], a1 = cam.wedge[1];
    if (a1 < a0) a1 += 360;
    var w0 = p(R, a0), w1 = p(R, a1);
    sv("path", { d: "M0 0L" + f(w0[0]) + " " + f(w0[1]) + "A" + R + " " + R + " 0 " + (a1 - a0 > 180 ? 1 : 0) + " 1 " +
      f(w1[0]) + " " + f(w1[1]) + "Z", "class": "v4-versus-rig__cam" }, g);
    var c0 = p(17, 0), c1 = p(Rs + 6, 0);
    sv("line", { x1: f(c0[0]), y1: f(c0[1]), x2: f(c1[0]), y2: f(c1[1]), "class": "v4-versus-rig__center" }, g);
    sv("rect", { x: -8.5, y: -15, width: 17, height: 30, "class": "v4-versus-rig__car" }, g);
    sv("path", { d: "M-5.5 -8h11", "class": "v4-versus-rig__glass" }, g);
    if (name) {
      var t = p(R * 0.64, cam.wedge_center);
      sv("text", { x: f(t[0]), y: f(t[1] + 4), "text-anchor": "middle", "class": "v4-versus-rig__txt" }, g).textContent = name;
    }
    svg.setAttribute("aria-label", "Camera position: the " + (name || "evaluated").toLowerCase() +
      " camera, seen from above with the car pointing up; dashed: the center view the baselines receive");
  }

  V4.scene("versus", function (root) {
    var VS = D.versus;
    var stage = root.querySelector(".v4-versus");
    if (!VS || !stage) return;
    var tabs = qa(stage, '.v4-versus-tabs [role="tab"]');
    var tabpanel = stage.querySelector(".v4-versus-panel");
    var grid = stage.querySelector(".v4-versus-grid");
    var stripHost = stage.querySelector(".v4-versus-strip");
    var what = stage.querySelector(".v4-versus-what");
    var readEl = stage.querySelector(".v4-versus-read");
    var live = stage.querySelector(".v4-versus-live");
    var transportBox = stage.querySelector(".v4-versus-transport");

    var st = { kind: "i2v", i: 0, visible: false, touched: false, revealed: false };
    var cells = [];
    var clock = V4.Clock({ root: stage, fps: VS[st.kind].fps, frames: VS[st.kind].frames, autoplay: false });
    function K() { return VS[st.kind]; }
    function scene() { return K().scenes[st.i]; }
    var tp = V4.transport(transportBox, clock, { label: playText(clock) });
    clock.on("state", function () { touch(); });

    /* ---- cells */
    function outVideos() { return cells.filter(function (c) { return c.video; }).map(function (c) { return c.video; }); }
    function buildCells() {
      cells.forEach(function (c) { if (c.el.parentNode) c.el.parentNode.removeChild(c.el); });
      var sc = scene();
      grid.classList.remove("v4-versus-grid--v2v", "v4-versus-grid--persp", "v4-versus-grid--i2v");
      grid.classList.add("v4-versus-grid--" + st.kind);
      cells = sc.panels.map(function (p) {
        var fig = el("figure", "v4-versus-cell" + (p.ours ? " is-ours" : "") + (p.id === "gt" ? " is-gt" : "") +
          (p.id === "camera" ? " is-rig" : ""), grid);
        fig.setAttribute("data-panel", p.id);
        var view = el("div", "v4-versus-view", fig);
        var c = { el: fig, id: p.id, view: view };
        if (p.id === "camera") {
          c.rig = sv("svg", { viewBox: "-160 -90 320 180", "class": "v4-versus-rig", role: "img" }, view);
        } else {
          var v = el("video", null, view);
          prepVideo(v);
          v.setAttribute("aria-label", p.label);
          c.video = v;
          cueVideos(view, [v]);
        }
        // the caption names the method, as a label on the picture (css): the name in bold, a qualifier in brackets
        // after it in plain ("PwP (multi-view)" -> "PwP multi-view"); only the camera-position diagram says how to read it
        var cap = el("figcaption", "v4-versus-cap", fig);
        var lm = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(p.label || "");
        el("b", "v4-versus-name", cap, lm ? lm[1] : p.label);
        if (lm) { cap.appendChild(doc.createTextNode(" ")); el("span", "v4-versus-q", cap, lm[2]); }
        var note = p.id === "camera" ? p.note || p.input : "";
        if (note) el("span", "v4-versus-note", cap, note);
        return c;
      });
    }
    function fillCells() {
      var sc = scene();
      cells.forEach(function (c) {
        var p = sc.panels.filter(function (q) { return q.id === c.id; })[0];
        if (!p) return;
        if (c.video) {
          c.video.setAttribute("data-src", url(p.video));
          c.video.poster = url(p.poster);
          if (c.video.getAttribute("src")) c.video.src = url(p.video);
        }
        if (c.rig) drawRig(c.rig, p.rig, sc.camera);
      });
      if (st.kind === "persp") grid.style.setProperty("--v4-versus-ar", sc.w + " / " + sc.h);
      else grid.style.removeProperty("--v4-versus-ar");
      describe();
      layout();
    }

    /* ---- sizes: the 360-degree panels span the frame at every width (never above their native width; a panel
     * stays at <= 0.7 x its 1024 px); the play bar under them holds to the foot of the window while the grid is in
     * view (css: sticky), so it is in reach while the upper panels are watched. The headline and the controls above
     * and below the grid take the grid's own width (--v4-versus-gw on the section), so their edges stand on the
     * pictures' edges. The camera-crop tab (when present) also fits its grid to the screen height. */
    function layout() {
      var sc = scene();
      var ar = st.kind === "persp" ? sc.w / sc.h : 2;
      var nat = st.kind === "persp" ? sc.w : 1024;
      var cells_n = sc.panels.length;
      var phone = window.innerWidth < 720;
      var cols = st.kind === "persp" ? (phone ? 2 : 3) : (phone ? 1 : 2);
      var rows = Math.ceil(cells_n / cols);
      var gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
      var avail = grid.parentNode.clientWidth || grid.clientWidth || 1000;
      var w = (avail - gap * (cols - 1)) / cols;
      if (!phone && st.kind === "persp") {
        var capH = 0, rowGap = parseFloat(getComputedStyle(grid).rowGap) || 18;
        // the method names under the panels (display face, ~24 px): measured, plus their margin
        qa(grid, ".v4-versus-name").forEach(function (n) { capH = Math.max(capH, n.parentNode.offsetHeight); });
        capH = (capH || 26) + 10;
        var budget = (window.innerHeight || 800) - 112;
        w = Math.min(w, ((budget - (rows - 1) * rowGap) / rows - capH) * ar);
      }
      w = Math.floor(clamp(w, 120, Math.min(nat, st.kind === "persp" ? 460 : 700)));
      grid.style.setProperty("--v4-versus-cols", String(cols));
      grid.style.setProperty("--v4-versus-cw", w + "px");
      root.style.setProperty("--v4-versus-gw", Math.min(avail, cols * w + (cols - 1) * gap) + "px");
    }
    window.addEventListener("resize", function () { layout(); });

    /* ---- words: which clip of the tab (the clips are not named), and that these are the evaluation frames */
    function describe() {
      var sc = scene();
      what.textContent = "";
      el("b", null, what, "Clip " + (st.i + 1));
      what.appendChild(doc.createTextNode(" of " + K().scenes.length +
        (sc.camera ? " · " + sc.camera.toLowerCase() + " camera" : "")));
    }
    function read() {
      if (!readEl) return;
      var t = "";
      if (st.kind === "persp") t = "One camera, cut from each method’s 360° output on the evaluation grid.";
      readEl.textContent = t;
    }
    function say(t) { if (live) live.textContent = t; }
    function tabName(t) { return t.textContent.replace(/→/g, "").replace(/\s+/g, " ").trim(); }

    /* ---- tabs */
    function selectTab(kind, focus) {
      tabs.forEach(function (t) {
        var on = t.getAttribute("data-kind") === kind;
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.tabIndex = on ? 0 : -1;
        if (on) { tabpanel.setAttribute("aria-labelledby", t.id); if (focus) t.focus(); }
      });
    }
    function setKind(kind) {
      if (kind === st.kind || !VS[kind]) return;
      st.kind = kind; st.i = 0;
      stage.setAttribute("data-kind", kind);
      buildStrip();
      buildCells();
      fillCells();
      clock.setVideos(outVideos(), { fps: K().fps, frames: K().frames });
      if (st.visible && !V4.reduced()) clock.play();
      tp.update();
      read();
      var tab = tabs.filter(function (t) { return t.getAttribute("data-kind") === kind; })[0];
      say((tab ? tabName(tab) + ": " : "") + "clip 1 of " + K().scenes.length + ".");
    }
    tabs.forEach(function (t) {
      t.addEventListener("click", function () { touch(); selectTab(t.getAttribute("data-kind")); setKind(t.getAttribute("data-kind")); });
    });
    stage.querySelector(".v4-versus-tabs").addEventListener("keydown", function (e) {
      var i = tabs.indexOf(doc.activeElement);
      if (i < 0) return;
      var j = -1;
      if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = tabs.length - 1;
      if (j < 0) return;
      e.preventDefault(); e.stopPropagation();
      touch();
      var kind = tabs[j].getAttribute("data-kind");
      selectTab(kind, true);
      setKind(kind);
    });

    /* ---- the clip strip: one even row of thumbnails, numbered only for assistive technology */
    var strip = stripScroller(stripHost);
    function buildStrip() {
      stripHost.textContent = "";
      var n = K().scenes.length;
      K().scenes.forEach(function (sc, i) {
        var b = el("button", "v4-versus-pick", stripHost);
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", i === st.i ? "true" : "false");
        b.tabIndex = i === st.i ? 0 : -1;
        b.setAttribute("data-i", String(i));
        b.setAttribute("aria-label", "Clip " + (i + 1) + " of " + n + (sc.camera ? ", " + sc.camera.toLowerCase() + " camera" : ""));
        var im = el("img", null, b);
        im.alt = ""; im.decoding = "async"; im.loading = "lazy";
        im.src = url(sc.thumb);
      });
      stripHost.scrollLeft = 0;
    }
    stripHost.addEventListener("click", function (e) {
      var b = e.target.closest('[role="radio"]');
      if (!b || !stripHost.contains(b)) return;
      touch();
      choose(b, false);
    });
    stripHost.addEventListener("keydown", function (e) {
      var list = qa(stripHost, '[role="radio"]'), i = list.indexOf(doc.activeElement), j = -1;
      if (i < 0) return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") j = (i + 1) % list.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = (i - 1 + list.length) % list.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = list.length - 1;
      if (j < 0) return;
      e.preventDefault(); e.stopPropagation();
      touch();
      choose(list[j], true);
    });
    function choose(b, focus) {
      qa(stripHost, '[role="radio"]').forEach(function (x) {
        var on = x === b;
        x.setAttribute("aria-checked", on ? "true" : "false");
        x.tabIndex = on ? 0 : -1;
      });
      if (focus) b.focus({ preventScroll: true });
      strip.show(b, true);
      setScene(parseInt(b.getAttribute("data-i"), 10) || 0);
    }
    function setScene(i) {
      if (i === st.i || !K().scenes[i]) return;
      st.i = i;
      fillCells();
      clock.setVideos(outVideos(), { keepTime: true });
      say("Clip " + (i + 1) + " of " + K().scenes.length + ".");
    }


    /* ---- on / off screen, the first entrance */
    function touch() { st.touched = true; }
    stage.addEventListener("click", touch);
    stage.addEventListener("keydown", touch);
    V4.view(stage, function (on) { st.visible = on; }, { share: 0.05 });
    // entering: the outputs play at once
    V4.view(grid, function (on) {
      if (!on || st.revealed) return;
      st.revealed = true;
      if (V4.reduced()) return;
      if (!st.touched) clock.play();
    }, { share: 0.45 });

    /* ---- start */
    stage.setAttribute("data-kind", st.kind);
    buildStrip();
    buildCells();
    fillCells();
    clock.setVideos(outVideos(), { fps: K().fps, frames: K().frames });
    read();
    tp.update();

    // a handle on the player for automated checks
    stage.__v4Versus = {
      clock: clock, state: st, setKind: function (k) { selectTab(k); setKind(k); }, setScene: setScene,
      videos: outVideos, layout: layout
    };
  });
})();
