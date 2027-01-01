// Calendar days are handled as YYYY-MM-DD strings in the company's time zone.
const TIME_ZONE = process.env.COMPANY_TIMEZONE || 'Asia/Karachi';

// The company's wall clock, expressed as if it were UTC so it can be calculated with.
function localClock(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(now).map((p) => [p.type, p.value]));
  return new Date(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.000Z`);
}

const todayKey = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const isDateKey = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

// The moment at which the company's wall clock shows `text` (YYYY-MM-DDTHH:MM:SS).
function companyTimeToDate(text) {
  const wanted = new Date(`${text}Z`);
  if (Number.isNaN(wanted.getTime())) return wanted;
  return new Date(wanted.getTime() - (localClock(wanted).getTime() - wanted.getTime()));
}

const isMonthKey = (value) => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

// Days from start to end, both included, that fall on the given weekdays (0 = Sunday).
function workingDays(start, end, weekdays) {
  const days = [];
  const last = new Date(`${end}T00:00:00.000Z`);
  for (const d = new Date(`${start}T00:00:00.000Z`); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    if (weekdays.includes(d.getUTCDay())) days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

const addDays = (key, days) => {
  const date = new Date(`${key}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

// The 31st plus one month is the last day of a shorter month.
const addMonths = (key, months) => {
  const [year, month, day] = key.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
};

module.exports = { TIME_ZONE, addDays, addMonths, localClock, companyTimeToDate, todayKey, isDateKey, isMonthKey, workingDays };
