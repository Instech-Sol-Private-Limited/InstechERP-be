/**
 * Recalculates the stored totals of every project from its payments.
 * Run once after deploying the fix that stopped counting pending payments as
 * income: npm run recalculate
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

require('../utils/records'); // before the models
const mongoose = require('mongoose');
const Project = require('../models/Project');
const User = require('../models/User');
const { recalcProjectFinancials } = require('../utils/projectOps');

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const projects = await Project.find().select('name user netEarned currency').lean();
  let changed = 0;
  for (const project of projects) {
    const creator = await User.findById(project.user).select('companyOwner createdBy').lean();
    await recalcProjectFinancials(project._id, creator?.companyOwner || creator?.createdBy || project.user);
    const after = await Project.findById(project._id).select('netEarned').lean();
    if (Math.abs((after.netEarned || 0) - (project.netEarned || 0)) > 0.005) {
      changed += 1;
      console.log(`${project.name}: ${project.netEarned || 0} -> ${after.netEarned} ${project.currency || ''}`);
    }
  }
  console.log(`Checked ${projects.length} projects, corrected ${changed}.`);
}

run()
  .catch((err) => { console.error('Recalculation failed:', err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
