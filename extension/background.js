const X_URLS = ["https://x.com/*", "https://twitter.com/*"];
const X_PATTERN = /^https:\/\/(x|twitter)\.com\//;

async function injectTab(tabId) {
  const manifest = chrome.runtime.getManifest();
  const [mainScript, isolatedScript] = manifest.content_scripts;
  try {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: isolatedScript.css
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: mainScript.js,
      world: "MAIN"
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: isolatedScript.js,
      world: "ISOLATED"
    });
    return true;
  } catch {
    return false;
  }
}

async function injectAllOpenTabs() {
  const tabs = await chrome.tabs.query({ url: X_URLS });
  await Promise.allSettled(tabs.map(tab => tab.id ? injectTab(tab.id) : null));
}

chrome.runtime.onInstalled.addListener(() => {
  injectAllOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  injectAllOpenTabs();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "ensureInjected") return;
  chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
    if (!tab?.id || !X_PATTERN.test(tab.url || "")) {
      sendResponse({ ok: false });
      return;
    }
    const [{ result: active }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "ISOLATED",
      func: () => Boolean(globalThis.__xrollActive)
    }).catch(() => [{ result: false }]);
    if (!active) await injectTab(tab.id);
    sendResponse({ ok: true, injected: !active });
  }).catch(() => sendResponse({ ok: false }));
  return true;
});
