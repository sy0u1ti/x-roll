var RollQueue = globalThis.RollQueue = (() => {
  function send(action, source, requestId) {
    document.dispatchEvent(new CustomEvent("xroll:request", {
      detail: JSON.stringify({ action, source, requestId })
    }));
  }

  function request(action, source) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      function finish(data, error) {
        clearTimeout(timeout);
        document.removeEventListener("xroll:response", receive);
        if (error) reject(new Error(error));
        else resolve(data);
      }
      function receive(event) {
        const response = JSON.parse(event.detail);
        if (response.requestId === requestId) finish(response.data, response.error);
      }
      const timeout = setTimeout(() => finish(null, "加载超时"), action === "read" ? 800 : 15000);
      document.addEventListener("xroll:response", receive);
      send(action, source, requestId);
    });
  }

  function allowed(url, host) {
    return typeof url === "string" && url.startsWith(`https://${host}/`);
  }

  function allowedTwimg(url) {
    return typeof url === "string" && /^https:\/\/[a-z0-9-]+\.twimg\.com\//i.test(url);
  }

  function normalize(data) {
    if (!data?.items) return null;
    const items = [];
    const unique = new Set();
    for (const item of data.items) {
      if (!/^\d+$/.test(item.id) || !/^\d+$/.test(item.order) || !/^\w{1,15}$/.test(item.author)) continue;
      if (!allowedTwimg(item.poster)) continue;
      const key = `${item.id}/${item.index}`;
      const placement = `${key}/${item.order}`;
      if (unique.has(placement)) continue;
      unique.add(placement);
      const urls = item.urls.filter(allowedTwimg);
      if (item.kind === "photo") {
        const url = new URL(item.poster);
        url.searchParams.set("name", "large");
        urls.push(url.href, item.poster);
      } else if (!urls.length) continue;
      items.push({
        ...item,
        key,
        urls: [...new Set(urls)],
        text: typeof item.text === "string" ? item.text : "",
        createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
        gif: Boolean(item.gif),
        groupIndex: Number.isInteger(item.groupIndex) ? item.groupIndex : 1,
        groupSize: Number.isInteger(item.groupSize) ? item.groupSize : 1
      });
    }
    return { ...data, items, avatar: allowedTwimg(data.avatar) ? data.avatar : "" };
  }

  const read = async () => normalize(await request("read"));
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const compareIds = (a, b) => a.length - b.length || a.localeCompare(b);

  function byPlacement(a, b) {
    return Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      || compareIds(b.order, a.order) || a.index - b.index;
  }

  function playlist(feeds, kind, includeReposts) {
    const entries = feeds.flatMap(feed => feed.items)
      .filter(item => item.kind === kind && (includeReposts || !item.repost));
    if (feeds.length > 1) entries.sort(byPlacement);
    const seen = new Set();
    return entries.filter(item => {
      if (seen.has(item.key)) return false;
      seen.add(item.key);
      return true;
    });
  }

  // X can split photos, videos and reposts into separate tabs. Capture the
  // selected timeline under the viewer, then restore the original entry.
  async function captureTab(tab, signal, kind, routeOverride = null) {
    const from = location.href;
    const destination = new URL(routeOverride || tab.href, location.origin);
    if (kind && !routeOverride) destination.search = kind === "photo" ? "?filter=photo" : "";
    if (destination.pathname.toLowerCase() === location.pathname.toLowerCase()
      && destination.search === location.search) return;
    const originalEntry = window.navigation?.currentEntry;
    const position = scrollY;
    const destPath = destination.pathname.toLowerCase();
    const wantReposts = destPath.endsWith("/reposts");
    const expected = kind && !routeOverride
      ? new RegExp(`^userMedia-\\d+(?:-${kind}s)?$`)
      : /^userTweets-/;
    try {
      if (routeOverride) {
        if (!await request("visit", destination.pathname + destination.search)) return;
      } else if (kind) {
        if (!await request("media", kind)) return;
      } else tab.click();
      for (let attempt = 0; attempt < 100 && !signal.aborted; attempt++) {
        await delay(100);
        if (location.href === from) continue;
        if (location.pathname.toLowerCase() !== destPath) return;
        const feed = await read();
        if (feed && expected.test(feed.source) && feed.source.endsWith("-reposts") === wantReposts) {
          if (feed.loading && attempt < 70) continue;
          if (!feed.items.length && !feed.terminated && attempt < 25) continue;
          return feed;
        }
        if (attempt > 6 && feed?.source === "empty") return feed;
      }
      if (!signal.aborted) throw new Error("没有读到 X 的列表，请重试");
    } finally {
      if (location.pathname.toLowerCase() === destPath) {
        if (originalEntry && navigation.currentEntry.index === originalEntry.index + 1) {
          await navigation.traverseTo(originalEntry.key).finished.catch(() => {});
        } else if (!originalEntry) {
          history.back();
        }
        for (let attempt = 0; attempt < 25 && location.pathname.toLowerCase() === destPath; attempt++) await delay(50);
        if (location.href === from) {
          window.scrollTo({ top: position, behavior: "instant" });
          requestAnimationFrame(() => {
            if (location.href === from) window.scrollTo({ top: position, behavior: "instant" });
          });
        }
      }
    }
  }

  class Queue {
    constructor(feed, kind, handle, onChange, useMedia) {
      this.primary = feed;
      this.kind = kind;
      this.handle = handle;
      this.onChange = onChange;
      this.controller = new AbortController();
      this.loads = new Map();
      this.secondary = null;
      this.backup = null;
      this.fallback = null;
      this.fallbackTried = false;
      this.capture = null;
      this.pumping = false;
      this.targetCount = 300;
      this.fromReposts = /-reposts\b/.test(feed.source);
      this.mixed = /-all\b/.test(feed.source);
      this.useMedia = useMedia;
    }

    get feeds() {
      const list = [this.primary];
      if (this.fallback) list.push(this.fallback);
      if (this.secondary && (this.fromReposts || RollSettings.values.reposts)) list.push(this.secondary);
      const seen = new Set();
      return list.filter(feed => {
        if (!feed || seen.has(feed.source)) return false;
        if (!RollSettings.values.reposts && /-reposts\b/.test(feed.source)) return false;
        seen.add(feed.source);
        return true;
      });
    }

    get items() {
      return playlist(this.feeds, this.kind, RollSettings.values.reposts);
    }

    get done() {
      return !this.capture && this.feeds.every(feed => feed.done);
    }

    async collect() {
      if (this.useMedia) {
        const tab = document.querySelector(`[data-testid="primaryColumn"] a[role="tab"][href^="/${this.handle}/media" i]`);
        if (tab) {
          const previous = this.primary;
          const feed = await captureTab(tab, this.controller.signal, this.kind);
          if (feed) {
            if (previous?.source?.startsWith("userTweets-") && !/-reposts\b/.test(previous.source)) {
              this.backup = previous;
            }
            this.primary = feed;
            this.mixed = false;
            this.fromReposts = false;
          }
        }
        this.useMedia = false;
      }
      if (!this.controller.signal.aborted && this.primary?.source === "visible") {
        const refreshed = await read().catch(() => null);
        if (refreshed && refreshed.source !== "visible" && refreshed.source !== "empty") {
          this.primary = refreshed;
          this.fromReposts = /-reposts\b/.test(refreshed.source);
          this.mixed = /-all\b/.test(refreshed.source);
        }
      }
      if (this.controller.signal.aborted) return;
      if (this.secondary || this.mixed || (!this.fromReposts && !RollSettings.values.reposts)) return;
      const tabs = document.querySelectorAll('[data-testid="primaryColumn"] a[role="tab"]');
      const handlePath = `/${this.handle.toLowerCase()}`;
      const findTab = paths => [...tabs].find(element => element.origin === location.origin
        && paths.some(path => element.pathname.toLowerCase() === `${handlePath}${path}`));
      let tab = findTab(this.fromReposts ? ["", "/all"] : ["/reposts"]);
      if (!tab && !this.fromReposts && this.primary.source.startsWith("userMedia-")) {
        tab = findTab(["/all", ""]);
      }
      if (tab) this.secondary = await captureTab(tab, this.controller.signal);
    }

    async ensureFeeds() {
      if (this.capture) return this.capture;
      if (!this.useMedia && (this.secondary || this.mixed || (!this.fromReposts && !RollSettings.values.reposts))) return;
      this.capture = this.collect().finally(() => {
        this.capture = null;
        this.onChange();
      });
      return this.capture;
    }

    mergeFeed(feed, next) {
      const byKey = new Map();
      for (const item of feed.items ?? []) byKey.set(`${item.key}/${item.order}`, item);
      for (const item of next.items ?? []) byKey.set(`${item.key}/${item.order}`, item);
      const merged = [...byKey.values()];
      let oldest = next.oldest || feed.oldest;
      for (const item of merged) {
        if (!item.pinned && (!oldest || compareIds(item.order, oldest) < 0)) oldest = item.order;
      }
      Object.assign(feed, next, {
        items: merged,
        oldest,
        mediaCount: Math.max(feed.mediaCount || 0, next.mediaCount || 0),
        statusesCount: Math.max(feed.statusesCount || 0, next.statusesCount || 0)
      });
    }

    async maybeActivateFallback(force = false) {
      if (this.controller.signal.aborted || this.fallback || this.fallbackTried || this.capture) return false;
      const primary = this.primary;
      if (!primary) return false;
      const isVisible = primary.source === "visible";
      const isMedia = primary.source.startsWith("userMedia-");
      if (!isVisible && !isMedia) return false;
      const count = this.items.length;
      const expected = Math.max(primary.mediaCount || 0, this.backup?.mediaCount || 0);
      const looksShort = isVisible || force || (primary.done && (
        (this.backup && !this.backup.done && (count < 30 || (expected > 20 && count < expected * 0.6)))
        || (expected > 25 && count < Math.min(expected * 0.5, 40))
      ));
      if (!looksShort) return false;
      this.fallbackTried = true;
      if (this.backup && !this.backup.done) {
        this.fallback = this.backup;
        this.onChange();
        return true;
      }
      const tab = document.querySelector(`[data-testid="primaryColumn"] a[role="tab"][href="/${this.handle}" i]`)
        ?? document.querySelector(`[data-testid="primaryColumn"] a[role="tab"][href="/${this.handle}/all" i]`);
      if (!tab) return false;
      this.capture = captureTab(tab, this.controller.signal, null, tab.pathname)
        .then(feed => {
          if (feed && !this.controller.signal.aborted && feed.source !== primary.source) {
            this.fallback = feed;
          }
        })
        .catch(() => {})
        .finally(() => {
          this.capture = null;
          this.onChange();
        });
      await this.capture;
      return Boolean(this.fallback);
    }

    async load(feed) {
      if (this.loads.has(feed.source)) return this.loads.get(feed.source);
      const loading = request("more", feed.source)
        .then(data => {
          if (this.controller.signal.aborted) return;
          const next = normalize(data);
          if (!next) throw new Error("没有读到下一页");
          this.mergeFeed(feed, next);
          this.onChange();
        })
        .finally(() => this.loads.delete(feed.source));
      this.loads.set(feed.source, loading);
      return loading;
    }

    ensureAhead(anchorIndex = 0) {
      if (this.controller.signal.aborted) return;
      this.targetCount = Math.max(this.targetCount, Math.max(0, anchorIndex) + 300);
      this.pump();
    }

    async pump() {
      if (this.pumping || this.controller.signal.aborted) return;
      this.pumping = true;
      let pages = 0;
      let retries = 0;
      try {
        while (!this.controller.signal.aborted) {
          if (this.capture) await this.capture;
          if (this.controller.signal.aborted) return;
          if (this.done) {
            const recovered = await this.maybeActivateFallback();
            if (!recovered) return;
          }
          if (this.items.length >= this.targetCount) return;
          const pending = this.feeds.filter(feed => !feed.done);
          if (!pending.length) return;
          try {
            await Promise.all(pending.map(feed => this.load(feed)));
            pages++;
            retries = 0;
          } catch {
            const recovered = await this.maybeActivateFallback(true);
            if (recovered) {
              retries = 0;
              continue;
            }
            if (++retries > 2 || this.controller.signal.aborted) return;
            await delay(retries === 1 ? 2400 : 5500);
            continue;
          }
          if (this.controller.signal.aborted) return;
          if (!this.done && this.items.length < this.targetCount) {
            await delay(pages < 4 ? 260 : 500);
          }
        }
      } finally {
        this.pumping = false;
      }
    }

    // A sparse feed may lag behind the other. Load it up to the prospective
    // next post before committing to that post, so the merge has no gaps.
    async neighbor(current, direction, cancelled) {
      await this.ensureFeeds();
      for (let pages = 0; !cancelled(); pages++) {
        const items = this.items;
        const index = items.findIndex(item => item.key === current?.key);
        let candidate;
        if (!current) candidate = items[0];
        else if (index >= 0) candidate = items[index + direction];
        else if (direction > 0) candidate = items.find(item => byPlacement(item, current) > 0);
        else candidate = items.findLast(item => byPlacement(item, current) < 0);
        if (this.feeds.length === 1 && candidate) {
          return { item: candidate, wrapped: false };
        }
        const threshold = direction > 0 ? candidate : current;
        const pending = this.feeds.filter(feed => !feed.done && (!threshold ||
          (!threshold.pinned && (!feed.oldest || compareIds(feed.oldest, threshold.order) > 0))));
        if (!pending.length) {
          if (candidate) return { item: candidate, wrapped: false };
          if (direction > 0 && await this.maybeActivateFallback()) continue;
          if (direction < 0 && !this.done) return;
          const fallback = direction > 0 ? items[0] : items.at(-1);
          return fallback ? { item: fallback, wrapped: items.length > 1 } : undefined;
        }
        if (pages >= 15) throw new Error("这几页没有匹配的内容，可继续查找");
        try {
          await Promise.all(pending.map(feed => this.load(feed)));
        } catch (error) {
          if (await this.maybeActivateFallback(true)) continue;
          throw error;
        }
      }
    }

    prefetch(current) {
      if (this.controller.signal.aborted) return;
      const index = this.items.findIndex(item => item.key === current?.key);
      this.ensureAhead(index < 0 ? 0 : index);
    }

    close() {
      this.controller.abort();
      send("release");
    }
  }

  return { Queue, read, playlist, normalize };
})();
