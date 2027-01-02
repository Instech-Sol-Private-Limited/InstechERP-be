// First of all: from here on deleting only hides a record, and every change is logged.
const { prepare } = require('./utils/records');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const { corsOptions, headers, secureOnly } = require('./utils/security/headers');
const readJson = require('./utils/security/json');

dotenv.config();

const { listenToConsole, write } = require('./utils/logs/logger');
listenToConsole();

const missingEnv = ['MONGODB_URI', 'JWT_SECRET'].filter((name) => !process.env[name]);
if (missingEnv.length) {
  console.error(`❌ Missing required environment variables: ${missingEnv.join(', ')}. See .env.example.`);
  process.exit(1);
}

if (process.env.JWT_SECRET.length < 32) console.warn('⚠️ JWT_SECRET is short, so sign-ins could be forged. Use at least 32 random characters, see .env.example.');

const app = express();
app.disable('x-powered-by');
// ?project[$ne]=x stays a name that nobody reads, and never becomes a database operator.
app.set('query parser', 'simple');

// Middleware
app.use(require('./utils/logs/requests'));
app.use(headers);
app.use(cors(corsOptions));
app.use(secureOnly);
// Reads the raw body itself, so it comes before the JSON parser.
app.use('/api/device-events', require('./routes/deviceEvents'));
// Emails can be large, so these routes read the body themselves, after the sign-in is checked.
app.use('/api/mail', require('./routes/mail'));
app.use('/api/bd/import', require('./routes/bd/import'));
app.use('/api/bd/connects', require('./routes/bd/connects'));
// The old name still answers, for pages that were open during the update.
app.use(['/api/avatars', '/api/soldiers'], require('./routes/avatars'));
app.use('/api/documents', require('./routes/documents'));
app.use('/api/my-documents', require('./routes/myDocuments'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/data', require('./routes/data'));
app.use('/api/accounts/statements', require('./routes/accounts/statements'));
app.use(readJson());

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/projects', require('./routes/projects'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/expenses', require('./routes/expenses'));
app.use('/api/payrolls', require('./routes/payrolls'));
app.use('/api/payroll-runs', require('./routes/payrollRuns'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/employees', require('./routes/employees'));
app.use('/api/designations', require('./routes/designations'));
app.use('/api/users', require('./routes/users'));
app.use('/api/project-manager', require('./routes/projectManager'));
app.use('/api/attendance', require('./routes/people').attendance);
app.use('/api/attendance-devices', require('./routes/attendanceDevices'));
app.use('/api/attendance-setup', require('./routes/attendanceSetup'));
app.use('/api/shifts', require('./routes/shifts'));
app.use('/api/holidays', require('./routes/holidays'));
app.use('/api/leaves', require('./routes/people').leaves);
app.use('/api/policies', require('./routes/policies'));
app.use('/api/news', require('./routes/news'));
app.use('/api/training', require('./routes/training'));
app.use('/api/surveys', require('./routes/surveys'));
app.use('/api/recruitment', require('./routes/recruitment'));
app.use('/api/journeys', require('./routes/journeys'));
app.use('/api/hr', require('./routes/hr'));
app.use('/api/company-email', require('./routes/companyEmail'));
app.use('/api/accounts/invoices', require('./routes/accounts/invoices'));
app.use('/api/accounts/bills', require('./routes/accounts/bills'));
app.use('/api/accounts/repeats', require('./routes/accounts/repeats'));
app.use('/api/accounts/cash', require('./routes/accounts/cash'));
app.use('/api/accounts/balance', require('./routes/accounts/balance'));
app.use('/api/accounts/borrowing', require('./routes/accounts/borrowing'));
app.use('/api/accounts/loans', require('./routes/accounts/loans'));
app.use('/api/accounts/settlements', require('./routes/accounts/settlements'));
app.use('/api/accounts/taxes', require('./routes/accounts/taxes'));
app.use('/api/accounts/close', require('./routes/accounts/close'));
app.use('/api/accounts', require('./routes/accounts'));
app.use('/api/operations/equipment', require('./routes/operations/equipment'));
app.use('/api/operations/subscriptions', require('./routes/operations/subscriptions'));
app.use('/api/operations/buying', require('./routes/operations/buying'));
app.use('/api/operations', require('./routes/operations'));
app.use('/api/delivery/projects', require('./routes/delivery/projects'));
app.use('/api/delivery/tasks', require('./routes/delivery/tasks'));
app.use('/api/delivery/changes', require('./routes/delivery/changes'));
app.use('/api/delivery/import', require('./routes/delivery/import'));
app.use('/api/delivery', require('./routes/delivery'));
app.use('/api/development/board', require('./routes/development/board'));
app.use('/api/development/reviews', require('./routes/development/reviews'));
app.use('/api/development/bugs', require('./routes/development/bugs'));
app.use('/api/development/testing', require('./routes/development/testing'));
app.use('/api/development/releases', require('./routes/development/releases'));
app.use('/api/development/notes', require('./routes/development/notes'));
app.use('/api/development/skills', require('./routes/development/skills'));
app.use('/api/development', require('./routes/development'));
app.use('/api/bd/proposals', require('./routes/bd/proposals'));
app.use('/api/bd/prospects', require('./routes/bd/prospects'));
app.use('/api/bd/leads', require('./routes/bd/leads'));
app.use('/api/bd/payments', require('./routes/bd/payments'));
app.use('/api/bd', require('./routes/bd'));
app.use('/api/support', require('./routes/support'));
app.use('/api/notes', require('./routes/delivery/notes'));
app.use('/api/requests', require('./routes/requests'));
app.use('/api/management', require('./routes/management'));
app.use('/api/founder', require('./routes/founder'));
app.use('/api/meetings', require('./routes/meetings'));
app.use('/api/corrections', require('./routes/corrections'));
app.use('/api/account', require('./routes/account'));
app.use('/api/portal', require('./routes/portal'));
app.use('/api/approvals', require('./routes/approvals'));
app.use('/api/expense-requests', require('./routes/expenseRequests'));
app.use('/api/team', require('./routes/team'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/automations', require('./routes/automations'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/activity', require('./routes/activity'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Global error handler
app.use((err, req, res, next) => {
  if (err.name === 'ValidationError') {
    const first = Object.values(err.errors || {})[0];
    return res.status(400).json({ success: false, message: first?.message || err.message });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ success: false, message: `Invalid value for ${err.path}.` });
  }
  if (err.code === 11000) {
    return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
  }
  const status = err.status || 500;
  // An error with a status was written for the reader, such as "the mail server cannot be reached". Any other could
  // tell how the ERP is built, so it stays in the log.
  if (!err.status) console.error(err.stack);
  res.status(status).json({
    success: false,
    message: err.status && err.message ? err.message : 'Something went wrong in the ERP. Try again in a moment.',
  });
});

// Connect to MongoDB and start server
const PORT = process.env.PORT || 5010;

mongoose
  .connect(process.env.MONGODB_URI)
  .then(async () => {
    console.log('✅ MongoDB connected');
    await prepare();
    require('./automation/engine').start();
    require('./utils/founder/weekly').start();
    require('./utils/meetings/reminders').start();
    require('./utils/accounts/repeats').start();
    require('./utils/support/watch').start();
    require('./utils/hr/slackInvites').start();
    require('./utils/hr/policyTemplates').addPoliciesForAll().catch((err) => console.error('Company policies:', err));
    require('./automation/flows').installAll().catch((err) => console.error('Department flows:', err));
    require('./utils/ai/analysis').start();
    app.listen(PORT, () => {
      console.log(`🚀 Server running on port ${PORT}`);
      write('Information', 'The ERP started on port {Port}', { Port: PORT });
    });
  })
  .catch((err) => {
    console.error('❌ MongoDB connection error:', err.message);
    process.exit(1);
  });
