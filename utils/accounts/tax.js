// Income tax on salaries. Only sums, nothing is looked up here.
const round = Math.round;
const keyOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : '');

function yearlyTax(slabs, income) {
  const slab = [...slabs].sort((a, b) => b.from - a.from).find((s) => income > s.from);
  return slab ? slab.fixed + ((income - slab.from) * slab.rate) / 100 : 0;
}

// The tax year runs from July to June.
const taxYearStart = (month) => `${Number(month.slice(0, 4)) - (month.slice(5) < '07' ? 1 : 0)}-07`;
const monthsFrom = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

// Tax for one month: an equal share of the tax on the regular salary of this tax year, plus the tax that anything
// out of the ordinary (`extra`, which can be negative) adds or saves. `until` is the last month worked, if they leave.
function monthlyTax(settings, { regular, extra = 0, month, joined = '', until }) {
  if (!settings.salaryTax) return 0;
  const start = taxYearStart(month);
  const first = joined.slice(0, 7) > start ? joined.slice(0, 7) : start;
  const months = until ? monthsFrom(first, until) + 1 : 12 - monthsFrom(start, first);
  const year = regular * Math.max(months, 1);
  const base = yearlyTax(settings.taxSlabs, year);
  return Math.max(0, round(base / Math.max(months, 1) + yearlyTax(settings.taxSlabs, Math.max(year + extra, 0)) - base));
}

module.exports = { keyOf, monthlyTax, monthsFrom, round, taxYearStart, yearlyTax };
