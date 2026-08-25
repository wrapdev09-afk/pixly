const body = document.body;
const enabledToggle = document.getElementById("enabledToggle");
const powerSub = document.getElementById("powerSub");
const powerCard = document.getElementById("powerCard");
const headerBadge = document.getElementById("headerBadge");
const themeSegmented = document.getElementById("themeSegmented");
const themeIndicator = document.getElementById("themeIndicator");

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function updateSlidingIndicator(container, indicator, activeBtn) {
  if (!container || !indicator || !activeBtn) return;
  const containerRect = container.getBoundingClientRect();
  const btnRect = activeBtn.getBoundingClientRect();
  
  if (btnRect.width === 0) return;

  const left = btnRect.left - containerRect.left - 2;
  const width = btnRect.width;

  indicator.style.transform = `translateX(${Math.max(0, left)}px)`;
  indicator.style.width = `${width}px`;
  indicator.style.opacity = "1";
}

function resolveTheme(pref) {
  if (pref === "auto") return systemDark.matches ? "dark" : "light";
  return pref;
}

function applyTheme(pref) {
  body.setAttribute("data-theme", resolveTheme(pref));
  themeSegmented.dataset.active = pref;
  
  let activeBtn = null;
  [...themeSegmented.querySelectorAll(".seg-btn")].forEach((btn) => {
    const isActive = btn.dataset.value === pref;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    if (isActive) activeBtn = btn;
  });

  requestAnimationFrame(() => updateSlidingIndicator(themeSegmented, themeIndicator, activeBtn));
}

function applyEnabled(enabled) {
  enabledToggle.checked = enabled;
  if (enabled) {
    powerSub.textContent = "Active — hover any element";
    headerBadge.textContent = "Active";
    headerBadge.classList.add("active");
    powerCard.classList.add("is-active");
  } else {
    powerSub.textContent = "Hover & inspect CSS instantly";
    headerBadge.textContent = "Off";
    headerBadge.classList.remove("active");
    powerCard.classList.remove("is-active");
  }
}

async function sendTabMessage(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || tab.url.startsWith("chrome://") || tab.url.startsWith("edge://") || tab.url.startsWith("chrome-extension://")) {
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (err) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"]
      });
      setTimeout(() => {
        chrome.tabs.sendMessage(tab.id, message).catch(() => {});
      }, 100);
    } catch (e) {
      console.warn("Could not inject Pixly script into this tab:", e);
    }
  }
}

async function init() {
  const { enabled, theme } = await chrome.storage.local.get(["enabled", "theme"]);
  const currentTheme = theme || "auto";

  applyEnabled(!!enabled);
  applyTheme(currentTheme);

  requestAnimationFrame(() => {
    const activeThemeBtn = themeSegmented.querySelector(`.seg-btn[data-value="${currentTheme}"]`);
    updateSlidingIndicator(themeSegmented, themeIndicator, activeThemeBtn);
  });
}

enabledToggle.addEventListener("change", async () => {
  const enabled = enabledToggle.checked;
  applyEnabled(enabled);
  await chrome.storage.local.set({ enabled });
  await sendTabMessage({ type: "PIXLY_SET_ENABLED", enabled });
});

themeSegmented.addEventListener("click", async (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  const value = btn.dataset.value;
  applyTheme(value);
  await chrome.storage.local.set({ theme: value });
  await sendTabMessage({ type: "PIXLY_SET_THEME", theme: value });
});

systemDark.addEventListener("change", async () => {
  const { theme } = await chrome.storage.local.get("theme");
  if ((theme || "auto") === "auto") applyTheme("auto");
});

window.addEventListener("resize", () => {
  const activeThemeBtn = themeSegmented.querySelector(".seg-btn.active");
  updateSlidingIndicator(themeSegmented, themeIndicator, activeThemeBtn);
});

document.addEventListener("DOMContentLoaded", init);
init();
