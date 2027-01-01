// The times at which the founder can be booked.
const Meeting = require('../../models/Meeting');
const MeetingSetting = require('../../models/MeetingSetting');
const { TIME_ZONE, addDays, companyTimeToDate, todayKey } = require('../calendar');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const settingsFor = async (owner) => (await MeetingSetting.findOne({ owner }).lean()) || new MeetingSetting({ owner }).toObject();

// The free hours of one calendar day, as [start, end] in milliseconds.
const windowsOn = (hours, day) => hours.filter((h) => h.day === new Date(`${day}T00:00:00Z`).getUTCDay())
  .map((h) => [companyTimeToDate(`${day}T${h.from}:00`).getTime(), companyTimeToDate(`${h.to > h.from ? day : addDays(day, 1)}T${h.to}:00`).getTime()]);

// Windows that touch or overlap are one, so that a meeting can run across midnight.
function joined(windows) {
  const out = [];
  for (const [start, end] of [...windows].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

// `taken` is [[start, end]] with the gap around meetings already added.
function freeStarts({ setting, taken, minutes, now = Date.now() }) {
  const first = now + setting.notice * HOUR;
  const today = todayKey(new Date(now));
  const last = companyTimeToDate(`${addDays(today, setting.ahead + 1)}T00:00:00`).getTime();
  const windows = [];
  // Yesterday's hours can run into today.
  for (let day = addDays(today, -1); day <= addDays(today, setting.ahead); day = addDays(day, 1)) windows.push(...windowsOn(setting.hours, day));
  const length = minutes * MINUTE;
  const step = Math.min(minutes, 30) * MINUTE;
  const starts = [];
  for (const [from, to] of joined(windows)) {
    for (let at = from; at + length <= to; at += step) {
      if (at >= first && at < last && !taken.some(([s, e]) => at < e && at + length > s)) starts.push(at);
    }
  }
  return starts;
}

// `except` is a meeting that is being moved, so its own time counts as free.
async function timesFor(owner, minutes, except) {
  const setting = await settingsFor(owner);
  const held = await Meeting.find({ owner, held: true, end: { $gt: new Date(Date.now() - HOUR) }, ...(except && { _id: { $ne: except } }) }).select('start end').lean();
  const gap = setting.gap * MINUTE;
  const taken = [...held.map((m) => [m.start - gap, m.end.getTime() + gap]), ...setting.busy.map((b) => [b.start.getTime(), b.end.getTime()])];
  return freeStarts({ setting, taken, minutes });
}

const whenText = (date) => new Date(date).toLocaleString('en-GB', { timeZone: TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

module.exports = { MINUTE, freeStarts, settingsFor, timesFor, whenText };
