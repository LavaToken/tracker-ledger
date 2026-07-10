// Turns a page report (third-party requests + cookies + fingerprint signals) into a
// traceable rating. "Traceable" is the operative requirement here: every point lost
// comes from one line in `breakdown`, so the popup can always show *why* a page got
// its grade instead of just asserting a number.
//
// Category weights are intentionally not uniform: a fingerprinting vendor or an
// observed fingerprinting *behavior* costs far more per occurrence than an analytics
// pixel, because the privacy harm isn't linear in tracker count -- one canvas-fingerprint
// read is a bigger deal than one more Google Analytics hit. Per-category caps keep any
// single category from dominating the score just because a page happens to load many
// domains from it (e.g. a page with 40 ad domains shouldn't score below a page with 5
// ad domains plus one fingerprinting vendor). Raw request *volume* only ever enters as
// the secondary "uncategorized" bucket, at a much lower weight -- never as the primary
// signal, per the project's explicit "no count-based heuristic" requirement.
const CATEGORY_WEIGHTS = {
  advertising: { perDomain: 3, cap: 24 },
  analytics: { perDomain: 2, cap: 14 },
  social: { perDomain: 2, cap: 10 },
  fingerprinting: { perDomain: 10, cap: 30 },
  uncategorized: { perDomain: 0.5, cap: 6 },
};

const CATEGORY_LABELS = {
  advertising: 'advertising trackers',
  analytics: 'analytics trackers',
  social: 'social trackers',
  fingerprinting: 'fingerprinting vendors',
  uncategorized: 'unclassified third-party domains',
};

const COOKIE_WEIGHT = { perDomain: 1, cap: 10 };
const FINGERPRINT_BEHAVIOR_WEIGHT = { perTechnique: 8, cap: 32 };

function round1(n) {
  return Math.round(n * 10) / 10;
}

function scoreToGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

function gradeColor(grade) {
  return { A: '#2e7d32', B: '#66bb6a', C: '#f9a825', D: '#ef6c00', F: '#c62828' }[grade] || '#757575';
}

function summarize(breakdown) {
  if (breakdown.length === 0) {
    return 'No known trackers or fingerprinting signals detected on this page.';
  }
  const top = breakdown
    .slice(0, 2)
    .map((b) => `${b.count} ${b.label}`)
    .join(' and ');
  return `${top} detected.`;
}

export function computeRating(report) {
  const breakdown = [];
  let penalty = 0;

  const categoryCounts = { advertising: 0, analytics: 0, social: 0, fingerprinting: 0, uncategorized: 0 };
  for (const entry of Object.values(report.requests || {})) {
    if (!entry.isThirdParty) continue;
    const cat = entry.category && CATEGORY_WEIGHTS[entry.category] ? entry.category : 'uncategorized';
    categoryCounts[cat] += 1;
  }
  for (const [cat, count] of Object.entries(categoryCounts)) {
    if (count === 0) continue;
    const weight = CATEGORY_WEIGHTS[cat];
    const points = Math.min(count * weight.perDomain, weight.cap);
    penalty += points;
    breakdown.push({ key: cat, label: CATEGORY_LABELS[cat], count, points: round1(points) });
  }

  const thirdPartyCookieDomains = Object.values(report.cookies || {}).filter((c) => c.isThirdParty).length;
  if (thirdPartyCookieDomains > 0) {
    const points = Math.min(thirdPartyCookieDomains * COOKIE_WEIGHT.perDomain, COOKIE_WEIGHT.cap);
    penalty += points;
    breakdown.push({ key: 'cookies', label: 'third-party cookies', count: thirdPartyCookieDomains, points: round1(points) });
  }

  const fingerprintTechniques = Object.keys(report.fingerprint || {}).length;
  if (fingerprintTechniques > 0) {
    const points = Math.min(fingerprintTechniques * FINGERPRINT_BEHAVIOR_WEIGHT.perTechnique, FINGERPRINT_BEHAVIOR_WEIGHT.cap);
    penalty += points;
    breakdown.push({ key: 'fingerprint-behavior', label: 'fingerprinting scripts observed', count: fingerprintTechniques, points: round1(points) });
  }

  breakdown.sort((a, b) => b.points - a.points);

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const grade = scoreToGrade(score);

  return {
    score,
    grade,
    color: gradeColor(grade),
    breakdown,
    summary: summarize(breakdown),
  };
}
