(() => {
  globalThis.__xrollProfileCleanup?.();
  const instanceId = crypto.randomUUID();
  document.documentElement.dataset.xrollInstance = instanceId;
  document.dispatchEvent(new Event("xroll:replace"));
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const { el, button, icon } = RollUI;
  const columnSelector = '[data-testid="primaryColumn"]';
  const ignored = new Set(["home", "explore", "messages", "notifications", "settings", "search", "compose", "i", "jobs", "login", "signup"]);
  let player;
  let opening = false;
  let launcher;
  let modalPill;
  let scheduled = false;
  let previousVideo;
  let dismissingModal = false;

  function nativeMediaModal() {
    const parts = location.pathname.match(/^\/(\w{1,15})\/status\/(\d+)\/(photo|video)\/(\d+)\/?$/i);
    if (!parts) return;
    const modal = document.querySelector('[aria-modal="true"]:not(.xr-stage)');
    if (!modal) return;
    const column = document.querySelector(columnSelector);
    const tab = column?.querySelector('a[role="tab"][href*="/media"]');
    const tabMatch = tab?.pathname.match(/^\/(\w{1,15})\/media\/?$/i);
    if (!tabMatch) return;
    const handle = tabMatch[1];
    if (ignored.has(handle.toLowerCase())) return;
    const poster = modal.querySelector('img[src*="/media/"]')?.src ?? modal.querySelector("video")?.poster ?? "";
    return {
      modal,
      handle,
      column,
      kind: parts[3].toLowerCase() === "video" ? "video" : "photo",
      target: { id: parts[2], index: Number(parts[4] || 1), native: null, poster }
    };
  }

  function dismissNativeModal(modal) {
    if (!modal?.isConnected) return;
    dismissingModal = true;
    const closeBtn = modal.querySelector('button[aria-label="关闭"], button[aria-label="關閉"], button[aria-label="Close"], button[aria-label="閉じる"], button[aria-label="닫기"]');
    if (closeBtn) closeBtn.click();
    else history.back();
    setTimeout(() => { dismissingModal = false; }, 600);
  }

  function profile() {
    const match = location.pathname.match(/^\/(\w{1,15})(?:\/(?:media|all|reposts|with_replies|highlights))?\/?$/i);
    if (!match || ignored.has(match[1].toLowerCase())) return;
    const handle = match[1];
    const column = document.querySelector(columnSelector);
    if (!column?.querySelector(`a[role="tab"][href^="/${handle}/" i]`)) return;
    return { handle, column };
  }

  function mediaPath(url) {
    if (!url) return "";
    return new URL(url, location.href).pathname.replace(/\.\w+$/, "");
  }

  function rectOf(element) {
    if (!(element instanceof Element)) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 24) return null;
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }

  function identify(node, kind) {
    const link = node.closest('a[href*="/status/"]');
    const article = node.closest('article[data-testid="tweet"]');
    if (article) {
      const quote = node.closest('[role="link"][tabindex="0"]');
      if (quote && article.contains(quote) && quote.querySelector('[data-testid="Tweet-User-Avatar"]')) return;
    }
    const path = link?.pathname ?? article?.querySelector("time")?.closest("a")?.pathname;
    const parts = path?.match(/^\/\w+\/status\/(\d+)(?:\/(?:photo|video)\/(\d+))?/);
    if (!parts) return;
    const native = node.closest('[data-testid="videoPlayer"]')?.querySelector("video") ?? article?.querySelector("video");
    const img = link?.querySelector("img");
    const poster = native?.poster ?? img?.src;
    const anchor = kind === "video" ? (native ?? node.closest('[data-testid="videoPlayer"]') ?? link) : (img ?? link);
    return {
      id: parts[1],
      index: Number(parts[2] || 1),
      native: kind === "video" ? native : null,
      poster,
      originRect: rectOf(anchor)
    };
  }

  async function open(kind, target, fullscreen, fallback, options = {}) {
    const { fromNativeFullscreen = false, activeOverride = null, initialStep = 0, modalToDismiss = null } =
      typeof options === "boolean" ? { fromNativeFullscreen: options } : options;
    const active = activeOverride ?? profile();
    if (!active || player || opening) return;
    opening = true;
    try {
      const feed = await RollQueue.read();
      if (!feed || (!activeOverride && profile()?.handle !== active.handle)) {
        fallback?.();
        return;
      }
      const options = feed.items.filter(item => item.kind === kind);
      let start;
      if (target) {
        const matching = options.filter(item => item.id === target.id || item.order === target.id);
        start = matching.find(item => target.poster && mediaPath(item.poster) === mediaPath(target.poster))
          ?? matching.find(item => item.index === target.index) ?? matching[0];
        if (!start) {
          fallback?.();
          return;
        }
      } else {
        start = options.find(item => !item.repost || RollSettings.values.reposts);
      }
      const mediaTab = active.column.querySelector(`a[role="tab"][href^="/${active.handle}/media" i]`);
      const useMedia = !target && Boolean(mediaTab) && !feed.source.endsWith(`-${kind}s`)
        && !feed.source.endsWith("-reposts");
      if (useMedia) start = null;
      player = new RollPlayer({
        ...active, feed, kind, useMedia,
        onClose: () => {
          player = null;
          schedule();
        }
      });
      player.open({
        start,
        fullscreen,
        native: target?.native,
        fromNativeFullscreen,
        previewUrl: target?.poster,
        originRect: fromNativeFullscreen || modalToDismiss ? null : target?.originRect ?? null
      });
      if (modalToDismiss) {
        dismissNativeModal(modalToDismiss);
        player.stage.focus({ preventScroll: true });
      }
      if (initialStep && player) player.move(initialStep);
    } catch (error) {
      console.warn("X 连播", error);
      player?.close();
      player = null;
      fallback?.();
    } finally {
      opening = false;
    }
  }

  function mount() {
    scheduled = false;
    const active = profile();
    const modalInfo = nativeMediaModal();
    if (player) {
      modalPill?.remove();
      if (!player.queue.capture && !dismissingModal && active?.handle.toLowerCase() !== player.handle.toLowerCase()) {
        const path = location.pathname.split("/")[1].toLowerCase();
        const onModal = /^\/\w+\/status\/\d+\/(?:photo|video)\/\d+\/?$/i.test(location.pathname);
        if (!onModal && (path !== player.handle.toLowerCase() || !/^\/\w+(?:\/(?:media|all|with_replies|highlights|reposts))?\/?$/i.test(location.pathname))) player.close();
      }
      return;
    }
    if (modalInfo) {
      if (!modalPill?.isConnected) {
        modalPill = button("xr-ui xr-modal-pill notranslate", "进入全屏连播 (← / → 跨帖切换)", () => {
          const current = nativeMediaModal();
          if (!current) return;
          open(current.kind, current.target, false, null, {
            activeOverride: { handle: current.handle, column: current.column },
            modalToDismiss: current.modal
          });
        }, icon(modalInfo.kind, 15), el("span", "", "进入连播"));
        modalPill.translate = false;
        document.documentElement.append(modalPill);
      }
    } else {
      modalPill?.remove();
    }
    if (!active) {
      launcher?.remove();
      return;
    }
    const back = active.column.querySelector('[data-testid="app-bar-back"]');
    const row = back?.parentElement?.parentElement;
    if (!row?.querySelector("h2")) return;
    if (launcher?.parentNode === row) return;
    for (const stale of document.querySelectorAll(".xr-launch")) stale.remove();
    const video = button("", "从头浏览视频", () => open("video", null, true), icon("video", 17), el("span", "", "视频"));
    const photo = button("", "从头浏览照片", () => open("photo", null, true), icon("photo", 17), el("span", "", "照片"));
    launcher = el("div", "xr-ui xr-launch notranslate", video, photo);
    launcher.translate = false;
    if (parseInt(getComputedStyle(row.querySelector("h2")).color.match(/\d+/)?.[0], 10) < 125) launcher.classList.add("xr-light");
    row.insertBefore(launcher, row.children[2] ?? null);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(mount);
  }

  function intercept(event, node, kind, fullscreen) {
    const target = identify(node, kind);
    if (!target || !profile()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    open(kind, target, fullscreen, () => {
      if (event.type === "dblclick") {
        node.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      } else node.click();
    });
  }

  const listen = (target, name, handler, capture = false) =>
    target.addEventListener(name, handler, { signal, capture });

  listen(window, "click", event => {
    if (opening || player || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const node = event.target;
    if (!(node instanceof Element) || !node.closest(columnSelector)) return;
    const control = node.closest("button, [role=button]");
    if (control?.closest('[data-testid="videoPlayer"]')) {
      const name = control.getAttribute("aria-label") ?? control.title;
      if (/全屏|全螢幕|full\s?screen|plein écran|vollbild|pantalla completa|tela cheia|フルスクリーン|全画面|전체 화면|полноэкран|schermo intero/i.test(name)) {
        intercept(event, control, "video", true);
      }
      return;
    }
    const link = node.closest('a[href*="/status/"]');
    if (!link || !/\/status\/\d+\/(photo|video)\/\d+$/.test(link.pathname)) return;
    const isVideo = link.pathname.includes("/video/") || link.querySelector('img[src*="video_thumb"]');
    intercept(event, link, isVideo ? "video" : "photo", Boolean(isVideo));
  }, true);

  listen(window, "keydown", event => {
    if (opening || player || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"], [role="textbox"]')) return;
    const modalInfo = nativeMediaModal();
    if (!modalInfo) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    open(modalInfo.kind, modalInfo.target, false, null, {
      activeOverride: { handle: modalInfo.handle, column: modalInfo.column },
      initialStep: event.key === "ArrowRight" ? 1 : -1,
      modalToDismiss: modalInfo.modal
    });
  }, true);

  listen(window, "dblclick", event => {
    if (opening || player || !(event.target instanceof Element)) return;
    const container = event.target.closest('[data-testid="videoPlayer"]');
    if (container && !event.target.closest("button")) intercept(event, container, "video", true);
  }, true);

  // Native keyboard shortcuts and alternate X layouts can enter fullscreen
  // without clicking a button. Keep the same video position on that path too.
  listen(document, "play", event => {
    if (!player && event.target instanceof HTMLVideoElement && event.target.closest(columnSelector)) {
      previousVideo = event.target;
    }
  }, true);
  listen(document, "fullscreenchange", () => {
    const element = document.fullscreenElement;
    if (opening || player || !element || !profile()) return;
    const video = element instanceof HTMLVideoElement ? element : element.querySelector("video") ?? previousVideo;
    if (!video?.isConnected || !element.contains(video)) return;
    const target = identify(video, "video");
    if (target) open("video", target, true, null, { fromNativeFullscreen: true });
  });
  listen(window, "popstate", schedule);
  listen(window, "pagehide", () => player?.close());
  const unwatchAuto = RollSettings.watch((key, value) => {
    if (key !== "auto" || !value || player || opening) return;
    const modalInfo = nativeMediaModal();
    if (!modalInfo) return;
    open(modalInfo.kind, modalInfo.target, false, null, {
      activeOverride: { handle: modalInfo.handle, column: modalInfo.column },
      modalToDismiss: modalInfo.modal
    });
  });
  const observer = new MutationObserver(records => {
    if (records.some(record => !player?.stage.contains(record.target))) schedule();
  });
  observer.observe(document, { childList: true, subtree: true });

  function teardown() {
    lifecycle.abort();
    unwatchAuto();
    observer.disconnect();
    player?.close();
    launcher?.remove();
    modalPill?.remove();
    globalThis.__xrollActive = false;
  }
  listen(document, "xroll:replace", () => {
    if (document.documentElement.dataset.xrollInstance !== instanceId) teardown();
  });
  globalThis.__xrollProfileCleanup = teardown;
  globalThis.__xrollActive = true;
  if (document.readyState === "loading") schedule();
  else mount();
})();
