// Sets up shifts, attendance rules, holidays and who works which shift from one prepared file.
const Employee = require('../models/Employee');
const Holiday = require('../models/Holiday');
const Punch = require('../models/Punch');
const Shift = require('../models/Shift');
const { ABSENCE, MINUTES, changeRules } = require('./attendanceRules');
const { fail } = require('./hr/access');
const { officeFor } = require('./officeLocation');
const { forgetDevicePunches, recordPunches } = require('./punches');

const FORMAT = 'instech-attendance';
const SHIFT_FIELDS = ['name', 'startTime', 'endTime', 'workingDays', 'graceMinutes', 'kind', 'workMinutes', 'breakStart', 'breakEnd', 'breakPaid', 'checkInFrom', 'checkInUntil', 'checkOutFrom', 'checkOutUntil'];

const makeDefault = (shift) => Shift.updateMany({ owner: shift.owner, _id: { $ne: shift._id } }, { isDefault: false });
const plain = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const bareId = (id) => String(id ?? '').trim().replace(/^0+(?=.)/, ''); // the device may write 17 as 00017
const pick = (from, keys) => Object.fromEntries(keys.filter((k) => from?.[k] !== undefined).map((k) => [k, from[k]]));

function readFile(file) {
  if (file?.format !== FORMAT) throw fail(400, 'This is not an attendance setup file.');
  const lists = Object.fromEntries(['shifts', 'holidays', 'people'].map((k) => [k, file[k] === undefined ? [] : file[k]]));
  for (const list of Object.values(lists)) if (!Array.isArray(list) || list.length > 300 || list.some((x) => !x || typeof x !== 'object')) throw fail(400, 'This file cannot be read.');
  const names = lists.shifts.map((s) => plain(s.name));
  if (new Set(names).size !== names.length) throw fail(400, 'Two shifts in this file have the same name.');
  return { ...lists, rules: pick(file.rules, [...MINUTES, ...ABSENCE]), standard: plain(file.standardShift) };
}

async function load(owner, file) {
  const [shifts, holidays, employees, setting, seen] = await Promise.all([
    Shift.find({ owner }),
    Holiday.find({ owner }).lean(),
    Employee.find({ owner, status: 'active' }).select('employeeName department deviceUserId shift owner').sort('employeeName').lean(),
    officeFor(owner),
    Punch.distinct('personId', { owner }),
  ]);
  // Every shift of the file, as it will be saved.
  const planned = [];
  for (const entry of file.shifts) {
    const doc = shifts.find((s) => plain(s.name) === plain(entry.name)) || new Shift({ owner });
    const isNew = doc.isNew;
    doc.set(pick(entry, SHIFT_FIELDS));
    try {
      await doc.validate();
    } catch (err) {
      throw fail(400, `${entry.name || 'A shift without a name'}: ${Object.values(err.errors || {})[0]?.message || err.message}`);
    }
    planned.push({ doc, state: isNew ? 'new' : doc.isModified() ? 'changed' : 'same' });
  }
  return { employees, holidays, planned, seen, setting, shifts };
}

// The employee a line is about: by device ID first, then by any of the names. Two that fit are left to a person.
function employeeFor(entry, employees) {
  const byId = entry.deviceUserId ? employees.filter((e) => e.deviceUserId && bareId(e.deviceUserId) === bareId(entry.deviceUserId)) : [];
  if (byId.length === 1) return byId[0];
  const names = [entry.name, ...(Array.isArray(entry.aliases) ? entry.aliases : [])].map(plain).filter(Boolean);
  const byName = employees.filter((e) => names.includes(plain(e.employeeName)));
  return byName.length === 1 ? byName[0] : null;
}

const hasHoliday = (holidays, h) => holidays.some((x) => plain(x.name) === plain(h.name) && String(x.startDate).slice(0, 4) === String(h.startDate).slice(0, 4));

// What would happen. Nothing is saved.
async function planSetup(owner, input) {
  const file = readFile(input);
  const { employees, holidays, planned, setting, shifts } = await load(owner, file);
  const nameOf = (id) => shifts.find((s) => String(s._id) === String(id))?.name || '';
  return {
    shifts: planned.map(({ doc, state }) => ({ ...doc.toObject(), state, standard: plain(doc.name) === file.standard })),
    rules: Object.entries(file.rules).map(([key, value]) => ({ key, value, now: setting[key] })),
    holidays: file.holidays.map((h) => ({ ...pick(h, ['name', 'startDate', 'endDate']), confirmed: h.confirmed !== false, suggested: h.suggested === true, exists: hasHoliday(holidays, h) })),
    people: file.people.map((p) => {
      const employee = employeeFor(p, employees);
      return { name: p.name, shift: p.shift, deviceUserId: p.deviceUserId || '', employee: employee?._id || null };
    }),
    employees: employees.map((e) => ({ _id: e._id, employeeName: e.employeeName, department: e.department, shiftName: nameOf(e.shift), deviceUserId: e.deviceUserId || '' })),
  };
}

// `choices`: { people: [employee id or null, by line], holidays: [true or false, by line], rules: the rules to turn on or off }
async function applySetup(owner, user, input, choices = {}) {
  const file = readFile(input);
  const { employees, holidays, planned, seen, setting, shifts } = await load(owner, file);
  const wanted = file.people.map((entry, i) => ({ entry, id: String(choices.people?.[i] || '') })).filter((w) => w.id);
  if (new Set(wanted.map((w) => w.id)).size !== wanted.length) throw fail(400, 'Two lines are for the same employee.');
  const known = new Map([...shifts, ...planned.map((p) => p.doc)].map((s) => [plain(s.name), s]));
  for (const w of wanted) {
    w.employee = employees.find((e) => String(e._id) === w.id);
    if (!w.employee) throw fail(404, `The employee chosen for ${w.entry.name} no longer exists.`);
    w.shift = known.get(plain(w.entry.shift));
    if (!w.shift) throw fail(400, `There is no shift called "${w.entry.shift}".`);
  }
  const days = file.holidays.filter((h, i) => choices.holidays?.[i] === true && !hasHoliday(holidays, h)).map((h) => new Holiday({ ...pick(h, ['name', 'startDate', 'endDate', 'confirmed']), owner }));
  for (const day of days) await day.validate();
  changeRules(setting, pick(choices.rules, [...MINUTES, ...ABSENCE]));
  setting.updatedBy = user._id;
  await setting.validate();

  // Everything fits, so save it.
  const hadStandard = shifts.some((s) => s.isDefault);
  const standard = known.get(file.standard) || (shifts.some((s) => s.isDefault) ? null : planned[0]?.doc);
  if (standard) standard.isDefault = true;
  for (const { doc } of planned) await doc.save();
  if (standard) {
    await standard.save();
    await makeDefault(standard);
  }
  for (const day of days) await day.save();
  await setting.save();

  const result = { shifts: planned.filter((p) => p.state !== 'same').length, holidays: days.length, people: 0, devices: 0, skipped: [] };
  for (const { entry, employee, shift } of wanted) {
    const set = {};
    if (String(employee.shift || '') !== String(shift._id)) set.shift = shift._id;
    if (entry.deviceUserId && !employee.deviceUserId) {
      const id = seen.find((s) => bareId(s) === bareId(entry.deviceUserId)) || String(entry.deviceUserId).trim();
      const other = await Employee.findOne({ owner, _id: { $ne: employee._id }, deviceUserId: { $in: [id, String(entry.deviceUserId).trim()] } }).select('employeeName').lean();
      if (other) result.skipped.push(`The device ID of ${employee.employeeName} already belongs to ${other.employeeName}.`);
      else set.deviceUserId = id;
    }
    if (!Object.keys(set).length) continue;
    const now = await Employee.findOneAndUpdate({ _id: employee._id, owner }, { $set: set }, { new: true, runValidators: true });
    if (set.shift) result.people += 1;
    if (set.deviceUserId) result.devices += 1;
    // Days that were recorded before there was any shift are worked out again. Later changes of shift leave the past alone.
    if (now.deviceUserId && (set.deviceUserId || (!employee.shift && !hadStandard))) {
      await forgetDevicePunches(now);
      await recordPunches(now);
    }
  }
  return result;
}

module.exports = { SHIFT_FIELDS, applySetup, makeDefault, planSetup };
