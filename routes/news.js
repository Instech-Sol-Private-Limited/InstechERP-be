// Company news: HR, admins and whoever runs the company write it, everybody reads what is for them.
const express = require('express');
const Employee = require('../models/Employee');
const News = require('../models/News');
const NewsRead = require('../models/NewsRead');
const { protect } = require('../middleware/auth');
const { isDateKey, todayKey } = require('../utils/calendar');
const { fail, pick, route, same } = require('../utils/hr/access');
const { isOver, reaches, staffOf, writesNews } = require('../utils/hr/news');
const { isFor } = require('../utils/hr/policies');
const { tellUsers } = require('../utils/notify');

const router = express.Router();
router.use(protect);

const departmentOf = async (req) => (req.user.employee && (await Employee.findById(req.user.employee).select('department').lean())?.department) || '';
const marksOf = async (req) => new Map((await NewsRead.find({ user: req.user._id }).select('news confirmed').lean()).map((r) => [String(r.news), r]));
const doneWith = (news, mark) => !!mark && (!news.mustConfirm || mark.confirmed);

router.get('/', route(async (req) => {
  const writes = writesNews(req.user);
  const [all, department, marks, staff, reads] = await Promise.all([
    News.find({ owner: req.companyOwnerId }).populate('by', 'name').sort('-pinned -publishedAt').limit(300).lean(),
    departmentOf(req),
    marksOf(req),
    writes ? staffOf(req.companyOwnerId) : [],
    writes ? NewsRead.find({ owner: req.companyOwnerId }).select('news user confirmed').lean() : [],
  ]);
  const news = all.filter((n) => writes || isFor(n, { department })).map((n) => {
    const over = isOver(n);
    const row = { ...n, over, waits: !over && reaches(n, req.user, department) && !doneWith(n, marks.get(String(n._id))) };
    if (!writes) return row;
    const done = new Set(reads.filter((r) => same(r.news, n) && doneWith(n, r)).map((r) => String(r.user)));
    const audience = staff.filter((s) => reaches(n, s.user, s.department));
    return { ...row, audience: audience.length, read: audience.filter((s) => done.has(String(s.user._id))).length };
  });
  return { news, writes, departments: writes ? [...new Set(staff.map((s) => s.department).filter(Boolean))].sort() : [] };
}));

// What stays on top of the home page until this person has read it.
router.get('/home', route(async (req) => {
  const [all, department, marks] = await Promise.all([
    News.find({ owner: req.companyOwnerId, $or: [{ endsOn: '' }, { endsOn: { $gte: todayKey() } }] }).populate('by', 'name').sort('-pinned -publishedAt').lean(),
    departmentOf(req),
    marksOf(req),
  ]);
  return all.filter((n) => reaches(n, req.user, department) && !doneWith(n, marks.get(String(n._id))));
}));

const find = async (req) => {
  const news = await News.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!news) throw fail(404, 'This news is not there any more.');
  return news;
};

router.post('/:id/read', route(async (req) => {
  const news = await find(req);
  if (!isFor(news, { department: await departmentOf(req) })) throw fail(404, 'This news is not there any more.');
  const confirmed = req.body.confirm === true;
  await NewsRead.updateOne({ news: news._id, user: req.user._id }, { $set: { owner: req.companyOwnerId, ...(confirmed && { confirmed }) } }, { upsert: true });
  return null;
}));

router.use((req, _res, next) => (writesNews(req.user) ? next() : next(fail(403, 'Only HR, admins and the management write news.'))));

router.get('/:id/readers', route(async (req) => {
  const news = await find(req);
  const [staff, reads] = await Promise.all([staffOf(req.companyOwnerId), NewsRead.find({ news: news._id }).lean()]);
  return staff.filter((s) => reaches(news, s.user, s.department)).map(({ user, department }) => {
    const mark = reads.find((r) => same(r.user, user));
    return { _id: user._id, name: user.name, department, readAt: doneWith(news, mark) ? mark.updatedAt : null, seen: !!mark };
  });
}));

const read = (body) => {
  const data = pick(body, ['title', 'body', 'endsOn', 'pinned', 'mustConfirm']);
  if (data.endsOn && (!isDateKey(data.endsOn) || data.endsOn < todayKey())) throw fail(400, 'Choose a last day from today on.');
  if (body.departments !== undefined) data.departments = [...new Set([].concat(body.departments || []).map((d) => String(d).trim()).filter(Boolean))];
  return data;
};
async function tell(news) {
  const readers = (await staffOf(news.owner)).filter((s) => reaches(news, s.user, s.department)).map((s) => s.user);
  await tellUsers(news.owner, readers, { title: news.title, message: news.mustConfirm ? 'Company news. Please read it and confirm.' : 'Company news.', link: `/news?open=${news._id}` });
}

router.post('/', route(async (req) => {
  const news = await News.create({ ...read(req.body), owner: req.companyOwnerId, by: req.user._id });
  await tell(news);
  return news;
}, 201));

// A small correction bothers nobody. With `again` everybody gets it once more, and has to read or confirm it again.
router.patch('/:id', route(async (req) => {
  const news = await find(req);
  const data = read({ ...req.body, ...(req.body.endsOn === news.endsOn && { endsOn: undefined }) });
  news.set(data);
  if (req.body.again === true) news.publishedAt = new Date();
  await news.save();
  if (req.body.again === true) {
    await NewsRead.deleteMany({ news: news._id });
    await tell(news);
  }
  return news;
}));

router.delete('/:id', route(async (req) => {
  await (await find(req)).deleteOne();
  return null;
}));

module.exports = router;
