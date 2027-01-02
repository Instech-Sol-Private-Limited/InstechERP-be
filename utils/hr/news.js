// Who company news is for, and who writes it.
const Employee = require('../../models/Employee');
const User = require('../../models/User');
const { todayKey } = require('../calendar');
const { runsHr, same } = require('./access');
const { isFor } = require('./policies');

const writesNews = (user) => runsHr(user) || user?.role === 'admin';
const isOver = (news) => !!news.endsOn && news.endsOn < todayKey();

// Nobody has to catch up on what was written before they came, only on what is pinned. Whoever wrote it knows it.
const reaches = (news, user, department) => !same(news.by, user) && isFor(news, { department }) && (news.pinned || user.createdAt <= news.publishedAt);

// [{ user, department }] for everybody who can sign in.
async function staffOf(owner) {
  const [users, employees] = await Promise.all([
    User.find({ $or: [{ _id: owner }, { companyOwner: owner }], status: 'active' }).select('name role employee createdAt').sort('name').lean(),
    Employee.find({ owner }).select('department').lean(),
  ]);
  const departments = new Map(employees.map((e) => [String(e._id), e.department]));
  return users.map((user) => ({ user, department: departments.get(String(user.employee)) || '' }));
}

module.exports = { isOver, reaches, staffOf, writesNews };
