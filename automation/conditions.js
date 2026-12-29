// The checks a condition can make, by type of field.
const OPERATORS = {
  text: [['is', 'is'], ['is_not', 'is not'], ['contains', 'contains'], ['not_contains', 'does not contain'], ['empty', 'is empty'], ['not_empty', 'is filled in']],
  choice: [['is', 'is'], ['is_not', 'is not']],
  number: [['is', 'is'], ['is_not', 'is not'], ['more', 'is more than'], ['at_least', 'is at least'], ['less', 'is less than'], ['at_most', 'is at most']],
  date: [['is', 'is'], ['before', 'is before'], ['after', 'is after'], ['empty', 'is empty'], ['not_empty', 'is filled in']],
};
const NO_VALUE = ['empty', 'not_empty'];

const isEmpty = (v) => v === undefined || v === null || v === '';
const plain = (v) => (isEmpty(v) ? '' : String(v).trim().toLowerCase());

function holds({ op, value }, type, actual) {
  if (op === 'empty') return isEmpty(actual);
  if (op === 'not_empty') return !isEmpty(actual);
  if (op === 'is_not') return !holds({ op: 'is', value }, type, actual);
  if (op === 'not_contains') return !plain(actual).includes(plain(value));
  if (isEmpty(actual)) return false;
  if (type === 'number') {
    const [a, b] = [Number(actual), Number(value)];
    return { is: a === b, more: a > b, at_least: a >= b, less: a < b, at_most: a <= b }[op] === true;
  }
  if (type === 'date') return { is: actual === value, before: actual < value, after: actual > value }[op] === true;
  if (op === 'contains') return plain(actual).includes(plain(value));
  return plain(actual) === plain(value);
}

// `values` are the raw values of a run, `fields` their descriptions.
function check(condition, fields, values) {
  const field = fields.find((f) => f.key === condition.field);
  return !!field && holds(condition, field.type, values[field.key]);
}
const checkAll = (conditions, match, fields, values) => !conditions.length || conditions[match === 'any' ? 'some' : 'every']((c) => check(c, fields, values));

module.exports = { OPERATORS, NO_VALUE, check, checkAll };
