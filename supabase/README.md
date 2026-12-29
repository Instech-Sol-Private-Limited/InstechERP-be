# Supabase setup

`migrations/20261229000000_instech_erp_schema.sql` creates the whole ERP database on a **new** Supabase project: tables, relations, validation, role-based security, payroll approval and reporting views.

> The Express API still reads and writes MongoDB. Running this script does not switch the app over or copy any data.

## Run it

1. In Supabase, open **SQL Editor**, paste the migration file and press **Run**. With the CLI: `supabase link`, then `supabase db push`.
2. In **Authentication > Sign In / Providers > Email**, keep **Confirm email** on.
3. In **Authentication > Users**, add your own account first. The first account becomes Super Admin, so do this before sharing the project's URL or keys.
4. Rename the company if needed: `update companies set name = 'Your company';`

## Add people

Registration is closed after the first account. Add an invite, then create the user (or let them sign up) with the same email:

```sql
insert into user_invites (company_id, email, name, role)
select id, 'person@example.com', 'Person', 'hr' from companies;   -- admin, hr or project_manager
```

## Where things are

| App model | Supabase |
| --- | --- |
| User | `auth.users` for sign-in, `profiles` for role and permissions |
| CurrencySetting | `currency_settings` |
| Employee | `employees`; project managers read `employee_directory` (no salary, bank or CNIC) |
| Project | `projects`; totals in `project_overview`; project managers read `pm_projects` (no prices) |
| ProjectAssignment, TimeLog | `project_assignments`, `time_logs` |
| Payment | `payments`; running totals in `payment_ledger` |
| Expense, Payroll | `expenses`, `payrolls` |
| PayrollRun | `payroll_runs`, `payroll_run_items`, `payroll_run_history`; changed through `submit_payroll_month()` and `review_payroll_run()` |
| Reports | `monthly_finance` |

## Test it

`sh supabase/tests/run.sh` runs the migration and its checks on a throwaway database of a local Postgres 15+ server. Do not run `local_stub.sql` on Supabase.
