const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// Money the company borrowed. What is left to repay follows from the money that moved for it (MoneyTransfer with
// `borrowed`), worked out in utils/accounts/borrowing.js.
const companyLoanSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    lender: { type: String, required: [true, 'Say who the money is from'], trim: true, maxlength: 120 },
    kind: { type: String, enum: ['bank', 'owner', 'person', 'company'], default: 'bank' },
    currency: { type: String, enum: ['PKR', 'USD'], default: 'PKR' },
    amount: { type: Number, required: [true, 'Enter the amount'], min: [1, 'Enter the amount'] },
    // A loan from before the ERP: `amount` is what was left on `startedOn`, and no money comes in for it.
    opening: { type: Boolean, default: false },
    startedOn: day, // when the money came in
    rate: { type: Number, min: 0, max: [100, 'The interest cannot be more than 100% a year'], default: 0 }, // % a year
    plan: { type: String, enum: ['monthly', 'once', 'open'], default: 'monthly' },
    instalment: { type: Number, min: 0, default: 0 }, // a month, interest included
    dueOn: day, // the next payment, or the only one
    dueDay: { type: Number, min: 1, max: 31, default: 1 }, // keeps a 31st from slipping to the 28th for good
    link: { type: String, trim: true, maxlength: 500, default: '' }, // the agreement
    note: { type: String, trim: true, maxlength: 500, default: '' },
    status: { type: String, enum: ['waiting', 'approved', 'rejected', 'active'], default: 'waiting' },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    createdBy: user,
    decidedBy: user,
    decidedAt: { type: Date, default: null },
    turn: { type: Number, default: 0 }, // goes up with every payment, so two clicks cannot save one twice
  },
  { timestamps: true },
);

companyLoanSchema.index({ owner: 1, status: 1 });

module.exports = mongoose.model('CompanyLoan', companyLoanSchema);
