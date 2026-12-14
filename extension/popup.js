const { icon, toggle, button, syncSwitches } = RollUI;
globalThis.chrome?.runtime?.sendMessage?.({ type: "ensureInjected" }).catch?.(() => {});
const shell = document.getElementById("popup-shell");
const help = document.getElementById("help");
const keysModal = document.getElementById("keys-modal");
const keysBackdrop = document.getElementById("keys-backdrop");
const keysDialog = document.getElementById("keys-dialog");
const keysTitle = document.getElementById("keys-title");
const keysClose = document.getElementById("keys-close");
const seconds = document.getElementById("seconds");
const effectTrigger = document.getElementById("effect-trigger");
const effectValue = document.getElementById("effect-value");
const effectMenu = document.getElementById("effect-menu");
const customInput = document.getElementById("custom-sec-input");
const decBtn = document.getElementById("sec-dec");
const incBtn = document.getElementById("sec-inc");

const reducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
const EASE_OUT = "cubic-bezier(0, 0, 0.58, 1)";
const EASE_IN = "cubic-bezier(0.42, 0, 1, 1)";
const EASE_MENU = "cubic-bezier(0.2, 1.45, 0.35, 1)";
const EASE_DIALOG = "cubic-bezier(0.2, 1.32, 0.35, 1)";

help.append(icon("keyboard", 19));
keysTitle.prepend(icon("keyboard", 16));
keysClose.append(icon("close", 16));
const chevron = icon("chevronDown", 15);
chevron.classList.add("effect-chevron");
effectTrigger.append(chevron);

for (const [key, text, shape] of [["auto", "自动轮播", "auto"], ["reposts", "包含转推", "repost"], ["wheel", "滚轮切换", "wheel"]]) {
  const control = toggle(key, text);
  control.prepend(icon(shape, 17));
  document.getElementById("toggles").append(control);
}
document.querySelector("h2").prepend(icon("timer", 17));
for (const duration of RollSettings.intervals) {
  seconds.append(button("", `${duration} 秒`, () => RollSettings.set("seconds", duration), `${duration} 秒`));
}
document.getElementById("effect-heading").prepend(icon("effect", 17));

let menuAnim = null;
let menuOpen = false;
let menuPlacement = "top";
let modalAnims = [];
let modalOpen = false;

function cancelAnim(anim) {
  try { anim?.cancel(); } catch {}
}

function renderEffectMenu() {
  effectMenu.replaceChildren();
  for (const entry of RollSettings.effects) {
    const selected = entry.id === RollSettings.values.effect;
    const option = button("", entry.label, () => {
      RollSettings.set("effect", entry.id);
      closeEffectMenu(true);
    }, entry.label);
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(selected));
    option.dataset.effect = entry.id;
    if (selected) option.append(icon("check", 15));
    effectMenu.append(option);
  }
}

function placeEffectMenu() {
  const pad = 12;
  const gap = 8;
  const vw = document.documentElement.clientWidth || 340;
  const vh = window.innerHeight || document.body.offsetHeight || 400;
  const rect = effectTrigger.getBoundingClientRect();
  effectMenu.style.maxHeight = "";
  const menuW = Math.max(152, Math.round(rect.width));
  effectMenu.style.width = `${menuW}px`;
  const menuH = effectMenu.scrollHeight || 176;
  const spaceBelow = vh - rect.bottom - pad;
  const spaceAbove = rect.top - pad;
  const openAbove = spaceBelow < menuH + gap && spaceAbove >= spaceBelow;
  menuPlacement = openAbove ? "top" : "bottom";
  const maxH = Math.max(112, (openAbove ? spaceAbove : spaceBelow) - gap);
  const usedH = Math.min(menuH, maxH);
  const top = openAbove
    ? Math.max(pad, Math.round(rect.top - gap - usedH))
    : Math.min(vh - pad - usedH, Math.round(rect.bottom + gap));
  const left = Math.max(pad, Math.min(vw - pad - menuW, Math.round(rect.right - menuW)));
  effectMenu.style.top = `${top}px`;
  effectMenu.style.left = `${left}px`;
  effectMenu.style.maxHeight = `${Math.round(maxH)}px`;
  const originX = Math.max(16, Math.min(menuW - 16, Math.round(rect.left + rect.width / 2 - left)));
  effectMenu.style.transformOrigin = openAbove ? `${originX}px 100%` : `${originX}px 0%`;
}

function openEffectMenu() {
  if (modalOpen) closeKeysModal(false);
  cancelAnim(menuAnim);
  menuOpen = true;
  renderEffectMenu();
  effectMenu.hidden = false;
  effectTrigger.setAttribute("aria-expanded", "true");
  placeEffectMenu();
  const dy = menuPlacement === "top" ? 6 : -6;
  const keyframes = reducedMotion()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [
        { opacity: 0, transform: `translateY(${dy}px) scale(0.96, 0.86)` },
        { opacity: 1, offset: 0.45 },
        { opacity: 1, transform: "translateY(0) scale(1, 1)" }
      ];
  menuAnim = effectMenu.animate?.(keyframes, {
    duration: reducedMotion() ? 140 : 280,
    easing: reducedMotion() ? EASE_OUT : EASE_MENU
  }) ?? null;
  const activeOption = effectMenu.querySelector('[aria-selected="true"]') ?? effectMenu.firstElementChild;
  activeOption?.focus({ preventScroll: true });
}

function closeEffectMenu(restoreFocus = false) {
  if (!menuOpen && effectMenu.hidden) return;
  menuOpen = false;
  effectTrigger.setAttribute("aria-expanded", "false");
  cancelAnim(menuAnim);
  const dy = menuPlacement === "top" ? 5 : -5;
  const finish = () => {
    if (!menuOpen) effectMenu.hidden = true;
    menuAnim = null;
  };
  if (typeof effectMenu.animate === "function") {
    const keyframes = reducedMotion()
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { opacity: 1, transform: "translateY(0) scale(1, 1)" },
          { opacity: 0, transform: `translateY(${dy}px) scale(0.96, 0.9)` }
        ];
    menuAnim = effectMenu.animate(keyframes, { duration: 120, easing: EASE_IN });
    menuAnim.onfinish = finish;
    menuAnim.oncancel = () => { menuAnim = null; };
  } else {
    finish();
  }
  if (restoreFocus) effectTrigger.focus({ preventScroll: true });
}

effectTrigger.addEventListener("click", () => {
  if (menuOpen) closeEffectMenu(false);
  else openEffectMenu();
});

effectTrigger.addEventListener("keydown", event => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!menuOpen) openEffectMenu();
  }
});

effectMenu.addEventListener("keydown", event => {
  const options = [...effectMenu.querySelectorAll('[role="option"]')];
  const idx = options.indexOf(document.activeElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    options[(idx + 1) % options.length]?.focus({ preventScroll: true });
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    options[(idx - 1 + options.length) % options.length]?.focus({ preventScroll: true });
  } else if (event.key === "Home") {
    event.preventDefault();
    options[0]?.focus({ preventScroll: true });
  } else if (event.key === "End") {
    event.preventDefault();
    options.at(-1)?.focus({ preventScroll: true });
  } else if (event.key === "Escape") {
    event.preventDefault();
    closeEffectMenu(true);
  } else if (event.key === "Tab") {
    closeEffectMenu(false);
  }
});

function openKeysModal() {
  if (menuOpen) closeEffectMenu(false);
  for (const a of modalAnims) cancelAnim(a);
  modalAnims = [];
  modalOpen = true;
  keysModal.hidden = false;
  document.body.classList.add("has-modal");
  shell.inert = true;
  help.setAttribute("aria-expanded", "true");
  if (typeof keysDialog.animate === "function") {
    const reduced = reducedMotion();
    modalAnims.push(keysBackdrop.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      { duration: reduced ? 130 : 170, easing: EASE_OUT }
    ));
    modalAnims.push(keysDialog.animate(
      reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: "translateY(8px) scale(0.94)" },
            { opacity: 1, offset: 0.45 },
            { opacity: 1, transform: "translateY(0) scale(1)" }
          ],
      { duration: reduced ? 140 : 240, easing: reduced ? EASE_OUT : EASE_DIALOG }
    ));
  }
  keysClose.focus({ preventScroll: true });
}

function closeKeysModal(restoreFocus = true) {
  if (!modalOpen && keysModal.hidden) return;
  modalOpen = false;
  document.body.classList.remove("has-modal");
  shell.inert = false;
  help.setAttribute("aria-expanded", "false");
  for (const a of modalAnims) cancelAnim(a);
  modalAnims = [];
  const finish = () => {
    if (!modalOpen) keysModal.hidden = true;
    modalAnims = [];
  };
  if (typeof keysDialog.animate === "function") {
    const reduced = reducedMotion();
    const b = keysBackdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: EASE_IN });
    const d = keysDialog.animate(
      reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: "translateY(0) scale(1)" },
            { opacity: 0, transform: "translateY(6px) scale(0.96)" }
          ],
      { duration: 130, easing: EASE_IN }
    );
    modalAnims = [b, d];
    d.onfinish = finish;
  } else {
    finish();
  }
  if (restoreFocus) help.focus({ preventScroll: true });
}

help.onclick = () => {
  if (modalOpen) closeKeysModal(true);
  else openKeysModal();
};
keysClose.onclick = () => closeKeysModal(true);
keysBackdrop.onclick = () => closeKeysModal(true);

document.addEventListener("pointerdown", event => {
  if (!menuOpen) return;
  if (effectMenu.contains(event.target) || effectTrigger.contains(event.target)) return;
  closeEffectMenu(false);
});

document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (menuOpen) {
    event.preventDefault();
    closeEffectMenu(true);
  } else if (modalOpen) {
    event.preventDefault();
    closeKeysModal(true);
  }
});

window.addEventListener("resize", () => {
  if (menuOpen) placeEffectMenu();
});

function commitCustomSeconds() {
  const parsed = Number(customInput.value);
  if (Number.isFinite(parsed) && parsed > 0) {
    RollSettings.set("seconds", parsed);
  }
  customInput.value = String(RollSettings.values.seconds);
}

function stepSeconds(delta) {
  const current = RollSettings.values.seconds;
  const step = delta < 0 ? (current <= 3 ? 0.5 : 1) : (current < 3 ? 0.5 : 1);
  RollSettings.set("seconds", current + delta * step);
}

decBtn.addEventListener("click", () => stepSeconds(-1));
incBtn.addEventListener("click", () => stepSeconds(1));
customInput.addEventListener("change", commitCustomSeconds);
customInput.addEventListener("blur", commitCustomSeconds);
customInput.addEventListener("keydown", event => {
  if (event.key === "Enter") {
    commitCustomSeconds();
    customInput.blur();
  }
});

function refresh() {
  syncSwitches(document);
  const index = RollSettings.intervals.indexOf(RollSettings.values.seconds);
  seconds.dataset.custom = String(index < 0);
  if (index >= 0) seconds.style.setProperty("--choice", index);
  [...seconds.children].forEach((node, i) => node.setAttribute("aria-pressed", String(i === index)));
  effectValue.textContent = RollSettings.effectLabel(RollSettings.values.effect);
  if (menuOpen) renderEffectMenu();
  if (document.activeElement !== customInput) {
    customInput.value = String(RollSettings.values.seconds);
  }
}
RollSettings.watch(refresh);
refresh();
