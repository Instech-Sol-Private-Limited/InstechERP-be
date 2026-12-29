const mongoose = require('mongoose');
const { SLABS, WITHHOLDING } = require('../utils/accounts/rates');

const amount = (fallback, max) => ({ type: Number, min: 0, ...(max && { max }), default: fallback });
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// How the Accounts department works in this company. Rates that the law sets start from utils/accounts/rates.js.
const accountsSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },

    // Payroll
    salaryTax: { type: Boolean, default: true },
    taxSlabs: { type: [{ _id: false, from: { type: Number, required: true, min: 0 }, fixed: { type: Number, required: true, min: 0 }, rate: { type: Number, required: true, min: 0, max: 100 } }], default: () => SLABS.map((s) => ({ ...s })) },
    eobi: { type: Boolean, default: false },
    eobiWage: amount(40700),
    eobiEmployee: amount(1, 100),
    eobiEmployer: amount(5, 100),
    dayDivisor: { type: Number, min: 1, max: 31, default: 30 }, // a day's pay is the monthly salary divided by this
    payday: { type: Number, min: 1, max: 28, default: 5 }, // salaries are due by this day of the next month

    // Final settlement
    gratuity: { type: Boolean, default: false },
    gratuityDays: amount(30, 90),
    gratuityDivisor: { type: Number, min: 1, max: 31, default: 26 },
    leaveDays: amount(0, 60), // paid annual leave a year; unused days are paid out. 0 = not paid out
    noticeDays: amount(30, 180),

    // Invoices, bills and month-end
    company: { name: text(120), address: text(400), email: text(120), phone: text(60), taxNumber: text(60), payTo: text(1000) },
    invoicePrefix: { type: String, trim: true, maxlength: 10, default: 'INV', match: [/^[A-Za-z0-9-]*$/, 'Use only letters, numbers and dashes in the invoice prefix'] },
    invoiceDays: amount(14, 365),
    billLimit: amount(0), // PKR; larger bills need approval before they are paid
    withholdTax: { type: Boolean, default: false },
    withholding: { type: [{ _id: false, key: { type: String, required: true }, label: { type: String, required: true, trim: true, maxlength: 80 }, filer: { type: Number, min: 0, max: 100, default: 0 }, nonFiler: { type: Number, min: 0, max: 100, default: 0 } }], default: () => WITHHOLDING.map((w) => ({ ...w })) },
    budget: { type: Map, of: Number, default: {} }, // PKR a month, by expense category; `payroll` is salaries
    targets: { type: Map, of: Number, default: {} },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('AccountsSetting', accountsSettingSchema);
