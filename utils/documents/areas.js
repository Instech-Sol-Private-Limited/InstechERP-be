// The departments that have documents, with the letters their numbers start with.
const AREAS = {
  hr: { label: 'HR', code: 'HR' },
  accounts: { label: 'Accounts', code: 'AC' },
  bd: { label: 'BD', code: 'BD' },
  projects: { label: 'Projects', code: 'PR' },
  general: { label: 'General', code: 'GN' },
};

module.exports = { AREAS, AREA_KEYS: Object.keys(AREAS) };
