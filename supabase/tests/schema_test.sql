-- Checks the rules that matter: who sees what, and what cannot be changed.
\set ON_ERROR_STOP on
\set QUIET on
create schema t;
grant usage on schema t to authenticated, anon;
create function t.login(p_email text) returns void language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claims', coalesce((select jsonb_build_object('sub', id)::text from auth.users where email = p_email), '{}'), false);
end $$;
create function t.eq(p_name text, p_got anyelement, p_want anyelement) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'FAILED %: got %, wanted %', p_name, p_got, p_want; end if;
  raise notice 'ok  %', p_name;
end $$;
create function t.fails(p_name text, p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm ilike '%' || p_like || '%' then raise notice 'ok  %', p_name; return; end if;
    raise exception 'FAILED %: wrong error: %', p_name, sqlerrm;
  end;
  raise exception 'FAILED %: it was allowed', p_name;
end $$;

-- Accounts
insert into auth.users (email, raw_user_meta_data) values ('boss@x.com', '{"name":"Boss"}');
select t.eq('first user is superadmin', (select role::text from profiles where email = 'boss@x.com'), 'superadmin');
select t.fails('registration closed', $$insert into auth.users (email) values ('stranger@x.com')$$, 'registration is closed');
select t.login('boss@x.com'); set role authenticated;
insert into user_invites (email, name, role) values ('Admin@x.com', 'Admin', 'admin'), ('hr@x.com', 'HR', 'hr'), ('pm@x.com', 'PM', 'project_manager'), ('pm2@x.com', 'PM2', 'project_manager');
select t.fails('no superadmin invites', $$insert into user_invites (email, name, role) values ('z@x.com', 'Z', 'superadmin')$$, 'check constraint');
reset role; select t.login('nobody');
insert into auth.users (email, raw_user_meta_data) values ('admin@x.com', '{"role":"superadmin"}'), ('hr@x.com', '{}'), ('pm@x.com', '{}'), ('pm2@x.com', '{}');
select t.eq('role comes from the invite, not the client', (select role::text from profiles where email = 'admin@x.com'), 'admin');

-- HR
select t.login('hr@x.com'); set role authenticated;
insert into employees (employee_name, basic_salary, cnic) values ('Ali', 1000, '123'), ('Sara', 2000, '456');
select t.eq('hr sees employees', (select count(*) from employees), 2::bigint);
select t.fails('hr cannot promote self', $$update profiles set role = 'admin' where id = auth.uid()$$, 'Only a Super Admin');
update profiles set name = 'HR Lead' where id = auth.uid();
select t.eq('hr can rename self', (select name from profiles where id = auth.uid()), 'HR Lead');
select t.fails('hr cannot create projects', $$insert into projects (name, platform, type, fixed_amount) values ('x', 'direct', 'fixed', 1)$$, 'row-level security');

-- Admin
select t.login('admin@x.com');
insert into projects (name, platform, type, fixed_amount, service_fee_percent) values ('P1', 'upwork', 'fixed', 1000, 10), ('P2', 'direct', 'fixed', 5, 0);
insert into project_managers (project_id, profile_id) select p.id, u.id from projects p, profiles u where p.name = 'P1' and u.email = 'pm@x.com';
select t.fails('only PMs manage projects', $$insert into project_managers (project_id, profile_id) select p.id, u.id from projects p, profiles u where p.name = 'P1' and u.email = 'hr@x.com'$$, 'Only Project Manager');
insert into payments (project_id, amount) select id, 100 from projects where name = 'P1';
insert into payments (project_id, amount, currency) select id, 28000, 'PKR' from projects where name = 'P1';
insert into payments (project_id, amount, status) select id, 500, 'pending' from projects where name = 'P1';
select t.eq('net excludes pending, converts PKR', (select net_earned from project_overview where name = 'P1'), 180.00);
select t.eq('pending shown apart', (select pending_amount from project_overview where name = 'P1'), 500.00);
select t.eq('running total', (select max(cumulative_total) from payment_ledger), 700.00);
insert into expenses (title, amount) values ('Rent', 2800);
select t.eq('monthly profit', (select profit_usd from monthly_finance), 170.00);
select t.fails('admin cannot change rate', $q$do $x$ begin update currency_settings set usd_to_pkr_rate = 1; if not found then raise exception 'no rows'; end if; end $x$ $q$, 'no rows');

-- Project manager
select t.login('pm@x.com');
select t.eq('pm sees no employee records', (select count(*) from employees), 0::bigint);
select t.eq('pm sees directory', (select count(*) from employee_directory), 2::bigint);
select t.eq('pm sees no priced projects', (select count(*) from projects), 0::bigint);
select t.eq('pm sees no payments', (select count(*) from payment_ledger), 0::bigint);
select t.eq('pm sees no finance', (select count(*) from monthly_finance), 0::bigint);
select t.eq('pm sees own project only', (select string_agg(name, ',') from pm_projects), 'P1');
insert into project_assignments (project_id, employee_id) select p.id, e.id from pm_projects p, employee_directory e;
insert into time_logs (project_id, employee_id, hours, task_title) select p.id, e.id, 5, 'Build' from pm_projects p, employee_directory e where e.employee_name = 'Ali';
select t.eq('hours roll up', (select operational_hours from pm_projects), 5.00);
select t.eq('resources roll up', (select active_resource_count from pm_projects), 2::bigint);
select t.fails('pm cannot self approve', $$update time_logs set status = 'approved'$$, 'approve or reject');
select t.login('pm2@x.com');
select t.eq('other pm sees nothing', (select count(*) from pm_projects) + (select count(*) from time_logs), 0::bigint);
select t.login('admin@x.com'); update time_logs set status = 'approved';
select t.login('pm@x.com');
select t.fails('pm cannot edit approved log', $$update time_logs set hours = 20$$, 'approved');
select t.fails('pm cannot delete approved log', $$delete from time_logs$$, 'approved');

-- Payroll
select t.login('hr@x.com');
insert into payrolls (employee_id, employee_name, month, base_salary, bonus, tax) select id, employee_name, '2026-12', basic_salary, 100, 50 from employees;
select t.eq('net salary', (select sum(net_salary) from payrolls), 3100.00);
select t.fails('no duplicate payroll', $$insert into payrolls (employee_id, employee_name, month, base_salary) select id, 'Ali', '2026-12', 1 from employees where employee_name = 'Ali'$$, 'duplicate key');
select t.eq('submit', (select net_total from submit_payroll_month('2026-12', 'please')), 3100.00);
update payrolls set bonus = 200 where employee_name = 'Ali';
select t.eq('open sheet follows edits', (select net_total from payroll_runs), 3200.00);
select t.fails('hr cannot approve', $$select review_payroll_run((select id from payroll_runs), 'approved')$$, 'Only Super Admin');
select t.fails('hr cannot write runs', $$update payroll_runs set status = 'approved'$$, 'permission denied');
select t.fails('no second sheet', $$select submit_payroll_month('2026-12')$$, 'already exists');
select t.login('admin@x.com');
select t.fails('no pay before approval', $$select review_payroll_run((select id from payroll_runs), 'paid')$$, 'Approve the salary sheet');
select review_payroll_run((select id from payroll_runs), 'amendment_requested', 'fix') \g /dev/null
select t.login('hr@x.com');
select t.eq('resubmit', (select status::text from submit_payroll_month('2026-12')), 'submitted');
select t.login('admin@x.com');
select review_payroll_run((select id from payroll_runs), 'approved') \g /dev/null
select t.login('hr@x.com');
select t.fails('approved amounts locked', $$update payrolls set base_salary = 99999$$, 'approved salary sheet');
select t.fails('approved rows not deletable', $$delete from payrolls$$, 'approved salary sheet');
update payrolls set note = 'sent by bank';
delete from employees where employee_name = 'Sara';
select t.eq('deleting an employee keeps salary history', (select count(*) from payrolls where employee_name = 'Sara' and employee_id is null), 1::bigint);
select t.login('admin@x.com');
select review_payroll_run((select id from payroll_runs), 'paid') \g /dev/null
select t.eq('rows marked paid', (select count(*) from payrolls where status = 'paid' and paid_date is not null), 2::bigint);
select t.fails('paid is final', $$select review_payroll_run((select id from payroll_runs), 'rejected')$$, 'already paid');

-- Permissions, disabled accounts, anonymous
select t.login('boss@x.com');
update profiles set permissions = permissions || '{"payments":false}' where email = 'admin@x.com';
update profiles set status = 'disabled' where email = 'hr@x.com';
update currency_settings set usd_to_pkr_rate = 300;
select t.fails('superadmin cannot be demoted here', $$update profiles set role = 'hr' where email = 'boss@x.com'$$, 'cannot be granted or changed');
select t.login('admin@x.com');
select t.eq('permission switch works', (select count(*) from payments), 0::bigint);
select t.login('hr@x.com');
select t.eq('disabled account sees nothing', (select count(*) from employees) + (select count(*) from payrolls), 0::bigint);
reset role; select t.login('nobody'); set role anon;
select t.fails('anonymous denied', $$select * from public.projects$$, 'permission denied');
select t.fails('anonymous rpc denied', $$select public.submit_payroll_month('2026-12')$$, 'permission denied');
reset role;

-- Second company cannot see or reference the first
insert into companies (name) values ('Other');
insert into user_invites (company_id, email, name, role) select id, 'other@y.com', 'Other', 'admin' from companies where name = 'Other';
insert into auth.users (email) values ('other@y.com');
select t.login('other@y.com'); set role authenticated;
select t.eq('companies are isolated', (select count(*) from projects) + (select count(*) from expenses) + (select count(*) from payrolls) + (select count(*) from employee_directory), 0::bigint);
reset role; select set_config('t.p', (select id::text from projects where name = 'P1'), false) \g /dev/null
set role authenticated;
select t.fails('no cross-company payment', $$insert into payments (project_id, amount, currency, exchange_rate_snapshot, fee_amount, tax_amount) values (current_setting('t.p')::uuid, 1, 'USD', 280, 0, 0)$$, 'foreign key');
reset role; select t.login('nobody');
delete from auth.users where email = 'admin@x.com';
select t.eq('deleting a user keeps projects', (select count(*) from projects), 2::bigint);
delete from companies where name <> 'Other';
select t.eq('company delete cascades', (select count(*) from payrolls), 0::bigint);
\echo ALL PASSED
