// The papers HR has of every employee: what is there, what is missing, and what runs out.
const express = require('express');
const DeskRequest = require('../../models/DeskRequest');
const Employee = require('../../models/Employee');
const OfficeDocument = require('../../models/OfficeDocument');
const { addDays, todayKey } = require('../../utils/calendar');
const { documentsFor, fail, route, runsAccounts, runsHr, same } = require('../../utils/documents/access');
const { NEEDED, categoryList, categoryOf } = require('../../utils/documents/files');
const { OPEN, deskEvent } = require('../../utils/desk');
const { tellEmployees } = require('../../utils/notify');

const router = express.Router();
const SOON = 30;

// Everybody with an address, for an email.
router.get('/people', route(async (req) => {
  if (!runsHr(req.user) && !runsAccounts(req.user)) throw fail(403, 'Only HR and Accounts can open this list.');
  return Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName department designation email').sort('employeeName').lean();
}));

router.use((req, res, next) => (runsHr(req.user) ? next() : next(fail(403, 'Only HR can open this.'))));

async function papers(req, ids) {
  const owner = req.companyOwnerId;
  const who = ids ? { $in: ids } : { $exists: true };
  const [employees, documents, asked] = await Promise.all([
    Employee.find({ owner, status: 'active', _id: who }).select('employeeName designation department').sort('employeeName').lean(),
    OfficeDocument.find({ ...(await documentsFor(req)), about: 'employee', area: 'hr', kind: { $in: ['file', 'written'] } }).select('record category expiresOn name').sort('-createdAt').lean(),
    DeskRequest.find({ owner, desk: 'hr', status: { $in: OPEN }, 'wants.0': { $exists: true } }).select('employee wants status dueDate').lean(),
  ]);
  const of = (list, field, id) => list.filter((x) => same(x[field], id));
  const limit = addDays(todayKey(), SOON);
  return employees.map((e) => {
    const have = of(documents, 'record', e._id);
    const waits = of(asked, 'employee', e._id);
    return {
      ...e,
      count: have.length,
      missing: NEEDED.filter((key) => !have.some((d) => d.category === key)),
      asked: [...new Set(waits.flatMap((r) => r.wants))],
      ending: have.filter((d) => d.expiresOn && d.expiresOn <= limit).map(({ _id, name, expiresOn }) => ({ _id, name, expiresOn, over: expiresOn < todayKey() })),
    };
  });
}

router.get('/', route(async (req) => ({ needed: NEEDED, categories: categoryList('employee'), rows: await papers(req) })));

// Asks each of them for exactly what is missing. What was asked already is not asked twice.
router.post('/ask', route(async (req) => {
  const ids = [].concat(req.body.employees || []).map(String).filter((id) => /^[a-f\d]{24}$/i.test(id));
  const rows = (await papers(req, ids)).map((e) => ({ ...e, wants: e.missing.filter((key) => !e.asked.includes(key) && key !== 'contract') })).filter((e) => e.wants.length && !(req.user.role !== 'superadmin' && same(e, req.user.employee)));
  if (!rows.length) throw fail(400, 'There is nothing left to ask for.');
  const dueDate = addDays(todayKey(), 7);
  const label = (keys) => keys.map((key) => categoryOf('employee', key)[1]).join(', ');
  const requests = await DeskRequest.create(rows.map((e) => ({ owner: req.companyOwnerId, desk: 'hr', employee: e._id, askedBy: 'staff', topic: 'document', title: `Please upload: ${label(e.wants)}`.slice(0, 120), wants: e.wants, dueDate, status: 'with_employee', messages: [], createdBy: req.user._id })));
  requests.forEach((r) => deskEvent('asked', r, req.user, rows.find((e) => same(e, r.employee))));
  await tellEmployees(req.companyOwnerId, rows.map((e) => e._id), { title: 'HR needs documents from you', message: 'Upload them in your portal.', link: '/portal?tab=requests' });
  return { asked: rows.length };
}, 201));

module.exports = router;
