/* scene-proof.js - the closing scenes of the PwP page. Plain browser script (defer, after js/v4.js and data/proof.js).
 *
 * numbers  The paper's Tables 1-3 as ranked bars. One test setting at a time; an overview row names every setting of
 *          the table (names only) and is the switch between them. Under it one sentence states the chosen setting's
 *          claim (data/proof.js: rows[].tally): in words where it holds on every metric (tally.all), with a count only
 *          where it does not (Table 2, 360-1M), then one small panel per metric (the higher-is-better metrics first, then
 *          the lower-is-better ones: tables[].show; each direction label bold in its own colour, the same in every
 *          panel; a group's claim beside its name in the accent after a check mark): the methods ranked best first whichever way the
 *          metric runs (cells[].rank), so the top row is always the best; each bar is the printed value from zero, its
 *          full length the largest value printed for that metric in that table (one scale for every setting), the
 *          printed value in an aligned column at the right with the paper's bold / underline; PwP in the accent
 *          (solid: multi-view / full-view, outlined: single-view), the best other method of a panel in sage, the rest
 *          pale sage. Under each panel: zero, and the exact gap between the claim row and the best other row
 *          (cells[].gap: a difference of two printed values with their own decimals, made by the generator).
 *          A change of setting: bars glide to their new lengths and rows travel to their new ranks; a row that moves
 *          shows its words only within a few px of its old or new place, so no two words are ever drawn over each
 *          other; methods that leave fade first, methods that arrive fade in last. Reduced motion: at once.
 *          A bar under a resting mouse or the keyboard lights its method in every panel and prints its row of the
 *          paper table in the line over the panels (in place of the setting's note, same height); a click, Enter or
 *          a tap keeps it lit; Escape, a second click or tap, or a tap outside clears it. Escape on the overview returns to the
 *          table's first setting. Chart / Table shows the paper's table (unchanged from the lead matrix; phones keep
 *          their one-metric switch there). Table and mode switches glide the figure's height.
 *          Numbers on the figure: printed values (strings), ranks and the not-all counts from the generator's rank / tally, the
 *          generator's exact gaps, and the 0 at the foot of each bar; nothing else is computed.
 * why      One published video holds the four ablation models' 1024 x 512 outputs (plus the input and reference
 *          cells, which are not shown). It is decoded once by a hidden <video> under V4.Clock, and every panel is a
 *          canvas that copies its cell when a new frame is presented: the four panels always show the same frame.
 *          The play bar is the page's shared sticky bar (.v4-stickbar, CSS only); a jump to #why lands with the
 *          panels clear of it (whyLanding: the section's scroll-margin-top).
 * cite     Copy button for the BibTeX entry (clipboard API, selection fallback); the entry's lines roll in.
 * Media URLs resolve against this script's folder, so the scenes also work from a page one folder down.
 */
(function () {
  "use strict";
  var V4 = window.V4;
  var P = window.PWP_PROOF;
  if (!V4) return;

  var doc = document;
  var clamp = V4.clamp;
  var el = V4.el;
  var HAS_VFC = typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype;
  // relative prefix from this document to the site root (the folder above js/)
  var PREFIX = (function () {
    var s = doc.currentScript;
    try {
      var root = new URL("..", s && s.src ? s.src : window.location.href).pathname;
      var dir = new URL(".", window.location.href).pathname;
      if (dir.indexOf(root) !== 0) return root;
      var depth = dir.slice(root.length).split("/").filter(Boolean).length;
      return new Array(depth + 1).join("../");
    } catch (e) { return ""; }
  })();
  function url(p) { return /^([a-z][a-z0-9+.-]*:|\/)/i.test(p) ? p : PREFIX + p; }
  function all(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }

  /* ================================================================== NUMBERS */
  var MQ_PHONE = window.matchMedia ? window.matchMedia("(max-width: 719px)") : null;
  var MQ_MID = window.matchMedia ? window.matchMedia("(max-width: 1099px)") : null;
  function layout() { return MQ_PHONE && MQ_PHONE.matches ? "phone" : MQ_MID && MQ_MID.matches ? "mid" : "wide"; }
  var MOVE_MS = 620;      // a change of setting: bars glide, rows travel to their new ranks
  var GROW_MS = 760;      // a new table, or the first time the figure is seen: bars grow from zero
  var REST_MS = 150;      // a mouse rests this long on a bar before its method lights in every panel
  // a travelling row shows its words only within GATE px of its old or new place: two rows' words (16 px boxes) then
  // stay apart by a full box at any pitch (--rh 22 px: 3 px; phones, 44 px: 6 px)
  function gateOf(rh) { return Math.max(1.5, Math.min(6, (rh - 16) / 2)); }
  function ease(p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }
  function easeOut(p) { return 1 - Math.pow(1 - p, 3); }
  function lerp(a, b, e) { return a + (b - a) * e; }

  V4.scene("numbers", function (root, ctx) {
    var D = P && P.numbers;
    var fig = root.querySelector(".v4-numbers-fig");
    if (!D || !fig) return;
    var C = "v4-numbers-";
    var MET = D.metrics, T = {};
    D.tables.forEach(function (t) { T[t.key] = t; });
    function q(s) { return fig.querySelector("." + C + s); }
    var chart = q("chart"), paper = q("paper"), stage = q("stage"), pills = q("pills"), live = q("live");
    var slate = q("slate"), hint = q("hint"), tablist = q("views"), ink = q("views__ink"), modeBox = q("mode");
    var tabs = all('[role="tab"]', tablist), ptabs = all("." + C + "ptab", paper);
    var sayEl = root.querySelector("." + C + "say");    // the sentence beside the heading: one per table, one place

    var S = {
      t: "t1", mode: "chart", set: {}, lit: null, pin: null, lay: layout(), seen: false, at: [0, 0], gen: 0,
      pm: { t1: "psnr", t2: "psnr", t3: "roterr" }, resKey: ""
    };
    D.tables.forEach(function (t) { S.set[t.key] = t.order[0]; });
    var B = null;           // the chart built for the table shown: {t, panels: [Pn], rh, leaving: [elements]}
    var lastPointer = "mouse";

    function say(s) { live.textContent = ""; setTimeout(function () { live.textContent = s; }, 30); }
    function txt(host, s) { host.appendChild(doc.createTextNode(s)); }
    function parts(host, m) {                   // a metric name with its subscripts, built without markup strings
      (MET[m].parts || [MET[m].name]).forEach(function (p) {
        if (typeof p !== "string") { el(p[0], null, host, p[1]); return; }
        var u = /^(.*?)(\s*\([^)]*\))$/.exec(p);   // a trailing unit such as " (%)" is set in the text face (.nb-u)
        if (!u) { txt(host, p); return; }
        if (u[1]) txt(host, u[1]);
        el("span", "nb-u", host, u[2]);
      });
    }
    function groupOf(t, rk) {
      for (var i = 0; i < t.groups.length; i++) if (t.groups[i].rows.indexOf(rk) >= 0) return t.groups[i];
      return null;
    }
    function methodOf(r, w) { for (var i = 0; i < r.methods.length; i++) if (r.methods[i].who === w) return r.methods[i]; return null; }
    function markOf(x, m) { return (x.mk && x.mk[m]) || ""; }
    function markWord(x, m) { var k = markOf(x, m); return k === "bold" ? " (best)" : k === "underline" ? " (second best)" : ""; }
    function fullOf(t, m) {                     // the full bar: the largest value printed for this metric in this table
      var mx = 0;
      t.order.forEach(function (rk) { t.rows[rk].methods.forEach(function (x) { mx = Math.max(mx, parseFloat(x.v[m])); }); });
      return mx;
    }
    // the order the metrics are shown in (data/proof.js tables[].show): every higher-is-better metric first, then every
    // lower-is-better one, each kind in the paper's order; tables[].cols keeps the paper's order
    function colsOf(t) { return t.show || t.cols; }
    var SVGNS = "http://www.w3.org/2000/svg";
    function tick(host) {                       // a small check mark before a claim that holds (decorative)
      var s = doc.createElementNS(SVGNS, "svg"), p = doc.createElementNS(SVGNS, "path");
      s.setAttribute("class", "nb-tick");
      s.setAttribute("viewBox", "0 0 12 12");
      s.setAttribute("aria-hidden", "true");
      s.setAttribute("focusable", "false");
      p.setAttribute("d", "M2 6.3l2.7 2.7L10.2 3.2");
      s.appendChild(p);
      host.appendChild(s);
    }
    function claimWords(t, r) { return t.who[r.tally.claim].name + (r.tally.rule === "above" ? " above every baseline" : " first"); }
    function noteOf(t, rk) {                    // the group's note without clauses about a PwP row this setting lacks
      var G = groupOf(t, rk), r = t.rows[rk];
      var names = r.methods.map(function (x) { return x.name; });
      var allNames = Object.keys(t.who).map(function (w) { return t.who[w].name; });
      return G.note.split(", ").filter(function (c) {
        return allNames.every(function (n) { return c.indexOf(n) < 0 || names.indexOf(n) >= 0; });
      }).join(", ");
    }
    function tileName(r) { return r.sub ? r.sub.replace(/ scenes$/, "") : ""; }

    /* ---------------------------------------------------------------- the frame of the chart (built once) */
    var wrap = el("div", "nb", chart);
    var over = el("div", "nb-over", wrap);           // the overview: every setting with its count; the switch
    over.setAttribute("role", "radiogroup");
    over.setAttribute("aria-label", "Test setting");
    var head = el("div", "nb-head", wrap);
    var score = el("p", "nb-score", head);           // the count of the setting shown, in words
    var key = el("p", "nb-key", head);
    key.setAttribute("aria-hidden", "true");
    var line = el("div", "nb-line", wrap);           // the setting's note, or the row of the lit method (same place)
    var note = el("p", "nb-note", line);
    var read = el("div", "nb-read", line);
    var grid = el("div", "nb-grid", wrap);
    grid.setAttribute("role", "group");

    function swatch(host, cls, text) {
      var s = el("span", "nb-ki", host);
      el("i", "nb-ks " + cls, s);
      if (text) txt(s, text);
      return s;
    }

    /* ---------------------------------------------------------------- overview: every setting, its count, the switch */
    function buildOver(t) {
      over.textContent = "";
      over.hidden = t.order.length < 2;                 // Table 3 has one setting: the sentence says it all
      if (over.hidden) return;
      t.groups.forEach(function (G) {
        var g = el("div", "nb-og", over);
        g.style.setProperty("--k", String(G.rows.length));
        var gl = el("p", "nb-ogl", g);
        el("span", "nb-ogn", gl, G.name);
        // the group's claim, only where it holds on every metric of every setting in the group (no counts here)
        var r0 = t.rows[G.rows[0]];
        // (the accent and a check mark, so it reads as the finding it is)
        if (G.rows.every(function (rk) { return t.rows[rk].tally.all && t.rows[rk].tally.claim === r0.tally.claim; })) {
          var cq = el("span", "nb-ogq", gl);
          tick(cq);
          txt(cq, claimWords(t, r0) + (r0.tally.rule === "above" ? "" : " on every metric"));
        }
        var sw = el("div", "nb-osw", g);
        G.rows.forEach(function (rk) {
          var r = t.rows[rk], on = rk === S.set[t.key];
          var b = el("button", "nb-ob", sw);       // the setting's name only
          b.type = "button";
          b.setAttribute("role", "radio");
          b.setAttribute("aria-checked", on ? "true" : "false");
          b.tabIndex = on ? 0 : -1;
          b.setAttribute("data-rk", rk);
          b.setAttribute("aria-label", r.label);
          var n = el("span", "nb-on", b, r.name);
          n.setAttribute("aria-hidden", "true");
          if (tileName(r)) el("span", "nb-os", n, " " + tileName(r));
        });
      });
    }
    var radios = V4.radios(over, function (btn) { pickSet(btn.getAttribute("data-rk"), true); });
    over.addEventListener("keydown", function (e) {     // Escape: back to the table's first setting
      if (e.key !== "Escape" || !B) return;
      var d = B.t.order[0];
      if (S.set[B.t.key] === d) return;
      e.preventDefault();
      var b = over.querySelector('[data-rk="' + d + '"]');
      if (b) { radios.select(b); b.focus(); }
    });
    function syncOver() {
      all(".nb-ob", over).forEach(function (b) {
        var on = b.getAttribute("data-rk") === S.set[S.t];
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
    }

    /* ---------------------------------------------------------------- the sentence, the key, the note */
    function buildScore(t, rk) {
      score.textContent = "";
      var r = t.rows[rk], ty = r.tally, G = groupOf(t, rk);
      function cnt(s, k) { var b = el("b", "nb-cnt", score, s); b.setAttribute("data-k", k); }
      el("span", "nb-sw-ours", score, t.who[ty.claim].name);
      var from = G.lead ? ", from one view." : t.key === "t1" ? ", from the full 360° first frame." : ".";
      if (ty.all) {                               // all of them: said in words, no count
        txt(score, (ty.rule === "above" ? " is above every baseline" : " is first") + " on every metric" + from);
        return;
      }
      if (ty.rule === "above") {                  // not all: the count, plainly
        txt(score, " is above every baseline on ");
        cnt(ty.k + " of " + ty.n, "count|" + t.key + "|" + rk);
        txt(score, " metrics" + from);
        return;
      }
      txt(score, " is first on ");
      cnt(ty.k + " of " + ty.n, "count|" + t.key + "|" + rk);
      txt(score, " metrics");
      r.methods.filter(function (x) { return x.who !== ty.claim && ty.firsts[x.who]; }).forEach(function (x, i) {
        txt(score, i ? ", " : "; ");
        el("span", x.kind === "ours" ? "nb-sw-ours" : "nb-sw-oth", score, x.name);
        txt(score, " on ");
        cnt(String(ty.firsts[x.who]), "first|" + t.key + "|" + rk + "|" + x.who);
      });
      txt(score, ".");
    }
    function buildKey(t, rk) {
      key.textContent = "";
      var r = t.rows[rk];
      r.methods.filter(function (x) { return x.kind === "ours"; }).forEach(function (x) {
        swatch(key, "is-ours" + (x.who === "pwp_sv" ? " is-sv" : ""), x.name);
      });
      var nb = r.methods.length - r.methods.filter(function (x) { return x.kind === "ours"; }).length;
      swatch(key, "is-ref", t.key === "t2" ? "best of the others" : "best baseline");
      swatch(key, "is-oth", t.key === "t2" ? "the rest" : nb > 2 ? "other baselines" : "the other baseline");
    }
    function buildNote(t, rk) {
      note.textContent = "";
      el("b", null, note, t.rows[rk].label);
      el("em", null, note, " · " + noteOf(t, rk));
    }

    /* ---------------------------------------------------------------- the panels */
    function buildGrid(t) {
      grid.textContent = "";
      var cols = colsOf(t);
      grid.className = "nb-grid nb-grid--" + cols.length;
      grid.setAttribute("aria-label", "Table " + t.no + " as ranked bars, one panel per metric, best first; arrow keys " +
        "move between bars, Enter keeps a method lit in every panel, Escape clears it");
      var panels = cols.map(function (m, pi) {
        var p = el("section", "nb-p", grid);
        p.setAttribute("data-m", m);
        var h = el("header", "nb-ph", p);
        var n = el("h3", "nb-pn", h);
        parts(n, m);
        var dn = el("span", "nb-pd " + (MET[m].dir > 0 ? "is-up" : "is-down"), h);   // one colour per direction
        el("span", "nb-pda", dn, MET[m].dir > 0 ? "↑" : "↓").setAttribute("aria-hidden", "true");
        txt(dn, MET[m].dir > 0 ? " higher is better" : " lower is better");
        var box = el("div", "nb-rows", p);
        var ft = el("div", "nb-pf", p);
        var z = el("span", "nb-z", ft, "0");
        z.setAttribute("aria-hidden", "true");
        z.setAttribute("data-k", "zero|" + t.key + "|" + m);
        var gap = el("span", "nb-gap", ft);
        return { m: m, pi: pi, el: p, box: box, gap: gap, rows: {}, order: [], full: fullOf(t, m), n: 0 };
      });
      B = { t: t, panels: panels, rh: 25, leaving: [] };
    }
    function rowH() {
      var v = parseFloat(getComputedStyle(grid).getPropertyValue("--rh"));
      return v > 0 ? v : 25;
    }

    var hoverT = 0;
    function makeRow(Pn, x) {
      var b = el("button", "nb-r", Pn.box);
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("data-who", x.who);
      var R = { b: b, who: x.who, y: 0, w: 0, to: 1, bo: 1, ro: 1, i: 0, Pn: Pn };
      R.rk = el("span", "nb-rk", b);
      R.nm = el("span", "nb-nm", b);
      el("span", "nb-nmt", R.nm, x.name);
      if (x.note) el("span", "nb-nmn", R.nm, " " + x.note);
      R.tr = el("span", "nb-tr", b);
      R.fl = el("span", "nb-fl", R.tr);
      R.v = el("span", "nb-v", b);
      b.addEventListener("pointerenter", function (e) {
        lastPointer = e.pointerType || "mouse";
        if (e.pointerType !== "mouse") return;
        clearTimeout(hoverT);
        if (S.lit === R.who) return;
        hoverT = setTimeout(function () { light(R.who); }, REST_MS);   // a sweep across the bars lights nothing
      });
      b.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") clearTimeout(hoverT); });
      b.addEventListener("pointerdown", function (e) { lastPointer = e.pointerType || "mouse"; });
      b.addEventListener("click", function () { clearTimeout(hoverT); pinIt(S.pin === R.who ? null : R.who, true); });
      b.addEventListener("focus", function () {
        S.at = [Pn.pi, R.i];
        navTab();
        var k = false;
        try { k = b.matches(":focus-visible"); } catch (x2) { k = true; }
        if (k && !S.quietFocus) light(R.who);
        S.quietFocus = false;
      });
      b.addEventListener("blur", function () {
        setTimeout(function () { if (!grid.contains(doc.activeElement) && S.lit !== S.pin) light(S.pin); }, 0);
      });
      return R;
    }
    grid.addEventListener("pointerleave", function (e) {
      if (e.pointerType !== "mouse") return;
      clearTimeout(hoverT);
      hoverT = setTimeout(function () { if (S.lit !== S.pin && !grid.contains(doc.activeElement)) light(S.pin); }, 120);
    });

    function dress(Pn, R, x, i, n, r, rk) {     // a row's words for its (new) rank; called while they are not drawn
      var t = B.t, m = Pn.m, c = r.cells[m], b = R.b, k = markOf(x, m);
      b.classList.toggle("is-ours", x.kind === "ours");
      b.classList.toggle("is-sv", x.who === "pwp_sv");
      b.classList.toggle("is-ref", x.who === c.ref);
      b.classList.toggle("is-oth", x.kind !== "ours" && x.who !== c.ref);
      b.classList.toggle("is-top", i === 0);
      R.rk.textContent = String(i + 1);
      R.rk.setAttribute("data-k", "rank|" + t.key + "|" + rk + "|" + m + "|" + x.who);
      R.v.textContent = x.v[m];
      R.v.setAttribute("data-k", t.key + "|" + rk + "|" + x.who + "|" + m);
      R.v.className = "nb-v" + (k === "bold" ? " is-bold" : k === "underline" ? " is-under" : "");
      b.setAttribute("aria-label", x.name + (x.note ? " (" + x.note + ")" : "") + "; " + MET[m].name + " " + x.v[m] +
        markWord(x, m) + "; rank " + (i + 1) + " of " + n);
      R.i = i;
      R.dressed = true;
    }
    function place(R) {
      R.b.style.transform = "translateY(" + (R.y * B.rh).toFixed(2) + "px)";
      R.fl.style.width = (Math.max(0, R.w) * 100).toFixed(3) + "%";
      R.b.style.setProperty("--to", R.to.toFixed(3));
      R.b.style.setProperty("--bo", R.bo.toFixed(3));
      R.b.style.setProperty("--ro", R.ro.toFixed(3));
    }
    function gapOf(Pn, t, rk, r) {               // the exact gap under each panel (the generator's difference)
      var g = r.cells[Pn.m].gap, h = Pn.gap;
      h.textContent = "";
      h.classList.toggle("is-behind", !g.ahead);
      el("span", "v4-sr", h, t.who[g.a].name + " is ");
      el("i", "nb-ks is-ours" + (g.a === "pwp_sv" ? " is-sv" : ""), h).setAttribute("aria-hidden", "true");
      var d = el("b", "nb-gd", h, g.d);
      d.setAttribute("data-k", "gap|" + t.key + "|" + rk + "|" + Pn.m + "|" + g.a + "|" + g.b);
      d.setAttribute("data-dir", g.ahead ? "ahead" : "behind");
      txt(h, g.ahead ? " ahead of " : " behind ");
      el("span", "nb-gn", h, t.who[g.b].name);
    }

    /* ---------------------------------------------------------------- one setting into the panels */
    var raf = 0;
    function fill(how) {
      var t = B.t, rk = S.set[t.key], r = t.rows[rk];
      var g = ++S.gen;
      cancelAnimationFrame(raf);
      B.leaving.forEach(function (e) { if (e.parentNode) e.parentNode.removeChild(e); });
      B.leaving = [];
      B.rh = rowH();
      var GATE = gateOf(B.rh);
      var pre = !S.seen && !ctx.reduced();          // before the figure is first seen, the bars wait at zero
      var anim = how !== "now" && S.seen && !ctx.reduced() && S.mode === "chart";
      var items = [];
      B.panels.forEach(function (Pn) {
        var m = Pn.m, order = r.cells[m].rank, keep = {};
        order.forEach(function (w, i) {
          var x = methodOf(r, w), R = Pn.rows[w], kind;
          if (!R) { R = Pn.rows[w] = makeRow(Pn, x); R.y = i; R.w = 0; R.dressed = false; kind = how === "grow" ? "stay" : "enter"; }
          else kind = Math.abs(R.y - i) < 0.01 ? "stay" : "move";
          keep[w] = 1;
          var w1 = pre ? 0 : parseFloat(x.v[m]) / Pn.full;
          items.push({
            R: R, kind: kind, y0: R.y, y1: i, w0: how === "grow" ? 0 : R.w, w1: w1, x: x, i: i, n: order.length, Pn: Pn,
            slot0: Math.abs(R.y - Math.round(R.y)) * B.rh <= GATE
          });
        });
        Object.keys(Pn.rows).forEach(function (w) {
          if (keep[w]) return;
          var R = Pn.rows[w];
          delete Pn.rows[w];
          R.b.tabIndex = -1;
          R.b.classList.add("is-leaving");
          R.b.setAttribute("aria-hidden", "true");
          B.leaving.push(R.b);
          items.push({ R: R, kind: "leave", y0: R.y, y1: R.y, w0: R.w, w1: R.w, ro0: R.ro });
        });
        Pn.n0 = Pn.n || order.length;
        Pn.n = order.length;
        Pn.order = order.slice();
        gapOf(Pn, t, rk, r);
      });
      buildScore(t, rk);
      buildKey(t, rk);
      buildNote(t, rk);
      syncOver();
      if (S.pin && !methodOf(r, S.pin)) S.pin = null;
      if (S.lit && !methodOf(r, S.lit)) S.lit = null;
      items.forEach(function (it) {                  // words that change in place change now: stays and arrivals
        if (it.kind === "stay" || it.kind === "enter") dress(it.Pn, it.R, it.x, it.i, it.n, r, rk);
        if (it.kind === "enter") { it.R.ro = 0; it.R.w = 0; place(it.R); }
      });
      light(S.lit || S.pin, true);
      navTab();
      function step(p) {
        var e = ease(p);
        items.forEach(function (it) {
          var R = it.R;
          if (it.kind === "leave") {
            R.ro = it.ro0 * (1 - Math.min(1, p / 0.28));
          } else if (it.kind === "enter") {
            R.y = it.y1;
            R.ro = Math.max(0, Math.min(1, (p - 0.72) / 0.28));
            R.w = lerp(0, it.w1, easeOut(Math.max(0, Math.min(1, (p - 0.5) / 0.5))));
          } else {
            R.y = lerp(it.y0, it.y1, e);
            R.w = lerp(it.w0, it.w1, how === "grow" ? easeOut(Math.max(0, Math.min(1, p * 1.12 - it.i * 0.03))) : e);
            R.ro = 1;
            if (it.kind === "move") {
              var d1 = Math.abs(R.y - it.y1) * B.rh, d0 = it.slot0 ? Math.abs(R.y - it.y0) * B.rh : 1e9;
              var d = Math.min(d0, d1);
              R.to = Math.max(0, Math.min(1, (GATE - d) / (GATE / 2)));
              R.bo = 0.3 + 0.7 * R.to;
              if (R.to === 0 && !R.dressed) dress(it.Pn, R, it.x, it.i, it.n, r, rk);
            } else { R.to = 1; R.bo = 1; }
          }
          place(R);
        });
        B.panels.forEach(function (Pn) { Pn.box.style.height = (lerp(Pn.n0, Pn.n, e) * B.rh).toFixed(2) + "px"; });
      }
      function done() {
        items.forEach(function (it) {
          var R = it.R;
          if (it.kind === "leave") { if (R.b.parentNode) R.b.parentNode.removeChild(R.b); return; }
          if (!R.dressed || it.kind === "move") dress(it.Pn, R, it.x, it.i, it.n, r, rk);
          R.y = it.y1; R.w = it.w1; R.to = 1; R.bo = 1; R.ro = 1;
          place(R);
        });
        B.leaving = [];
        B.panels.forEach(function (Pn) { Pn.box.style.height = (Pn.n * B.rh) + "px"; Pn.n0 = Pn.n; });
        light(S.lit || S.pin, true);
        navTab();
      }
      items.forEach(function (it) { if (it.kind === "move") it.R.dressed = false; });
      if (!anim) { done(); return; }
      // the first frame is the state before the change: every row at its old place (arrivals not drawn yet)
      items.forEach(function (it) {
        if (it.kind === "leave") return;
        it.R.y = it.y0;
        it.R.w = it.w0;
        if (it.kind === "enter") it.R.ro = 0;
        place(it.R);
      });
      B.panels.forEach(function (Pn) { Pn.box.style.height = (Pn.n0 * B.rh) + "px"; });
      var dur = how === "grow" ? GROW_MS : MOVE_MS, t0 = 0;
      chart.classList.add("is-moving");
      raf = requestAnimationFrame(function frame(now) {
        if (g !== S.gen) return;
        if (!t0) t0 = now;
        var p = Math.min(1, (now - t0) / dur);
        step(p);
        if (p < 1) raf = requestAnimationFrame(frame);
        else { done(); chart.classList.remove("is-moving"); }
      });
    }

    /* ---------------------------------------------------------------- one method lit in every panel, its row read out */
    function light(who, quiet) {
      S.lit = who || null;
      chart.classList.toggle("nb-has-lit", !!S.lit);
      if (B) B.panels.forEach(function (Pn) {
        Object.keys(Pn.rows).forEach(function (w) {
          Pn.rows[w].b.classList.toggle("is-lit", w === S.lit);
          Pn.rows[w].b.classList.toggle("is-pin", w === S.pin);
        });
      });
      all("tr[data-who], th[data-who], td[data-who]", paper).forEach(function (e) {
        e.classList.toggle("is-lit", !!S.lit && e.getAttribute("data-who") === S.lit);
      });
      readOut(quiet);
    }
    function renderRead(host, t, rk, x, pinned) {
      host.textContent = "";
      if (!x) return;
      var r = t.rows[rk];
      var nm = el("span", "nb-rn" + (x.kind === "ours" ? " is-ours" : ""), host);
      el("span", "nb-rnt", nm, x.name);
      if (x.note) el("span", "nb-rnote", nm, " " + x.note);
      el("span", "nb-rs", host, r.label);
      var vs = el("span", "nb-rvs", host);
      colsOf(t).forEach(function (m) {
        var c = el("span", "nb-rc", vs);
        parts(el("span", "nb-rck", c), m);
        var k = markOf(x, m);
        var v = el("span", "nb-rcv" + (k === "bold" ? " is-bold" : k === "underline" ? " is-under" : ""), c, x.v[m]);
        v.setAttribute("data-k", t.key + "|" + rk + "|" + x.who + "|" + m);
      });
      if (pinned) el("span", "nb-rx", host, S.lay === "phone" || V4.touch() ? "kept · tap it again to clear" : "kept · click it again or press Escape to clear");
    }
    function readOut(quiet) {
      if (!B) return;
      var t = B.t, rk = S.set[t.key], r = t.rows[rk];
      var x = S.lit && methodOf(r, S.lit);
      line.classList.toggle("is-read", !!x);
      renderRead(read, t, rk, x, !!x && S.pin === S.lit);
      if (x && !quiet) say(x.name + ", " + r.label + ": " + colsOf(t).map(function (m) { return MET[m].name + " " + x.v[m] + markWord(x, m); }).join(", "));
    }
    function pinIt(who, said) {
      S.pin = who || null;
      light(S.pin, !said);
      if (said && !who) say("No method lit.");
    }
    function focusRow() {                       // back to the panels after Clear or Escape, without lighting again
      var Pn = B && B.panels[S.at[0]];
      var R = Pn && Pn.rows[Pn.order[Math.min(S.at[1], Pn.order.length - 1)]];
      if (R && doc.activeElement !== R.b) { S.quietFocus = true; R.b.focus(); S.quietFocus = false; }
    }

    /* ---------------------------------------------------------------- keyboard: one stop in the panels, arrows move */
    function navTab() {
      if (!B) return;
      var any = null;
      B.panels.forEach(function (Pn, pi) {
        Pn.order.forEach(function (w, ri) {
          var R = Pn.rows[w];
          if (!R) return;
          var on = pi === S.at[0] && ri === Math.min(S.at[1], Pn.order.length - 1);
          R.b.tabIndex = on ? 0 : -1;
          if (on) any = R;
        });
      });
      if (!any && B.panels[0] && B.panels[0].rows[B.panels[0].order[0]]) B.panels[0].rows[B.panels[0].order[0]].b.tabIndex = 0;
    }
    function perRow() {                         // panels side by side in this layout
      var a = B.panels[0] && B.panels[0].el.getBoundingClientRect(), n = 1;
      B.panels.slice(1).forEach(function (Pn) { if (Math.abs(Pn.el.getBoundingClientRect().top - a.top) < 2) n++; });
      return n;
    }
    grid.addEventListener("keydown", function (e) {
      if (!B) return;
      var pi = S.at[0], ri = S.at[1], np = B.panels.length, c = perRow();
      if (e.key === "Escape") {
        if (S.pin || S.lit) { e.preventDefault(); pinIt(null, true); }
        return;
      }
      if (e.key === "ArrowDown") ri++;
      else if (e.key === "ArrowUp") ri--;
      else if (e.key === "ArrowRight") pi++;
      else if (e.key === "ArrowLeft") pi--;
      else if (e.key === "PageDown") pi += c;
      else if (e.key === "PageUp") pi -= c;
      else if (e.key === "Home") ri = 0;
      else if (e.key === "End") ri = 99;
      else return;
      e.preventDefault();
      pi = Math.max(0, Math.min(np - 1, pi));
      var Pn = B.panels[pi];
      ri = Math.max(0, Math.min(Pn.order.length - 1, ri));
      S.at = [pi, ri];
      navTab();
      var R = Pn.rows[Pn.order[ri]];
      if (R) R.b.focus();
    });
    doc.addEventListener("keydown", function (e) {      // Escape anywhere else in the figure clears the lit method
      if (e.key !== "Escape" || !fig.contains(doc.activeElement) || grid.contains(doc.activeElement) ||
          over.contains(doc.activeElement) || tablist.contains(doc.activeElement) || modeBox.contains(doc.activeElement)) return;
      if (S.pin || S.lit) { pinIt(null, true); focusRow(); }
    });
    // a tap outside the figure clears a method kept lit by a tap
    doc.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" || !S.pin || fig.contains(e.target)) return;
      pinIt(null, false);
    }, true);

    /* ---------------------------------------------------------------- reserved heights: no jump on a change of setting */
    // the sentence + key and the note / read-out line keep the height of their tallest content in this table at this
    // width (every setting's sentence and note, every method's row with its Clear button), measured where they stand
    function reserve() {
      if (!B || chart.hidden) return;
      var t = B.t, k = t.key + "|" + S.lay + "|" + wrap.clientWidth;
      if (S.resKey === k) return;
      S.resKey = k;
      head.style.minHeight = "";
      line.style.minHeight = "";
      var feet = B.panels.map(function (Pn) { Pn.gap.parentNode.style.minHeight = ""; return Pn.gap.parentNode; });
      var hh = 0, lh = 0, fh = 0, cur = S.set[t.key];
      t.order.forEach(function (rk) {
        buildScore(t, rk);
        buildKey(t, rk);
        buildNote(t, rk);
        hh = Math.max(hh, head.offsetHeight);
        lh = Math.max(lh, note.offsetHeight);
        t.rows[rk].methods.forEach(function (x) {
          renderRead(read, t, rk, x, true);
          lh = Math.max(lh, read.offsetHeight);
        });
        B.panels.forEach(function (Pn) { gapOf(Pn, t, rk, t.rows[rk]); fh = Math.max(fh, Pn.gap.parentNode.offsetHeight); });
      });
      head.style.minHeight = hh + "px";
      line.style.minHeight = lh + "px";
      feet.forEach(function (f) { f.style.minHeight = fh + "px"; });   // the gap under a panel: one height in every setting
      buildScore(t, cur);
      buildKey(t, cur);
      buildNote(t, cur);
      B.panels.forEach(function (Pn) { gapOf(Pn, t, cur, t.rows[cur]); });
      readOut(true);
    }

    /* ---------------------------------------------------------------- tables, settings, chart / table */
    function build(t) {
      chart.setAttribute("data-t", t.key);
      wrap.setAttribute("data-t", t.key);
      buildOver(t);
      buildGrid(t);
      S.resKey = "";
    }
    function pickSet(rk, said) {
      var t = B.t;
      if (!t.rows[rk] || S.set[t.key] === rk) return;
      S.set[t.key] = rk;
      clearTimeout(hoverT);
      fill("move");
      if (said) say(t.rows[rk].label + ".");
    }
    function slateText(t) {
      slate.textContent = "";
      el("b", null, slate, "Table " + t.no);
      txt(slate, " · " + t.name + " · values as printed in the paper · " + t.marks);
    }
    function hintText() {
      hint.textContent = S.mode === "table" ? "point at a row to light its method"
        : "ranked best first in every panel · bars from zero";
    }
    function moveInk() {
      var b = tabs.filter(function (x) { return x.getAttribute("aria-selected") === "true"; })[0];
      if (!b || !ink) return;
      ink.style.width = b.offsetWidth + "px";
      ink.style.transform = "translateX(" + b.offsetLeft + "px)";
    }
    // the figure's height glides from what it was (h0) to its new height; reduced motion: at once
    var rszT = 0;
    function settle() {
      clearTimeout(rszT);
      fig.classList.remove("is-resizing");
      fig.style.height = "";
    }
    function figH() { return S.seen && !ctx.reduced() ? fig.getBoundingClientRect().height : 0; }
    function glideFig(h0) {
      settle();
      if (!h0 || ctx.reduced()) return;
      var h1 = fig.getBoundingClientRect().height;
      if (Math.abs(h1 - h0) < 2) return;
      fig.style.height = h0 + "px";
      void fig.offsetHeight;
      fig.classList.add("is-resizing");
      fig.style.height = h1 + "px";
      rszT = setTimeout(settle, 460);
    }

    /* ---------------------------------------------------------------- the printed tables (unchanged): a row lights its method */
    function wireTables() {
      all("table", paper).forEach(function (tb) {
        var t3 = tb.getAttribute("data-t") === "t3";
        var heads = t3 ? all("thead th[data-who]", tb) : all("tbody tr[data-who] > th[scope=row]", tb);
        heads.forEach(function (h, i) {
          h.tabIndex = i === 0 ? 0 : -1;
          var who = t3 ? h.getAttribute("data-who") : h.parentElement.getAttribute("data-who");
          h.addEventListener("focus", function () {
            heads.forEach(function (x) { x.tabIndex = x === h ? 0 : -1; });
            light(who, true);
          });
          h.addEventListener("blur", function () { setTimeout(function () { if (heads.indexOf(doc.activeElement) < 0) light(S.pin, true); }, 0); });
          h.addEventListener("keydown", function (e) {
            var j = -1, n = heads.length, k = heads.indexOf(h);
            if (e.key === (t3 ? "ArrowRight" : "ArrowDown")) j = Math.min(k + 1, n - 1);
            else if (e.key === (t3 ? "ArrowLeft" : "ArrowUp")) j = Math.max(k - 1, 0);
            else if (e.key === "Home") j = 0;
            else if (e.key === "End") j = n - 1;
            else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pinIt(S.pin === who ? null : who, true); return; }
            else if (e.key === "Escape") { if (S.pin) { e.preventDefault(); pinIt(null, true); } return; }
            if (j < 0) return;
            e.preventDefault();
            heads[j].focus();
          });
        });
        var targets = t3 ? all("[data-who]", tb) : all("tbody tr[data-who]", tb);
        targets.forEach(function (x) {
          var who = x.getAttribute("data-who");
          x.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") light(who, true); });
          x.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") light(S.pin, true); });
          x.addEventListener("click", function (e) { if (e.pointerType !== "mouse" || lastPointer !== "mouse") pinIt(S.pin === who ? null : who, true); });
        });
        tb.addEventListener("pointerdown", function (e) { lastPointer = e.pointerType || "mouse"; }, true);
      });
    }
    function showPaper() {
      ptabs.forEach(function (p) { p.hidden = p.getAttribute("data-view") !== S.t; });
      all(".v4-numbers-t", paper).forEach(function (tb) {
        var k = tb.getAttribute("data-t");
        if (k === "t3") tb.removeAttribute("data-focus");
        else tb.setAttribute("data-focus", S.lay === "phone" ? S.pm[k] : "");
      });
      cues();
    }
    // a printed table wider than its place (phones): a quiet cue over it and a fade at the right edge
    function cues() {
      all("." + C + "tw", paper).forEach(function (tw) {
        var w = tw.querySelector(".v4-tablewrap");
        if (!w) return;
        var can = w.scrollWidth > w.clientWidth + 1;
        tw.classList.toggle("can-scroll", can);
        tw.classList.toggle("has-more", can && w.scrollLeft < w.scrollWidth - w.clientWidth - 2);
      });
    }
    all(".v4-tablewrap", paper).forEach(function (w) { w.addEventListener("scroll", cues, { passive: true }); });
    // phones, table view only: one metric of the printed table at a time (as before)
    function buildPills(t) {
      pills.textContent = "";
      pills.hidden = !!t.profile || S.lay !== "phone" || S.mode !== "table";
      if (t.profile) return;
      colsOf(t).forEach(function (m) {
        var b = el("button", null, pills);
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("data-metric", m);
        b.setAttribute("aria-checked", m === S.pm[t.key] ? "true" : "false");
        b.tabIndex = m === S.pm[t.key] ? 0 : -1;
        parts(b, m);
        el("span", "v4-sr", b, MET[m].dir > 0 ? ", higher is better" : ", lower is better");
      });
    }
    V4.radios(pills, function (btn) {
      S.pm[S.t] = btn.getAttribute("data-metric");
      showPaper();
      say(MET[S.pm[S.t]].name + ".");
    });

    function setMode(mode, said) {
      var h0 = said ? figH() : 0;
      S.mode = mode;
      fig.setAttribute("data-mode", mode);
      chart.hidden = mode !== "chart";
      paper.hidden = mode !== "table";
      buildPills(T[S.t]);
      showPaper();
      hintText();
      if (mode === "chart" && B) { reserve(); fill("now"); }
      glideFig(h0);
      if (said) say(mode === "table" ? "Table " + T[S.t].no + " as printed in the paper." : "Table " + T[S.t].no + " as ranked bars.");
    }
    var modeRadios = V4.radios(modeBox, function (btn) { setMode(btn.getAttribute("data-mode"), true); });
    modeBox.addEventListener("keydown", function (e) {     // Escape: back to the chart
      if (e.key !== "Escape" || S.mode === "chart") return;
      e.preventDefault();
      var b = modeBox.querySelector('[data-mode="chart"]');
      modeRadios.select(b);
      b.focus();
    });

    function pickTable(k, focus, said) {
      var t = T[k];
      if (!t) return;
      var h0 = k !== S.t || !B ? figH() : 0;
      tabs.forEach(function (b) {
        var on = b.getAttribute("data-view") === k;
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      });
      stage.setAttribute("aria-labelledby", "numbers-v-" + k);
      if (sayEl) sayEl.setAttribute("data-t", k);
      S.t = k;
      moveInk();
      if (S.pin && !t.who[S.pin]) S.pin = null;
      S.lit = S.pin;
      S.at = [0, 0];
      clearTimeout(hoverT);
      build(t);
      slateText(t);
      hintText();
      buildPills(t);
      showPaper();
      reserve();
      fill(h0 ? "grow" : "now");
      glideFig(h0);
      if (said) say("Table " + t.no + ", " + t.name + ".");
    }
    tabs.forEach(function (b) { b.addEventListener("click", function () { pickTable(b.getAttribute("data-view"), false, true); }); });
    tablist.addEventListener("keydown", function (e) {
      var i = tabs.indexOf(doc.activeElement);
      if (i < 0) return;
      var j = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length
        : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : e.key === "Escape" && S.t !== "t1" ? 0 : -1;
      if (j < 0) return;
      e.preventDefault();
      pickTable(tabs[j].getAttribute("data-view"), true, true);
    });

    function onLayout() {
      var lay = layout();
      if (lay === S.lay) return;
      S.lay = lay;
      buildPills(T[S.t]);
      showPaper();
      S.resKey = "";
      reserve();
      fill("now");
    }
    [MQ_PHONE, MQ_MID].forEach(function (mq) {
      if (!mq) return;
      if (mq.addEventListener) mq.addEventListener("change", onLayout);
      else if (mq.addListener) mq.addListener(onLayout);
    });
    V4.bus.on("reduced", function () { if (B && S.mode === "chart") fill("now"); });

    /* ---------------------------------------------------------------- start */
    fig.classList.add("is-live", "nb-on");
    tablist.hidden = false;
    modeBox.hidden = false;
    chart.hidden = false;
    paper.hidden = true;
    fig.setAttribute("data-mode", "chart");
    wireTables();
    pickTable("t1", false, false);
    V4.view(chart, function (on) {
      if (on && !S.seen) { S.seen = true; if (S.mode === "chart") fill("grow"); }
    }, { share: 0.2 });
    var rz = 0, lastW = stage.clientWidth;
    window.addEventListener("resize", function () {
      if (!rz) rz = requestAnimationFrame(function () {
        rz = 0;
        moveInk();
        if (stage.clientWidth !== lastW) {
          lastW = stage.clientWidth;
          if (S.mode === "chart") { reserve(); fill("now"); }
          cues();
        }
      });
    });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(function () { moveInk(); S.resKey = ""; if (S.mode === "chart") { reserve(); fill("now"); } });
    root.__v4Numbers = {
      state: S, tables: T, pickTable: pickTable, pickSet: function (rk) {
        var b = over.querySelector('[data-rk="' + rk + '"]');
        if (b) radios.select(b); else pickSet(rk, false);
      },
      setMode: function (m) { var b = modeBox.querySelector('[data-mode="' + m + '"]'); if (b) modeRadios.select(b); },
      light: light, pin: function (w) { pinIt(w || null, false); }, layout: layout, built: function () { return B; }
    };
  });

  /* ================================================================== WHY */
  /* landing: a jump to #why (the page navigation, a link, the URL) keeps the panels and their row names clear of the
   * play bar stuck at the window's foot (its top edge: innerHeight - its bottom offset - its height). The section's
   * top where they are clear there; else further down, up to where the bar sits at its rest place under the panels,
   * while the headline stays at least 16 px from the top; where the headline and the panels do not fit together,
   * the headline just out of view; never so far that the column names come closer than 8 px to the top (a window too
   * short for the grid: the first row and both row names whole, the second row's foot under the bar). Bar not
   * sticky (phones): the section's top, as every other section. Same pattern as #showcase (js/showcase-reel.js). */
  function whyLanding(root, fig) {
    var bar = fig.querySelector(".v4-why-bar"), box = fig.querySelector(".v4-why-panes");
    var mx = fig.querySelector(".v4-why-matrix"), top = root.querySelector(".v4-why-top");
    if (!bar || !box || !mx || !top) return;
    function land() {
      var bs = getComputedStyle(bar);
      if (bs.position !== "sticky") { root.style.scrollMarginTop = ""; return; }
      var pad = parseFloat(getComputedStyle(doc.documentElement).scrollPaddingTop) || 0;
      var y0 = root.getBoundingClientRect().top;
      var line = (window.innerHeight || 800) - (parseFloat(bs.bottom) || 0) - bar.getBoundingClientRect().height;
      var need = box.getBoundingClientRect().bottom - y0 - line;      // the panels' foot on the stuck bar's top edge
      var rest = need + (parseFloat(bs.marginTop) || 0);              // the bar at its rest place, crop marks clear
      var head = top.getBoundingClientRect(), h0 = head.top - y0 - 16, h1 = head.bottom - y0;
      var cap = mx.getBoundingClientRect().top - y0 - 8;
      var want = need <= h0 ? Math.min(rest, h0) : Math.min(Math.max(rest, h1), cap);
      root.style.scrollMarginTop = (-Math.max(0, Math.round(want)) - pad) + "px";
    }
    land();
    window.addEventListener("resize", land);
    if ("ResizeObserver" in window) new ResizeObserver(land).observe(root);
  }

  V4.scene("why", function (root, ctx) {
    var A = P && P.ablation;
    var fig = root.querySelector(".v4-why-fig");
    if (fig) whyLanding(root, fig);
    if (!A || !fig) return;
    var panes = fig.querySelector(".v4-why-panes");
    var CW = A.cell.w, CH = A.cell.h;
    var cells = all(".v4-why-pane", fig).map(function (p) {
      var cv = p.querySelector("canvas");
      cv.width = CW;
      cv.height = CH;
      return { key: p.getAttribute("data-cell"), cv: cv, g: cv.getContext("2d", { alpha: false }) };
    }).filter(function (c) { return A.cells[c.key]; });

    // the one decoder: kept in the render tree (invisible) so that new frames are presented
    var video = doc.createElement("video");
    video.className = "v4-why-src";
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = "none";
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("disablepictureinpicture", "");
    video.setAttribute("aria-hidden", "true");
    video.setAttribute("disablepictureinpicture", "");
    video.tabIndex = -1;
    video.setAttribute("data-src", url(A.video));
    panes.appendChild(video);

    var S = { drawn: -1, from: "", stillOk: false, visible: false, vfc: false, draws: 0, lastT: -1 };
    var still = new Image();
    still.decoding = "async";
    still.onload = function () { S.stillOk = true; if (S.from !== "video") draw(still, 0); };
    ctx.near(function () { still.src = url(A.still); }, "1400px");

    function draw(src, f) {
      cells.forEach(function (c) {
        var o = A.cells[c.key];
        c.g.drawImage(src, o[0], o[1], CW, CH, 0, 0, CW, CH);
        c.f = f;
      });
      S.drawn = f;
      S.from = src === video ? "video" : "still";
      S.draws++;
    }
    function vframe(t) { return clamp(Math.floor(t * A.fps + 1e-6), 0, A.frames - 1); }
    function ready() { return !!video.getAttribute("src") && video.readyState >= 2 && !video.seeking; }
    function paint(t) {
      if (!ready()) return;
      var ct = typeof t === "number" ? t : video.currentTime;
      draw(video, vframe(ct));
      S.lastT = ct;
    }
    function arm() {
      if (!HAS_VFC || S.vfc) return;
      S.vfc = true;
      video.requestVideoFrameCallback(function (now, meta) {
        S.vfc = false;
        paint(meta && typeof meta.mediaTime === "number" ? meta.mediaTime : undefined);
        if (S.visible) arm();
      });
    }
    ["loadeddata", "seeked"].forEach(function (ev) {
      video.addEventListener(ev, function () { paint(); if (S.visible) arm(); });
    });

    var clock = V4.Clock({ root: fig, fps: A.fps, frames: A.frames });
    clock.setVideos([video]);
    V4.transport(fig.querySelector(".v4-transport"), clock, { name: "Playback position" });
    clock.on("frame", function () { if (!clock.playing()) paint(); });
    clock.on("tick", function () {
      // without frame callbacks: copy whenever the decoder moved on
      if (!HAS_VFC && ready() && Math.abs(video.currentTime - S.lastT) > 1e-3) paint();
    });
    // the shared loading cue: a line along each panel's foot while the clip is held back by loading
    if (V4.loadCue) all(".v4-why-pane .v4-gate", fig).forEach(function (g) { V4.loadCue(g).follow(clock); });
    V4.view(fig, function (on) {
      S.visible = on;
      if (on) { arm(); paint(); }
    });

    root.__v4Why = { clock: clock, video: video, state: S, cells: cells };
  });

  /* ================================================================== CITE */
  V4.scene("cite", function (root) {
    var btn = root.querySelector(".v4-cite-copy");
    var pre = root.querySelector(".v4-cite-bib");
    var status = root.querySelector(".v4-cite-status");
    if (!btn || !pre) return;
    var lines = all(".v4-cite-l", pre);
    lines.forEach(function (l, i) { l.style.setProperty("--i", String(i)); });
    var label = btn.querySelector(".v4-cite-copy__t");
    var T = 0;
    function text() { return lines.map(function (l) { return l.textContent; }).join("\n"); }
    function selectPre() {
      var sel = window.getSelection && window.getSelection();
      if (!sel) return false;
      var r = doc.createRange();
      r.selectNodeContents(pre);
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
    function done(ok) {
      clearTimeout(T);
      btn.classList.toggle("is-done", ok);
      if (label) label.textContent = ok ? "Copied" : "Copy";
      if (status) status.textContent = ok ? "Copied to the clipboard." : "Selected: press Ctrl+C (or Cmd+C) to copy.";
      T = setTimeout(function () {
        btn.classList.remove("is-done");
        if (label) label.textContent = "Copy";
        if (status) status.textContent = "";
      }, 2600);
    }
    function fallback() {
      var ok = false;
      if (selectPre()) { try { ok = doc.execCommand("copy"); } catch (e) { ok = false; } }
      done(ok);
    }
    btn.addEventListener("click", function () {
      var t = text();
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(t).then(function () { done(true); }, fallback);
      } else fallback();
    });
    root.__v4Cite = { text: text };
  });
})();
