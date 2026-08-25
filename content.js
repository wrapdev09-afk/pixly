(() => {
  if (window.__PIXLY_INJECTED__) return;
  window.__PIXLY_INJECTED__ = true;

  const state = {
    enabled: false,
    theme: "auto",
    locked: false,
    currentEl: null,
    toastTimer: null,
    mouseX: 0,
    mouseY: 0,
  };

  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  // ---------- Shadow root setup ----------
  const host = document.createElement("div");
  host.id = "pixly-host";
  host.style.position = "fixed";
  host.style.top = "0";
  host.style.left = "0";
  host.style.width = "0";
  host.style.height = "0";
  host.style.zIndex = "2147483647";
  host.style.pointerEvents = "none";
  host.style.all = "initial";

  const shadow = host.attachShadow({ mode: "open" });

  const styleLink = document.createElement("link");
  styleLink.rel = "stylesheet";
  styleLink.href = chrome.runtime.getURL("overlay.css");
  shadow.appendChild(styleLink);

  const root = document.createElement("div");
  root.id = "pixly-root";
  shadow.appendChild(root);

  const overlayBox = document.createElement("div");
  overlayBox.className = "pixly-overlay";
  const modal = document.createElement("div");
  modal.className = "pixly-card-modal";
  root.appendChild(overlayBox);
  root.appendChild(modal);

  function mount() {
    if (!document.documentElement.contains(host)) {
      document.documentElement.appendChild(host);
    }
  }

  function resolveTheme() {
    if (state.theme === "auto") return systemDark.matches ? "dark" : "light";
    return state.theme;
  }

  function applyTheme() {
    root.setAttribute("data-theme", resolveTheme());
  }

  // ---------- Robust Color & Background Extractor ----------
  function colorToHexAndRgb(colorStr) {
    if (!colorStr || colorStr === "transparent" || colorStr === "rgba(0, 0, 0, 0)") return null;

    const m = colorStr.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      const r = Math.round(parts[0] ?? 0);
      const g = Math.round(parts[1] ?? 0);
      const b = Math.round(parts[2] ?? 0);
      const a = parts[3] !== undefined ? parseFloat(parts[3]) : 1;
      if (a < 0.01) return null;
      const hex = `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
      return { hex, raw: colorStr, r, g, b, a };
    }

    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = colorStr;
      const computed = ctx.fillStyle;
      if (computed.startsWith("#")) {
        const num = parseInt(computed.slice(1), 16);
        const r = (num >> 16) & 255;
        const g = (num >> 8) & 255;
        const b = num & 255;
        return { hex: computed.toUpperCase(), raw: colorStr, r, g, b, a: 1 };
      }
      if (computed.startsWith("rgba")) {
        const m2 = computed.match(/rgba?\(([^)]+)\)/);
        if (m2) {
          const parts = m2[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
          const r = Math.round(parts[0] ?? 0);
          const g = Math.round(parts[1] ?? 0);
          const b = Math.round(parts[2] ?? 0);
          const hex = `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
          return { hex, raw: colorStr, r, g, b, a: parts[3] ?? 1 };
        }
      }
    } catch (e) {}

    return { hex: colorStr, raw: colorStr, r: 0, g: 0, b: 0, a: 1 };
  }

  function getElementBackground(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      const cs = window.getComputedStyle(node);

      // Check background-color
      const parsedBg = colorToHexAndRgb(cs.backgroundColor);
      if (parsedBg && parsedBg.a > 0.05) {
        return { isGradient: false, hex: parsedBg.hex, raw: cs.backgroundColor, swatch: cs.backgroundColor };
      }

      // Check background-image (gradients)
      if (cs.backgroundImage && cs.backgroundImage !== "none" && !cs.backgroundImage.startsWith("url(")) {
        return { isGradient: true, hex: "Gradient", raw: cs.backgroundImage, swatch: cs.backgroundImage };
      }

      node = node.parentElement;
    }

    return { isGradient: false, hex: "#FFFFFF", raw: "rgb(255, 255, 255)", swatch: "#ffffff" };
  }

  function getElementColor(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      const cs = window.getComputedStyle(node);
      const parsed = colorToHexAndRgb(cs.color);
      if (parsed && parsed.a > 0.05) {
        return parsed;
      }
      node = node.parentElement;
    }
    return { hex: "#000000", raw: "rgb(0, 0, 0)" };
  }

  function formatFontWeight(weight, fontName) {
    const w = String(weight);
    const map = {
      "100": "100 (Thin)",
      "200": "200 (ExtraLight)",
      "300": "300 (Light)",
      "400": "400 (Regular)",
      "500": "500 (Medium)",
      "600": "600 (SemiBold)",
      "700": "700 (Bold)",
      "800": "800 (ExtraBold)",
      "900": "900 (Black)",
    };

    if (map[w]) return map[w];
    if (fontName.toLowerCase().includes("bold")) return `${w} (Bold)`;
    return w;
  }

  function getElementTypeInfo(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "img") {
      const src = el.currentSrc || el.src || "";
      const ext = src.split(".").pop().split(/[?#]/)[0].toUpperCase();
      return { isImage: true, type: ["PNG", "JPG", "WEBP", "SVG", "GIF"].includes(ext) ? ext : "IMG", src };
    }
    if (tag === "svg" || el.querySelector("svg")) {
      return { isSvg: true, type: "SVG" };
    }
    return { isElement: true, type: tag.toUpperCase() };
  }

  function showToast(text) {
    if (state.toastTimer) clearTimeout(state.toastTimer);
    const existing = modal.querySelector(".pixly-toast-alert");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.className = "pixly-toast-alert";
    toast.innerHTML = `<span>✓</span><span>${text}</span>`;
    modal.appendChild(toast);

    state.toastTimer = setTimeout(() => {
      toast.remove();
    }, 1800);
  }

  // ---------- Overlay & Modal Building ----------
  function updateOverlay(el) {
    const rect = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);

    overlayBox.style.setProperty("--pixly-top", `${rect.top}px`);
    overlayBox.style.setProperty("--pixly-left", `${rect.left}px`);
    overlayBox.style.setProperty("--pixly-width", `${rect.width}px`);
    overlayBox.style.setProperty("--pixly-height", `${rect.height}px`);

    overlayBox.style.setProperty("--pixly-margin-top", cs.marginTop);
    overlayBox.style.setProperty("--pixly-margin-right", cs.marginRight);
    overlayBox.style.setProperty("--pixly-margin-bottom", cs.marginBottom);
    overlayBox.style.setProperty("--pixly-margin-left", cs.marginLeft);

    overlayBox.style.setProperty("--pixly-border-top", cs.borderTopWidth);
    overlayBox.style.setProperty("--pixly-border-right", cs.borderRightWidth);
    overlayBox.style.setProperty("--pixly-border-bottom", cs.borderBottomWidth);
    overlayBox.style.setProperty("--pixly-border-left", cs.borderLeftWidth);

    overlayBox.style.setProperty("--pixly-padding-top", cs.paddingTop);
    overlayBox.style.setProperty("--pixly-padding-right", cs.paddingRight);
    overlayBox.style.setProperty("--pixly-padding-bottom", cs.paddingBottom);
    overlayBox.style.setProperty("--pixly-padding-left", cs.paddingLeft);

    overlayBox.classList.toggle("locked", state.locked);
    modal.classList.toggle("interactive", state.locked);
  }

  function buildModal(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);
    const typeInfo = getElementTypeInfo(el);

    const tag = el.tagName.toLowerCase();
    const selectorName = tag + (el.id ? `#${el.id}` : "") + (el.classList.length ? `.${[...el.classList].slice(0, 1).join(".")}` : "");

    // Font info
    const rawFont = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim();
    const cleanFont = rawFont.replace(/_/g, " ");
    const fontSize = `${Math.round(parseFloat(cs.fontSize))}px`;
    const weightLabel = formatFontWeight(cs.fontWeight, rawFont);
    const typoText = `${cleanFont}, ${fontSize} (${weightLabel})`;

    // Colors
    const textColor = getElementColor(el);
    const bgData = getElementBackground(el);

    const dimText = `${Math.round(rect.width)} × ${Math.round(rect.height)}px`;

    // Authentic Element Preview Box (Left Column)
    let previewHTML = "";
    if (typeInfo.isImage && typeInfo.src) {
      previewHTML = `<img src="${typeInfo.src}" class="pixly-preview-content" alt="Asset" />`;
    } else if (typeInfo.isSvg) {
      const svgEl = el.tagName.toLowerCase() === "svg" ? el : el.querySelector("svg");
      previewHTML = svgEl ? svgEl.outerHTML : `<span style="font-size: 11px; font-weight:700;">SVG</span>`;
    } else {
      const textSample = el.textContent ? el.textContent.trim().replace(/\s+/g, " ") : "";
      if (textSample.length > 0) {
        previewHTML = `
          <div style="padding: 4px 8px; border-radius: ${cs.borderRadius || '4px'}; background: ${bgData.swatch}; color: ${textColor.raw}; font-family: ${cs.fontFamily}; font-size: 11px; font-weight: ${cs.fontWeight}; max-width: 80px; max-height: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-shadow: 0 1px 4px rgba(0,0,0,0.15); text-align: center;">
            ${textSample.slice(0, 18)}
          </div>
        `;
      } else {
        previewHTML = `
          <div class="pixly-preview-fallback">
            <div style="width: 28px; height: 28px; border-radius: ${cs.borderRadius || '5px'}; background: ${bgData.swatch}; border: 1px solid rgba(255,255,255,0.2);"></div>
            <span style="font-weight: 700; font-size: 9.5px; color: var(--pixly-text);">${tag}</span>
          </div>
        `;
      }
    }

    modal.innerHTML = `
      <button class="pixly-close-btn" id="pixlyCloseBtn" aria-label="Close">
        <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>

      <div class="pixly-modal-body">
        <!-- Left: Preview Column -->
        <div class="pixly-preview-col">
          <div class="pixly-preview-box">
            ${previewHTML}
          </div>
          <div class="pixly-meta-pill">
            <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
              <circle cx="8.5" cy="8.5" r="1.5"></circle>
              <polyline points="21 15 16 10 5 21"></polyline>
            </svg>
            <span>${typeInfo.type} · ${dimText}</span>
          </div>
        </div>

        <!-- Right: Details Column -->
        <div class="pixly-details-col">
          <div class="pixly-tag-badge">${tag}</div>
          <h2 class="pixly-title">${typeInfo.isImage ? "Asset Details" : "Element Details"}</h2>
          <p class="pixly-subtitle">${typeInfo.isImage ? "Image asset information." : "Computed properties."}</p>

          <div class="pixly-props-table">
            <!-- Dimensions -->
            <div class="pixly-item-row">
              <div class="pixly-item-left">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 3H3v18h18V3z"></path>
                  <path d="M9 3v18"></path>
                </svg>
                <span>Dimensions</span>
              </div>
              <div class="pixly-item-right">
                <span class="pixly-item-pill">${dimText}</span>
                <button class="pixly-copy-icon-btn" data-copy="${dimText}" title="Copy Dimensions">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                </button>
              </div>
            </div>

            <!-- Typography -->
            <div class="pixly-item-row">
              <div class="pixly-item-left">
                <span style="font-size: 11px; font-weight: 700; font-family: serif;">Aa</span>
                <span>Typography</span>
              </div>
              <div class="pixly-item-right">
                <span class="pixly-item-val" title="${typoText}">${typoText}</span>
                <button class="pixly-copy-icon-btn" data-copy="${typoText}" title="Copy Typography">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                </button>
              </div>
            </div>

            <!-- Color -->
            <div class="pixly-item-row">
              <div class="pixly-item-left">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>
                </svg>
                <span>Color</span>
              </div>
              <div class="pixly-item-right">
                <span class="pixly-item-val">
                  <i class="pixly-swatch-box" style="background:${textColor.raw}"></i>
                  ${textColor.hex}
                </span>
                <button class="pixly-copy-icon-btn" data-copy="${textColor.hex}" title="Copy Color">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                </button>
              </div>
            </div>

            <!-- Background -->
            <div class="pixly-item-row">
              <div class="pixly-item-left">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                </svg>
                <span>Background</span>
              </div>
              <div class="pixly-item-right">
                <span class="pixly-item-val">
                  <i class="pixly-swatch-box" style="background:${bgData.swatch}"></i>
                  ${bgData.hex}
                </span>
                <button class="pixly-copy-icon-btn" data-copy="${bgData.hex !== 'Gradient' ? bgData.hex : bgData.raw}" title="Copy Background">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Action Bar -->
      <div class="pixly-actions-bar">
        <button class="pixly-btn-secondary" id="pixlyDevToolsBtn">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="16 18 22 12 16 6"></polyline>
            <polyline points="8 6 2 12 8 18"></polyline>
          </svg>
          <span>Inspect</span>
        </button>

        <div class="pixly-right-actions">
          <button class="pixly-btn-primary ${state.locked ? "pinned" : ""}" id="pixlyPinBtn">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="12" y1="17" x2="12" y2="22"></line>
              <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"></path>
            </svg>
            <span>${state.locked ? "Pinned" : "Pin to board"}</span>
          </button>

          <button class="pixly-btn-secondary" id="pixlyCopyAllBtn">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            <span>Copy all</span>
          </button>
        </div>
      </div>
    `;

    // Event Listeners on Modal Buttons
    modal.querySelector("#pixlyCloseBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      state.locked = false;
      hide();
    });

    modal.querySelector("#pixlyPinBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      state.locked = !state.locked;
      updateOverlay(state.currentEl);
      buildModal(state.currentEl);
      showToast(state.locked ? "Pinned" : "Live Inspecting");
    });

    modal.querySelector("#pixlyCopyAllBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const cssBlock = `/* Pixly Asset & CSS */\nSelector: ${selectorName}\nDimensions: ${dimText}\nTypography: ${typoText}\nColor: ${textColor.hex} (${textColor.raw})\nBackground: ${bgData.hex} (${bgData.raw})`;
      navigator.clipboard.writeText(cssBlock).catch(() => {});
      showToast("Copied all properties!");
    });

    modal.querySelector("#pixlyDevToolsBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      console.log("Pixly Target Element:", el, cs);
      showToast("Logged to Console");
    });

    modal.querySelectorAll(".pixly-copy-icon-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const text = btn.dataset.copy;
        if (text) {
          navigator.clipboard.writeText(text).catch(() => {});
          btn.classList.add("copied");
          showToast(`Copied: ${text}`);
          setTimeout(() => btn.classList.remove("copied"), 1200);
        }
      });
    });

    positionModal();
  }

  function positionModal() {
    const cardWidth = 370;
    const cardHeight = modal.offsetHeight || 220;
    const offset = 18;

    let top = state.mouseY + offset;
    let left = state.mouseX + offset;

    // Viewport bounds check
    if (top + cardHeight > window.innerHeight - 10) {
      top = state.mouseY - cardHeight - offset;
    }
    if (top < 10) top = 10;

    if (left + cardWidth > window.innerWidth - 10) {
      left = state.mouseX - cardWidth - offset;
    }
    if (left < 10) left = 10;

    modal.style.setProperty("--pixly-tt-top", `${top}px`);
    modal.style.setProperty("--pixly-tt-left", `${left}px`);
  }

  // ---------- Event Handlers ----------
  function onMouseMove(e) {
    state.mouseX = e.clientX;
    state.mouseY = e.clientY;

    if (!state.enabled || state.locked) return;

    // Get exact target element under cursor
    const el = document.elementFromPoint(e.clientX, e.clientY) || e.target;
    if (!el || el.id === "pixly-host" || host.contains(el)) return;

    if (el !== state.currentEl) {
      state.currentEl = el;
      updateOverlay(el);
      buildModal(el);
      show();
    } else {
      positionModal();
    }
  }

  function onClick(e) {
    if (!state.enabled) return;
    if (host.contains(e.target)) return;

    if (state.locked) {
      state.locked = false;
      const el = document.elementFromPoint(e.clientX, e.clientY) || e.target;
      if (el && !host.contains(el)) {
        state.currentEl = el;
        updateOverlay(el);
        buildModal(el);
        show();
      }
      return;
    }

    state.locked = true;
    if (state.currentEl) {
      updateOverlay(state.currentEl);
      buildModal(state.currentEl);
      showToast("Pinned! Ready to copy");
    }
  }

  function onKeyDown(e) {
    if (e.key === "Escape" && state.enabled) {
      state.locked = false;
      hide();
    }
  }

  function onScroll() {
    if (!state.enabled || !state.currentEl) return;
    updateOverlay(state.currentEl);
  }

  function show() {
    overlayBox.classList.add("visible");
    modal.classList.add("visible");
  }

  function hide() {
    overlayBox.classList.remove("visible", "locked");
    modal.classList.remove("visible", "interactive");
    state.currentEl = null;
    state.locked = false;
  }

  function setEnabled(enabled) {
    state.enabled = enabled;
    if (enabled) {
      mount();
      applyTheme();
      window.addEventListener("mousemove", onMouseMove, { capture: true, passive: true });
      window.addEventListener("click", onClick, { capture: true });
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("keydown", onKeyDown, true);
    } else {
      hide();
      window.removeEventListener("mousemove", onMouseMove, { capture: true, passive: true });
      window.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("scroll", onScroll, { passive: true });
      window.removeEventListener("keydown", onKeyDown, true);
    }
  }

  // ---------- Messaging ----------
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "PIXLY_SET_ENABLED") setEnabled(msg.enabled);
    if (msg.type === "PIXLY_SET_THEME") {
      state.theme = msg.theme;
      applyTheme();
    }
  });

  systemDark.addEventListener("change", () => {
    if (state.theme === "auto") applyTheme();
  });

  // ---------- Init from storage ----------
  chrome.storage.local.get(["enabled", "theme"]).then((cfg) => {
    state.theme = cfg.theme || "auto";
    mount();
    applyTheme();
    if (cfg.enabled) setEnabled(true);
  });
})();
