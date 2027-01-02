// What `npm run flush` keeps and what it clears. To change it for good, move a model to the other list. For one time:
// npm run flush -- --keep=Policy,Vendor --clear=Shift
// A model that is in neither list stops the command, so a new one is never cleared by accident.
const KEEP = {
  'Designations, shifts and steps': ['Designation', 'Shift', 'JourneyTemplate', 'ApprovalFlow', 'Policy', 'PolicySetting'],
  'Attendance device and rules': ['AttendanceDevice', 'AttendanceSetting'],
  'Document templates and letterhead': ['DocTemplate', 'Letterhead'],
  'Email and Slack settings': ['Mailbox', 'MailTemplate', 'WelcomeSetting'],
  'Company, accounts and AI settings': ['AccountsSetting', 'CurrencySetting', 'TaxDate', 'BdSetting', 'AiSetting', 'AvatarSetting', 'FounderSetting', 'MeetingSetting', 'SecuritySetting', 'DeliveryTargets', 'DevelopmentTargets', 'HrTargets'],
  Automations: ['Automation'],
  Holidays: ['Holiday'],
  'Logs of who did what': ['ActivityLog', 'SystemLog'],
};

const CLEAR = {
  'Employees and HR': ['Employee', 'EmployeeAsset', 'DeskRequest', 'PerformanceReview', 'Kpi', 'Journey', 'JobOpening', 'Candidate', 'PolicyAcknowledgement', 'ManagerReport'],
  'News, training and surveys': ['News', 'NewsRead', 'Training', 'Survey', 'SurveyTurnout', 'SurveyTally'],
  'Attendance and leave': ['Attendance', 'AttendanceCorrection', 'Punch', 'LeaveRequest'],
  'Projects and development': ['Project', 'ProjectPlan', 'ProjectTask', 'ProjectAssignment', 'ProjectNote', 'ProjectUpdate', 'PaymentStage', 'ChangeRequest', 'TimeLog', 'Sprint', 'CodeReview', 'BugReport', 'TestCase', 'TestRun', 'Release', 'TechNote', 'TechSheet', 'DailyUpdate', 'DeveloperSkill', 'SupportTicket'],
  'Leads and sales': ['Lead', 'Proposal', 'Prospect', 'BdInvoice', 'BdMoney', 'IncentivePayout'],
  Accounts: ['Payment', 'Invoice', 'Expense', 'ExpenseRequest', 'Vendor', 'Payroll', 'PayrollRun', 'PayrollRequest', 'PayAdjustment', 'Settlement', 'StaffLoan', 'CompanyLoan', 'CompanyAsset', 'MoneyAccount', 'MoneyTransfer', 'BankStatement', 'BankLine', 'MonthClose', 'TaxDeposit', 'Repeat'],
  Operations: ['Equipment', 'Subscription'],
  'Documents and uploaded files': ['OfficeDocument', 'DocumentVersion'],
  'Company pages': ['CompanyGoal', 'CompanySnapshot', 'Decision', 'Meeting'],
  'Messages, AI history and points': ['Notification', 'Task', 'AutomationRun', 'MailLog', 'AiAnalysis', 'AiLesson', 'AiUse', 'DataRequest', 'Avatar', 'AvatarMonth', 'Recognition', 'Picture'],
};

// Logins are neither: the Super Admins always stay.
const LOGINS = 'User';

module.exports = { CLEAR, KEEP, LOGINS };
