// Starting points for a project plan. `at` is how far between the start and the deadline a milestone falls.
// Hours are left out on purpose: the people doing the work estimate it.
const { addDays } = require('../calendar');

const FIRST = { title: 'Brief and materials', at: 0.1, tasks: ['Read the brief and list open questions for the client', 'Collect logins and materials from the client'] };
const LAST = { title: 'Launch', at: 1, tasks: ['Go through the launch checklist', 'Put it live', 'Hand over logins and show the client how to use it'] };

const PLANS = {
  website: {
    label: 'Website',
    hint: 'WordPress, Webflow or custom',
    milestones: [
      FIRST,
      { title: 'Home page design approved', at: 0.3, tasks: ['Set up hosting, theme and a test site', 'Design the home page', 'Show the home page to the client and collect changes'] },
      { title: 'All pages built', at: 0.65, tasks: ['Build the home page', 'Build the other pages', 'Add the client\'s content', 'Set up forms and integrations'] },
      { title: 'Tested and approved by the client', at: 0.9, tasks: ['Test on phones, tablets and all browsers', 'Set up titles, descriptions and analytics', 'Work through the client\'s changes'] },
      LAST,
    ],
  },
  store: {
    label: 'Online store',
    hint: 'Shopify or WooCommerce',
    milestones: [
      FIRST,
      { title: 'Design approved', at: 0.3, tasks: ['Set up the store and theme', 'Design the home, collection and product pages', 'Show the design to the client and collect changes'] },
      { title: 'Store built', at: 0.65, tasks: ['Build the pages', 'Add products, variants and prices', 'Set up payments, shipping and taxes', 'Set up order emails'] },
      { title: 'Tested and approved by the client', at: 0.9, tasks: ['Place test orders with every way to pay', 'Test on phones, tablets and all browsers', 'Check that ads and analytics count a sale', 'Work through the client\'s changes'] },
      LAST,
    ],
  },
  app: {
    label: 'Web app',
    hint: 'Custom development',
    milestones: [
      FIRST,
      { title: 'Screens and data agreed', at: 0.25, tasks: ['Write down the screens and who can do what', 'Design the main screens', 'Plan the database and the integrations'] },
      { title: 'First working version', at: 0.6, tasks: ['Set up the code, database and a test server', 'Build sign-in and roles', 'Build the main features'] },
      { title: 'Complete and tested', at: 0.9, tasks: ['Build the remaining features', 'Review the code', 'Test every role from start to finish', 'Work through the client\'s changes'] },
      LAST,
    ],
  },
};

const CHECKS = {
  'Before the client sees it': ['Everything in the brief is there', 'Works on a phone, a tablet and a computer', 'Works in Chrome, Safari, Firefox and Edge', 'Every link and button goes to the right place', 'No sample text or sample pictures are left'],
  'Before it goes live': ['Every form was sent once, and the email arrived', 'Pages load quickly and pictures are compressed', 'Titles, descriptions and a sharing picture are set', 'Search engines are allowed to list it', 'The padlock (SSL) shows and old addresses redirect', 'Analytics counts visits', 'A backup exists and can be restored', 'The client said yes in writing'],
  'After it goes live': ['The main steps were tested again on the live site', 'Logins and ownership are with the client', 'Test accounts and our extra access are removed', 'The client was shown how to use it', 'The support period and what it covers were explained'],
};
const STORE_CHECKS = ['A test order was paid, received and refunded', 'Shipping costs and taxes are right'];
const APP_CHECKS = ['Every role sees only what it should', 'Errors on the server are recorded somewhere we look'];

const checklistFor = (kind) => Object.entries(CHECKS).flatMap(([group, titles], i) => [...titles, ...(i === 1 ? { store: STORE_CHECKS, app: APP_CHECKS }[kind] || [] : [])].map((title) => ({ group, title })));

// Milestones with real dates, spread between the two days.
function datedPlan(kind, start, end) {
  const days = Math.max(0, Math.round((new Date(end) - new Date(start)) / 86400000));
  return PLANS[kind].milestones.map((m) => ({ title: m.title, due: addDays(start, Math.round(days * m.at)), tasks: m.tasks }));
}

const choices = Object.entries(PLANS).map(([key, { label, hint }]) => ({ key, label, hint }));

module.exports = { PLANS, checklistFor, choices, datedPlan };
