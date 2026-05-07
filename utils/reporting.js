function parseDate(value, fallback) {
  if (!value) return fallback;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

function rangeFromQuery(query = {}) {
  const now = new Date();
  let start;
  let end;
  const periodType = query.periodType || 'monthly';
  if (query.month) {
    start = new Date(`${query.month}-01T00:00:00.000Z`);
    end = new Date(start); end.setMonth(end.getMonth() + 1);
  } else if (query.weekStart) {
    start = new Date(`${query.weekStart}T00:00:00.000Z`);
    end = new Date(start); end.setDate(end.getDate() + 7);
  } else if (query.year) {
    start = new Date(`${query.year}-01-01T00:00:00.000Z`);
    end = new Date(`${Number(query.year) + 1}-01-01T00:00:00.000Z`);
  } else if (query.start || query.end) {
    start = parseDate(query.start, new Date(now.getFullYear(), now.getMonth(), 1));
    end = parseDate(query.end, new Date());
    end.setHours(23, 59, 59, 999);
  } else if (periodType === 'weekly') {
    const day = now.getDay();
    start = new Date(now); start.setDate(now.getDate() - day); start.setHours(0,0,0,0);
    end = new Date(start); end.setDate(end.getDate() + 7);
  } else if (periodType === 'annual') {
    start = new Date(`${now.getFullYear()}-01-01T00:00:00.000Z`);
    end = new Date(`${now.getFullYear() + 1}-01-01T00:00:00.000Z`);
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  }
  return { start, end, periodType };
}

function monthKey(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function weekKey(date) {
  const d = new Date(date);
  const onejan = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

function groupKey(date, periodType) {
  if (periodType === 'weekly') return weekKey(date);
  if (periodType === 'annual') return String(new Date(date).getFullYear());
  return monthKey(date);
}

module.exports = { rangeFromQuery, groupKey, monthKey, weekKey };
