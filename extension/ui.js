var RollUI = globalThis.RollUI = (() => {
  const shapes = {
    play: "M6 4.7Q6 3 7.6 3.9L20 11.1Q21.4 12 20 12.9L7.6 20.1Q6 21 6 19.3Z",
    pause: "M6 4h4v16H6zM14 4h4v16h-4z",
    replay: "M3 11a9 9 0 1 1 2.6 7.4M3 4.5V11h6.5",
    video: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM10 9l5 3-5 3Z",
    photo: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 16l4-4 4 4 5-6 5 6M9.5 8.5a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
    prev: "M14.5 5l-7 7 7 7",
    next: "M9.5 5l7 7-7 7",
    close: "m6 6 12 12M18 6 6 18",
    link: "M13 4h7v7M20 4 10 14M9 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3",
    expand: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
    shrink: "M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5",
    volume: "M3 9h4l5-4v14l-5-4H3ZM15.5 8.5a5 5 0 0 1 0 7M18 5a9 9 0 0 1 0 14",
    mute: "M3 9h4l5-4v14l-5-4H3Zm13 .5 5 5m0-5-5 5",
    repost: "M3 9l4-4 4 4M7 5v11q0 3 3 3h3m8-4-4 4-4-4m4 4V8q0-3-3-3h-3",
    auto: "M19 9a8 8 0 0 0-14-2L3 10m0-5v5h5m-3 5a8 8 0 0 0 14 2l2-3m0 5v-5h-5",
    timer: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2",
    check: "M5 12l4 4L19 6",
    keyboard: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15.5h8",
    zoomIn: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm10 2-4.35-4.35M11 8v6M8 11h6",
    zoomOut: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm10 2-4.35-4.35M8 11h6",
    wheel: "M12 3a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0V9a6 6 0 0 1 6-6Zm0 4v3",
    effect: "M4 6a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Zm15 1.5h1a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-1",
    chevronDown: "M6 9l6 6 6-6"
  };

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  }

  function icon(name, size = 18) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", shapes[name]);
    const solid = name === "play" || name === "pause";
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", solid ? "currentColor" : "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", solid ? "0.5" : "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    return svg;
  }

  function label(node, text) {
    node.title = text;
    node.setAttribute("aria-label", text);
  }

  function button(className, title, onclick, ...children) {
    const node = el("button", className, ...children);
    node.type = "button";
    label(node, title);
    node.addEventListener("click", onclick);
    return node;
  }

  function toggle(key, title) {
    const node = button("xr-switch", title, () => RollSettings.set(key, !RollSettings.values[key]),
      el("span", "", title), el("span", "xr-track"));
    node.setAttribute("role", "switch");
    node.setAttribute("aria-checked", String(RollSettings.values[key]));
    node.dataset.setting = key;
    return node;
  }

  function syncSwitches(root) {
    for (const node of root.querySelectorAll(".xr-switch")) {
      node.setAttribute("aria-checked", String(RollSettings.values[node.dataset.setting]));
    }
  }

  function slider(title, max, step, onInput) {
    const slider = el("input", "xr-slider");
    slider.type = "range";
    slider.min = 0;
    slider.max = max;
    slider.step = step;
    label(slider, title);
    slider.addEventListener("input", () => onInput(slider.valueAsNumber));
    return slider;
  }

  function fill(slider, fraction) {
    slider.value = fraction * slider.max;
    slider.style.setProperty("--played", `${fraction * 100}%`);
  }

  return { el, icon, label, button, toggle, syncSwitches, slider, fill };
})();
