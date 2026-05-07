/**
 * Root seed script for Instech ERP.
 * Run from project root:
 *   npm install
 *   npm run seed
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const User = require('./models/User');
const CurrencySetting = require('./models/CurrencySetting');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/instech_erp';
const SUPERADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || 'admin@instechsol.com';
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD || 'Admin@123';
const SUPERADMIN_NAME = process.env.SUPERADMIN_NAME || 'Instech Sol Super Admin';

async function seed() {
  await mongoose.connect(MONGODB_URI);
  console.log('✅ MongoDB connected');

  let user = await User.findOne({ email: SUPERADMIN_EMAIL }).select('+password');

  if (!user) {
    user = new User({
      name: SUPERADMIN_NAME,
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
      role: 'superadmin',
      status: 'active',
      currency: 'USD',
    });
    user.companyOwner = user._id;
    await user.save();
    console.log('✅ Super Admin created');
  } else {
    user.name = user.name || SUPERADMIN_NAME;
    user.role = 'superadmin';
    user.status = 'active';
    user.companyOwner = user.companyOwner || user._id;
    user.password = SUPERADMIN_PASSWORD; // reset to known password for local setup
    await user.save();
    console.log('✅ Existing Super Admin updated and password reset');
  }

  await CurrencySetting.findOneAndUpdate({ owner: user.companyOwner || user._id }, { usdToPkrRate: Number(process.env.USD_TO_PKR_RATE || 280), updatedBy: user._id }, { upsert: true, new: true, setDefaultsOnInsert: true });
  console.log('✅ Currency settings seeded: 1 USD = ' + Number(process.env.USD_TO_PKR_RATE || 280) + ' PKR');

  console.log('\nSuper Admin Login');
  console.log('Email:    ' + SUPERADMIN_EMAIL);
  console.log('Password: ' + SUPERADMIN_PASSWORD);
  console.log('\n⚠️ Change this password after first login.');
}

seed()
  .catch((err) => {
    console.error('❌ Seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
