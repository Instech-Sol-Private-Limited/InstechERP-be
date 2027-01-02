// Every list that can leave the ERP as a file, and most of them can come back in. What a field holds follows from its
// model, so a set only says which fields it has and who it is for. A new model needs a set in this folder.
const { choicesOf, empty, kindOf } = require('../cells');
const { SEES } = require('./kit');

const at = (doc, path) => path.split('.').reduce((value, key) => value?.[key], doc);
const casterOf = (type) => type?.embeddedSchemaType || type?.caster;

function complete(column, schema) {
  const type = column.from ? column.from[0].schema.path(column.from[1]) : schema.path(column.path);
  const flag = { ...column.flag, ...(column.ref && { ref: column.ref }) };
  const kind = kindOf(type, flag);
  const choices = kind === 'texts' ? choicesOf(casterOf(type)) : choicesOf(type);
  return {
    path: column.path, label: column.label, flag, kind, choices, lines: !!flag.lines, known: !!type,
    ref: flag.ref || type?.options?.ref || casterOf(type)?.options?.ref || null,
    get: flag.get || ((doc) => at(doc, column.path)),
    outside: !!flag.outside, read: !!flag.read, only: !!flag.new,
    required: !!flag.need || !!type?.isRequired || (kind === 'ref' && !!type?.options?.required),
    ...(flag.parts && { fields: flag.parts.map((f) => complete({ path: f.path, flag: {}, ref: f.ref }, type.schema)) }),
  };
}

const SETS = [...require('./hr'), ...require('./growth'), ...require('./projects'), ...require('./support'), ...require('./bd'), ...require('./accounts'), ...require('./statements'), ...require('./operations'), ...require('./company')].map((set) => ({
  scope: async (req) => ({ owner: req.companyOwnerId }),
  ...set,
  columns: set.columns.map((c) => complete({ ...c, from: c.flag.from }, set.model.schema)),
}));
const byKey = new Map(SETS.map((s) => [s.key, s]));

const canSee = (set, user) => !!set.see(user);
const canBring = (set, user) => !!set.bring?.(user) && canSee(set, user);
const columnsFor = (set, user) => set.columns.filter((c) => Object.entries(SEES).every(([flag, sees]) => !c.flag[flag] || sees(user)));

module.exports = { SETS, at, byKey, canBring, canSee, columnsFor, empty };
