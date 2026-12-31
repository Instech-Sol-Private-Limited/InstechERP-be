const mongoose = require('mongoose');
const { AREA_KEYS } = require('../utils/documents/areas');

// A text the company uses again and again. The standard ones live in utils/documents/standard.js;
// `standard` is the key of the one that this record replaces.
const docTemplateSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    standard: { type: String, default: null },
    name: { type: String, required: [true, 'Give the template a name'], trim: true, maxlength: 100 },
    note: { type: String, trim: true, maxlength: 200, default: '' }, // when to use it
    area: { type: String, enum: AREA_KEYS, required: true },
    about: { type: String, default: 'none' }, // whose details fill it, a key of utils/documents/records.js
    letterhead: { type: String, default: 'default' }, // 'default', 'none' or the id of one
    pay: { type: Boolean, default: false }, // holds a salary, so only people who may see salaries can open it
    content: { type: mongoose.Schema.Types.Mixed, required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, minimize: false },
);

docTemplateSchema.index({ owner: 1, area: 1 });
docTemplateSchema.index({ owner: 1, standard: 1 }, { unique: true, partialFilterExpression: { standard: { $type: 'string' } } });

module.exports = mongoose.model('DocTemplate', docTemplateSchema);
