// Salary figures are for HR, the accountant and the Super Admin only. This goes by role, so an old or
// hand-edited permission cannot open them to anyone else.
const SALARY_ROLES = ['superadmin', 'hr', 'accountant'];
const canSeeSalaries = (user) => SALARY_ROLES.includes(user?.role);

// Expenses in the "salary" category are salary figures too.
const visibleExpenses = (user) => (canSeeSalaries(user) ? {} : { $and: [{ category: { $ne: 'salary' } }] });

module.exports = { SALARY_ROLES, canSeeSalaries, visibleExpenses };
