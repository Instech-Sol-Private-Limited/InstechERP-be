// What a new or emptied ERP needs before everybody can work with it. Every step ticks itself off, and the list
// goes away when all are done or when the Super Admin or the Operations Manager puts it away.
const AccountsSetting = require('../../models/AccountsSetting');
const Employee = require('../../models/Employee');
const FounderSetting = require('../../models/FounderSetting');
const Letterhead = require('../../models/Letterhead');
const MeetingSetting = require('../../models/MeetingSetting');
const MoneyAccount = require('../../models/MoneyAccount');
const Policy = require('../../models/Policy');
const Project = require('../../models/Project');
const Shift = require('../../models/Shift');
const User = require('../../models/User');
const { allowanceFor } = require('../leave');
const { membersOf } = require('../accounts/ledger');

const LEADERS = [['operations_manager', 'Operations Manager'], ['hr', 'HR'], ['accountant', 'Accounts']];
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '');

// `user` is whoever looks: only the founder can choose the founder's own hours.
async function setupFor(owner, user) {
  const setting = await FounderSetting.findOne({ owner }).select('setupHidden').lean();
  if (setting?.setupHidden) return null;
  const [shift, roles, employees, alone, allowance, account, accounts, letterhead, project, hours, policy] = await Promise.all([
    Shift.exists({ owner }),
    User.find({ companyOwner: owner, status: 'active', role: { $in: LEADERS.map(([role]) => role) } }).distinct('role'),
    Employee.countDocuments({ owner, status: 'active' }),
    Employee.countDocuments({ owner, status: 'active', manager: null }),
    allowanceFor(owner),
    MoneyAccount.exists({ owner, archived: false }),
    AccountsSetting.findOne({ owner }).select('company.payTo').lean(),
    Letterhead.exists({ owner }),
    Project.exists({ user: { $in: await membersOf(owner) } }),
    MeetingSetting.exists({ owner, 'hours.0': { $exists: true } }),
    Policy.exists({ owner, archived: false, current: { $ne: null } }),
  ]);
  const missing = LEADERS.filter(([role]) => !roles.includes(role)).map(([, name]) => name);
  const steps = [
    { key: 'shift', label: 'Set the working hours', detail: 'Attendance and leave are counted with them', href: '/hr?tab=shifts', done: !!shift },
    { key: 'leave', label: 'Set the days of leave a year', detail: 'Everybody then sees what they have left', href: '/hr?tab=leaves&view=balances', done: Object.values(allowance).some((n) => n !== null) },
    { key: 'people', label: 'Add the employees', detail: 'The designation decides what each of them can open, and the login is made with it', href: '/hr?tab=employees', done: employees > 0 },
    { key: 'leaders', label: 'Give the departments their people', detail: missing.length ? `Nobody has a login yet for: ${list(missing)}` : '', href: '/hr?tab=employees', done: !missing.length },
    // One person at the top has no manager.
    { key: 'managers', label: 'Choose a manager for everybody', detail: employees ? `${alone} of ${employees} have none. Their requests skip the manager` : 'Leave and other requests go to them first', href: '/hr?tab=employees', done: employees > 0 && alone <= 1 },
    { key: 'policies', label: 'Read and publish the company policies', detail: 'They are written and waiting as drafts. Answer the company rules first', href: '/hr?tab=policies', done: !!policy },
    { key: 'bank', label: 'Add the bank accounts', detail: 'With the balance of today, so the ERP knows how long the money lasts', href: '/accounts?tab=bank', done: !!account },
    { key: 'pay', label: 'Write down how clients pay you', detail: 'It is printed on every invoice', href: '/accounts?tab=settings', done: !!accounts?.company?.payTo },
    { key: 'paper', label: 'Upload the letterhead', detail: 'Letters and contracts are written on it', href: '/documents/letterhead', done: !!letterhead },
    { key: 'projects', label: 'Add or import the projects', detail: 'With their deadlines and payments', href: '/dashboard/projects', done: !!project },
    { key: 'twoStep', label: 'Protect your login with your phone', detail: 'A code from your phone besides the password, so a stolen password opens nothing', href: '/portal?tab=account', done: !!user?.twoStepOn },
    ...(user?.role === 'superadmin' ? [{ key: 'meetings', label: 'Choose when people can book you', detail: 'BD books client meetings and managers book talks in these hours', href: '/meetings?hours=1', done: !!hours }] : []),
  ];
  return steps.every((s) => s.done) ? null : steps;
}

const hideSetup = (owner) => FounderSetting.updateOne({ owner }, { $set: { setupHidden: true } }, { upsert: true });

module.exports = { hideSetup, setupFor };
