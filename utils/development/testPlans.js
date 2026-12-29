// Ready tests to start a project with. Each is [area, what is tested, what should happen].
const BASIC = [
  ['Look', 'Every page on a phone, a tablet and a computer', 'Nothing overlaps, is cut off or scrolls sideways'],
  ['Look', 'The main pages in Chrome, Safari, Firefox and Edge', 'They look and work the same'],
  ['Pages', 'Every link and button in the menu, the footer and the pages', 'Each goes to the right place, and none is broken'],
  ['Forms', 'Send every form with correct details', 'A thank-you shows, and the message arrives'],
  ['Forms', 'Send every form empty and with a wrong email address', 'It says what is wrong and keeps what was typed'],
  ['Access', 'Use the main pages with only the keyboard', 'Everything can be reached, and you can see where you are'],
  ['Speed', 'Open the main pages on a phone connection', 'The main content shows within about three seconds'],
];
const PLANS = {
  website: { label: 'Website', tests: BASIC },
  store: {
    label: 'Online store',
    tests: [
      ...BASIC,
      ['Checkout', 'Order with every way to pay', 'The order is made, the total is right and an email arrives'],
      ['Checkout', 'Pay with a card that is refused', 'It says so, and no order is made'],
      ['Checkout', 'Order to every shipping area', 'Shipping costs and taxes are right'],
      ['Checkout', 'Use a valid and an expired discount code', 'Only the valid one is taken off'],
      ['Products', 'Choose a variant that is out of stock', 'It cannot be ordered'],
      ['Orders', 'Refund an order', 'The money goes back, and the stock is corrected'],
    ],
  },
  app: {
    label: 'Web app',
    tests: [
      ...BASIC,
      ['Sign in', 'Sign in with a right and a wrong password', 'Only the right one works, and the message does not say which part was wrong'],
      ['Sign in', 'Ask for a new password', 'The email arrives, and the link works once'],
      ['Roles', 'Open every page as every role, also by typing its address', 'Each role sees only what it should'],
      ['Data', 'Add, change and delete a record', 'The change is still there after a refresh'],
      ['Data', 'Type very long text, symbols and code into every field', 'It is saved or refused, and nothing breaks'],
      ['Data', 'Change the same record in two windows', 'Nobody loses work without being told'],
      ['Errors', 'Turn the connection off while saving', 'It says what happened, and trying again works'],
    ],
  },
};

module.exports = { PLANS, testsFor: (kind) => PLANS[kind].tests.map(([area, title, expected]) => ({ area, title, expected })), choices: Object.entries(PLANS).map(([key, p]) => ({ key, label: p.label, count: p.tests.length })) };
