// Tracker Ledger background service worker.
//
// VIEWER ONLY: every listener below is a read-only observer. None of them use
// "blocking" extraInfoSpec, none cancel/redirect/modify requests, and there is no
// webRequestBlocking permission in the manifest. This worker's only job is to build
// an in-memory + chrome.storage.session "report" per tab describing what happened,
// and hand that report to the popup on request. Nothing here can act on the page.
//
// MV3 service workers are ephemeral (Chrome can kill this after ~30s idle), so the
// in-memory `pageReports` Map alone isn't durable across a single page visit. Every
// mutation is mirrored into chrome.storage.session (memory-only, cleared when the
// browser closes -- never touches disk) so a respawned worker can rebuild its state
// and the popup never sees a blank report just because the worker napped.
import { TRACKER_DOMAINS } from './tracker-data.js';
import { getRegistrableDomain, safeHostname } from './domain-utils.js';
import { computeRating } from './scoring.js';

const pageReports = new Map(); // tabId -> report

function blankReport(url) {
  return {
    url: url || '',
    hostname: safeHostname(url),
    startedAt: Date.now(),
    requests: {},
    totalRequests: 0,
    cookies: {},
    fingerprint: {},
  };
}

function ensureReport(tabId, url) {
  let report = pageReports.get(tabId);
  if (!report) {
    report = blankReport(url);
    pageReports.set(tabId, report);
  }
  return report;
}

function classifyDomain(hostname) {
  const labels = hostname.toLowerCase().split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join('.');
    if (TRACKER_DOMAINS[candidate]) return TRACKER_DOMAINS[candidate];
  }
  return null;
}

function persist(tabId) {
  const report = pageReports.get(tabId);
  if (!report) return;
  chrome.storage.session.set({ [`report:${tabId}`]: report }).catch(() => {});
}

function updateBadge(tabId, report) {
  const rating = computeRating(report);
  chrome.action.setBadgeText({ tabId, text: rating.grade }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: rating.color }).catch(() => {});
}

async function restoreFromSession() {
  const all = await chrome.storage.session.get(null).catch(() => ({}));
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith('report:')) {
      pageReports.set(Number(key.slice('report:'.length)), value);
    }
  }
}
restoreFromSession();

// --- Requests: chrome.webRequest, observation only ---
// onBeforeRequest fires for every outgoing request on every http(s) page (per the
// host_permissions scope). We never pass "blocking" in extraInfoSpec, so this cannot
// delay, cancel, or alter anything -- it's purely a notification.
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0) return; // not tied to a tab (e.g. the extension's own requests)

    let hostname;
    try {
      hostname = new URL(details.url).hostname;
    } catch {
      return;
    }

    // A new top-level navigation means a new page -- start a fresh report rather than
    // accumulating across page loads. (Client-side SPA route changes without a real
    // navigation won't trigger this and will be attributed to the page that loaded the
    // SPA shell; that's a known v1 limitation, see README.)
    let report;
    if (details.type === 'main_frame' && details.frameId === 0) {
      report = blankReport(details.url);
      pageReports.set(details.tabId, report);
    } else {
      report = ensureReport(details.tabId, details.url);
    }

    const pageHostname = report.hostname || hostname;
    const thirdParty = getRegistrableDomain(hostname) !== getRegistrableDomain(pageHostname);
    const category = thirdParty ? classifyDomain(hostname) : null;

    const entry = report.requests[hostname] || { domain: hostname, isThirdParty: thirdParty, category: null, types: {}, count: 0 };
    entry.count += 1;
    entry.types[details.type] = (entry.types[details.type] || 0) + 1;
    if (thirdParty && category) entry.category = category;
    report.requests[hostname] = entry;
    report.totalRequests += 1;

    persist(details.tabId);
    updateBadge(details.tabId, report);
  },
  { urls: ['http://*/*', 'https://*/*'] }
);

// --- Cookies: chrome.cookies, observation only ---
// chrome.cookies.onChanged does not tell us which tab caused the write, so we
// attribute a cookie write to a tab only when that tab's report already recorded a
// request to the same (or a subdomain of the same) domain during this page load --
// i.e. we cross-reference against the request log built above rather than guessing.
// A cookie set for a domain no open tab has talked to this page load is dropped.
chrome.cookies.onChanged.addListener((change) => {
  if (change.removed) return;
  const cookieDomain = change.cookie.domain.replace(/^\./, '');

  for (const [tabId, report] of pageReports.entries()) {
    const matchesRequest = Object.keys(report.requests).some(
      (d) => d === cookieDomain || d.endsWith(`.${cookieDomain}`) || cookieDomain.endsWith(`.${d}`)
    );
    if (!matchesRequest) continue;

    const thirdParty = getRegistrableDomain(cookieDomain) !== getRegistrableDomain(report.hostname);
    const entry = report.cookies[cookieDomain] || { domain: cookieDomain, isThirdParty: thirdParty, names: [] };
    if (!entry.names.includes(change.cookie.name)) entry.names.push(change.cookie.name);
    report.cookies[cookieDomain] = entry;

    persist(tabId);
    updateBadge(tabId, report);
  }
});

// --- Fingerprint signals relayed from the content script, and popup queries ---
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'FINGERPRINT_EVENT' && sender.tab) {
    const tabId = sender.tab.id;
    const report = ensureReport(tabId, sender.tab.url);
    const entry = report.fingerprint[message.technique] || { technique: message.technique, count: 0, examples: [] };
    entry.count += message.count || 1;
    if (message.detail && entry.examples.length < 5 && !entry.examples.includes(message.detail)) {
      entry.examples.push(message.detail);
    }
    report.fingerprint[message.technique] = entry;
    persist(tabId);
    updateBadge(tabId, report);
    return;
  }

  if (message?.type === 'GET_REPORT') {
    const report = pageReports.get(message.tabId) || null;
    sendResponse({ report, rating: report ? computeRating(report) : null });
    return;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  pageReports.delete(tabId);
  chrome.storage.session.remove(`report:${tabId}`).catch(() => {});
});
