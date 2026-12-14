globalThis.__xrollSettingsCleanup?.();
var RollSettings = globalThis.RollSettings = (() => {
  const defaults = { auto: false, reposts: false, wheel: true, seconds: 5, rate: 1, volume: 1, muted: false, effect: "fade" };
  const intervals = [3, 5, 8, 10];
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const effects = [
    { id: "fade", label: "柔和溶图" },
    { id: "slide", label: "滑动翻页" },
    { id: "flip", label: "书页翻动" },
    { id: "stack", label: "叠卡切换" },
    { id: "none", label: "瞬间直切" }
  ];
  const minSeconds = 0.5;
  const maxSeconds = 300;
  const values = { ...defaults };
  const listeners = new Set();

  function clampSeconds(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return defaults.seconds;
    const clamped = Math.max(minSeconds, Math.min(maxSeconds, num));
    return Math.round(clamped * 10) / 10;
  }

  function formatSeconds(value) {
    return `${clampSeconds(value)} 秒`;
  }

  function effectLabel(id) {
    return effects.find(entry => entry.id === id)?.label ?? effects[0].label;
  }

  function update(changes) {
    for (const [key, raw] of Object.entries(changes)) {
      if (!Object.hasOwn(defaults, key)) continue;
      let value = raw;
      if (key === "seconds") value = clampSeconds(value);
      if (key === "rate" && !speeds.includes(value)) value = defaults.rate;
      if (key === "effect" && !effects.some(entry => entry.id === value)) value = defaults.effect;
      if (key === "volume") value = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : defaults.volume;
      if (typeof value !== typeof defaults[key]) value = defaults[key];
      if (values[key] === value) continue;
      values[key] = value;
      for (const listener of listeners) listener(key, value);
    }
  }

  const storage = globalThis.chrome?.storage?.local;
  if (storage) {
    storage.get(defaults).then(update).catch(() => {});
    const onChanged = changes => {
      for (const [key, change] of Object.entries(changes)) update({ [key]: change.newValue });
    };
    storage.onChanged.addListener(onChanged);
    globalThis.__xrollSettingsCleanup = () => {
      try { storage.onChanged.removeListener(onChanged); } catch {}
      listeners.clear();
    };
  }
  function set(key, value) {
    update({ [key]: value });
    storage?.set({ [key]: values[key] }).catch(() => {});
  }
  function watch(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
  return { values, set, watch, intervals, speeds, effects, minSeconds, maxSeconds, clampSeconds, formatSeconds, effectLabel };
})();
