// Tracker Ledger fingerprinting-signal detector -- runs in the PAGE's own JS context
// ("world": "MAIN" in manifest.json), not the extension's isolated content-script world.
// That's required here specifically: wrapping HTMLCanvasElement.prototype.getImageData
// etc. from an isolated world does NOT intercept calls made by the page's own scripts,
// since isolated worlds get separate copies of built-in prototypes. Running in MAIN
// world means we patch the exact objects the page's scripts call.
//
// SCOPE NOTE: this file is intentionally self-contained and isolated from the rest of
// the extension (background.js never imports this; it only receives relayed events via
// fingerprint-bridge.js). Fingerprinting detection is inherently heuristic and can never
// be exhaustive -- we're flagging well-known *patterns*, not proving intent. To extend
// coverage later (e.g. AudioContext fingerprinting, font-enumeration via canvas text
// measurement, WebRTC local IP leaks, Intl.* locale probing), add another `wrap(...)`
// or property-getter hook below and give it its own technique name -- nothing outside
// this file needs to change.
(function () {
  'use strict';

  // Batch signals and flush at most once/sec per technique instead of dispatching an
  // event per API call. Some of these APIs (WebGL getParameter, canvas getImageData)
  // are called dozens of times per second by ordinary games/animations, not just
  // fingerprint scripts -- without batching we'd flood the extension with messages.
  const pending = new Map(); // technique -> { count, detail }

  function record(technique, detail) {
    const entry = pending.get(technique) || { count: 0, detail: '' };
    entry.count += 1;
    if (detail) entry.detail = String(detail).slice(0, 200);
    pending.set(technique, entry);
  }

  function flush() {
    if (pending.size === 0) return;
    for (const [technique, entry] of pending.entries()) {
      try {
        window.dispatchEvent(
          new CustomEvent('trackerledger:fingerprint', {
            detail: { technique, count: entry.count, detail: entry.detail, at: Date.now() },
          })
        );
      } catch {
        // Some pages lock down CustomEvent/dispatchEvent; fail silently rather than
        // ever throwing into page code (this must never break the page).
      }
    }
    pending.clear();
  }
  setInterval(flush, 1000);
  window.addEventListener('pagehide', flush);

  function wrap(obj, method, technique, describe) {
    if (!obj || typeof obj[method] !== 'function') return;
    const original = obj[method];
    try {
      obj[method] = function (...args) {
        record(technique, describe ? describe(args) : method);
        return original.apply(this, args);
      };
      obj[method].toString = () => original.toString(); // reduce (not eliminate) detectability
    } catch {
      // Some prototypes are non-configurable in locked-down pages; skip rather than throw.
    }
  }

  // --- Canvas fingerprinting ---
  // Rendering the same canvas content produces subtly different pixels across GPU/driver/
  // font/OS combinations. Reading that back (toDataURL/toBlob/getImageData) is the classic
  // vector for deriving a stable per-device hash.
  wrap(HTMLCanvasElement.prototype, 'toDataURL', 'canvas-read', () => 'toDataURL');
  wrap(HTMLCanvasElement.prototype, 'toBlob', 'canvas-read', () => 'toBlob');
  wrap(CanvasRenderingContext2D.prototype, 'getImageData', 'canvas-read', () => 'getImageData');

  // --- WebGL fingerprinting ---
  // getParameter with the debug_renderer_info extension's UNMASKED_RENDERER/VENDOR
  // constants exposes the exact GPU model, which is highly identifying. Extension
  // enumeration (getSupportedExtensions/getExtension) is also a common building block
  // for a WebGL-based device fingerprint.
  for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!ctor) continue;
    wrap(ctor.prototype, 'getParameter', 'webgl-parameter', (args) => `getParameter(${args[0]})`);
    wrap(ctor.prototype, 'getSupportedExtensions', 'webgl-extensions', () => 'getSupportedExtensions');
    wrap(ctor.prototype, 'getExtension', 'webgl-extensions', (args) => `getExtension(${args[0]})`);
  }

  // --- navigator property enumeration ---
  // Reading any one of these is normal feature detection. Reading several of them --
  // plugins, hardwareConcurrency, deviceMemory -- is a well-known combination used to
  // build a device fingerprint, so we flag reads of each individually and let the
  // scoring layer weigh repeated/combined reads.
  for (const prop of ['plugins', 'mimeTypes', 'hardwareConcurrency', 'deviceMemory']) {
    try {
      const desc =
        Object.getOwnPropertyDescriptor(Navigator.prototype, prop) ||
        Object.getOwnPropertyDescriptor(navigator, prop);
      if (!desc || !desc.get) continue;
      Object.defineProperty(navigator, prop, {
        configurable: true,
        get() {
          record('navigator-enum', prop);
          return desc.get.call(this);
        },
      });
    } catch {
      // Non-configurable in some browser versions -- skip rather than throw.
    }
  }

  // --- Battery Status API ---
  // Long deprecated for exactly this reason (it leaked a stable-ish device signal), but
  // still present/callable in some Chromium builds behind a flag or on older sites.
  if (navigator.getBattery) {
    wrap(navigator, 'getBattery', 'battery-api', () => 'getBattery');
  }
})();
