// The text of a document is kept as a tree, the way the editor makes it. Nothing is stored that is not in these lists,
// so a document can never carry a script or a link to somewhere unsafe.
const { fail } = require('../hr/access');

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i;
const oneOf = (...list) => (v) => list.includes(v);
const whole = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const matches = (re, max = 200) => (v) => typeof v === 'string' && v.length <= max && re.test(v);
const ALIGN = oneOf('left', 'center', 'right', 'justify');
const PICTURE = /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i;
const KEY = matches(/^[\w.]+$/, 60);

const cell = {
  colspan: whole(1, 50), rowspan: whole(1, 200), background: matches(COLOR, 40),
  colwidth: (v) => Array.isArray(v) && v.length <= 50 && v.every((n) => typeof n === 'number' && n >= 0 && n < 5000),
};
const NODES = {
  doc: {}, text: {}, hardBreak: {}, horizontalRule: {}, pageBreak: {}, bulletList: {}, listItem: {}, blockquote: {}, tableRow: {},
  paragraph: { textAlign: ALIGN }, heading: { level: whole(1, 3), textAlign: ALIGN }, orderedList: { start: whole(0, 10000) },
  table: { look: oneOf('lines', 'plain') }, tableCell: cell, tableHeader: cell,
  image: { src: matches(PICTURE, 4 * 1024 * 1024), alt: matches(/^/, 200), width: (v) => typeof v === 'number' && v >= 10 && v <= 2000, align: oneOf('left', 'center', 'right') },
  field: { key: KEY }, fieldBlock: { key: KEY },
};
const MARKS = {
  bold: {}, italic: {}, underline: {}, strike: {},
  link: { href: matches(/^(https?:\/\/|mailto:|tel:)\S+$/i, 1000) },
  highlight: { color: matches(COLOR, 40) },
  textStyle: { color: matches(COLOR, 40), fontFamily: matches(/^[\w\s,'"-]+$/, 120), fontSize: matches(/^\d{1,3}(\.\d+)?(pt|px)$/, 10) },
};
const own = (object, key) => (typeof key === 'string' && Object.hasOwn(object, key) ? object[key] : null);
const readAttrs = (rules, attrs) => Object.fromEntries(Object.entries(rules).filter(([k, ok]) => attrs?.[k] !== undefined && attrs[k] !== null && ok(attrs[k])).map(([k]) => [k, attrs[k]]));

const MOST_BYTES = 10 * 1024 * 1024;
const MOST_NODES = 40000;

// A clean copy of what the editor sent.
function readContent(value) {
  let nodes = 0;
  const read = (node, depth) => {
    const rules = own(NODES, node?.type);
    if (!rules || depth > 40) return null;
    nodes += 1;
    if (nodes > MOST_NODES) throw fail(400, 'This document is too long. Split it in two.');
    const clean = { type: node.type };
    if (node.type === 'text') {
      if (typeof node.text !== 'string' || !node.text) return null;
      clean.text = node.text;
    }
    const attrs = readAttrs(rules, node.attrs);
    if (Object.keys(attrs).length) clean.attrs = attrs;
    if (['field', 'fieldBlock'].includes(node.type) && !attrs.key) return null;
    if (node.type === 'image' && !attrs.src) return null;
    if (Array.isArray(node.marks)) {
      const marks = node.marks.filter((m) => own(MARKS, m?.type)).map((m) => ({ type: m.type, attrs: readAttrs(MARKS[m.type], m.attrs) })).filter((m) => m.type !== 'link' || m.attrs.href);
      if (marks.length) clean.marks = marks.map((m) => (Object.keys(m.attrs).length ? m : { type: m.type }));
    }
    if (Array.isArray(node.content)) clean.content = node.content.map((n) => read(n, depth + 1)).filter(Boolean);
    return clean;
  };
  const doc = value?.type === 'doc' && read(value, 0);
  if (!doc) throw fail(400, 'The text of the document could not be read.');
  if (!doc.content?.length) doc.content = [{ type: 'paragraph' }];
  if (Buffer.byteLength(JSON.stringify(doc)) > MOST_BYTES) throw fail(400, 'The pictures in this document are too large. Use smaller ones, 10 MB together at most.');
  return doc;
}

const keysIn = (node, found = new Set()) => {
  if (['field', 'fieldBlock'].includes(node.type)) found.add(node.attrs.key);
  (node.content || []).forEach((n) => keysIn(n, found));
  return found;
};

// ── Writing text in code ────────────────────────────────────────────────────
// '**Bold**' and '{{employee.name}}' work inside every text.
function inline(text, marks = []) {
  const withMarks = (node) => (marks.length ? { ...node, marks } : node);
  return String(text).split(/(\*\*.+?\*\*|\{\{[\w.]+\}\}|\n)/).filter(Boolean).flatMap((part) => {
    if (part === '\n') return [{ type: 'hardBreak' }];
    if (part.startsWith('**') && part.length > 4) return inline(part.slice(2, -2), [{ type: 'bold' }]);
    const field = part.match(/^\{\{([\w.]+)\}\}$/);
    return [withMarks(field ? { type: 'field', attrs: { key: field[1] } } : { type: 'text', text: part })];
  });
}
const p = (text = '', textAlign) => ({ type: 'paragraph', ...(textAlign && { attrs: { textAlign } }), ...(text && { content: inline(text) }) });
const h = (level, text, textAlign) => ({ type: 'heading', attrs: { level, ...(textAlign && { textAlign }) }, content: inline(text) });
const item = (text) => ({ type: 'listItem', content: [p(text)] });
const ul = (...items) => ({ type: 'bulletList', content: items.map(item) });
const ol = (...items) => ({ type: 'orderedList', content: items.map(item) });
const block = (key) => ({ type: 'fieldBlock', attrs: { key } });
const pageBreak = { type: 'pageBreak' };
// `widths` are pixels of a page that is about 640 wide. `right` are the columns with numbers.
const table = (rows, { head = true, plain = false, widths, right = [] } = {}) => ({
  type: 'table',
  attrs: { look: plain ? 'plain' : 'lines' },
  content: rows.map((row, r) => ({
    type: 'tableRow',
    content: row.map((text, c) => ({
      type: head && !r ? 'tableHeader' : 'tableCell',
      attrs: { colspan: 1, rowspan: 1, ...(widths && { colwidth: [widths[c]] }), ...(head && !r && { background: '#F1F4F3' }) },
      content: [].concat(text).map((t) => p(t, right.includes(c) ? 'right' : undefined)),
    })),
  })),
});
const doc = (...content) => ({ type: 'doc', content });

module.exports = { block, doc, h, inline, keysIn, ol, p, pageBreak, readContent, table, ul };
