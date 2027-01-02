const mongoose = require('mongoose');

const DAY = { type: String, required: [true, 'Choose the first and the last day'], match: [/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD'] };

// Days the whole company is off. Nobody is late or absent on them, and they are not taken from anybody's leave.
const holidaySchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Enter the name of the holiday'], trim: true, maxlength: 80 },
    startDate: DAY,
    endDate: DAY,
    confirmed: { type: Boolean, default: true }, // false while the day still depends on the moon
  },
  { timestamps: true }
);

holidaySchema.path('endDate').validate(function (value) { return value >= this.startDate; }, 'The last day cannot be before the first day');
holidaySchema.path('endDate').validate(function (value) { return (new Date(value) - new Date(this.startDate)) / 86400000 <= 30; }, 'A holiday can be at most 31 days long');
holidaySchema.index({ owner: 1, startDate: 1 });

module.exports = mongoose.model('Holiday', holidaySchema);
