// For somebody who lost both the phone and the recovery codes, when nobody can help them inside the ERP. Run it on the server:
//   npm run two-step-off -- admin@instechsol.com
// The password stays as it is. They sign in with it alone and can set up a new phone.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
require('../utils/records'); // before the models
const mongoose = require('mongoose');
const User = require('../models/User');
const { switchOff } = require('../utils/security/twoStep');

async function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!email) throw new Error('Write the email after the command: npm run two-step-off -- name@instechsol.com');
  await mongoose.connect(process.env.MONGODB_URI);
  const user = await User.findOne({ email }).select('twoStepOn').lean();
  if (!user) throw new Error(`Nobody signs in with ${email}.`);
  if (!user.twoStepOn) return console.log(`Two-step sign-in is already off for ${email}.`);
  await switchOff(user._id);
  return console.log(`Two-step sign-in is off for ${email}. They can sign in with their password now.`);
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
