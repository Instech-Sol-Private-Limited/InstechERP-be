// Calendar days are handled as YYYY-MM-DD strings in the company's time zone.
const TIME_ZONE = process.env.COMPANY_TIMEZONE || 'Asia/Karachi';

const todayKey = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const isDateKey = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const isMonthKey = (value) => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

// Working days (Monday to Friday) from start to end, both included.
function workingDays(start, end) {
  const days = [];
  const last = new Date(`${end}T00:00:00.000Z`);
  for (const d = new Date(`${start}T00:00:00.000Z`); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

module.exports = { todayKey, isDateKey, isMonthKey, workingDays };
