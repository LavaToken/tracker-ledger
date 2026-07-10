const CATEGORY_META = {
  advertising: { label: 'Advertising', icon: '📢' },
  analytics: { label: 'Analytics', icon: '📊' },
  social: { label: 'Social', icon: '👥' },
  fingerprinting: { label: 'Fingerprinting', icon: '🧬' },
  uncategorized: { label: 'Uncategorized', icon: '❔' },
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function groupThirdParty(report) {
  const groups = {};
  for (const entry of Object.values(report.requests || {})) {
    if (!entry.isThirdParty) continue;
    const cat = entry.category && CATEGORY_META[entry.category] ? entry.category : 'uncategorized';
    (groups[cat] = groups[cat] || []).push(entry);
  }
  return groups;
}

function renderEmpty(root, message) {
  root.classList.remove('loading');
  root.innerHTML = '';
  root.appendChild(el('p', 'empty', message));
}

function render(root, report, rating) {
  root.classList.remove('loading');
  root.innerHTML = '';

  const header = el('div', 'header');
  const gradeBadge = el('div', `grade grade-${rating.grade}`, rating.grade);
  gradeBadge.style.background = rating.color;
  header.appendChild(gradeBadge);

  const headerText = el('div', 'header-text');
  headerText.appendChild(el('div', 'score', `${rating.score} / 100`));
  headerText.appendChild(el('div', 'summary', rating.summary));
  header.appendChild(headerText);
  root.appendChild(header);

  const thirdPartyDomainCount = Object.values(report.requests || {}).filter((r) => r.isThirdParty).length;
  const cookieCount = Object.values(report.cookies || {}).filter((c) => c.isThirdParty).length;
  const stats = el('div', 'stats');
  stats.appendChild(el('div', 'stat', `${report.totalRequests} requests`));
  stats.appendChild(el('div', 'stat', `${thirdPartyDomainCount} 3rd-party domains`));
  stats.appendChild(el('div', 'stat', `${cookieCount} 3rd-party cookies`));
  root.appendChild(stats);

  if (rating.breakdown.length) {
    const why = el('div', 'section');
    why.appendChild(el('h3', null, 'Why this score'));
    const list = el('ul', 'why-list');
    for (const item of rating.breakdown) {
      const li = el('li');
      li.appendChild(el('span', null, `${item.label} (${item.count})`));
      li.appendChild(el('span', null, `−${item.points}`));
      list.appendChild(li);
    }
    why.appendChild(list);
    root.appendChild(why);
  }

  const groups = groupThirdParty(report);
  const domainsSection = el('div', 'section');
  domainsSection.appendChild(el('h3', null, 'Third-party domains'));
  const activeCategories = Object.keys(CATEGORY_META).filter((c) => groups[c]?.length);
  if (activeCategories.length === 0) {
    domainsSection.appendChild(el('p', 'empty', 'No third-party domains observed.'));
  }
  for (const cat of activeCategories) {
    const meta = CATEGORY_META[cat];
    const group = el('div', 'category-group');
    group.appendChild(el('div', 'category-title', `${meta.icon} ${meta.label} (${groups[cat].length})`));
    const domainList = el('ul', 'domain-list');
    for (const entry of [...groups[cat]].sort((a, b) => b.count - a.count)) {
      domainList.appendChild(el('li', null, `${entry.domain} · ${entry.count} req`));
    }
    group.appendChild(domainList);
    domainsSection.appendChild(group);
  }
  root.appendChild(domainsSection);

  const fpEntries = Object.values(report.fingerprint || {});
  if (fpEntries.length) {
    const fpSection = el('div', 'section');
    fpSection.appendChild(el('h3', null, 'Fingerprinting signals'));
    const fpList = el('ul', 'domain-list');
    for (const entry of fpEntries.sort((a, b) => b.count - a.count)) {
      fpList.appendChild(el('li', null, `${entry.technique} · ${entry.count}×`));
    }
    fpSection.appendChild(fpList);
    root.appendChild(fpSection);
  }
}

async function init() {
  const root = document.getElementById('root');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab || !/^https?:/.test(tab.url || '')) {
    renderEmpty(root, 'Tracker Ledger only observes http/https pages. Nothing to show here.');
    return;
  }

  chrome.runtime.sendMessage({ type: 'GET_REPORT', tabId: tab.id }, (response) => {
    if (!response || !response.report) {
      renderEmpty(root, 'No activity observed yet. Reload the page, then reopen this popup.');
      return;
    }
    render(root, response.report, response.rating);
  });
}

init();
