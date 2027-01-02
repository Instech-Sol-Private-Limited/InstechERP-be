// Bills and invoices that come back every month, quarter, half year or year. The ERP makes the next one on its day:
// a bill goes through the usual approval, and an invoice stays a draft until Accounts has looked at it.
const Expense = require('../../models/Expense');
const Invoice = require('../../models/Invoice');
const Project = require('../../models/Project');
const Repeat = require('../../models/Repeat');
const { addDays, addMonths, todayKey } = require('../calendar');
const { emitEvent } = require('../events');
const { fail, pick } = require('../hr/access');
const { tellDesk } = require('../notify');
const { approvalFor, billEvent } = require('./bills');
const { describe } = require('./invoices');
const { noteDoubleLater } = require('./looks');
const { assertOpen } = require('./periods');

const keyOf = (date) => new Date(date).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.max(Math.round((Date.parse(to) - Date.parse(from)) / 86400000), 0);
const PAGES = { bill: '/accounts?tab=bills&view=repeating', invoice: '/accounts?tab=invoices&view=repeating' };

const SORTS = {
  bill: {
    Model: Expense,
    fields: ['title', 'supplier', 'vendor', 'category', 'amount', 'currency', 'note'],
    dayOf: (bill) => keyOf(bill.date),
    nameOf: (bill) => [bill.title, bill.vendor].filter(Boolean).join(', '),
  },
  invoice: {
    Model: Invoice,
    fields: ['project', 'clientName', 'clientEmail', 'clientAddress', 'currency', 'lines', 'discount', 'taxPercent', 'total', 'note'],
    dayOf: (invoice) => invoice.issueDate,
    nameOf: (invoice) => [invoice.clientName, invoice.lines[0]?.text].filter(Boolean).join(', ').slice(0, 200),
  },
};

const contentOf = (kind, item) => {
  const { fields, dayOf } = SORTS[kind];
  const plain = item.toObject ? item.toObject() : item;
  return { ...pick(plain, fields), payDays: daysBetween(dayOf(plain), plain.dueDate) };
};

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// "Hosting, November 2026" becomes "Hosting, December 2026". Only the month of the bill itself, or the one before it,
// is moved on, because another month in the text means something else.
function moveMonth(text, day, months) {
  const at = Number(day.slice(5, 7)) - 1;
  const near = [at, (at + 11) % 12];
  return String(text || '').replace(new RegExp(`\\b(${NAMES.join('|')})\\b(,? )?(\\d{4})?`, 'g'), (all, name, gap = '', year = '') => {
    const index = NAMES.indexOf(name);
    if (!near.includes(index)) return all;
    const next = index + months;
    return `${NAMES[next % 12]}${gap}${year && Number(year) + Math.floor(next / 12)}`;
  });
}

// `months` comes from the form; empty means it does not repeat.
async function startRepeat(kind, item, months, user) {
  if (!months || Number(months) === 0) return;
  if (item.repeat && (await Repeat.exists({ _id: item.repeat }))) throw fail(409, 'This one repeats already. Change that under Repeating.');
  const day = SORTS[kind].dayOf(item);
  const everyMonths = Number(months);
  if (!Repeat.MONTHS.includes(everyMonths)) throw fail(400, 'Choose how often it comes back.');
  // An old bill does not bring along everything that was due since.
  let turn = 1;
  while (addMonths(day, turn * everyMonths) <= todayKey()) turn += 1;
  const repeat = await Repeat.create({ owner: item.owner, kind, name: SORTS[kind].nameOf(item), everyMonths, startOn: day, turn, nextOn: addMonths(day, turn * everyMonths), last: contentOf(kind, item), lastDay: day, createdBy: user._id });
  await SORTS[kind].Model.updateOne({ _id: item._id }, { $set: { repeat: repeat._id, repeatDay: day } });
}

// Closed months stay closed; what belongs there is dated today.
const openDay = (owner, day) => assertOpen(owner, day).then(() => day, () => todayKey());

async function build(repeat, content) {
  const { owner, createdBy, nextOn } = repeat;
  const { payDays = 14, ...fields } = content;
  const months = Math.round((Date.parse(nextOn) - Date.parse(repeat.lastDay)) / (86400000 * 30.44));
  const day = await openDay(owner, nextOn);
  const common = { ...fields, owner, createdBy, repeat: repeat._id, repeatDay: nextOn, dueDate: addDays(day, payDays) };
  if (repeat.kind === 'invoice') return new Invoice({ ...common, issueDate: day, lines: fields.lines.map((l) => ({ ...l, text: moveMonth(l.text, repeat.lastDay, months) })) });
  const bill = new Expense({ ...common, title: moveMonth(fields.title, repeat.lastDay, months), date: new Date(day), status: 'pending' });
  bill.approval = await approvalFor(bill);
  return bill;
}

// Why no more should be made, if so.
async function ended(repeat, content) {
  if (repeat.kind !== 'invoice') return '';
  const project = await Project.findById(content.project).select('status').lean();
  if (!project) return 'The project is no longer in the ERP';
  return project.status === 'active' ? '' : `The project is ${project.status}`;
}

// Makes the one that is due. It is saved before the repeat moves on, and the rule of one per day keeps a restart
// in between from making it twice.
async function makeNext(repeat) {
  const { Model, nameOf } = SORTS[repeat.kind];
  const latest = await Model.findOne({ repeat: repeat._id, ...(repeat.kind === 'invoice' && { status: { $ne: 'void' } }) }).sort('-repeatDay').lean();
  const content = latest ? contentOf(repeat.kind, latest) : repeat.last;
  const why = await ended(repeat, content);
  if (why) {
    await Repeat.updateOne({ _id: repeat._id }, { $set: { paused: true, stopped: why } });
    await tellDesk(repeat.owner, 'accounts', { title: `No longer repeated: ${repeat.name}`, message: `${why}. Start it again under Repeating if it has to go on.`, link: PAGES[repeat.kind] });
    return;
  }
  const item = await build(repeat, content);
  let made = true;
  try {
    await item.save();
  } catch (err) {
    if (err.code !== 11000) throw err;
    made = false;
  }
  await Repeat.updateOne({ _id: repeat._id, turn: repeat.turn }, { $set: { turn: repeat.turn + 1, nextOn: addMonths(repeat.startOn, (repeat.turn + 1) * repeat.everyMonths), lastDay: repeat.nextOn, last: contentOf(repeat.kind, item), name: nameOf(item) } });
  if (!made) return;
  if (repeat.kind === 'bill') {
    billEvent('added', item);
    billEvent('repeated', item);
    noteDoubleLater(item);
    if (item.approval.status === 'waiting') billEvent('waiting', item);
  } else emitEvent('accounts.invoice.drafted', { owner: item.owner, ...describe(item) });
}

let busy = false;
async function makeDue() {
  if (busy) return;
  busy = true;
  try {
    const failed = [];
    // One at a time, so what was missed while the server was off is made up for in order.
    for (let next; (next = await Repeat.findOne({ _id: { $nin: failed }, paused: false, nextOn: { $lte: todayKey() } }).sort('nextOn').lean()); ) {
      try {
        await makeNext(next);
      } catch (err) {
        failed.push(next._id);
        console.error(`Repeating ${next.kind} "${next.name}":`, err);
      }
    }
  } finally {
    busy = false;
  }
}

// Gives it another day or rhythm. The next ones are counted from that day.
function reschedule(repeat, { nextOn, everyMonths }) {
  repeat.set({ startOn: nextOn, nextOn, turn: 0, everyMonths });
}

function start() {
  const run = () => makeDue().catch((err) => console.error('Repeating bills and invoices:', err));
  setTimeout(run, 30 * 1000).unref();
  setInterval(run, 30 * 60 * 1000).unref();
}

module.exports = { makeDue, moveMonth, reschedule, start, startRepeat };
