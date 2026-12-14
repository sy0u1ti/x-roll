// Only this adapter runs in X's world. It reads the active profile's rendered
// timeline and uses the same "load more" operation as scrolling to the bottom.
(() => {
  window.__xrollTimelineCleanup?.();
  const sources = new Map();
  let profile = "";

  function profileName() {
    const match = location.pathname.match(/^\/(\w{1,15})(?:\/(?:all|media|reposts|with_replies|highlights))?\/?$/i);
    if (match) return match[1].toLowerCase();
    if (/^\/\w{1,15}\/status\/\d+\/(?:photo|video)\/\d+\/?$/i.test(location.pathname)) {
      const tab = document.querySelector('[data-testid="primaryColumn"] a[role="tab"][href*="/media"]');
      const tabMatch = tab?.pathname.match(/^\/(\w{1,15})\/media\/?$/i);
      if (tabMatch) return tabMatch[1].toLowerCase();
    }
  }

  function* ancestors(element) {
    const key = Object.keys(element).find(key => key.startsWith("__reactFiber$"));
    for (let fiber = element[key]; fiber; fiber = fiber.return) {
      if (fiber.memoizedProps) yield fiber.memoizedProps;
    }
  }

  const compareIds = (a, b) => a.length - b.length || a.localeCompare(b);

  function findProfileUser(state, timelineId) {
    const users = state.entities?.users?.entities;
    if (!users) return null;
    const userId = timelineId?.match(/-(\d+)(?:-|$)/)?.[1];
    if (userId && users[userId]) return users[userId];
    for (const candidate of Object.values(users)) {
      if (candidate?.screen_name?.toLowerCase() === profile) return candidate;
    }
    return null;
  }

  function findTimeline(column) {
    const selectors = [
      'article[data-testid="tweet"]',
      '[data-testid="cellInnerDiv"] [role="listitem"]',
      'a[href*="/photo/"], a[href*="/video/"]',
      '[data-testid="cellInnerDiv"]'
    ];
    const checked = new Set();
    for (const selector of selectors) {
      const nodes = column.querySelectorAll(selector);
      let inspected = 0;
      for (const row of nodes) {
        if (checked.has(row)) continue;
        checked.add(row);
        if (++inspected > 12) break;
        let store;
        const candidates = [];
        for (const props of ancestors(row)) {
          store ??= props.value?.store;
          if (props.module?.timelineId && typeof props.module.selectTimeline === "function") {
            candidates.push(props.module);
          }
        }
        if (!store?.getState || !candidates.length) continue;
        const state = store.getState();
        for (const timeline of candidates) {
          const id = timeline.timelineId;
          const user = findProfileUser(state, id);
          if (user && user.screen_name.toLowerCase() !== profile) continue;
          const matchesKind = /^user(?:Tweets|Media|Highlights)/i.test(id)
            || (user?.id_str && id.includes(user.id_str) && (timeline.fetchBottom || timeline.fetchCursor));
          if (!matchesKind) continue;
          if (timeline.selectTimeline(state)) {
            return { store, timeline, user, cache: new Map(), lastBottom: null };
          }
        }
      }
    }
  }

  function cleanTweetText(tweet, media) {
    let raw = typeof tweet.full_text === "string" ? tweet.full_text : typeof tweet.text === "string" ? tweet.text : "";
    if (!raw) return "";
    const range = tweet.display_text_range;
    if (Array.isArray(range) && range.length === 2 && Number.isInteger(range[0]) && Number.isInteger(range[1])) {
      const chars = Array.from(raw);
      raw = chars.slice(Math.max(0, range[0]), Math.min(chars.length, range[1])).join("");
    }
    for (const asset of media) {
      if (asset?.url) raw = raw.split(asset.url).join("");
    }
    for (const link of tweet.entities?.urls ?? []) {
      if (link?.url && link.display_url) raw = raw.split(link.url).join(link.display_url);
    }
    return raw.replace(/\s+/g, " ").trim().slice(0, 260);
  }

  function mediaFromTweet(tweet, author, order, repost, pinned) {
    const media = tweet.extended_entities?.media ?? tweet.entities?.media ?? [];
    const text = cleanTweetText(tweet, media);
    const createdAt = typeof tweet.created_at === "string" ? tweet.created_at : "";
    const parsed = [];
    for (let index = 0; index < media.length; index++) {
      const asset = media[index];
      const photo = asset.type === "photo";
      const gif = asset.type === "animated_gif";
      const poster = asset.media_url_https;
      if (!poster || asset.ext_media_availability?.status === "Unavailable") continue;
      const variants = asset.video_info?.variants ?? [];
      const urls = variants
        .filter(variant => variant.content_type === "video/mp4" && variant.url)
        .sort((first, second) => (second.bitrate ?? 0) - (first.bitrate ?? 0))
        .map(variant => variant.url);
      if (!photo && !urls.length) continue;
      parsed.push({
        id: tweet.id_str,
        author,
        order,
        pinned,
        repost,
        gif,
        index: index + 1,
        kind: photo ? "photo" : "video",
        poster,
        urls,
        alt: asset.ext_alt_text || "",
        text,
        createdAt
      });
    }
    const counts = { photo: 0, video: 0 };
    for (const item of parsed) counts[item.kind]++;
    const seen = { photo: 0, video: 0 };
    for (const item of parsed) {
      seen[item.kind]++;
      item.groupIndex = seen[item.kind];
      item.groupSize = counts[item.kind];
    }
    return parsed;
  }

  function snapshot(source) {
    const { store, timeline, user } = source;
    const state = store.getState();
    const feed = timeline.selectTimeline(state);
    if (!feed) throw new Error("列表已刷新，请重新打开");
    const tweets = state.entities.tweets.entities;
    const users = state.entities.users.entities;
    source.cache ??= new Map();
    const currentItems = [];
    let oldest;
    function visit(entry, pinned = false) {
      if (!entry) return;
      if (entry.item && !entry.type) return visit(entry.item, pinned);
      const content = entry?.content;
      if (!content || content.promotedMetadata) return;
      if (entry.type === "timelineModule") {
        for (const child of content.items ?? []) visit(child, pinned);
        return;
      }
      if (entry.type !== "tweet") return;
      const post = tweets[content.id];
      if (!post) return;
      const owner = users[post.user]?.screen_name;
      const originalId = content.retweetedStatusId || post.retweeted_status_id_str;
      const repost = Boolean(originalId || /-reposts\b/.test(timeline.timelineId) || content.socialContext?.type === "Retweet");
      if (!repost && owner?.toLowerCase() !== profile) return;
      const original = tweets[originalId] ?? post;
      const author = users[original.user]?.screen_name ?? owner;
      const order = content.id;
      if (!pinned && (!oldest || compareIds(order, oldest) < 0)) oldest = order;
      currentItems.push(...mediaFromTweet(original, author, order, repost, pinned));
    }
    visit(feed.pinnedEntry, true);
    for (const entry of feed.entries) visit(entry);
    for (const item of currentItems) {
      source.cache.set(`${item.id}/${item.index}/${item.order}`, item);
    }
    const items = [...source.cache.values()];
    for (const item of items) {
      if (!item.pinned && (!oldest || compareIds(item.order, oldest) < 0)) oldest = item.order;
    }
    const bottomCursor = feed.entries.findLast(e => e.type === "timelineCursor" && e.content?.cursorType === "Bottom");
    if (bottomCursor) source.lastBottom = bottomCursor;
    const initialStatus = timeline.selectInitialFetchStatus?.(state);
    const bottomStatus = timeline.selectBottomFetchStatus?.(state);
    const loading = initialStatus === "loading" || bottomStatus === "loading";
    const terminated = Boolean(feed.terminatedStatus?.atBottom);
    const canFetch = Boolean(timeline.fetchBottom || timeline.fetchCursor);
    const resolvedUser = user ?? findProfileUser(state, timeline.timelineId);
    return {
      source: timeline.timelineId,
      name: resolvedUser?.name,
      avatar: resolvedUser?.profile_image_url_https,
      items,
      oldest,
      loading,
      terminated,
      mediaCount: Number.isFinite(resolvedUser?.media_count) ? resolvedUser.media_count : 0,
      statusesCount: Number.isFinite(resolvedUser?.statuses_count) ? resolvedUser.statuses_count : 0,
      done: Boolean(!loading && (terminated || !bottomCursor || !canFetch))
    };
  }

  // Some versions of X only attach the post to the article component.
  function visibleItems(column) {
    const items = [];
    for (const article of column.querySelectorAll('article[data-testid="tweet"]')) {
      const url = article.querySelector("time")?.closest("a")?.pathname;
      const post = url?.match(/^\/(\w+)\/status\/(\d+)/i);
      if (!post) continue;
      const repost = post[1].toLowerCase() !== profile || /\/reposts\/?$/.test(location.pathname);
      if (repost && !article.querySelector('[data-testid="socialContext"]') && !/\/reposts\/?$/.test(location.pathname)) continue;
      for (const props of ancestors(article)) {
        if (props.tweet?.id_str !== post[2]) continue;
        items.push(...mediaFromTweet(props.tweet, post[1], post[2], repost, false));
        break;
      }
    }
    for (const link of column.querySelectorAll('a[href*="/photo/"]')) {
      const post = link.pathname.match(/^\/(\w+)\/status\/(\d+)\/photo\/(\d+)/i);
      const poster = link.querySelector('img[src*="/media/"]')?.src;
      if (!post || !poster || post[1].toLowerCase() !== profile) continue;
      items.push({
        id: post[2],
        author: post[1],
        order: post[2],
        index: Number(post[3]),
        groupIndex: 1,
        groupSize: 1,
        poster,
        kind: "photo",
        urls: [],
        repost: false,
        gif: false,
        text: "",
        createdAt: ""
      });
    }
    return { source: "visible", items, done: true };
  }

  function read() {
    const column = document.querySelector('[data-testid="primaryColumn"]');
    if (!column) return;
    const source = findTimeline(column);
    if (!source) {
      const visible = visibleItems(column);
      if (!visible.items.length && column.querySelector('[data-testid="emptyState"]')) {
        return { source: "empty", items: [], done: true };
      }
      return visible;
    }
    const existing = sources.get(source.timeline.timelineId);
    if (existing) {
      source.cache = existing.cache;
      source.lastBottom ??= existing.lastBottom;
    }
    const data = snapshot(source);
    sources.set(data.source, source);
    return data;
  }

  function pushRoute(url) {
    const anchor = document.querySelector(`[data-testid="primaryColumn"] a[role="tab"][href^="/${profile}" i]`)
      ?? document.querySelector('[data-testid="primaryColumn"] a[role="tab"]');
    if (!anchor) return false;
    for (const props of ancestors(anchor)) {
      if (!props.history?.push) continue;
      if (url === location.pathname + location.search) return false;
      props.history.push(url);
      return true;
    }
    return false;
  }

  function visitMedia(kind) {
    const tab = document.querySelector(`[data-testid="primaryColumn"] a[role="tab"][href^="/${profile}/media" i]`);
    if (!tab) return false;
    return pushRoute(`${tab.pathname}${kind === "photo" ? "?filter=photo" : ""}`);
  }

  async function waitIdle(timeline, store, cursorEntry) {
    for (let attempt = 0; attempt < 90; attempt++) {
      const state = store.getState();
      const bottomLoading = timeline.selectBottomFetchStatus?.(state) === "loading";
      const cursorLoading = cursorEntry && timeline.selectCursorFetchStatus?.(state, cursorEntry) === "loading";
      if (!bottomLoading && !cursorLoading) break;
      await new Promise(resolve => setTimeout(resolve, 125));
    }
  }

  async function dispatchCursor(store, timeline, feed, cursorEntry) {
    const trailing = feed.entries.at(-1);
    if (timeline.fetchBottom && trailing && trailing === cursorEntry) {
      await store.dispatch(timeline.fetchBottom());
    } else if (timeline.fetchCursor && cursorEntry) {
      await store.dispatch(timeline.fetchCursor(cursorEntry, { count: 20 }));
    } else if (timeline.fetchBottom) {
      await store.dispatch(timeline.fetchBottom());
    }
    await waitIdle(timeline, store, cursorEntry);
  }

  async function more(source) {
    if (source.pending) return source.pending;
    const { timeline, store } = source;
    source.pending = (async () => {
      const before = timeline.selectTimeline(store.getState());
      if (!before) throw new Error("列表已刷新，请重新打开");
      const findBottom = feed => feed.entries.findLast(e => e.type === "timelineCursor" && e.content?.cursorType === "Bottom");
      const cursorVal = feed => findBottom(feed)?.content?.value;
      const beforeCursor = findBottom(before) ?? (!before.terminatedStatus?.atBottom ? source.lastBottom : null);
      const beforeCount = before.entries.length;
      const beforeCursorVal = beforeCursor?.content?.value;
      if (timeline.selectBottomFetchStatus?.(store.getState()) === "loading") {
        await waitIdle(timeline, store, beforeCursor);
      } else if (beforeCursor) {
        await dispatchCursor(store, timeline, before, beforeCursor);
      }
      let after = timeline.selectTimeline(store.getState());
      if (!after) throw new Error("列表已刷新，请重新打开");
      let data = snapshot(source);
      if (!data.done && beforeCursorVal && cursorVal(after) === beforeCursorVal && after.entries.length === beforeCount) {
        await new Promise(resolve => setTimeout(resolve, 600));
        const retryCursor = findBottom(after) ?? source.lastBottom;
        if (retryCursor && timeline.fetchCursor) {
          await store.dispatch(timeline.fetchCursor(retryCursor, { count: 20 }));
          await waitIdle(timeline, store, retryCursor);
        } else if (timeline.fetchBottom) {
          await store.dispatch(timeline.fetchBottom());
          await waitIdle(timeline, store, retryCursor);
        }
        after = timeline.selectTimeline(store.getState());
        if (!after) throw new Error("列表已刷新，请重新打开");
        data = snapshot(source);
      }
      if (!data.done && beforeCursorVal && cursorVal(after) === beforeCursorVal && after.entries.length === beforeCount) {
        throw new Error("X 暂时没有返回新内容");
      }
      return data;
    })();
    try {
      return await source.pending;
    } finally {
      source.pending = null;
    }
  }

  const onRequest = event => {
    const current = profileName();
    if (!current || typeof event.detail !== "string") return;
    if (profile !== current) {
      profile = current;
      sources.clear();
    }
    let request;
    try {
      request = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!request || typeof request.action !== "string") return;
    const { requestId, action, source } = request;
    const reply = (data, error) => document.dispatchEvent(new CustomEvent("xroll:response", {
      detail: JSON.stringify({ requestId, data, error })
    }));
    try {
      if (action === "read") reply(read());
      if (action === "media") reply(visitMedia(source));
      if (action === "visit") reply(pushRoute(source));
      if (action === "more") {
        const captured = sources.get(source);
        if (!captured) return reply(null, "请重新打开播放列表");
        more(captured).then(reply, error => reply(null, error.message));
      }
      if (action === "release") sources.clear();
    } catch {
      reply(null, "无法读取此页的媒体");
    }
  };
  document.addEventListener("xroll:request", onRequest);
  window.__xrollTimelineCleanup = () => {
    document.removeEventListener("xroll:request", onRequest);
    sources.clear();
  };
})();
