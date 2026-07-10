// Shared domain helpers used by the request/cookie observers and the classifier.
//
// getRegistrableDomain() is a deliberately small approximation of the Public Suffix
// List: it covers the handful of two-label ccTLD suffixes (co.uk, com.au, ...) that
// show up constantly in everyday browsing, and falls back to "last two labels" for
// everything else. That's wrong for less common multi-label suffixes (e.g. some
// github.io-style dynamic suffixes) but right for the vast majority of sites a v1
// tool will see. If this needs to be exact later, swap in the data from the `psl`
// npm package (built from https://publicsuffix.org) instead of extending this set by hand.
const MULTI_LABEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'sch.uk', 'ltd.uk', 'plc.uk',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'ad.jp',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'net.nz', 'org.nz', 'govt.nz',
  'co.in', 'net.in', 'org.in', 'gen.in', 'firm.in', 'ind.in',
  'co.za', 'org.za', 'net.za', 'web.za',
  'co.kr', 'or.kr', 'ne.kr', 'go.kr',
  'com.br', 'net.br', 'org.br', 'gov.br',
  'com.mx', 'org.mx', 'net.mx', 'gob.mx',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn',
  'com.tw', 'org.tw', 'net.tw', 'idv.tw',
  'com.sg', 'com.hk', 'com.my', 'com.tr', 'com.ar', 'com.co', 'com.pe',
  'com.vn', 'com.ph', 'com.pk', 'com.eg', 'com.sa', 'com.ua',
]);

export function getRegistrableDomain(hostname) {
  if (!hostname) return hostname;
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host === 'localhost' || host.includes(':')) {
    return host; // IPv4/IPv6 literals and localhost have no "registrable domain"
  }
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_LABEL_SUFFIXES.has(lastTwo)) {
    return labels.slice(-3).join('.');
  }
  return lastTwo;
}

export function isThirdParty(requestHostname, pageHostname) {
  if (!requestHostname || !pageHostname) return false;
  return getRegistrableDomain(requestHostname) !== getRegistrableDomain(pageHostname);
}

export function safeHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
