var RollPlayer = globalThis.RollPlayer = (() => {
  const { el, button, icon, label, toggle, syncSwitches, slider, fill } = RollUI;
  const settings = RollSettings.values;
  const clock = seconds => {
    const time = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
    const minutes = Math.floor(time / 60);
    return `${minutes}:${String(time % 60).padStart(2, "0")}`;
  };
  const formatDate = iso => {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const now = new Date();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return date.getFullYear() === now.getFullYear()
      ? `${month}月${day}日`
      : `${date.getFullYear()}年${month}月${day}日`;
  };
  const SHORTCUTS = [
    ["上一条 / 下一条", "← / →"],
    ["滚轮切帖", "滚轮"],
    ["播放 / 暂停", "空格 / K"],
    ["快退 / 快进 5 秒", "Shift + ← / →"],
    ["自动轮播", "A"],
    ["包含转推", "R"],
    ["切换动效", "E"],
    ["倍速调整", "[ / ]"],
    ["静音 / 音量", "M / ↑ ↓"],
    ["照片缩放", "Z / 双击"],
    ["缩略图列表", "L"],
    ["查看原帖", "O"],
    ["全屏 / 退出", "F / Esc"]
  ];
  const mediaIdPath = url => {
    if (!url) return "";
    try {
      return new URL(url, location.href).pathname.replace(/\.\w+$/, "");
    } catch {
      return "";
    }
  };
  const EASE_OUT = "cubic-bezier(0, 0, 0.58, 1)";
  const EASE_OUT_STRONG = "cubic-bezier(0.22, 1, 0.36, 1)";
  const EASE_IN = "cubic-bezier(0.42, 0, 1, 1)";
  const EASE_IN_OUT = "cubic-bezier(0.42, 0, 0.58, 1)";
  const EASE_MENU = "cubic-bezier(0.2, 1.45, 0.35, 1)";
  const EASE_TRAY = "cubic-bezier(0.2, 1.32, 0.35, 1)";
  const EASE_SETTLE = "cubic-bezier(0.32, 0.72, 0, 1)";
  const prefersReducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

  class Player {
    constructor({ handle, feed, kind, onClose, useMedia }) {
      this.kind = kind;
      this.isVideo = kind === "video";
      this.handle = handle;
      this.onClose = onClose;
      this.queue = new RollQueue.Queue(feed, kind, handle, () => this.refreshCount(), useMedia);
      this.events = new AbortController();
      this.sequence = 0;
      this.current = null;
      this.video = null;
      this.activeSlide = null;
      this.incomingSlide = null;
      this.outgoingSlides = new Set();
      this.transitionAnims = [];
      this.transitionTimer = 0;
      this.openAnims = [];
      this.openTimer = 0;
      this.isOpeningContinuity = false;
      this.overlayAnims = new WeakMap();
      this.activePopover = null;
      this.activeMedia = null;
      this.prewarm = null;
      this.elapsed = 0;
      this.failureCount = 0;
      this.wheelAt = 0;
      this.wheelSum = 0;
      this.preloadCache = new Map();
      this.trayKeys = [];
      this.zoom = { scale: 1, x: 0, y: 0, dragging: false, moved: false };
      this.audio = { volume: settings.volume, muted: settings.muted };
      this.isStatusLoading = false;
      this.build(feed);
    }

    build(feed) {
      const screen = this.screen = el("div", "xr-screen");
      const stage = this.stage = el("div", "xr-ui xr-stage notranslate");
      stage.translate = false;
      stage.tabIndex = -1;
      stage.setAttribute("role", "dialog");
      stage.setAttribute("aria-modal", "true");
      stage.setAttribute("aria-label", `@${this.handle} 的${this.isVideo ? "视频" : "照片"}`);
      this.author = el("a", "xr-author");
      this.author.target = "_blank";
      this.author.rel = "noopener noreferrer";
      label(this.author, "在新标签页查看原帖");
      if (feed.avatar) {
        const avatar = el("img");
        avatar.alt = "";
        avatar.onerror = () => avatar.remove();
        avatar.src = feed.avatar;
        this.author.append(avatar);
      }
      this.sourceLabel = el("span", "xr-handle", `@${this.handle}`);
      this.author.append(this.sourceLabel, icon("link", 15));
      this.repost = el("span", "xr-reposted", icon("repost", 16), "转推");
      this.repost.hidden = true;
      const panel = el("div", "xr-panel", toggle("auto", "自动轮播"), el("span", "xr-divider"), toggle("reposts", "包含转推"));
      const close = button("xr-dismiss", "退出播放 (Esc)", () => this.close(), icon("close", 21));
      const top = this.top = el("div", "xr-hud xr-top", this.author, this.repost, panel, close);
      const prev = this.prevBtn = button("xr-hud xr-arrow xr-prev", "上一条 (←)", () => this.move(-1), icon("prev", 23));
      const next = this.nextBtn = button("xr-hud xr-arrow xr-next", "下一条 (→)", () => this.move(1), icon("next", 23));
      this.progress = slider("播放进度", 1, .0001, fraction => this.seek(fraction));
      this.progress.classList.add("xr-progress");
      this.play = button("xr-action", "播放 (空格)", () => this.togglePlay(), icon("play", 20));
      this.volume = slider("音量", 1, .01, value => this.setVolume(value, value === 0));
      this.mute = button("xr-action", "静音 (M)", () => this.toggleMute(), icon("volume", 20));
      this.time = el("span", "xr-time");
      this.count = el("span");
      this.counter = button("xr-counter", "查看播放列表 (L)", () => this.toggleTray(), icon(this.kind, 16), this.count);
      this.counter.setAttribute("aria-expanded", "false");
      this.zoomBtn = button("xr-action", "放大照片 (Z)", () => this.toggleZoom(), icon("zoomIn", 19));
      this.zoomBtn.setAttribute("aria-pressed", "false");
      this.zoomBtn.hidden = this.isVideo;
      this.effectLabel = el("span", "xr-effect-label", RollSettings.effectLabel(settings.effect));
      this.effectBtn = button("xr-speed xr-effect-trigger", "切换动效 (E)", () => this.toggleEffectPicker(), icon("effect", 16), this.effectLabel);
      this.effectBtn.setAttribute("aria-expanded", "false");
      this.speed = button("xr-speed", this.isVideo ? "播放速度" : "照片间隔", () => this.togglePicker());
      this.speed.setAttribute("aria-expanded", "false");
      this.helpBtn = button("xr-action xr-help-trigger", "快捷键 (?)", () => this.toggleHelp(), icon("keyboard", 19));
      this.helpBtn.setAttribute("aria-expanded", "false");
      this.expand = button("xr-action", "全屏 (F)", () => this.fullscreen(), icon("expand", 21));
      const left = el("div", "xr-left", this.play, this.mute, this.volume, this.time);
      const right = el("div", "xr-right", this.zoomBtn, this.effectBtn, this.speed, this.helpBtn, this.expand);
      this.mute.hidden = this.volume.hidden = !this.isVideo;
      this.captionText = el("span", "xr-caption-text");
      this.captionMeta = el("span", "xr-caption-meta");
      this.caption = el("div", "xr-caption", this.captionText, this.captionMeta);
      this.caption.hidden = true;
      this.caption.addEventListener("click", () => {
        this.caption.classList.toggle("xr-expanded");
        this.syncCaptionTooltip();
      });
      const bottom = this.bottom = el("div", "xr-hud xr-bottom", this.caption, this.progress, left, this.counter, right);
      this.picker = el("div", "xr-picker");
      this.effectPicker = el("div", "xr-picker xr-effect-picker");
      this.tray = el("div", "xr-tray");
      this.help = this.buildHelp();
      this.status = el("div", "xr-status");
      this.status.setAttribute("role", "status");
      this.note = el("div", "xr-status xr-note");
      this.note.setAttribute("role", "status");
      this.status.hidden = this.note.hidden = this.tray.hidden = this.picker.hidden = this.effectPicker.hidden = this.help.hidden = true;
      stage.append(screen, this.status, this.note, top, prev, next, bottom, this.tray, this.picker, this.effectPicker, this.help);
      this.updateSpeed();
      this.updateEffect();
    }

    buildHelp() {
      const head = el("div", "xr-help-head", el("span", "", "快捷键"), button("xr-help-close", "关闭", () => this.hideMenus(), icon("close", 16)));
      const grid = el("div", "xr-help-grid");
      for (const [desc, shortcut] of SHORTCUTS) {
        const keys = el("kbd", "", shortcut);
        grid.append(el("div", "xr-help-row", el("span", "", desc), keys));
      }
      const panel = el("div", "xr-help", head, grid);
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", "快捷键说明");
      return panel;
    }

    open({ start, native, fullscreen, fromNativeFullscreen = false, previewUrl = "", originRect = null }) {
      this.previousFocus = document.activeElement;
      this.native = native;
      this.fromNativeFullscreen = fromNativeFullscreen;
      if (native) {
        this.audio.volume = native.volume;
        this.audio.muted = native.muted;
        this.startAt = native.ended ? 0 : native.currentTime;
        this.nativeId = start?.key;
      }
      this.setVolume(this.audio.volume, this.audio.muted, false);
      document.documentElement.append(this.stage);
      this.stage.focus({ preventScroll: true });
      this.bind();
      this.wake();
      if (fullscreen) this.fullscreen(fromNativeFullscreen);
      if (start) this.mountInitialPreview(start, native, previewUrl);
      this.playOpenMotion(originRect, fromNativeFullscreen);
      for (const video of document.querySelectorAll("video")) {
        if (!video.paused) video.pause();
      }
      if (start) this.show(start, { direction: 0, instant: Boolean(this.activeSlide) });
      this.prepare(start);
    }

    playOpenMotion(originRect, fromNativeFullscreen) {
      if (fromNativeFullscreen || typeof this.stage.animate !== "function") return;
      const reduced = prefersReducedMotion();
      if (!reduced && originRect && this.activeSlide && this.activeMedia && typeof this.screen.animate === "function") {
        const sw = this.screen.clientWidth || window.innerWidth || 1280;
        const sh = this.screen.clientHeight || window.innerHeight || 720;
        const media = this.activeMedia;
        const nw = media.videoWidth || media.naturalWidth || media.width || originRect.width;
        const nh = media.videoHeight || media.naturalHeight || media.height || originRect.height;
        const fit = Math.min(sw / nw, sh / nh);
        const destW = Math.max(1, nw * fit);
        const destH = Math.max(1, nh * fit);
        const srcCx = originRect.left + originRect.width / 2;
        const srcCy = originRect.top + originRect.height / 2;
        const dx = Math.round(srcCx - sw / 2);
        const dy = Math.round(srcCy - sh / 2);
        const scale = Math.max(0.12, Math.min(0.98, Math.min(originRect.width / destW, originRect.height / destH)));
        this.isOpeningContinuity = true;
        this.screen.style.background = "transparent";
        this.activeSlide.style.background = "transparent";
        const anims = [
          this.stage.animate(
            [{ backgroundColor: "rgba(0, 0, 0, 0)" }, { backgroundColor: "rgb(0, 0, 0)" }],
            { duration: 240, easing: EASE_OUT, fill: "both" }
          ),
          this.screen.animate(
            [{ transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` }, { transform: "translate3d(0, 0, 0) scale(1)" }],
            { duration: 280, easing: EASE_SETTLE, fill: "both" }
          )
        ];
        for (const hud of [this.top, this.bottom, this.prevBtn, this.nextBtn]) {
          if (!hud) continue;
          anims.push(hud.animate(
            [{ opacity: 0 }, { opacity: 1 }],
            { duration: 180, delay: 90, easing: EASE_OUT, fill: "backwards" }
          ));
        }
        this.openAnims = anims;
        const finish = () => this.cancelOpenMotion();
        Promise.allSettled(anims.map(anim => anim.finished)).then(finish);
        this.openTimer = setTimeout(finish, 340);
        return;
      }
      const anim = this.stage.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        { duration: reduced ? 150 : 180, easing: EASE_OUT }
      );
      this.openAnims = [anim];
      anim.onfinish = () => {
        if (this.openAnims.includes(anim)) this.openAnims = [];
      };
    }

    cancelOpenMotion() {
      clearTimeout(this.openTimer);
      this.openTimer = 0;
      for (const anim of this.openAnims) {
        try { anim.cancel(); } catch {}
      }
      this.openAnims = [];
      if (!this.isOpeningContinuity) return;
      this.isOpeningContinuity = false;
      this.screen.style.background = "";
      this.stage.style.backgroundColor = "";
      if (this.activeSlide) this.activeSlide.style.background = "#000";
    }

    findLoadedPageImage(poster) {
      const targetPath = mediaIdPath(poster);
      if (!targetPath) return "";
      const column = document.querySelector('[data-testid="primaryColumn"]');
      if (!column) return "";
      for (const img of column.querySelectorAll('img[src*="/media/"], img[src*="video_thumb"]')) {
        if (img.complete && img.naturalWidth > 0 && mediaIdPath(img.src) === targetPath) return img.src;
      }
      return "";
    }

    mountInitialPreview(item, native, previewUrl) {
      if (this.activeSlide) return;
      if (this.isVideo) {
        if (native && native.readyState >= 2 && native.videoWidth > 0 && native.videoHeight > 0) {
          try {
            const canvas = el("canvas", "xr-media");
            canvas.width = native.videoWidth;
            canvas.height = native.videoHeight;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.drawImage(native, 0, 0, canvas.width, canvas.height);
              this.mountActivePlaceholder(canvas);
              return;
            }
          } catch {}
        }
        const thumbSrc = previewUrl || this.findLoadedPageImage(item.poster) || item.poster;
        if (thumbSrc) this.tryMountImagePlaceholder(thumbSrc, item.alt || `@${item.author} 的视频`);
        return;
      }
      const thumbSrc = previewUrl || this.findLoadedPageImage(item.poster);
      if (thumbSrc) this.tryMountImagePlaceholder(thumbSrc, item.alt || `@${item.author} 的照片`);
    }

    tryMountImagePlaceholder(src, alt) {
      const img = el("img", "xr-media xr-zoomable");
      img.alt = alt;
      img.draggable = false;
      img.src = src;
      if (img.complete && img.naturalWidth > 0) this.mountActivePlaceholder(img);
    }

    mountActivePlaceholder(mediaNode) {
      const slide = this.createSlide(mediaNode);
      slide.dataset.state = "active";
      slide.style.zIndex = "2";
      slide.style.opacity = "1";
      slide.style.background = "#000";
      slide.style.pointerEvents = "auto";
      this.screen.append(slide);
      this.activeSlide = slide;
      this.activeMedia = mediaNode;
    }

    async prepare(start) {
      const id = this.sequence;
      if (!start) this.loading("正在查找" + (this.isVideo ? "视频" : "照片"), true);
      try {
        if (settings.reposts && !this.queue.mixed) this.message("正在合并转推…");
        await this.queue.ensureFeeds();
        if (id !== this.sequence || this.closed) return;
        this.closeOverlay(this.note, "toast");
        this.refreshCount();
        if (!start) this.move(1);
        this.queue.ensureAhead(0);
      } catch (error) {
        if (!this.closed && id === this.sequence) this.problem(error.message, () => this.prepare(start));
      }
    }

    bind() {
      const { signal } = this.events;
      const listen = (target, name, handler, capture = false) =>
        target.addEventListener(name, handler, { signal, capture });
      listen(window, "keydown", event => this.onKey(event), true);
      listen(window, "keyup", event => {
        if (event.target instanceof HTMLInputElement && event.target.type !== "range") return;
        if (["ArrowLeft", "ArrowRight", " ", "Escape"].includes(event.key)) event.stopImmediatePropagation();
      }, true);
      listen(document, "play", event => {
        if (event.target instanceof HTMLVideoElement && event.target !== this.video) event.target.pause();
      }, true);
      listen(document, "fullscreenchange", () => {
        if (document.fullscreenElement === this.stage) {
          this.wasFullscreen = true;
          this.expand.replaceChildren(icon("shrink", 21));
          label(this.expand, "退出全屏 (F)");
        } else if (this.wasFullscreen) {
          if (!this.windowed) return this.close();
          this.wasFullscreen = false;
          this.windowed = false;
          this.expand.replaceChildren(icon("expand", 21));
          label(this.expand, "全屏 (F)");
          this.wake();
        }
      });
      listen(document, "visibilitychange", () => {
        this.lastTick = performance.now();
      });
      listen(window, "resize", () => this.onResize());
      this.tray.addEventListener("scroll", () => this.syncTrayFade(), { signal, passive: true });
      listen(this.stage, "pointermove", () => this.wake());
      listen(this.stage, "pointerdown", event => {
        this.wake();
        if (!event.target.closest(".xr-picker, .xr-tray, .xr-help, .xr-counter, .xr-speed, .xr-effect-trigger, .xr-help-trigger")) this.hideMenus();
      });
      listen(this.stage, "wheel", event => {
        if (event.target.closest(".xr-picker, .xr-effect-picker, .xr-help")) return;
        event.preventDefault();
        if (event.target.closest(".xr-tray")) {
          this.tray.scrollLeft += event.deltaY + event.deltaX;
          return;
        }
        if (!settings.wheel || this.zoom.scale > 1) return;
        const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
        if (!delta) return;
        const now = performance.now();
        if (now - this.wheelAt < 320) return;
        if (Math.sign(delta) !== Math.sign(this.wheelSum)) this.wheelSum = 0;
        this.wheelSum += delta;
        clearTimeout(this.wheelResetTimer);
        this.wheelResetTimer = setTimeout(() => { this.wheelSum = 0; }, 220);
        if (Math.abs(this.wheelSum) < 48) return;
        const direction = this.wheelSum > 0 ? 1 : -1;
        this.wheelSum = 0;
        this.wheelAt = now;
        this.move(direction);
      });
      listen(this.screen, "pointerdown", event => {
        if (!this.isVideo && this.zoom.scale > 1 && event.button === 0) {
          this.zoom.dragging = true;
          this.zoom.moved = false;
          this.zoom.startX = event.clientX - this.zoom.x;
          this.zoom.startY = event.clientY - this.zoom.y;
          this.activeMedia?.classList.add("xr-dragging");
          this.screen.setPointerCapture?.(event.pointerId);
          return;
        }
        this.touch = [event.clientX, event.clientY];
      });
      listen(this.screen, "pointermove", event => {
        if (!this.zoom.dragging) return;
        const nextX = event.clientX - this.zoom.startX;
        const nextY = event.clientY - this.zoom.startY;
        if (Math.hypot(nextX - this.zoom.x, nextY - this.zoom.y) > 4) this.zoom.moved = true;
        this.setZoomOffset(nextX, nextY);
      });
      listen(this.screen, "pointerup", event => {
        if (this.zoom.dragging) {
          this.zoom.dragging = false;
          this.activeMedia?.classList.remove("xr-dragging");
          if (this.zoom.moved) this.swiped = true;
          return;
        }
        if (!this.touch || event.pointerType === "mouse") return;
        const dx = event.clientX - this.touch[0];
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(event.clientY - this.touch[1])) {
          this.swiped = true;
          this.move(dx > 0 ? -1 : 1);
        }
      });
      listen(this.screen, "click", () => {
        if (this.swiped) {
          this.swiped = false;
          return;
        }
        if (!this.isVideo) return this.stage.classList.toggle("xr-idle");
        clearTimeout(this.clickTimer);
        this.clickTimer = setTimeout(() => this.togglePlay(), 200);
      });
      listen(this.screen, "dblclick", event => {
        clearTimeout(this.clickTimer);
        if (!this.isVideo) this.toggleZoom(event);
        else this.fullscreen();
      });
      this.unwatch = RollSettings.watch(key => this.settingChanged(key));
    }

    async fullscreen(exitOtherOnReject = false) {
      try {
        if (document.fullscreenElement === this.stage) {
          this.windowed = true;
          await document.exitFullscreen();
        } else {
          await this.stage.requestFullscreen({ navigationUI: "hide" });
          if (this.closed && document.fullscreenElement === this.stage) {
            await document.exitFullscreen().catch(() => {});
          }
        }
      } catch {
        if (exitOtherOnReject && document.fullscreenElement && document.fullscreenElement !== this.stage) {
          await document.exitFullscreen().catch(() => {});
        }
        if (!this.closed) this.message("按 F 进入全屏");
      }
    }

    onKey(event) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.target instanceof HTMLInputElement && event.target.type !== "range") {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.hideMenus();
          this.stage.focus({ preventScroll: true });
        }
        return;
      }
      const key = event.key.toLowerCase();
      const actions = {
        arrowleft: () => event.shiftKey && this.video ? this.skip(-5) : this.move(-1),
        arrowright: () => event.shiftKey && this.video ? this.skip(5) : this.move(1),
        arrowup: () => this.isVideo && this.adjustVolume(0.05),
        arrowdown: () => this.isVideo && this.adjustVolume(-0.05),
        " ": () => this.togglePlay(),
        k: () => this.togglePlay(),
        m: () => this.isVideo && this.toggleMute(true),
        f: () => this.fullscreen(),
        a: () => {
          const next = !settings.auto;
          RollSettings.set("auto", next);
          this.message(next ? "自动轮播已开启" : "自动轮播已关闭");
        },
        r: () => {
          const next = !settings.reposts;
          RollSettings.set("reposts", next);
          this.message(next ? "已开启包含转推" : "仅看原创内容");
        },
        e: () => this.cycleEffect(),
        l: () => this.toggleTray(),
        o: () => this.author.href && window.open(this.author.href, "_blank", "noopener,noreferrer"),
        z: () => !this.isVideo && this.toggleZoom(),
        "0": () => !this.isVideo && this.resetZoom(),
        "[": () => this.isVideo && this.stepRate(-1),
        "]": () => this.isVideo && this.stepRate(1),
        "?": () => this.toggleHelp(),
        escape: () => {
          if (this.hasOpenMenu()) return this.hideMenus();
          if (this.zoom.scale > 1) return this.resetZoom();
          this.close();
        },
        tab: () => this.cycleFocus(event.shiftKey)
      };
      if (!Object.hasOwn(actions, key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat && !key.startsWith("arrow") && key !== "[" && key !== "]") return;
      this.wake();
      actions[key]();
    }

    cycleFocus(reverse) {
      const controls = [...this.stage.querySelectorAll("button, a[href], input")].filter(node => node.getClientRects().length);
      const current = controls.indexOf(document.activeElement);
      const next = current < 0 ? (reverse ? -1 : 0) : current + (reverse ? -1 : 1);
      controls[(next + controls.length) % controls.length]?.focus({ preventScroll: true });
    }

    wake() {
      this.stage.classList.remove("xr-idle");
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        if (this.hasOpenMenu() || this.isOverlayOpen(this.status)) return;
        if (this.stage.querySelector("button:hover, input:hover, a:hover, :focus-visible")) return;
        this.stage.classList.add("xr-idle");
      }, 2350);
    }

    message(text) {
      this.note.textContent = text;
      this.openOverlay(this.note, "toast");
      clearTimeout(this.noteTimer);
      this.noteTimer = setTimeout(() => this.closeOverlay(this.note, "toast"), 1750);
    }

    loading(text, immediate = false) {
      clearTimeout(this.loadingTimer);
      this.isStatusLoading = true;
      if (immediate || !this.activeSlide) {
        this.status.replaceChildren(el("span", "xr-spinner"), text);
        this.openOverlay(this.status, "dialog");
        return;
      }
      this.closeOverlay(this.status, "dialog", true);
      this.loadingTimer = setTimeout(() => {
        this.status.replaceChildren(el("span", "xr-spinner"), text);
        this.openOverlay(this.status, "dialog");
      }, 450);
    }

    ready() {
      clearTimeout(this.loadingTimer);
      this.isStatusLoading = false;
      this.closeOverlay(this.status, "dialog", true);
      this.wake();
    }

    problem(text, retry, skip = false, extraAction = null) {
      this.ready();
      this.status.replaceChildren(el("span", "", text));
      if (retry) this.status.append(button("", "重试", retry, "重试"));
      if (skip) this.status.append(button("", "跳过", () => this.move(1), "跳过"));
      if (extraAction) this.status.append(button("", extraAction.label, extraAction.onClick, extraAction.label));
      this.openOverlay(this.status, "dialog");
    }

    async move(direction, automatic = false) {
      const id = ++this.sequence;
      const cancelled = () => this.closed || id !== this.sequence;
      clearTimeout(this.retryTimer);
      this.hideMenus();
      const wasPlaying = this.video && !this.video.paused;
      this.video?.pause();
      this.stopPhoto();
      this.loading("正在加载更多");
      try {
        const result = await this.queue.neighbor(this.current, direction, cancelled);
        if (cancelled()) return;
        if (!result?.item) {
          this.ready();
          if (!this.current) {
            const enableReposts = !settings.reposts
              ? { label: "开启包含转推", onClick: () => RollSettings.set("reposts", true) }
              : null;
            this.problem(this.isVideo ? "这个列表里没有可播放的视频" : "这个列表里没有照片", null, false, enableReposts);
          } else {
            this.message(direction < 0 ? "已经是第一条" : "已经是最后一条");
            if (wasPlaying && this.video && !this.video.ended) this.startVideo(this.video);
            if (!this.isVideo && settings.auto) this.startPhoto();
          }
          return;
        }
        if (!automatic) this.failureCount = 0;
        if (result.wrapped) this.message(direction > 0 ? "已回到第一条" : "已跳到最后一条");
        this.show(result.item, { direction });
      } catch (error) {
        if (!cancelled()) this.problem(error.message, () => this.move(direction, automatic));
      }
    }

    show(item, options = {}) {
      const { retry = false, direction = 0, instant = false } = typeof options === "boolean" ? { retry: options } : options;
      this.sequence++;
      clearTimeout(this.retryTimer);
      clearTimeout(this.stallTimer);
      this.stopPhoto();
      this.abortIncoming();
      let mountedPlaceholder = false;
      if (!this.activeSlide && !this.isVideo) {
        const cachedThumb = this.findLoadedPageImage(item.poster);
        if (cachedThumb) {
          this.tryMountImagePlaceholder(cachedThumb, item.alt || `@${item.author} 的照片`);
          mountedPlaceholder = Boolean(this.activeSlide);
        }
      }
      if (this.activeMedia instanceof HTMLVideoElement) {
        this.detachVideoEvents(this.activeMedia);
        this.activeMedia.pause();
        this.activeMedia.muted = true;
      }
      this.video = null;
      this.current = item;
      this.elapsed = 0;
      this.resetZoomState();
      this.hideMenus();
      this.loading(this.isVideo ? "正在加载视频" : "正在加载照片", !this.activeSlide);
      this.author.href = `https://x.com/${item.author}/status/${item.id}`;
      this.sourceLabel.textContent = `@${this.handle}`;
      this.repost.hidden = !item.repost;
      this.repost.replaceChildren(icon("repost", 16), `转推 @${item.author}`);
      this.renderCaption(item);
      this.refreshCount();
      this.progress.hidden = false;
      this.syncPhotoIdleState();
      fill(this.progress, 0);
      const useInstant = instant || mountedPlaceholder;
      if (this.isVideo) this.showVideo(item, retry, direction, useInstant);
      else this.showPhoto(item, direction, useInstant);
      this.queue.prefetch(item);
      this.preloadNeighbors(item);
    }

    renderCaption(item) {
      this.caption.classList.remove("xr-expanded");
      const dateText = formatDate(item.createdAt);
      const groupText = item.groupSize > 1 ? `${this.isVideo ? "视频" : "图"} ${item.groupIndex}/${item.groupSize}` : "";
      const hasContent = Boolean(item.text || dateText || groupText);
      this.caption.hidden = !hasContent;
      if (!hasContent) {
        this.caption.removeAttribute("title");
        return;
      }
      this.captionText.textContent = item.text || "";
      this.captionText.hidden = !item.text;
      this.captionMeta.replaceChildren();
      if (groupText) this.captionMeta.append(el("span", "xr-group-pill", groupText));
      if (dateText) this.captionMeta.append(el("span", "", dateText));
      requestAnimationFrame(() => !this.closed && this.syncCaptionTooltip());
    }

    syncCaptionTooltip() {
      if (this.caption.hidden || this.captionText.hidden) {
        this.caption.removeAttribute("title");
        return;
      }
      const cut = !this.caption.classList.contains("xr-expanded")
        && this.captionText.scrollWidth > this.captionText.clientWidth + 1;
      if (cut) this.caption.title = this.captionText.textContent;
      else this.caption.removeAttribute("title");
    }

    preloadNeighbors(item) {
      const items = this.queue.items;
      const index = items.findIndex(entry => entry.key === item.key);
      if (index < 0) return;
      if (this.isVideo) {
        const nextVideo = items[index + 1] ?? (this.queue.done && items.length > 1 ? items[0] : null);
        this.prewarmNextVideo(nextVideo);
      }
      const targets = this.isVideo
        ? [items[index + 1]].filter(Boolean).map(entry => entry.poster)
        : [items[index + 1], items[index + 2], items[index + 3], items[index - 1]].filter(Boolean).map(entry => entry.urls[0]);
      for (const url of targets) {
        if (!url || this.preloadCache.has(url)) continue;
        const img = new Image();
        img.decoding = "async";
        img.src = url;
        img.decode?.().catch(() => {});
        this.preloadCache.set(url, img);
        if (this.preloadCache.size > 12) {
          const oldestKey = this.preloadCache.keys().next().value;
          this.preloadCache.delete(oldestKey);
        }
      }
    }

    prewarmNextVideo(item) {
      const url = item?.urls?.[0];
      if (!item || !url) {
        this.clearPrewarm();
        return;
      }
      if (this.prewarm?.key === item.key && !this.prewarm.failed) return;
      this.clearPrewarm();
      const video = el("video");
      video.preload = "auto";
      video.playsInline = true;
      video.muted = true;
      const entry = { key: item.key, url, video, failed: false };
      video.onerror = () => {
        entry.failed = true;
        if (this.prewarm === entry) this.clearPrewarm();
      };
      video.src = url;
      video.load();
      this.prewarm = entry;
    }

    clearPrewarm() {
      if (!this.prewarm) return;
      const { video } = this.prewarm;
      this.prewarm = null;
      this.detachVideoEvents(video);
      video.pause();
      video.removeAttribute("src");
      video.load();
    }

    detachVideoEvents(video) {
      video.onerror = video.onloadedmetadata = video.onloadeddata = video.oncanplay =
        video.onplaying = video.onwaiting = video.onpause = video.ontimeupdate = video.onended = null;
    }

    createSlide(mediaNode) {
      const slide = el("div", "xr-slide", mediaNode);
      slide.dataset.state = "incoming";
      slide.style.zIndex = "1";
      slide.style.background = "#000";
      slide.style.pointerEvents = "none";
      slide.style.opacity = this.activeSlide ? "1" : "0";
      return slide;
    }

    disposeSlide(slide) {
      if (!slide) return;
      this.outgoingSlides.delete(slide);
      for (const video of slide.querySelectorAll("video")) {
        this.detachVideoEvents(video);
        video.pause();
        video.muted = true;
        video.removeAttribute("src");
        video.load();
      }
      slide.remove();
    }

    abortIncoming() {
      if (!this.incomingSlide) return;
      const slide = this.incomingSlide;
      this.incomingSlide = null;
      this.disposeSlide(slide);
    }

    settleTransition() {
      clearTimeout(this.transitionTimer);
      this.transitionTimer = 0;
      for (const anim of this.transitionAnims) {
        try { anim.cancel(); } catch {}
      }
      this.transitionAnims = [];
      for (const stale of [...this.outgoingSlides]) this.disposeSlide(stale);
      if (this.activeSlide) {
        const s = this.activeSlide;
        s.dataset.state = "active";
        s.style.zIndex = "2";
        s.style.opacity = "1";
        s.style.background = "#000";
        s.style.transform = "";
        s.style.filter = "";
        s.style.clipPath = "";
        s.style.transformOrigin = "";
        s.style.pointerEvents = "auto";
      }
    }

    mediaBoxWidth(slide) {
      const sw = this.screen.clientWidth || window.innerWidth || 1280;
      const sh = this.screen.clientHeight || window.innerHeight || 720;
      const media = slide?.firstElementChild;
      if (!media) return sw;
      const nw = media.videoWidth || media.naturalWidth || media.width || 0;
      const nh = media.videoHeight || media.naturalHeight || media.height || 0;
      if (!nw || !nh) return sw;
      const scale = Math.min(sw / nw, sh / nh);
      return Math.max(160, Math.min(sw, Math.round(nw * scale)));
    }

    commitSlide(incoming, direction = 0, instant = false) {
      if (this.closed || this.incomingSlide !== incoming) return;
      this.settleTransition();
      if (!instant && this.isOpeningContinuity) this.cancelOpenMotion();
      this.incomingSlide = null;
      const outgoing = this.activeSlide;
      this.activeSlide = incoming;
      this.activeMedia = incoming.firstElementChild;
      if (outgoing && outgoing !== incoming) {
        for (const video of outgoing.querySelectorAll("video")) {
          this.detachVideoEvents(video);
          video.pause();
          video.muted = true;
        }
        const prevImg = outgoing.querySelector("img");
        if (prevImg) {
          prevImg.classList.remove("xr-zoomable", "xr-zoomed", "xr-dragging");
        }
        outgoing.dataset.state = "outgoing";
        outgoing.style.pointerEvents = "none";
        this.outgoingSlides.add(outgoing);
      }

      const reducedMotion = prefersReducedMotion();
      let mode = !outgoing || instant || outgoing === incoming ? "none" : settings.effect;
      if (reducedMotion && mode !== "none") mode = "fade";
      if (direction === 0 && (mode === "slide" || mode === "flip" || mode === "stack")) mode = "fade";
      if (mode !== "none" && typeof incoming.animate !== "function") mode = "none";

      if (mode === "none") {
        incoming.dataset.state = "active";
        incoming.style.zIndex = "2";
        incoming.style.opacity = "1";
        incoming.style.background = this.isOpeningContinuity ? "transparent" : "#000";
        incoming.style.pointerEvents = "auto";
        if (outgoing && outgoing !== incoming) this.disposeSlide(outgoing);
        return;
      }

      const dir = direction < 0 ? -1 : 1;
      const sw = this.screen.clientWidth || window.innerWidth || 1280;
      const outW = this.mediaBoxWidth(outgoing);
      const inW = this.mediaBoxWidth(incoming);
      let duration = 300;
      const anims = [];
      const run = (node, frames, opts) => {
        const anim = node.animate(frames, { fill: "both", ...opts });
        anims.push(anim);
        return anim;
      };

      incoming.dataset.state = "active";
      incoming.style.pointerEvents = "auto";
      incoming.style.opacity = "1";
      outgoing.style.opacity = "1";

      if (mode === "fade") {
        duration = reducedMotion ? 150 : 220;
        outgoing.style.zIndex = "1";
        outgoing.style.background = "#000";
        incoming.style.zIndex = "2";
        incoming.style.background = "#000";
        run(incoming, [{ opacity: 0 }, { opacity: 1 }], { duration, easing: EASE_OUT });
      } else if (mode === "slide") {
        duration = 320;
        const gap = 36;
        const dist = Math.min(sw + gap, Math.round((outW + inW) / 2) + gap);
        const fadeSides = dist < sw - 40;
        outgoing.style.zIndex = "1";
        incoming.style.zIndex = "2";
        outgoing.style.background = "transparent";
        incoming.style.background = "transparent";
        const outFrames = fadeSides
          ? [
              { transform: "translate3d(0, 0, 0)", opacity: 1, offset: 0 },
              { transform: `translate3d(${-dir * Math.round(dist * 0.6)}px, 0, 0)`, opacity: 1, offset: 0.55 },
              { transform: `translate3d(${-dir * dist}px, 0, 0)`, opacity: 0, offset: 1 }
            ]
          : [
              { transform: "translate3d(0, 0, 0)", opacity: 1 },
              { transform: `translate3d(${-dir * dist}px, 0, 0)`, opacity: 1 }
            ];
        const inFrames = fadeSides
          ? [
              { transform: `translate3d(${dir * dist}px, 0, 0)`, opacity: 0, offset: 0 },
              { transform: `translate3d(${dir * Math.round(dist * 0.72)}px, 0, 0)`, opacity: 1, offset: 0.22 },
              { transform: "translate3d(0, 0, 0)", opacity: 1, offset: 1 }
            ]
          : [
              { transform: `translate3d(${dir * dist}px, 0, 0)`, opacity: 1 },
              { transform: "translate3d(0, 0, 0)", opacity: 1 }
            ];
        const easing = EASE_IN_OUT;
        run(outgoing, outFrames, { duration, easing });
        run(incoming, inFrames, { duration, easing });
      } else if (mode === "stack") {
        duration = 320;
        const shift = Math.min(sw, Math.round(Math.max(outW, inW) * 0.72) + 48);
        outgoing.style.background = "transparent";
        incoming.style.background = "transparent";
        const easing = EASE_OUT_STRONG;
        if (dir > 0) {
          incoming.style.zIndex = "1";
          outgoing.style.zIndex = "2";
          run(incoming, [
            { transform: "scale(0.93)", filter: "brightness(0.72)", opacity: 1 },
            { transform: "scale(1)", filter: "brightness(1)", opacity: 1 }
          ], { duration, easing });
          run(outgoing, [
            { transform: "translate3d(0, 0, 0) scale(1) rotate(0deg)", opacity: 1, offset: 0 },
            { transform: `translate3d(${-Math.round(shift * 0.55)}px, 0, 0) scale(0.98) rotate(-1deg)`, opacity: 1, offset: 0.48 },
            { transform: `translate3d(${-shift}px, 0, 0) scale(0.95) rotate(-1.8deg)`, opacity: 0, offset: 1 }
          ], { duration, easing });
        } else {
          outgoing.style.zIndex = "1";
          incoming.style.zIndex = "2";
          run(outgoing, [
            { transform: "scale(1)", filter: "brightness(1)", opacity: 1, offset: 0 },
            { transform: "scale(0.94)", filter: "brightness(0.74)", opacity: 1, offset: 0.72 },
            { transform: "scale(0.93)", filter: "brightness(0.7)", opacity: 0, offset: 1 }
          ], { duration, easing });
          run(incoming, [
            { transform: `translate3d(${-shift}px, 0, 0) scale(0.95) rotate(-1.8deg)`, opacity: 0, offset: 0 },
            { transform: `translate3d(${-Math.round(shift * 0.45)}px, 0, 0) scale(0.98) rotate(-0.8deg)`, opacity: 1, offset: 0.3 },
            { transform: "translate3d(0, 0, 0) scale(1) rotate(0deg)", opacity: 1, offset: 1 }
          ], { duration, easing });
        }
      } else if (mode === "flip") {
        duration = 360;
        const pageW = Math.max(outW, inW);
        const padX = Math.max(0, Math.floor((sw - pageW) / 2));
        const clip = `inset(0px ${padX}px 0px ${padX}px)`;
        const origin = `${padX}px 50%`;
        const easing = EASE_OUT_STRONG;
        outgoing.style.background = "#000";
        incoming.style.background = "#000";
        if (dir > 0) {
          incoming.style.zIndex = "1";
          outgoing.style.zIndex = "2";
          outgoing.style.clipPath = clip;
          outgoing.style.transformOrigin = origin;
          run(incoming, [
            { transform: "scale(0.965)", filter: "brightness(0.8)", opacity: 1 },
            { transform: "scale(1)", filter: "brightness(1)", opacity: 1 }
          ], { duration, easing });
          run(outgoing, [
            { transform: "perspective(2000px) rotateY(0deg)", filter: "brightness(1)", opacity: 1, offset: 0 },
            { transform: "perspective(2000px) rotateY(-52deg)", filter: "brightness(0.86)", opacity: 1, offset: 0.62 },
            { transform: "perspective(2000px) rotateY(-86deg)", filter: "brightness(0.65)", opacity: 0, offset: 1 }
          ], { duration, easing });
        } else {
          outgoing.style.zIndex = "1";
          incoming.style.zIndex = "2";
          incoming.style.clipPath = clip;
          incoming.style.transformOrigin = origin;
          run(outgoing, [
            { transform: "scale(1)", filter: "brightness(1)", opacity: 1 },
            { transform: "scale(0.965)", filter: "brightness(0.8)", opacity: 1 }
          ], { duration, easing });
          run(incoming, [
            { transform: "perspective(2000px) rotateY(-84deg)", filter: "brightness(0.7)", opacity: 0.05, offset: 0 },
            { transform: "perspective(2000px) rotateY(-46deg)", filter: "brightness(0.9)", opacity: 1, offset: 0.25 },
            { transform: "perspective(2000px) rotateY(0deg)", filter: "brightness(1)", opacity: 1, offset: 1 }
          ], { duration, easing });
        }
      }

      this.transitionAnims = anims;
      let done = false;
      const finish = () => {
        if (done || this.closed || this.activeSlide !== incoming) return;
        done = true;
        this.settleTransition();
      };
      Promise.allSettled(anims.map(anim => anim.finished)).then(finish);
      this.transitionTimer = setTimeout(finish, duration + 140);
    }

    syncPhotoIdleState() {
      this.stage.classList.toggle("xr-photo-idle", !this.isVideo && !settings.auto);
    }

    clearMedia() {
      clearTimeout(this.retryTimer);
      clearTimeout(this.stallTimer);
      clearTimeout(this.transitionTimer);
      this.stopPhoto();
      this.clearPrewarm();
      this.settleTransition();
      this.abortIncoming();
      if (this.activeSlide) {
        this.disposeSlide(this.activeSlide);
        this.activeSlide = null;
        this.activeMedia = null;
      }
      this.video = null;
      this.screen.replaceChildren();
    }

    failed(item) {
      clearTimeout(this.stallTimer);
      this.abortIncoming();
      this.settleTransition();
      if (this.activeSlide) {
        this.disposeSlide(this.activeSlide);
        this.activeSlide = null;
        this.activeMedia = null;
      }
      this.video = null;
      this.failureCount++;
      this.problem("媒体加载失败", () => this.show(item, { retry: true }), true);
      if (settings.auto && this.failureCount < Math.min(this.queue.items.length, 4)) {
        this.retryTimer = setTimeout(() => this.move(1, true), 2200);
      }
    }

    showVideo(item, retry, direction = 0, instant = false) {
      let resume = !retry && this.nativeId === item.key && this.startAt ? this.startAt : 0;
      this.startAt = 0;
      let variant = 0;
      let reused = false;
      let video;
      if (!retry && !resume && this.prewarm && !this.prewarm.failed && this.prewarm.key === item.key) {
        video = this.prewarm.video;
        this.prewarm = null;
        this.detachVideoEvents(video);
        variant = 1;
        reused = true;
      } else {
        video = el("video");
      }
      video.className = "xr-media";
      video.playsInline = true;
      video.loop = Boolean(item.gif && !settings.auto);
      video.removeAttribute("poster");
      video.volume = this.audio.volume;
      video.muted = this.activeSlide ? true : this.audio.muted;
      video.defaultPlaybackRate = settings.rate;
      video.playbackRate = settings.rate;
      const slide = this.createSlide(video);
      this.video = video;
      this.incomingSlide = slide;
      let revealed = false;
      let frameFallback = 0;
      const reveal = () => {
        if (revealed || this.video !== video || this.closed) return;
        revealed = true;
        clearTimeout(frameFallback);
        video.muted = this.audio.muted;
        video.volume = this.audio.volume;
        this.commitSlide(slide, direction, instant);
        if (!this.audio.muted && video.paused) this.startVideo(video);
      };
      const revealWhenPainted = () => {
        if (revealed || this.video !== video) return;
        const waitFrame = () => {
          if (revealed || this.video !== video || this.closed) return;
          if (video.readyState >= 2 && video.videoWidth > 0) {
            reveal();
          } else {
            frameFallback = setTimeout(waitFrame, 35);
          }
        };
        if (typeof video.requestVideoFrameCallback === "function") {
          video.requestVideoFrameCallback(() => {
            requestAnimationFrame(() => waitFrame());
          });
          frameFallback = setTimeout(waitFrame, 650);
        } else {
          requestAnimationFrame(() => requestAnimationFrame(() => waitFrame()));
        }
      };
      const load = () => {
        if (this.video !== video) return;
        clearTimeout(this.stallTimer);
        if (variant === item.urls.length) return this.failed(item);
        if (video.currentTime > 0) resume = video.currentTime;
        video.src = item.urls[variant++];
        video.playbackRate = settings.rate;
        this.stallTimer = setTimeout(load, 18000);
      };
      video.onerror = load;
      const onMeta = () => {
        if (this.video !== video) return;
        if (resume && resume < video.duration - .05) video.currentTime = resume;
        this.timeline(video.currentTime, video.duration);
        this.startVideo(video, () => {
          video.poster = item.poster;
          reveal();
        });
      };
      video.onloadedmetadata = onMeta;
      video.onplaying = () => {
        if (this.video !== video) return;
        clearTimeout(this.stallTimer);
        this.failureCount = 0;
        revealWhenPainted();
        this.ready();
        this.playIcon(true);
      };
      video.onwaiting = () => {
        if (this.video !== video || video.paused) return;
        this.loading("正在缓冲");
        clearTimeout(this.stallTimer);
        this.stallTimer = setTimeout(load, 18000);
      };
      video.onpause = () => {
        if (this.video !== video) return;
        clearTimeout(this.stallTimer);
        if (this.isStatusLoading) {
          clearTimeout(this.loadingTimer);
          this.isStatusLoading = false;
          this.closeOverlay(this.status, "dialog", true);
        }
        this.playIcon(false);
      };
      video.ontimeupdate = () => {
        if (this.video === video) this.timeline(video.currentTime, video.duration);
      };
      video.onended = () => {
        if (this.video !== video) return;
        if (settings.auto) this.move(1, true);
        else {
          this.playIcon(false, true);
          this.wake();
        }
      };
      this.screen.append(slide);
      this.time.textContent = "";
      if (reused) {
        this.stallTimer = setTimeout(load, 18000);
        if (video.readyState >= 1) onMeta();
      } else {
        load();
      }
    }

    async startVideo(video, onBlocked) {
      try {
        await video.play();
      } catch (error) {
        if (this.video !== video || error.name !== "NotAllowedError") return;
        this.setVolume(video.volume, true, false);
        try {
          await video.play();
          this.message("按 M 开启声音");
        } catch {
          if (this.video !== video) return;
          onBlocked?.();
          this.ready();
          this.message("按空格播放");
        }
      }
    }

    showPhoto(item, direction = 0, instant = false) {
      const image = el("img");
      image.className = "xr-media xr-zoomable";
      image.alt = item.alt || `@${item.author} 的照片`;
      image.draggable = false;
      image.decoding = "async";
      const slide = this.createSlide(image);
      this.incomingSlide = slide;
      let source = 0;
      let settled = false;
      const finishLoad = async () => {
        if (settled || this.incomingSlide !== slide) return;
        settled = true;
        clearTimeout(this.stallTimer);
        await image.decode?.().catch(() => {});
        if (this.incomingSlide !== slide || this.closed) return;
        this.failureCount = 0;
        this.commitSlide(slide, direction, instant);
        this.ready();
        this.updatePhotoTime();
        if (settings.auto) this.startPhoto();
      };
      const load = () => {
        clearTimeout(this.stallTimer);
        if (this.incomingSlide !== slide) return;
        if (source === item.urls.length) return this.failed(item);
        image.src = item.urls[source++];
        if (image.complete && image.naturalWidth) return finishLoad();
        this.stallTimer = setTimeout(load, 16000);
      };
      image.onerror = load;
      image.onload = finishLoad;
      this.screen.append(slide);
      this.updatePhotoTime();
      this.playIcon(false);
      load();
    }

    updatePhotoTime() {
      if (settings.auto) {
        this.timeline(this.elapsed, settings.seconds);
      } else {
        this.time.textContent = `自动轮播已关 · ${RollSettings.formatSeconds(settings.seconds)}`;
        fill(this.progress, 0);
      }
    }

    startPhoto() {
      if (this.activeMedia?.tagName !== "IMG" || !this.activeMedia.naturalWidth || this.photoFrame) return;
      this.playIcon(true);
      this.syncPhotoIdleState();
      this.lastTick = performance.now();
      const tick = now => {
        if (!document.hidden) this.elapsed += (now - this.lastTick) / 1000;
        this.lastTick = now;
        this.timeline(this.elapsed, settings.seconds);
        if (this.elapsed >= settings.seconds) {
          this.photoFrame = 0;
          this.move(1, true);
        } else this.photoFrame = requestAnimationFrame(tick);
      };
      this.photoFrame = requestAnimationFrame(tick);
    }

    stopPhoto() {
      if (this.photoFrame) {
        cancelAnimationFrame(this.photoFrame);
        this.photoFrame = 0;
      }
      this.playIcon(false);
      this.syncPhotoIdleState();
      if (!this.isVideo) this.updatePhotoTime();
    }

    timeline(current, duration) {
      if (!Number.isFinite(duration) || duration <= 0) return;
      const text = !this.isVideo && !Number.isInteger(duration)
        ? `${current.toFixed(1)}s / ${duration}s`
        : `${clock(current)} / ${clock(duration)}`;
      if (this.time.textContent !== text) {
        this.time.textContent = text;
        this.progress.setAttribute("aria-valuetext", text);
      }
      fill(this.progress, Math.max(0, Math.min(1, current / duration)));
    }

    seek(fraction) {
      if (this.video && Number.isFinite(this.video.duration)) {
        this.video.currentTime = fraction * this.video.duration;
        this.timeline(this.video.currentTime, this.video.duration);
      } else if (!this.isVideo) {
        this.elapsed = fraction * settings.seconds;
        this.timeline(this.elapsed, settings.seconds);
      }
    }

    skip(seconds) {
      if (!this.video || !Number.isFinite(this.video.duration)) return;
      this.video.currentTime = Math.max(0, Math.min(this.video.duration, this.video.currentTime + seconds));
      this.message(seconds > 0 ? `快进 ${seconds} 秒` : `快退 ${Math.abs(seconds)} 秒`);
    }

    stepRate(delta) {
      const speeds = RollSettings.speeds;
      const index = speeds.indexOf(settings.rate);
      const next = speeds[Math.max(0, Math.min(speeds.length - 1, (index < 0 ? 2 : index) + delta))];
      if (next === settings.rate) return;
      RollSettings.set("rate", next);
      this.message(`播放速度 ${next}×`);
    }

    toggleZoom(event) {
      const image = this.activeMedia;
      if (image?.tagName !== "IMG" || !image.naturalWidth) return;
      if (this.zoom.scale > 1) return this.resetZoom();
      this.zoom.scale = 2;
      if (event) {
        const rect = this.screen.getBoundingClientRect();
        this.setZoomOffset(rect.width / 2 - (event.clientX - rect.left), rect.height / 2 - (event.clientY - rect.top));
      } else {
        this.setZoomOffset(0, 0);
      }
      image.classList.add("xr-zoomed");
      this.zoomBtn.replaceChildren(icon("zoomOut", 19));
      this.zoomBtn.setAttribute("aria-pressed", "true");
      label(this.zoomBtn, "还原照片 (Z)");
    }

    setZoomOffset(x, y) {
      const maxX = this.screen.clientWidth * 0.5;
      const maxY = this.screen.clientHeight * 0.5;
      this.zoom.x = Math.max(-maxX, Math.min(maxX, x));
      this.zoom.y = Math.max(-maxY, Math.min(maxY, y));
      const image = this.activeMedia;
      if (image?.tagName === "IMG") image.style.transform = `translate3d(${this.zoom.x}px, ${this.zoom.y}px, 0) scale(${this.zoom.scale})`;
    }

    resetZoomState() {
      this.zoom = { scale: 1, x: 0, y: 0, dragging: false, moved: false };
      if (!this.isVideo) {
        this.zoomBtn.replaceChildren(icon("zoomIn", 19));
        this.zoomBtn.setAttribute("aria-pressed", "false");
        label(this.zoomBtn, "放大照片 (Z)");
      }
    }

    resetZoom() {
      this.resetZoomState();
      const image = this.activeMedia;
      if (image?.tagName === "IMG") {
        image.classList.remove("xr-zoomed", "xr-dragging");
        image.style.transform = "";
      }
    }

    playIcon(playing, ended = false) {
      this.play.replaceChildren(icon(ended ? "replay" : playing ? "pause" : "play", 20));
      label(this.play, ended ? "重新播放 (空格)" : playing ? "暂停 (空格)" : "播放 (空格)");
    }

    togglePlay() {
      if (!this.current) return;
      if (this.video) {
        if (this.video.paused) this.startVideo(this.video);
        else this.video.pause();
      } else if (!this.isVideo) {
        RollSettings.set("auto", !settings.auto);
      }
    }

    adjustVolume(delta) {
      const next = Math.max(0, Math.min(1, Math.round((this.audio.volume + delta) * 20) / 20));
      this.setVolume(next, next === 0, true);
      this.message(this.audio.muted ? "已静音" : `音量 ${Math.round(this.audio.volume * 100)}%`);
    }

    toggleMute(announce = false) {
      this.setVolume(this.audio.volume || .5, !this.audio.muted && this.audio.volume > 0, true);
      if (announce) this.message(this.audio.muted ? "已静音" : `音量 ${Math.round(this.audio.volume * 100)}%`);
    }

    setVolume(volume, muted, persist = true) {
      this.audio.volume = Math.max(0, Math.min(1, volume));
      this.audio.muted = muted || !this.audio.volume;
      if (persist) {
        RollSettings.set("volume", this.audio.volume);
        RollSettings.set("muted", this.audio.muted);
      }
      if (this.video) {
        this.video.volume = this.audio.volume;
        this.video.muted = this.audio.muted;
      }
      fill(this.volume, this.audio.muted ? 0 : this.audio.volume);
      this.mute.replaceChildren(icon(this.audio.muted ? "mute" : "volume", 20));
      label(this.mute, this.audio.muted ? "取消静音 (M)" : "静音 (M)");
    }

    refreshCount() {
      if (this.closed) return;
      const items = this.queue.items;
      const index = items.findIndex(item => item.key === this.current?.key);
      this.count.textContent = `${index < 0 ? "–" : index + 1} / ${items.length}${this.queue.done ? "" : "+"}`;
      if (this.isOverlayOpen(this.tray)) this.drawTray(true);
    }

    createTrayItem(item, index, active) {
      const image = el("img");
      image.loading = Math.abs(index - active) <= 10 ? "eager" : "lazy";
      image.decoding = "async";
      image.alt = "";
      image.onload = () => image.classList.add("xr-loaded");
      const thumb = new URL(item.poster);
      thumb.searchParams.set("name", "small");
      image.src = thumb.href;
      if (image.complete && image.naturalWidth) image.classList.add("xr-loaded");
      const node = button("", `第 ${index + 1} 条 · @${item.author}`, () => {
        const currentIndex = this.queue.items.findIndex(entry => entry.key === this.current?.key);
        this.show(item, { direction: index > currentIndex ? 1 : index < currentIndex ? -1 : 0 });
      }, image);
      if (item.repost) node.append(icon("repost", 15));
      node.setAttribute("aria-current", String(active === index));
      return node;
    }

    drawTray(incremental = false) {
      const items = this.queue.items;
      const active = items.findIndex(item => item.key === this.current?.key);
      const canAppend = incremental
        && this.trayKeys.length > 0
        && this.trayKeys.length <= items.length
        && this.tray.children.length === this.trayKeys.length
        && this.trayKeys.every((key, i) => items[i].key === key);
      if (canAppend) {
        for (let i = 0; i < this.tray.children.length; i++) {
          this.tray.children[i].setAttribute("aria-current", String(active === i));
        }
        for (let i = this.trayKeys.length; i < items.length; i++) {
          this.tray.append(this.createTrayItem(items[i], i, active));
          this.trayKeys.push(items[i].key);
        }
        requestAnimationFrame(() => !this.closed && this.syncTrayFade());
        return;
      }
      this.tray.replaceChildren();
      this.trayKeys = [];
      for (const [index, item] of items.entries()) {
        this.tray.append(this.createTrayItem(item, index, active));
        this.trayKeys.push(item.key);
      }
      const focus = this.tray.children[active];
      if (focus) this.tray.scrollLeft = focus.offsetLeft - (this.tray.clientWidth - focus.offsetWidth) / 2;
      requestAnimationFrame(() => !this.closed && this.syncTrayFade());
    }

    syncTrayFade() {
      if (!this.isOverlayOpen(this.tray)) return;
      const el = this.tray;
      const canLeft = el.scrollLeft > 4;
      const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      el.dataset.fade = canLeft && canRight ? "both" : canLeft ? "left" : canRight ? "right" : "none";
      if (!this.queue.done && el.scrollLeft + el.clientWidth > el.scrollWidth - 360) {
        this.queue.ensureAhead(this.queue.items.length);
      }
    }

    isOverlayOpen(node) {
      return Boolean(node && !node.hidden && node.dataset.closing !== "true");
    }

    hasOpenMenu() {
      return this.isOverlayOpen(this.help) || this.isOverlayOpen(this.picker)
        || this.isOverlayOpen(this.effectPicker) || this.isOverlayOpen(this.tray);
    }

    stopOverlayAnim(node) {
      const prev = this.overlayAnims.get(node);
      if (prev) {
        try { prev.cancel(); } catch {}
        this.overlayAnims.delete(node);
      }
    }

    placePopover(menu, trigger) {
      if (menu.hidden || !trigger?.isConnected) return;
      const pad = 16;
      const gap = 8;
      const stageRect = this.stage.getBoundingClientRect();
      const btnRect = trigger.getBoundingClientRect();
      menu.style.maxHeight = "";
      const menuW = menu.offsetWidth || 196;
      const menuH = menu.scrollHeight || 160;
      const preferredLeft = btnRect.right - stageRect.left - menuW;
      const maxLeft = Math.max(pad, stageRect.width - menuW - pad);
      const left = Math.round(Math.max(pad, Math.min(maxLeft, preferredLeft)));
      menu.style.left = `${left}px`;
      menu.style.right = "auto";
      const roomAbove = Math.floor((btnRect.top - stageRect.top) - gap - pad);
      const roomBelow = Math.floor((stageRect.bottom - btnRect.bottom) - gap - pad);
      const openAbove = roomAbove >= Math.min(menuH, 160) || roomAbove >= roomBelow;
      if (openAbove) {
        menu.style.top = "auto";
        menu.style.bottom = `${Math.round(stageRect.bottom - btnRect.top + gap)}px`;
        menu.style.maxHeight = `${Math.max(96, roomAbove)}px`;
      } else {
        menu.style.bottom = "auto";
        menu.style.top = `${Math.round(btnRect.bottom - stageRect.top + gap)}px`;
        menu.style.maxHeight = `${Math.max(96, roomBelow)}px`;
      }
      const triggerCx = (btnRect.left - stageRect.left) + btnRect.width / 2;
      const originX = Math.round(Math.max(12, Math.min(menuW - 12, triggerCx - left)));
      menu.style.transformOrigin = `${originX}px ${openAbove ? "100%" : "0%"}`;
      menu.dataset.side = openAbove ? "top" : "bottom";
    }

    placeTray() {
      const pad = 16;
      const gap = 8;
      const stageRect = this.stage.getBoundingClientRect();
      const counterRect = this.counter.getBoundingClientRect();
      this.tray.style.maxWidth = `${Math.max(200, Math.min(780, Math.floor(stageRect.width - pad * 2)))}px`;
      const bottom = counterRect.height ? Math.round(stageRect.bottom - counterRect.top + gap) : 96;
      this.tray.style.bottom = `${Math.max(pad, bottom)}px`;
      this.tray.style.transformOrigin = "50% 100%";
    }

    placeNote() {
      const stageRect = this.stage.getBoundingClientRect();
      const anchor = !this.caption.hidden ? this.caption : this.progress;
      const anchorRect = anchor.getBoundingClientRect();
      const bottom = anchorRect.height ? Math.round(stageRect.bottom - anchorRect.top + 16) : 112;
      this.note.style.bottom = `${Math.max(88, bottom)}px`;
      this.note.style.transformOrigin = "50% 100%";
    }

    openOverlay(node, kind, trigger = null) {
      this.stopOverlayAnim(node);
      delete node.dataset.closing;
      node.hidden = false;
      if (kind === "popover" && trigger) {
        this.placePopover(node, trigger);
        this.activePopover = { menu: node, trigger };
      } else if (kind === "tray") {
        this.placeTray();
      } else if (kind === "toast") {
        this.placeNote();
      } else if (kind === "dialog") {
        node.style.transformOrigin = "50% 50%";
      }
      if (typeof node.animate !== "function") return;
      const reduced = prefersReducedMotion();
      let frames;
      let options;
      if (reduced) {
        frames = [{ opacity: 0 }, { opacity: 1 }];
        options = { duration: 150, easing: EASE_OUT };
      } else if (kind === "popover") {
        const dy = node.dataset.side === "bottom" ? -6 : 6;
        frames = [
          { opacity: 0, transform: `translate3d(0, ${dy}px, 0) scale(0.96, 0.86)`, offset: 0 },
          { opacity: 1, offset: 0.45 },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1, 1)", offset: 1 }
        ];
        options = { duration: 280, easing: EASE_MENU };
      } else if (kind === "tray") {
        frames = [
          { opacity: 0, transform: "translate3d(0, 8px, 0) scale(0.96, 0.88)", offset: 0 },
          { opacity: 1, offset: 0.45 },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1, 1)", offset: 1 }
        ];
        options = { duration: 260, easing: EASE_TRAY };
      } else if (kind === "toast") {
        frames = [
          { opacity: 0, transform: "translate3d(-50%, 10px, 0) scale(0.96)", filter: "blur(4px)", offset: 0 },
          { opacity: 1, offset: 0.5 },
          { opacity: 1, transform: "translate3d(-50%, 0, 0) scale(1)", filter: "blur(0px)", offset: 1 }
        ];
        options = { duration: 220, easing: EASE_OUT_STRONG };
      } else {
        frames = [
          { opacity: 0, transform: "translate(-50%, -50%) scale(0.94)", offset: 0 },
          { opacity: 1, offset: 0.5 },
          { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 1 }
        ];
        options = { duration: 240, easing: EASE_OUT_STRONG };
      }
      const anim = node.animate(frames, options);
      this.overlayAnims.set(node, anim);
      anim.onfinish = () => {
        if (this.overlayAnims.get(node) === anim) this.overlayAnims.delete(node);
      };
    }

    closeOverlay(node, kind, immediate = false) {
      if (!node || node.hidden) return;
      if (node.dataset.closing === "true" && !immediate) return;
      this.stopOverlayAnim(node);
      if (this.activePopover?.menu === node) this.activePopover = null;
      if (immediate || typeof node.animate !== "function") {
        delete node.dataset.closing;
        node.hidden = true;
        return;
      }
      node.dataset.closing = "true";
      const reduced = prefersReducedMotion();
      let frames;
      let duration = 130;
      if (reduced) {
        frames = [{ opacity: 1 }, { opacity: 0 }];
        duration = 110;
      } else if (kind === "popover") {
        const dy = node.dataset.side === "bottom" ? -6 : 6;
        frames = [
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1, 1)" },
          { opacity: 0, transform: `translate3d(0, ${dy}px, 0) scale(0.96, 0.9)` }
        ];
      } else if (kind === "tray") {
        frames = [
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1, 1)" },
          { opacity: 0, transform: "translate3d(0, 8px, 0) scale(0.96, 0.9)" }
        ];
      } else if (kind === "toast") {
        duration = 140;
        frames = [
          { opacity: 1, transform: "translate3d(-50%, 0, 0) scale(1)" },
          { opacity: 0, transform: "translate3d(-50%, 8px, 0) scale(0.96)" }
        ];
      } else {
        duration = 120;
        frames = [
          { opacity: 1, transform: "translate(-50%, -50%) scale(1)" },
          { opacity: 0, transform: "translate(-50%, -50%) scale(0.95)" }
        ];
      }
      const anim = node.animate(frames, { duration, easing: EASE_IN, fill: "forwards" });
      this.overlayAnims.set(node, anim);
      anim.onfinish = () => {
        if (this.overlayAnims.get(node) === anim) {
          this.overlayAnims.delete(node);
          delete node.dataset.closing;
          node.hidden = true;
          anim.cancel();
        }
      };
    }

    onResize() {
      if (this.closed) return;
      if (this.activePopover && this.isOverlayOpen(this.activePopover.menu)) {
        this.placePopover(this.activePopover.menu, this.activePopover.trigger);
      }
      if (this.isOverlayOpen(this.tray)) {
        this.placeTray();
        this.syncTrayFade();
      }
      if (this.isOverlayOpen(this.note)) this.placeNote();
      this.syncCaptionTooltip();
    }

    toggleTray() {
      const open = !this.isOverlayOpen(this.tray);
      this.hideMenus();
      if (!open) return;
      this.counter.setAttribute("aria-expanded", "true");
      this.openOverlay(this.tray, "tray");
      this.drawTray();
    }

    togglePicker() {
      const open = !this.isOverlayOpen(this.picker);
      this.hideMenus();
      if (!open) return;
      this.speed.setAttribute("aria-expanded", "true");
      this.renderPicker();
      this.openOverlay(this.picker, "popover", this.speed);
    }

    renderPicker() {
      this.picker.replaceChildren();
      const options = this.isVideo ? RollSettings.speeds : RollSettings.intervals;
      const key = this.isVideo ? "rate" : "seconds";
      for (const value of options) {
        const text = this.isVideo ? `${value}×` : `${value} 秒`;
        const choice = button("", text, () => {
          RollSettings.set(key, value);
          this.hideMenus();
        }, text);
        choice.dataset.value = String(value);
        choice.setAttribute("aria-pressed", String(value === settings[key]));
        if (value === settings[key]) choice.append(icon("check", 16));
        this.picker.append(choice);
      }
      if (this.isVideo) return;
      const input = el("input");
      input.type = "number";
      input.min = String(RollSettings.minSeconds);
      input.max = String(RollSettings.maxSeconds);
      input.step = "0.5";
      input.inputMode = "decimal";
      input.value = String(settings.seconds);
      label(input, "自定义轮播秒数");
      const commit = (closeAfter = false) => {
        const parsed = Number(input.value);
        if (Number.isFinite(parsed) && parsed > 0) RollSettings.set("seconds", parsed);
        input.value = String(settings.seconds);
        if (closeAfter) {
          this.hideMenus();
          this.stage.focus({ preventScroll: true });
        }
      };
      const step = delta => {
        const current = settings.seconds;
        const amount = delta < 0 ? (current <= 3 ? 0.5 : 1) : (current < 3 ? 0.5 : 1);
        RollSettings.set("seconds", current + delta * amount);
      };
      input.addEventListener("change", () => commit(false));
      input.addEventListener("blur", () => commit(false));
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit(true);
        }
      });
      const dec = button("", "减少秒数", () => step(-1), "−");
      const inc = button("", "增加秒数", () => step(1), "+");
      const row = el("div", "xr-picker-row", dec, input, el("span", "xr-picker-unit", "秒"), inc);
      this.pickerInput = input;
      this.picker.append(el("div", "xr-picker-sep"), el("div", "xr-picker-custom", el("span", "xr-picker-label", "自定义秒数"), row));
    }

    syncPicker() {
      if (!this.isOverlayOpen(this.picker) || this.isVideo) return;
      for (const node of this.picker.querySelectorAll("button[data-value]")) {
        const active = Number(node.dataset.value) === settings.seconds;
        node.setAttribute("aria-pressed", String(active));
        node.replaceChildren(`${node.dataset.value} 秒`);
        if (active) node.append(icon("check", 16));
      }
      if (this.pickerInput && document.activeElement !== this.pickerInput) {
        this.pickerInput.value = String(settings.seconds);
      }
    }

    toggleHelp() {
      const open = !this.isOverlayOpen(this.help);
      this.hideMenus();
      if (!open) return;
      this.helpBtn.setAttribute("aria-expanded", "true");
      this.openOverlay(this.help, "dialog");
    }

    toggleEffectPicker() {
      const open = !this.isOverlayOpen(this.effectPicker);
      this.hideMenus();
      if (!open) return;
      this.effectBtn.setAttribute("aria-expanded", "true");
      this.renderEffectPicker();
      this.openOverlay(this.effectPicker, "popover", this.effectBtn);
    }

    renderEffectPicker() {
      this.effectPicker.replaceChildren();
      for (const entry of RollSettings.effects) {
        const active = entry.id === settings.effect;
        const choice = button("", entry.label, () => {
          RollSettings.set("effect", entry.id);
          this.hideMenus();
          this.message(`切换动效 · ${entry.label}`);
        }, entry.label);
        choice.dataset.effect = entry.id;
        choice.setAttribute("aria-pressed", String(active));
        if (active) choice.append(icon("check", 16));
        this.effectPicker.append(choice);
      }
    }

    cycleEffect() {
      const list = RollSettings.effects;
      const index = list.findIndex(entry => entry.id === settings.effect);
      const next = list[(index + 1) % list.length];
      RollSettings.set("effect", next.id);
      this.message(`切换动效 · ${next.label}`);
    }

    updateEffect() {
      this.effectLabel.textContent = RollSettings.effectLabel(settings.effect);
      if (this.isOverlayOpen(this.effectPicker)) this.renderEffectPicker();
    }

    hideMenus(immediate = false) {
      this.closeOverlay(this.picker, "popover", immediate);
      this.closeOverlay(this.effectPicker, "popover", immediate);
      this.closeOverlay(this.tray, "tray", immediate);
      this.closeOverlay(this.help, "dialog", immediate);
      this.pickerInput = null;
      this.speed.setAttribute("aria-expanded", "false");
      this.effectBtn.setAttribute("aria-expanded", "false");
      this.counter.setAttribute("aria-expanded", "false");
      this.helpBtn.setAttribute("aria-expanded", "false");
    }

    updateSpeed() {
      this.speed.replaceChildren(this.isVideo ? `${settings.rate}×` : RollSettings.formatSeconds(settings.seconds));
      if (!this.isVideo) this.speed.prepend(icon("timer", 16));
    }

    settingChanged(key) {
      syncSwitches(this.stage);
      this.wake();
      this.updateSpeed();
      if (key === "seconds") this.syncPicker();
      if (key === "effect") this.updateEffect();
      if (key === "rate" && this.video) this.video.playbackRate = settings.rate;
      if (key === "seconds" && !this.isVideo) {
        this.elapsed = 0;
        this.updatePhotoTime();
      }
      if (key === "auto") {
        clearTimeout(this.retryTimer);
        if (!this.isVideo) {
          if (settings.auto) this.startPhoto();
          else this.stopPhoto();
        } else {
          if (this.video) this.video.loop = Boolean(this.current?.gif && !settings.auto);
          if (settings.auto && this.video?.ended) this.move(1, true);
        }
      }
      if (key === "reposts") {
        this.sequence++;
        this.refreshCount();
        if (this.current?.repost && !settings.reposts) {
          const kept = this.queue.items.find(item => item.key === this.current.key);
          if (kept) {
            this.current = kept;
            this.repost.hidden = true;
            this.refreshCount();
          } else {
            this.move(1);
          }
        } else {
          this.prepare(this.current);
        }
      }
    }

    close() {
      if (this.closed) return;
      this.closed = true;
      this.sequence++;
      this.events.abort();
      this.unwatch();
      this.queue.close();
      clearTimeout(this.loadingTimer);
      clearTimeout(this.hideTimer);
      clearTimeout(this.noteTimer);
      clearTimeout(this.clickTimer);
      clearTimeout(this.wheelResetTimer);
      this.cancelOpenMotion();
      this.hideMenus(true);
      this.closeOverlay(this.status, "dialog", true);
      this.closeOverlay(this.note, "toast", true);
      if (this.native?.isConnected && this.video && this.nativeId === this.current?.key && this.video.readyState) {
        this.native.currentTime = this.video.currentTime;
      }
      this.clearMedia();
      if (document.fullscreenElement === this.stage) document.exitFullscreen().catch(() => {});
      this.stage.remove();
      if (this.previousFocus?.isConnected) this.previousFocus.focus({ preventScroll: true });
      this.onClose();
    }
  }
  return Player;
})();
