// The designations a company starts with. All of them can be changed under Designations.
const access = (reviews, bugs, testing, releases, notes) => ({ reviews, bugs, testing, releases, notes });

const LEAD = access('full', 'full', 'full', 'full', 'full');
const CODE = access('full', 'full', 'view', 'full', 'full');
const LEARNING = access('full', 'full', 'view', 'view', 'view');
const QA = access('none', 'view', 'full', 'view', 'view');
const DESIGN = access('none', 'view', 'none', 'none', 'view');
const CONTENT = access('none', 'view', 'none', 'view', 'none');

const dev = (name, work, rights, about) => ({ name, department: 'Development', role: 'developer', work, access: rights, about });
const other = (name, department, role, about) => ({ name, department, role, work: [], about });

const DESIGNATIONS = [
  dev('Tech Lead', ['frontend', 'backend', 'devops'], LEAD, 'Decides how things are built, reviews code and helps the developers'),
  dev('Full Stack Developer', ['frontend', 'backend'], CODE, 'Builds both what people see and what runs on the server'),
  dev('Frontend Developer', ['frontend'], CODE, 'Builds the pages and screens people use'),
  dev('Backend Developer', ['backend'], CODE, 'Builds the server, the database and the connections to other systems'),
  dev('Mobile App Developer', ['mobile'], CODE, 'Builds iPhone and Android apps'),
  dev('WordPress Developer', ['wordpress', 'cms', 'frontend'], CODE, 'Builds and maintains WordPress and WooCommerce sites'),
  dev('Shopify Developer', ['shopify', 'frontend'], CODE, 'Builds Shopify stores, themes and app connections'),
  dev('CMS Developer', ['cms', 'frontend'], CODE, 'Builds sites on Webflow, Wix, Squarespace and other systems'),
  dev('AI Engineer', ['ai', 'backend'], CODE, 'Builds AI features, chatbots and automations'),
  dev('DevOps Engineer', ['devops'], CODE, 'Looks after servers, hosting, backups and releases'),
  dev('Junior Developer', ['frontend', 'backend'], LEARNING, 'Does smaller tasks with the help of a colleague'),
  dev('Development Intern', ['frontend'], access('full', 'view', 'view', 'none', 'view'), 'Learns on the job'),
  dev('QA Engineer', ['qa'], QA, 'Writes and runs tests, reports bugs and tests the fixes'),
  dev('QA Automation Engineer', ['qa'], { ...QA, reviews: 'full', notes: 'full' }, 'Writes tests that run by themselves'),
  { ...dev('UI/UX Designer', ['design'], DESIGN, 'Plans how a site or app works and what it looks like'), department: 'Design' },
  { ...dev('Graphic Designer', ['design'], DESIGN, 'Makes logos, banners and social media pictures'), department: 'Design' },
  { ...dev('CMS Content Manager', ['cms', 'content'], access('none', 'full', 'view', 'view', 'view'), 'Adds and updates pages, products and pictures'), department: 'Content and SEO' },
  { ...dev('SEO Specialist', ['seo'], CONTENT, 'Makes sites easier to find in search engines'), department: 'Content and SEO' },
  { ...dev('Content Writer', ['content'], CONTENT, 'Writes the text for sites, blogs and stores'), department: 'Content and SEO' },
  { ...dev('Business Analyst', ['analysis'], access('none', 'view', 'view', 'view', 'view'), 'Finds out what a client needs and writes it down'), department: 'Project Management' },
  other('Project Manager', 'Project Management', 'project_manager', 'Runs projects and leads the development team'),
  other('BD Manager', 'Business Development', 'bd_manager', 'Leads the business development team'),
  other('Business Development Executive', 'Business Development', 'bd', 'Finds clients and closes deals'),
  other('Lead Generation Executive', 'Business Development', 'bd', 'Finds possible clients and their details'),
  other('Proposal Writer', 'Business Development', 'bd', 'Writes proposals and bids'),
  other('HR Manager', 'Human Resources', 'hr', 'Runs the HR process'),
  other('HR Executive', 'Human Resources', 'hr', 'Hiring, onboarding, attendance and leave. Sees salaries, like everyone in HR'),
  other('Accounts Manager', 'Accounts', 'accountant', 'Runs payroll, payments and expenses'),
  other('Accountant', 'Accounts', 'accountant', 'Prepares payroll, invoices, bills and taxes'),
  other('Operations Manager', 'Operations', 'operations_manager', 'Runs the company alongside the Super Admin, with access to everything'),
  other('Office Administrator', 'Operations', 'employee', 'Keeps the office running'),
  other('Support Staff', 'Operations', 'employee', 'Helps in the office'),
];

module.exports = { DESIGNATIONS };
