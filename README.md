# Tracker Ledger

A nutrition label for web tracking. Click the extension icon on any page and see, in
plain language, what's tracking you and why the page got the safety rating it did.

**This is viewer-only.** It observes and reports. It does not block, intercept, redirect,
or modify any request, cookie, or page content — there is no such code path anywhere in
this extension, and no setting to turn one on. If a future version adds blocking, it
should be a different, explicitly-scoped product decision, not a flag on this one.

## Loading it in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this folder.
4. Visit any `http(s)` page, then click the Tracker Ledger icon in the toolbar.

The toolbar icon also shows a live letter-grade badge per tab once the extension has
observed at least one request on that tab.

## What it shows

- An overall grade (A–F) and 0–100 score.
- A one-line plain-language explanation of what drove the score.
- A **"Why this score"** breakdown — every point lost is attributed to a specific,
  visible cause (N advertising domains, N fingerprinting scripts, etc.). There is no
  hidden scoring logic; see [`background/scoring.js`](background/scoring.js).
- Third-party domains, grouped into advertising / analytics / social / fingerprinting /
  uncategorized.
- Fingerprinting techniques observed on the page (canvas reads, WebGL parameter queries,
  navigator property enumeration, etc.), with call counts.

No settings, no toggles, no accounts, no options page — that's intentional for v1.

## Architecture

```
manifest.json              MV3 manifest — permissions, content script + popup registration
background/
  background.js            Service worker: aggregates requests/cookies/fingerprint events
                            per tab, computes the rating, answers the popup's queries
  domain-utils.js           eTLD+1 approximation + first/third-party comparison
  tracker-data.js           Static domain -> category snapshot (see Licensing below)
  scoring.js                Turns a report into a traceable score/grade/breakdown
content/
  fingerprint-hook.js       Runs in the PAGE's own JS context ("world": "MAIN").
                            Instruments canvas/WebGL/navigator APIs and batches signals.
  fingerprint-bridge.js     Runs in the extension's isolated content-script world.
                            Relays signals from fingerprint-hook.js to the background
                            worker (MAIN-world scripts can't call chrome.runtime.*).
popup/
  popup.html/css/js         Renders the report + rating for the active tab
icons/                      Toolbar/store icons (generated placeholder, see below)
```

### Why a background worker *and* a content script

`webRequest` and `cookies` are only available to the background service worker.
Fingerprinting detection has to happen by patching real DOM/WebGL/Navigator objects,
which only works from inside the page's own JS realm — hence the MAIN-world content
script, with a second isolated-world content script as a relay (MAIN-world code has no
access to `chrome.runtime`).

### Why the service worker persists to `chrome.storage.session`

MV3 service workers are killed after ~30s of inactivity and respawned on the next event.
An in-memory `Map` alone would lose all accumulated data for a tab whenever the worker
napped mid-page-load. Every mutation is mirrored into `chrome.storage.session` (memory-only,
cleared when the browser closes — this **never touches disk** and is not the same as
`chrome.storage.local`), and the worker rebuilds its in-memory map from it on startup.

## Permissions, and why each one is there

| Permission | Why |
|---|---|
| `webRequest` | Read-only request observation. No `webRequestBlocking` — that permission is not requested and no listener passes `"blocking"`, so this extension is structurally incapable of intercepting a request. |
| `cookies` | Reading which cookies get set, to flag third-party ones. |
| `storage` | `chrome.storage.session` for the ephemeral per-tab report (see above). Nothing is written to `chrome.storage.local` or synced. |
| `activeTab` | Lets the popup read the active tab's URL *only when the user opens the popup* — avoids needing the broader `tabs` permission just to know which tab we're reporting on. |
| `host_permissions: http://*/*, https://*/*` | Needed so `webRequest`/`cookies` fire and the content scripts run automatically on whatever page the user is currently viewing, without the user taking an extra step per site. This is deliberately narrower than `<all_urls>` — it excludes `file://`, `ftp://`, `chrome-extension://`, etc. |

No `<all_urls>`, no `webRequestBlocking`, no `tabs`, no `declarativeNetRequest`. No
network calls of the extension's own — all processing and storage stays on-device.

## The tracker dataset — and why it's a hand-curated snapshot, not a vendored list

The spec for this project prioritized grounding the rating in a **real reference**
(known tracker identities and categories) over an invented heuristic. Two existing
open datasets were evaluated for `background/tracker-data.js` and deliberately **not**
bundled:

- **DuckDuckGo Tracker Radar** — licensed **CC BY-NC-SA 4.0**. The *NonCommercial*
  clause is a real problem for a general-purpose bundle (it constrains every future
  distribution channel), and *ShareAlike* would require this whole project to be
  released under the same license. Too restrictive to vendor here.
- **EasyList / EasyPrivacy** — dual-licensed **CC BY-SA / GPL**. No NonCommercial
  clause, but verbatim redistribution of the list files still carries copyleft
  (ShareAlike/GPL) and attribution obligations ("The EasyList authors
  (https://easylist.to/)") that a bundled derivative would inherit.

Instead, `tracker-data.js` is a ~180-domain, hand-curated compilation based on public,
widely-documented knowledge of which companies operate which ad/analytics/social/
fingerprinting domains (e.g. that `doubleclick.net` is Google's ad-serving domain is a
reported fact, not a creative work subject to copyright). This is why the rating is
"grounded in a real reference, not an invented heuristic": every classification maps to
an actual known company/service, not a made-up rule — it's just a smaller, originally-
compiled reference rather than a redistributed third-party file.

**To refresh or expand this later with a real, larger dataset:**

1. Pull EasyList (→ `advertising`), EasyPrivacy (→ `analytics`/`fingerprinting`), and
   Fanboy's Social List (→ `social`) from https://easylist.to/, respect the CC BY-SA/GPL
   terms (keep attribution, share any derived data file under the same license), and
   write a small build script that extracts `||domain.tld^`-style domain-anchor rules
   into the flat `{ "domain.tld": "category" }` shape `tracker-data.js` already uses.
2. Or contact DuckDuckGo about a commercial-use license for Tracker Radar if the project
   ever needs its much larger, actively-maintained dataset.

Either path is a drop-in replacement as long as the output keeps that same shape —
`classifyDomain()` in `background/background.js` doesn't need to change.

## Scoring methodology

Score starts at 100 and loses points per category of third-party presence, **not** per
raw request count (a page making 50 requests to one ad domain isn't treated as worse
than a page making 5 requests to five different ad domains — it's the domain that's
counted, once, per category). See [`background/scoring.js`](background/scoring.js) for
exact weights; summary:

| Signal | Weight | Cap |
|---|---|---|
| Advertising domains | −3/domain | −24 |
| Analytics domains | −2/domain | −14 |
| Social domains | −2/domain | −10 |
| Fingerprinting vendor domains | −10/domain | −30 |
| Fingerprinting *behavior* observed (canvas/WebGL/navigator patterns) | −8/technique | −32 |
| Third-party cookies | −1/domain | −10 |
| Uncategorized third-party domains | −0.5/domain | −6 |

Fingerprinting is weighted far heavier than analytics per-occurrence deliberately — one
canvas-fingerprint read is not equivalent to one more analytics pixel. Uncategorized
domain *count* is the only place raw volume factors in, and only lightly, as a secondary
signal — never the primary driver of the score.

Grade bands: A ≥ 90, B ≥ 80, C ≥ 65, D ≥ 50, F < 50.

## Known limitations (v1)

- **eTLD+1 approximation**: `domain-utils.js` covers common two-label ccTLD suffixes
  (`co.uk`, `com.au`, ...) but isn't a full Public Suffix List implementation. Rare
  multi-label suffixes will misclassify first/third-party in edge cases.
- **Cookie → tab attribution is a heuristic**: `chrome.cookies.onChanged` doesn't report
  which tab caused a cookie write, so cookies are attributed to a tab only if that tab
  already recorded a request to the same domain this page load. Cookies set by a domain
  the tab never directly requested (rare, but possible via redirects) won't be attributed.
- **SPA route changes aren't new "page loads"**: the report resets on a real top-level
  navigation (`main_frame` request), not on `pushState`/`history` navigation. A
  long-lived single-page app will keep accumulating into one report across client-side
  "page" changes.
- **Fingerprinting detection is intentionally non-exhaustive**: it flags well-known
  patterns (canvas, WebGL, navigator enumeration, Battery API) and is isolated in
  `content/fingerprint-hook.js` specifically so more techniques (AudioContext
  fingerprinting, font enumeration, WebRTC IP leaks, etc.) can be added later without
  touching request/cookie/scoring code.
- **Tracker dataset is a v1 snapshot** (~180 domains) — see licensing section above for
  how to grow it.

## Privacy

No backend, no telemetry, no analytics calls, no data ever leaves the browser. The only
storage used is `chrome.storage.session`, which is in-memory and cleared when the
browser closes.
