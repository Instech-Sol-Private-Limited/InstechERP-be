const mongoose = require('mongoose');

const DESKS = ['hr', 'accounts', 'operations'];
// What a department can ask of somebody, and what an employee can ask of each of them.
const STAFF_TOPICS = ['document', 'information', 'confirm', 'other'];
const EMPLOYEE_TOPICS = {
  hr: ['employment_letter', 'experience_letter', 'change_details', 'policy', 'equipment', 'other'],
  accounts: ['salary_certificate', 'tax_certificate', 'bank_details', 'advance', 'other'],
  operations: ['computer', 'internet', 'access', 'office', 'supplies', 'other'],
};
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// A question between an employee and HR, Accounts or Operations, answered back and forth until it is finished.
const deskRequestSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    desk: { type: String, enum: DESKS, required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    askedBy: { type: String, enum: ['staff', 'employee'], required: true },
    topic: { type: String, enum: [...new Set([...STAFF_TOPICS, ...Object.values(EMPLOYEE_TOPICS).flat()])], required: [true, 'Choose what it is about'] },
    title: { type: String, trim: true, required: [true, 'Say what you need'], maxlength: 120 },
    urgent: { type: Boolean, default: false }, // they cannot work until it is solved; only for Operations
    wants: [String], // the documents that are asked for, keys of utils/documents/files.js
    dueDate: { type: String, default: '' }, // YYYY-MM-DD
    status: { type: String, enum: ['with_employee', 'with_staff', 'done', 'cancelled'], required: true }, // who has to act
    messages: [
      {
        _id: false,
        by: user,
        side: { type: String, enum: ['staff', 'employee'], required: true },
        text: { type: String, trim: true, maxlength: 1000, default: '' },
        link: { type: String, trim: true, maxlength: 500, default: '' },
        files: [{ _id: false, document: { type: mongoose.Schema.Types.ObjectId, ref: 'OfficeDocument' }, name: String }],
        at: { type: Date, default: Date.now },
      },
    ],
    createdBy: user,
    closedBy: user,
    closedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

deskRequestSchema.index({ owner: 1, desk: 1, status: 1, createdAt: -1 });
deskRequestSchema.index({ employee: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('DeskRequest', deskRequestSchema);
Object.assign(module.exports, { DESKS, STAFF_TOPICS, EMPLOYEE_TOPICS });
