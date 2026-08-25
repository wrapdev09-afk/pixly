// Pixly background service worker
// Keeps toolbar icon click and popup toggle in sync, 100% local.

const DEFAULTS = {
  enabled: false,
  theme: "auto", // "auto" | "light" | "dark"
};

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(Object.keys(DEFAULTS));
  const toSet = {};
  for (const key of Object.keys(DEFAULTS)) {
    if (existing[key] === undefined) toSet[key] = DEFAULTS[key];
  }
  if (Object.keys(toSet).length) await chrome.storage.local.set(toSet);
});

chrome.action.onClicked.addListener(async (tab) => {
  const { enabled } = await chrome.storage.local.get("enabled");
  const next = !enabled;
  await chrome.storage.local.set({ enabled: next });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: "PIXLY_SET_ENABLED", enabled: next }).catch(() => {});
  }
});
