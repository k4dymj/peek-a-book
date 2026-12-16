"use strict";
(() => {
  const entry = document.getElementById("install-entry");
  const launch = document.getElementById("get-app");
  const guide = document.getElementById("install-guide");
  const steps = document.getElementById("install-steps");
  const done = document.getElementById("close-install");
  const ua = navigator.userAgent;
  const isiOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const mobile = isiOS || android || navigator.userAgentData?.mobile === true;
  const standalone = window.matchMedia("(display-mode: standalone)");
  const fullscreen = window.matchMedia("(display-mode: fullscreen)");
  let available, installed = false, prompting = false;

  const openAsApp = () =>
    installed || navigator.standalone === true || standalone.matches || fullscreen.matches;

  function closable() {
    return typeof guide.showModal === "function" && typeof guide.close === "function";
  }
  function hideGuide() {
    if (!guide.open) return;
    if (closable()) guide.close();
    else guide.removeAttribute("open");
  }
  function refresh() {
    entry.hidden = !mobile || openAsApp();
    if (entry.hidden) hideGuide();
  }
  function showGuide() {
    const inSafari = /Safari/.test(ua) &&
      !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|FBAN|FBAV|Instagram|WhatsApp|Line\//i.test(ua);
    const instructions = isiOS
      ? [
          ...(inSafari ? [] : ["Open this page in Safari."]),
          "Tap Share.",
          "Choose Add to Home Screen. If you don’t see it, tap View More first.",
          "If you see Open as Web App, switch it on. Tap Add.",
        ]
      : [
          "Open this page in Chrome.",
          "Tap the three-dot menu.",
          "Choose Install app or Add to Home screen and confirm.",
        ];
    steps.replaceChildren(...instructions.map(text => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }));
    if (guide.open) return;
    if (closable()) guide.showModal();
    else guide.setAttribute("open", "");
    done.focus();
  }

  window.addEventListener("beforeinstallprompt", event => {
    if (!mobile || openAsApp()) return;
    // Retain the event without showing a pop-up. User activation is required later.
    event.preventDefault();
    available = event;
    refresh();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    available = undefined;
    refresh();
  });
  launch.addEventListener("click", async () => {
    if (entry.hidden || prompting) return;
    if (!available) {
      showGuide();
      return;
    }
    const event = available;
    available = undefined; // Native install events are usable once.
    prompting = true;
    try {
      const outcome = await event.prompt();
      const choice = outcome ?? await event.userChoice;
      if (choice?.outcome === "accepted") {
        installed = true;
        refresh();
      }
    } catch {
      if (!entry.hidden) showGuide();
    } finally {
      prompting = false;
    }
  });
  guide.addEventListener("close", () => { if (!entry.hidden) launch.focus(); });
  done.addEventListener("click", event => {
    if (closable()) return;
    event.preventDefault();
    hideGuide();
    if (!entry.hidden) launch.focus();
  });
  window.addEventListener("pageshow", refresh);
  for (const mode of [standalone, fullscreen]) {
    if (typeof mode.addEventListener === "function") mode.addEventListener("change", refresh);
    else mode.addListener?.(refresh);
  }
  refresh();
})();
