/* pwp-offline.js - lets the page run from a folder on disk (file://), unchanged.
 *
 * Opened from disk, every file is its own origin, so a browser refuses a WebGL texture or a canvas read made from a
 * <video> or an image that is another local file. The packaged copy therefore stores the files whose pixels the
 * page reads (data/offline-media.js: wrap = videos, wrap_img = the stills drawn into the same WebGL views) next to
 * their usual path as <path>.js: the same bytes in base64, which this script turns into blob: URLs that belong to
 * the page. Nothing is re-encoded.
 *
 * The page still sets sources by path (video src / poster, image src, setAttribute, data-src): a listed path is
 * mapped to its blob URL while the element keeps reporting the path (getAttribute, .src, .poster), so the page's
 * own checks hold. Until a file's bytes are in, the element is empty (as right after a native source change),
 * play() waits and a seek is kept for when the metadata arrives. Inactive unless data/offline-media.js says
 * packaged: true.
 */
(function () {
  "use strict";
  var M = window.PWP_OFFLINE_MEDIA;
  if (!M || M.packaged !== true || !window.HTMLMediaElement || !window.URL || !window.Blob) return;

  var TYPE = {};
  (M.wrap || []).forEach(function (p) { TYPE[p] = "video/mp4"; });
  (M.wrap_img || []).forEach(function (p) {
    TYPE[p] = /\.png$/i.test(p) ? "image/png" : /\.webp$/i.test(p) ? "image/webp" : "image/jpeg";
  });
  var ROOT = document.baseURI.replace(/[?#].*$/, "").replace(/[^\/]*$/, "");   // the folder of index.html
  var has = Object.prototype.hasOwnProperty;

  var MP = HTMLMediaElement.prototype, VP = HTMLVideoElement.prototype, IP = HTMLImageElement.prototype;
  var EP = Element.prototype;
  var dSrc = Object.getOwnPropertyDescriptor(MP, "src");
  var dTime = Object.getOwnPropertyDescriptor(MP, "currentTime");
  var dPoster = Object.getOwnPropertyDescriptor(VP, "poster");
  var dImg = Object.getOwnPropertyDescriptor(IP, "src");
  if (!dSrc || !dSrc.set || !dTime || !dTime.set || !dPoster || !dPoster.set || !dImg || !dImg.set) return;
  var nPlay = MP.play, nPause = MP.pause, nLoad = MP.load;
  var nSetAttr = EP.setAttribute, nGetAttr = EP.getAttribute, nHasAttr = EP.hasAttribute, nRemAttr = EP.removeAttribute;

  var urls = {}, waiting = {}, loading = {};

  function abs(raw) { try { return new URL(raw, document.baseURI).href; } catch (e) { return raw; } }
  function relOf(v, kind) {                                 // kind: "video" or "image"
    if (v == null) return null;
    var s = String(v);
    if (!s || /^(blob|data):/i.test(s)) return null;
    var a = abs(s);
    if (a.indexOf(ROOT) !== 0) return null;
    var r = a.slice(ROOT.length).replace(/[?#].*$/, "");
    try { r = decodeURIComponent(r); } catch (e) { /* keep as is */ }
    var t = TYPE[r];
    if (!t || t.indexOf(kind) !== 0) return null;
    return r;
  }

  function fetchRes(rel, cb) {
    if (has.call(urls, rel)) { cb(urls[rel]); return; }
    (waiting[rel] = waiting[rel] || []).push(cb);
    if (loading[rel]) return;
    loading[rel] = true;
    var s = document.createElement("script");
    s.async = true;
    s.src = ROOT + rel.split("/").map(encodeURIComponent).join("/") + ".js";
    s.onerror = function () { finish(rel, null); };          // not packaged: use the file itself
    s.onload = function () { if (!has.call(urls, rel)) finish(rel, null); };
    (document.head || document.documentElement).appendChild(s);
  }
  function finish(rel, url) {
    urls[rel] = url;
    loading[rel] = false;
    var l = waiting[rel] || [];
    delete waiting[rel];
    l.forEach(function (cb) { try { cb(url); } catch (e) { if (window.console) console.error(e); } });
  }

  window.PWPOffline = {
    put: function (rel, b64) {                               // called by each <path>.js
      var bin = window.atob(b64), n = bin.length, u = new Uint8Array(n);
      for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i);
      finish(rel, URL.createObjectURL(new Blob([u], { type: TYPE[rel] || "application/octet-stream" })));
    },
    prefetch: function (rel) { if (TYPE[rel]) fetchRes(rel, function () {}); }
  };

  /* ---------------------------------------------------------------- video and audio sources */
  function abortErr() {
    try { return new DOMException("The play() request was interrupted.", "AbortError"); }
    catch (e) { var er = new Error("The play() request was interrupted."); er.name = "AbortError"; return er; }
  }
  function rejectWaiters(st, why) {
    var w = st.waiters || [];
    st.waiters = [];
    st.play = false;
    w.forEach(function (x) { x.rej(why); });
  }
  function setVirtual(el, value) {
    var rel = relOf(value, "video");
    var prev = el.__pwpOff;
    if (prev && !prev.ready) rejectWaiters(prev, abortErr());
    if (!rel) { el.__pwpOff = null; dSrc.set.call(el, value); return; }
    var st = el.__pwpOff = { raw: String(value), rel: rel, ready: false, play: false, waiters: [], time: null };
    if (has.call(urls, rel) && urls[rel]) {
      st.ready = true;
      dSrc.set.call(el, urls[rel]);
      return;
    }
    // the bytes are not in yet: drop the old picture now, as a native source change does
    if (nHasAttr.call(el, "src")) {
      nRemAttr.call(el, "src");
      try { nLoad.call(el); } catch (e) { /* ignore */ }
    }
    fetchRes(rel, function (url) {
      if (el.__pwpOff !== st) return;                         // the source changed meanwhile
      st.ready = true;
      dSrc.set.call(el, url || st.raw);
      if (st.time != null && st.time > 0) {
        var t = st.time;
        var once = function () { el.removeEventListener("loadedmetadata", once); try { dTime.set.call(el, t); } catch (e) { /* ignore */ } };
        el.addEventListener("loadedmetadata", once);
      }
      if (st.play) {
        var w = st.waiters;
        st.waiters = [];
        st.play = false;
        var p;
        try { p = nPlay.call(el); } catch (e) { w.forEach(function (x) { x.rej(e); }); return; }
        if (p && p.then) p.then(function () { w.forEach(function (x) { x.res(); }); }, function (e) { w.forEach(function (x) { x.rej(e); }); });
        else w.forEach(function (x) { x.res(); });
      }
    });
  }
  function pending(el) { var st = el.__pwpOff; return st && !st.ready ? st : null; }

  Object.defineProperty(MP, "src", {
    configurable: true, enumerable: true,
    get: function () { var st = this.__pwpOff; return st ? abs(st.raw) : dSrc.get.call(this); },
    set: function (v) { setVirtual(this, v); }
  });
  Object.defineProperty(MP, "currentTime", {
    configurable: true, enumerable: true,
    get: function () { var st = pending(this); return st ? (st.time || 0) : dTime.get.call(this); },
    set: function (t) { var st = pending(this); if (st) { st.time = +t || 0; return; } dTime.set.call(this, t); }
  });
  MP.play = function () {
    var st = pending(this);
    if (!st) return nPlay.apply(this, arguments);
    st.play = true;
    return new Promise(function (res, rej) { st.waiters.push({ res: res, rej: rej }); });
  };
  MP.pause = function () {
    var st = pending(this);
    if (st) rejectWaiters(st, abortErr());
    return nPause.apply(this, arguments);
  };
  MP.load = function () {
    if (pending(this)) return undefined;                      // it loads once its bytes are in
    return nLoad.apply(this, arguments);
  };

  /* ---------------------------------------------------------------- stills: video posters and images */
  function setStill(el, value, key, desc, attr) {
    var rel = relOf(value, "image");
    if (!rel) { el[key] = null; desc.set.call(el, value); return; }
    var st = el[key] = { raw: String(value), rel: rel };
    if (has.call(urls, rel) && urls[rel]) { desc.set.call(el, urls[rel]); return; }
    if (nHasAttr.call(el, attr)) nRemAttr.call(el, attr);
    fetchRes(rel, function (url) { if (el[key] === st) desc.set.call(el, url || st.raw); });
  }
  Object.defineProperty(VP, "poster", {
    configurable: true, enumerable: true,
    get: function () { var st = this.__pwpPoster; return st ? abs(st.raw) : dPoster.get.call(this); },
    set: function (v) { setStill(this, v, "__pwpPoster", dPoster, "poster"); }
  });
  Object.defineProperty(IP, "src", {
    configurable: true, enumerable: true,
    get: function () { var st = this.__pwpImg; return st ? abs(st.raw) : dImg.get.call(this); },
    set: function (v) { setStill(this, v, "__pwpImg", dImg, "src"); }
  });

  /* ---------------------------------------------------------------- the attribute view of the same */
  function own(el, k) {                                       // the virtual record behind attribute k, if any
    if (k === "src") return el.__pwpOff || el.__pwpImg || null;
    if (k === "poster") return el.__pwpPoster || null;
    return null;
  }
  EP.setAttribute = function (n, v) {
    var k = String(n).toLowerCase();
    if (k === "src") {
      if (this instanceof HTMLMediaElement) { setVirtual(this, v); return undefined; }
      if (this instanceof HTMLImageElement) { setStill(this, v, "__pwpImg", dImg, "src"); return undefined; }
    } else if (k === "poster" && this instanceof HTMLVideoElement) {
      setStill(this, v, "__pwpPoster", dPoster, "poster");
      return undefined;
    }
    return nSetAttr.apply(this, arguments);
  };
  EP.getAttribute = function (n) {
    if (this.__pwpOff || this.__pwpImg || this.__pwpPoster) {
      var st = own(this, String(n).toLowerCase());
      if (st) return st.raw;
    }
    return nGetAttr.apply(this, arguments);
  };
  EP.hasAttribute = function (n) {
    if ((this.__pwpOff || this.__pwpImg || this.__pwpPoster) && own(this, String(n).toLowerCase())) return true;
    return nHasAttr.apply(this, arguments);
  };
  EP.removeAttribute = function (n) {
    var k = String(n).toLowerCase();
    if (k === "src") {
      if (this.__pwpOff) { var st = this.__pwpOff; this.__pwpOff = null; if (!st.ready) rejectWaiters(st, abortErr()); }
      this.__pwpImg = null;
    } else if (k === "poster") {
      this.__pwpPoster = null;
    }
    return nRemAttr.apply(this, arguments);
  };

  // the first files a visitor meets, fetched one after another once the page has loaded
  function warm() {
    var list = (M.prefetch || []).filter(function (p) { return TYPE[p]; });
    (function next(i) {
      if (i >= list.length) return;
      fetchRes(list[i], function () { setTimeout(function () { next(i + 1); }, 60); });
    })(0);
  }
  if (document.readyState === "complete") setTimeout(warm, 0);
  else window.addEventListener("load", function () { setTimeout(warm, 0); });
})();
