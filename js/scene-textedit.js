(function () {
  "use strict";
  V4.scene("textedit", function (root) {
    var data = window.PWP_TEXTEDIT;
    var screen = root.querySelector(".v4-textedit-screen");
    var gate = root.querySelector(".v4-textedit-gate");
    var knob = root.querySelector(".v4-camctl-knob");
    var gt = root.querySelector(".v4-textedit-gt");
    var edit = root.querySelector(".v4-textedit-edit");
    var prompt = root.querySelector(".v4-textedit-prompt");
    var name = root.querySelector(".v4-textedit-name");
    var clock = V4.Clock({ root: screen, videos: [gt, edit], fps: data.fps, frames: data.frames });
    V4.transport(screen, clock);
    // the edit prompt: the words it shares with the original caption in ink, the added words in the accent
    function showPrompt(text) {
      var base = (data.base || "").replace(/[.\s]+$/, "");
      var shared = base && text.indexOf(base) === 0 ? base : "";
      prompt.textContent = "";
      if (shared) prompt.appendChild(document.createTextNode(shared));
      var added = document.createElement("mark");
      added.className = "v4-textedit-added";
      added.textContent = text.slice(shared.length);
      prompt.appendChild(added);
    }
    function choose(id) {
      var item = data.edits[id];
      showPrompt(item.prompt);
      name.textContent = item.label;
      var path = "videos/textedit/scene_01/" + id + ".mp4";
      if (edit.getAttribute("data-src") === path) return;
      edit.pause();
      edit.removeAttribute("src");
      edit.setAttribute("data-src", path);
      edit.poster = "img/textedit/scene_01/" + id + ".jpg";
      clock.setVideos([gt, edit], { keepTime: true });
    }
    V4.radios(root.querySelector(".v4-textedit-switch"), function (button) { choose(button.getAttribute("data-edit")); });
    choose("cloudy");
    var position = 50;
    function setPosition(value) {
      position = V4.clamp(value, 0, 100);
      gate.style.setProperty("--v4-camctl-cut", position + "%");
      knob.setAttribute("aria-valuenow", String(Math.round(position)));
      knob.setAttribute("aria-valuetext", "divider at " + Math.round(position) + " percent");
    }
    function move(event) {
      var rect = gate.getBoundingClientRect();
      setPosition((event.clientX - rect.left) / rect.width * 100);
    }
    knob.addEventListener("pointerdown", function (event) {
      event.preventDefault();
      knob.setPointerCapture(event.pointerId);
      move(event);
    });
    knob.addEventListener("pointermove", function (event) { if (knob.hasPointerCapture(event.pointerId)) move(event); });
    knob.addEventListener("keydown", function (event) {
      var delta = event.key === "ArrowRight" || event.key === "ArrowUp" ? 5 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -5 : 0;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      setPosition(position + delta);
    });
    // wide screens: the buttons sit on the video's bottom edge, like the camera-control paths
    var side = root.querySelector(".v4-textedit-side");
    var box = screen.querySelector(".v4-screen__box");
    function alignSide() {
      if (window.innerWidth < 1100) { side.style.paddingBottom = ""; return; }
      var gap = screen.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
      side.style.paddingBottom = Math.max(0, Math.round(gap)) + "px";
    }
    alignSide();
    window.addEventListener("resize", alignSide);
    if (window.ResizeObserver) new ResizeObserver(alignSide).observe(screen);
  });
})();
