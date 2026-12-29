// How close a result came to its target, from 0 to 100.
function achieved({ value, target, better }) {
  if (better === 'lower') return value <= target ? 100 : Math.round((target / value) * 100);
  return value >= target ? 100 : Math.round((value / target) * 100);
}

// Adds the KPI score: the plain average over the KPIs that have a result.
function withScore(review) {
  const results = (review.results || []).map((r) => ({ ...r, achieved: achieved(r) }));
  const score = results.length ? Math.round(results.reduce((sum, r) => sum + r.achieved, 0) / results.length) : null;
  return { ...review, results, score };
}

module.exports = { withScore };
