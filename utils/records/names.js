// What a record of each model is called, for the activity log. A model without a name here is called after its own name.
const KINDS = {
  AccountsSetting: 'Accounts settings', AiAnalysis: 'AI analysis', AiLesson: 'AI lesson', AiSetting: 'AI settings', AiUse: 'AI use', ApprovalFlow: 'Approval steps', AttendanceCorrection: 'Attendance correction',
  AttendanceDevice: 'Attendance device', AttendanceSetting: 'Attendance settings', AutomationRun: 'Automation run', Avatar: 'Card', AvatarMonth: 'Points of a month', AvatarSetting: 'Card settings', BdInvoice: 'Connects invoice', BdMoney: 'Connects and withdrawals',
  BdSetting: 'BD settings', BugReport: 'Bug', ChangeRequest: 'Scope change', CodeReview: 'Code review', CompanyAsset: 'Company property', CompanyGoal: 'Company goal', CompanyLoan: 'Company loan', CompanySnapshot: 'Weekly figures', CurrencySetting: 'Currency settings',
  DailyUpdate: 'Daily update', DataRequest: 'Import or export', DeliveryTargets: 'Project targets', DeskRequest: 'Employee request', DeveloperSkill: 'Skill', DevelopmentTargets: 'Development targets', DocTemplate: 'Document template', DocumentVersion: 'Document version',
  Equipment: 'Equipment', EmployeeAsset: 'Property given to an employee', ExpenseRequest: 'Expense request', FounderSetting: 'Founder settings', HrTargets: 'HR targets', IncentivePayout: 'Incentive paid', JobOpening: 'Job opening', Journey: 'Joining or leaving', JourneyTemplate: 'Steps for joining or leaving',
  Kpi: 'KPI', LeaveRequest: 'Leave request', MailLog: 'Sent email', MailTemplate: 'Email template', ManagerReport: 'Manager report', MeetingSetting: 'Meeting hours', BankLine: 'Row of a bank statement', BankStatement: 'Bank statement', MoneyAccount: 'Bank or cash account', MoneyTransfer: 'Money transfer', MonthClose: 'Month-end',
  NewsRead: 'News read', OfficeDocument: 'Document', PayAdjustment: 'Pay correction', PaymentStage: 'Payment stage', Payroll: 'Salary', PayrollRequest: 'Salary question', PayrollRun: 'Salary sheet', PerformanceReview: 'Performance review', PolicyAcknowledgement: 'Policy confirmation', PolicySetting: 'Company rules',
  ProjectAssignment: 'Project assignment', ProjectNote: 'Project note', ProjectPlan: 'Project plan', ProjectTask: 'Project task', ProjectUpdate: 'Client update', Punch: 'Device scan', Recognition: 'Thanks or learning', Repeat: 'Repeating bill or invoice', SecuritySetting: 'Security settings', Settlement: 'Final settlement',
  StaffLoan: 'Staff loan', Subscription: 'Subscription', SupportTicket: 'Client ticket', Survey: 'Staff survey',   Prospect: 'Outreach contact', StaffLoan: 'Staff loan', Task: 'To-do', TaxDate: 'Tax date', TaxDeposit: 'Tax deposit', TechNote: 'Technical note', TechSheet: 'Technical details', TestCase: 'Test', TestRun: 'Test run', TimeLog: 'Time log', User: 'Login', Vendor: 'Supplier', WelcomeSetting: 'Email and Slack settings',
};
const FIELDS = { employeeName: 'Name', cnic: 'CNIC', bd: 'BD', bdTeams: 'BD teams', notes: 'Notes', twoStepOn: 'Two-step sign-in', twoStep: 'Two-step sign-in', designationRef: 'Designation record', basicSalary: 'Basic salary' };

// projectManagers → Project managers
const words = (key) => {
  if (/^[A-Z\d]+$/.test(key)) return key; // USD
  const text = String(key).replace(/([a-z\d])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
};
const kindName = (model) => KINDS[model] || words(model);
const fieldName = (path) => path.split('.').map((key) => FIELDS[key] || words(key)).join(', ');

module.exports = { fieldName, kindName, words };
