// Rates the law sets in Pakistan, as a starting point. Accounts can change every one of them under Accounts settings,
// and should check them each July. Checked on 29 December 2026 for the tax year July 2026 to June 2027.

// Income tax on salaries a year. Finance Act 2026, KPMG brief:
// https://assets.kpmg.com/content/dam/kpmgsites/pk/pdf/2026/07/A%20Brief%20of%20Finance%20Act%202026.pdf
const SLABS = [
  { from: 0, fixed: 0, rate: 0 },
  { from: 600000, fixed: 0, rate: 1 },
  { from: 1200000, fixed: 6000, rate: 11 },
  { from: 2200000, fixed: 116000, rate: 20 },
  { from: 3200000, fixed: 316000, rate: 25 },
  { from: 4100000, fixed: 541000, rate: 29 },
  { from: 5600000, fixed: 976000, rate: 32 },
  { from: 7000000, fixed: 1424000, rate: 35 },
];

// Tax held back from suppliers, in percent (section 153 and 155).
const WITHHOLDING = [
  { key: 'it', label: 'IT and IT-enabled services', filer: 4, nonFiler: 8 },
  { key: 'services', label: 'Other services', filer: 14, nonFiler: 28 },
  { key: 'professional', label: 'Independent professionals', filer: 15, nonFiler: 30 },
  { key: 'goods_company', label: 'Goods from a company', filer: 5, nonFiler: 10 },
  { key: 'goods_person', label: 'Goods from a person or partnership', filer: 5.5, nonFiler: 11 },
  { key: 'contract_company', label: 'Contract with a company', filer: 7.5, nonFiler: 15 },
  { key: 'contract_person', label: 'Contract with a person or partnership', filer: 8, nonFiler: 16 },
  { key: 'rent_company', label: 'Rent to a company', filer: 15, nonFiler: 30 },
  { key: 'none', label: 'Nothing to hold back', filer: 0, nonFiler: 0 },
];

// Dates a company may have. Nothing is added until Accounts chooses it. `dates` are [month, day].
const QUARTERS = [1, 4, 7, 10];
const TAX_DATES = [
  { key: 'deposit', title: 'Deposit the tax held back from salaries and suppliers', every: 'week', note: 'Within seven days of the end of each week, which ends on Sunday' },
  { key: 'statement', title: 'Withholding tax statement (section 165)', every: 'quarter', dates: QUARTERS.map((m) => [m, 20]) },
  { key: 'eobi', title: 'EOBI contribution', every: 'month', dates: [[1, 15]], note: 'For the month before' },
  { key: 'advance', title: 'Advance income tax (company)', every: 'year', each: true, dates: [[9, 25], [12, 25], [3, 25], [6, 15]] },
  { key: 'return_company', title: 'Income tax return (company with a June year end)', every: 'year', dates: [[12, 31]] },
  { key: 'return_person', title: 'Income tax return (person or partnership)', every: 'year', dates: [[9, 30]] },
  { key: 'pra_pay', title: 'Punjab sales tax on services: pay', every: 'month', dates: [[1, 15]] },
  { key: 'pra_return', title: 'Punjab sales tax on services: return', every: 'month', dates: [[1, 18]] },
];

module.exports = { SLABS, WITHHOLDING, TAX_DATES };
