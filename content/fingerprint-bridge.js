// Relays fingerprint signals out of the page's MAIN-world context (fingerprint-hook.js)
// into the extension. MAIN-world scripts can't call chrome.runtime.* directly, so
// fingerprint-hook.js dispatches a plain DOM CustomEvent and this isolated-world
// content script (which *does* have extension API access) listens for it and forwards
// it to the background service worker. This file does no detection of its own.
window.addEventListener('trackerledger:fingerprint', (event) => {
  const { technique, count, detail } = event.detail || {};
  if (!technique) return;
  chrome.runtime.sendMessage({ type: 'FINGERPRINT_EVENT', technique, count: count || 1, detail }).catch(() => {
    // Extension context can be invalidated (e.g. mid-reload during development);
    // dropping the signal is fine, this is best-effort telemetry-free observation.
  });
});
