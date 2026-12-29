-- Instech ERP schema for Supabase
--
-- Run once on a NEW Supabase project: paste into the SQL Editor, or `supabase db push`.
-- It is one transaction, so if anything fails nothing is left half created.
--
-- Mirrors the Mongoose models of InstechERP-be, with these differences:
--   * Passwords live in Supabase Auth (auth.users). `profiles` holds role and permissions.
--   * A `companies` table replaces "companyOwner"; every row belongs to a company.
--   * Totals (earned, hours, resources) are computed in views, so they cannot go stale.
--   * Row Level Security enforces the same role rules as the Express middleware.

begin;

create schema if not exists private;

-- ───────────────────────── Types ─────────────────────────

create type public.user_role         as enum ('superadmin', 'admin', 'hr', 'project_manager');
create type public.account_status    as enum ('active', 'disabled');
create type public.money_currency    as enum ('USD', 'PKR');
create type public.employee_status   as enum ('active', 'inactive', 'terminated');
create type public.project_platform  as enum ('upwork', 'fiverr', 'direct', 'other');
create type public.project_type      as enum ('hourly', 'fixed');
create type public.project_status    as enum ('active', 'completed', 'paused', 'cancelled');
create type public.project_priority  as enum ('low', 'medium', 'high', 'urgent');
create type public.delivery_stage    as enum ('discovery', 'planning', 'development', 'qa', 'review', 'delivered', 'support');
create type public.health_status     as enum ('on_track', 'at_risk', 'blocked', 'needs_attention');
create type public.assignment_status as enum ('active', 'paused', 'completed');
create type public.time_log_status   as enum ('draft', 'pending', 'submitted', 'approved', 'rejected');
create type public.payment_status    as enum ('received', 'pending');
create type public.expense_status    as enum ('paid', 'pending');
create type public.expense_category  as enum ('software', 'office', 'salary', 'marketing', 'internet', 'equipment', 'tax', 'travel', 'utilities', 'rent', 'maintenance', 'other');
create type public.payroll_status    as enum ('draft', 'pending', 'paid', 'hold');
create type public.payroll_run_status as enum ('draft', 'submitted', 'under_review', 'amendment_requested', 'approved', 'rejected', 'paid');

-- ───────────────────────── Accounts ─────────────────────────

create table public.companies (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  company_id  uuid not null references public.companies (id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 60),
  email       text not null,
  role        public.user_role not null default 'admin',
  permissions jsonb not null default '{}'::jsonb check (jsonb_typeof(permissions) = 'object'),
  status      public.account_status not null default 'active',
  currency    text not null default 'USD' check (currency in ('USD', 'EUR', 'GBP', 'PKR', 'INR', 'CAD', 'AUD')),
  avatar      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (company_id, id)
);
create unique index profiles_email_key on public.profiles (lower(email));

-- Default permissions per role, same as the User model.
create function private.default_permissions(p_role public.user_role)
returns jsonb language sql immutable set search_path = '' as $$
  select case p_role
    when 'superadmin'      then '{"projects":true,"payments":true,"expenses":true,"payrolls":true,"employees":true,"users":true,"reports":true,"resources":true,"timeLogs":true}'
    when 'admin'           then '{"projects":true,"payments":true,"expenses":true,"payrolls":true,"employees":true,"users":false,"reports":true,"resources":true,"timeLogs":true}'
    when 'hr'              then '{"projects":false,"payments":false,"expenses":true,"payrolls":true,"employees":true,"users":false,"reports":false,"resources":false,"timeLogs":false}'
    when 'project_manager' then '{"projects":true,"payments":false,"expenses":false,"payrolls":false,"employees":true,"users":false,"reports":true,"resources":true,"timeLogs":true}'
  end::jsonb
$$;

-- ───────────────────────── Who is asking ─────────────────────────
-- SECURITY DEFINER so policies can use them without recursing into the policies on profiles.
-- Disabled accounts get null / false, which closes every policy below.

create function private.my_company()
returns uuid language sql stable security definer set search_path = '' as $$
  select company_id from public.profiles where id = auth.uid() and status = 'active'
$$;

create function private.has_role(variadic p_roles public.user_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'active' and role = any (p_roles)
  )
$$;

create function private.can(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'active'
      and (role = 'superadmin' or permissions ->> p_permission = 'true')
  )
$$;

-- ───────────────────────── Invitations ─────────────────────────
-- Public registration is closed after the first account, as in the app. A super admin
-- adds the email and role here; the person then signs up, or is created from the
-- dashboard, with that email. Keep "Confirm email" ON in Supabase Auth, otherwise
-- someone else could claim an invited address.

create table public.user_invites (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default private.my_company() references public.companies (id) on delete cascade,
  email       text not null check (email ~ '^\S+@\S+\.\S+$'),
  name        text not null check (length(trim(name)) between 1 and 60),
  role        public.user_role not null check (role <> 'superadmin'),
  permissions jsonb check (jsonb_typeof(permissions) = 'object'),
  created_by  uuid default auth.uid() references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  created_at  timestamptz not null default now()
);
create unique index user_invites_open_email_key on public.user_invites (lower(email)) where accepted_at is null;
create index user_invites_company_idx on public.user_invites (company_id);

-- ───────────────────────── Settings ─────────────────────────

create table public.currency_settings (
  company_id       uuid primary key default private.my_company() references public.companies (id) on delete cascade,
  base_currency    public.money_currency not null default 'PKR',
  foreign_currency public.money_currency not null default 'USD',
  usd_to_pkr_rate  numeric(12, 4) not null default 280 check (usd_to_pkr_rate >= 1),
  updated_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ───────────────────────── HR ─────────────────────────

create table public.employees (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null default private.my_company() references public.companies (id) on delete cascade,
  employee_name       text not null check (length(trim(employee_name)) between 1 and 90),
  contact_number      text not null default '',
  email               text not null default '',
  cnic                text not null default '',
  designation         text not null default '',
  department          text not null default '',
  supervisor          text not null default '',
  work_location       text not null default '',
  date_of_joining     date,
  bank_name           text not null default '',
  bank_account_number text not null default '',
  bank_account_title  text not null default '',
  basic_salary        numeric(14, 2) not null default 0 check (basic_salary >= 0),
  status              public.employee_status not null default 'active',
  notes               text not null default '',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (company_id, id)
);
create index employees_name_idx on public.employees (company_id, employee_name);

-- ───────────────────────── Projects ─────────────────────────

create table public.projects (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null default private.my_company() references public.companies (id) on delete cascade,
  created_by          uuid default auth.uid() references public.profiles (id) on delete set null,
  name                text not null check (length(trim(name)) between 1 and 100),
  description         text check (length(description) <= 1000),
  platform            public.project_platform not null,
  currency            public.money_currency not null default 'USD',
  type                public.project_type not null,
  hourly_rate         numeric(14, 2) check (hourly_rate >= 0),
  fixed_amount        numeric(14, 2) check (fixed_amount >= 0),
  status              public.project_status not null default 'active',
  client_name         text,
  client_email        text,
  priority            public.project_priority not null default 'medium',
  service_fee_percent numeric(5, 2) not null default 0 check (service_fee_percent between 0 and 100),
  tax_percent         numeric(5, 2) not null default 0 check (tax_percent between 0 and 100),
  deadline            date,
  tags                text[] not null default '{}',
  start_date          date not null default current_date,
  end_date            date,
  delivery_stage      public.delivery_stage not null default 'development',
  health_status       public.health_status not null default 'on_track',
  completion_percent  numeric(5, 2) not null default 0 check (completion_percent between 0 and 100),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (company_id, id),
  constraint projects_price_matches_type check (
    (type = 'hourly' and hourly_rate is not null) or (type = 'fixed' and fixed_amount is not null)
  )
);
create index projects_company_idx on public.projects (company_id, created_at desc);

create table public.project_managers (
  company_id uuid not null default private.my_company(),
  project_id uuid not null,
  profile_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (project_id, profile_id),
  foreign key (company_id, project_id) references public.projects (company_id, id) on delete cascade,
  foreign key (company_id, profile_id) references public.profiles (company_id, id) on delete cascade
);
create index project_managers_profile_idx on public.project_managers (profile_id);

create table public.project_assignments (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null default private.my_company(),
  project_id         uuid not null,
  employee_id        uuid not null,
  role_title         text not null default 'Developer',
  allocation_percent numeric(5, 2) not null default 100 check (allocation_percent between 0 and 100),
  status             public.assignment_status not null default 'active',
  start_date         date not null default current_date,
  end_date           date,
  notes              text not null default '',
  created_by         uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  foreign key (company_id, project_id)  references public.projects (company_id, id)  on delete cascade,
  foreign key (company_id, employee_id) references public.employees (company_id, id) on delete cascade
);
create index project_assignments_project_idx  on public.project_assignments (company_id, project_id);
create index project_assignments_employee_idx on public.project_assignments (company_id, employee_id);

create table public.time_logs (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default private.my_company(),
  project_id       uuid not null,
  employee_id      uuid,
  date             date not null default current_date,
  hours            numeric(5, 2) not null check (hours between 0 and 24),
  task_title       text not null check (length(trim(task_title)) between 1 and 160),
  task_details     text not null default '' check (length(task_details) <= 2000),
  blockers         text not null default '' check (length(blockers) <= 1000),
  deliverable_link text not null default '',
  sprint           text not null default '',
  status           public.time_log_status not null default 'pending',
  logged_by        uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (company_id, project_id)  references public.projects (company_id, id)  on delete cascade,
  foreign key (company_id, employee_id) references public.employees (company_id, id) on delete set null (employee_id)
);
create index time_logs_project_idx  on public.time_logs (company_id, project_id, date desc);
create index time_logs_employee_idx on public.time_logs (company_id, employee_id);

-- ───────────────────────── Money ─────────────────────────

create table public.payments (
  id                     uuid primary key default gen_random_uuid(),
  company_id             uuid not null default private.my_company(),
  project_id             uuid not null,
  created_by             uuid default auth.uid() references public.profiles (id) on delete set null,
  date                   date not null default current_date,
  hours                  numeric(8, 2) check (hours >= 0),
  -- Left out on insert, these are filled from the project and currency settings.
  currency               public.money_currency not null,
  rate_snapshot          numeric(14, 2),
  exchange_rate_snapshot numeric(12, 4) not null check (exchange_rate_snapshot >= 1),
  amount                 numeric(14, 2) not null check (amount >= 0),
  fee_amount             numeric(14, 2) not null check (fee_amount >= 0),
  tax_amount             numeric(14, 2) not null check (tax_amount >= 0),
  net_amount             numeric(14, 2) not null generated always as (greatest(amount - fee_amount - tax_amount, 0)) stored,
  status                 public.payment_status not null default 'received',
  payment_method         text,
  note                   text check (length(note) <= 300),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  foreign key (company_id, project_id) references public.projects (company_id, id) on delete cascade
);
create index payments_project_idx on public.payments (company_id, project_id, date);
create index payments_date_idx    on public.payments (company_id, date desc);

create table public.expenses (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null default private.my_company() references public.companies (id) on delete cascade,
  created_by     uuid default auth.uid() references public.profiles (id) on delete set null,
  title          text not null check (length(trim(title)) between 1 and 120),
  category       public.expense_category not null default 'other',
  amount         numeric(14, 2) not null check (amount >= 0),
  currency       public.money_currency not null default 'PKR',
  date           date not null default current_date,
  paid_by        text not null default '',
  payment_method text not null default '',
  vendor         text not null default '',
  status         public.expense_status not null default 'paid',
  note           text check (length(note) <= 300),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index expenses_date_idx on public.expenses (company_id, date desc);

create table public.payrolls (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null default private.my_company() references public.companies (id) on delete cascade,
  created_by     uuid default auth.uid() references public.profiles (id) on delete set null,
  employee_id    uuid,
  employee_name  text not null check (length(trim(employee_name)) between 1 and 90),
  role           text not null default '',
  department     text not null default '',
  month          text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  working_days   numeric(5, 2) not null default 0 check (working_days >= 0),
  present_days   numeric(5, 2) not null default 0 check (present_days >= 0),
  paid_leaves    numeric(5, 2) not null default 0 check (paid_leaves >= 0),
  unpaid_leaves  numeric(5, 2) not null default 0 check (unpaid_leaves >= 0),
  absent_days    numeric(5, 2) not null default 0 check (absent_days >= 0),
  late_days      numeric(5, 2) not null default 0 check (late_days >= 0),
  base_salary    numeric(14, 2) not null check (base_salary >= 0),
  allowance      numeric(14, 2) not null default 0 check (allowance >= 0),
  bonus          numeric(14, 2) not null default 0 check (bonus >= 0),
  overtime       numeric(14, 2) not null default 0 check (overtime >= 0),
  deductions     numeric(14, 2) not null default 0 check (deductions >= 0),
  advance        numeric(14, 2) not null default 0 check (advance >= 0),
  loan_deduction numeric(14, 2) not null default 0 check (loan_deduction >= 0),
  tax            numeric(14, 2) not null default 0 check (tax >= 0),
  gross_salary   numeric(14, 2) not null generated always as (base_salary + allowance + bonus + overtime) stored,
  net_salary     numeric(14, 2) not null generated always as (greatest(base_salary + allowance + bonus + overtime - deductions - advance - loan_deduction - tax, 0)) stored,
  currency       public.money_currency not null default 'PKR',
  status         public.payroll_status not null default 'pending',
  paid_date      date,
  payment_method text not null default 'Bank Transfer',
  note           text check (length(note) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (company_id, employee_id) references public.employees (company_id, id) on delete set null (employee_id)
);
create index payrolls_month_idx on public.payrolls (company_id, month desc);
-- One salary per employee per month, so nobody is paid twice.
create unique index payrolls_employee_month_key on public.payrolls (company_id, employee_id, month) where employee_id is not null;

create table public.payroll_runs (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  created_by       uuid references public.profiles (id) on delete set null,
  reviewed_by      uuid references public.profiles (id) on delete set null,
  month            text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  title            text not null default '',
  employee_count   integer not null default 0,
  gross_total      numeric(16, 2) not null default 0,
  net_total        numeric(16, 2) not null default 0,
  deductions_total numeric(16, 2) not null default 0,
  currency         public.money_currency not null default 'PKR' check (currency = 'PKR'),
  status           public.payroll_run_status not null default 'submitted',
  notes            text not null default '' check (length(notes) <= 1000),
  review_comment   text not null default '' check (length(review_comment) <= 1000),
  amendment_reason text not null default '' check (length(amendment_reason) <= 1000),
  submitted_at     timestamptz not null default now(),
  reviewed_at      timestamptz,
  approved_at      timestamptz,
  paid_at          timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- One live salary sheet per month; a rejected one can be replaced.
create unique index payroll_runs_month_key on public.payroll_runs (company_id, month) where status <> 'rejected';

create table public.payroll_run_items (
  run_id     uuid not null references public.payroll_runs (id) on delete cascade,
  payroll_id uuid not null references public.payrolls (id) on delete cascade,
  primary key (run_id, payroll_id)
);
create index payroll_run_items_payroll_idx on public.payroll_run_items (payroll_id);

create table public.payroll_run_history (
  id      bigint generated always as identity primary key,
  run_id  uuid not null references public.payroll_runs (id) on delete cascade,
  action  text not null,
  by      uuid references public.profiles (id) on delete set null,
  comment text not null default '',
  at      timestamptz not null default now()
);
create index payroll_run_history_run_idx on public.payroll_run_history (run_id, at);

-- ───────────────────────── Triggers ─────────────────────────

create function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies','profiles','currency_settings','employees','projects','project_assignments','time_logs','payments','expenses','payrolls','payroll_runs'] loop
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()', t);
  end loop;
end $$;

-- New sign-up: the first account becomes super admin of a new company; everyone else needs an invite.
create function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_invite  public.user_invites;
  v_name    text := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(new.email, '@', 1)), 60);
begin
  perform pg_advisory_xact_lock(hashtext('instech_erp_first_user'));

  if not exists (select 1 from public.profiles) then
    insert into public.companies (name)
    values (coalesce(nullif(trim(new.raw_user_meta_data ->> 'company_name'), ''), 'Instech Sol'))
    returning id into v_company;
    insert into public.profiles (id, company_id, name, email, role, permissions)
    values (new.id, v_company, v_name, lower(new.email), 'superadmin', private.default_permissions('superadmin'));
    insert into public.currency_settings (company_id, updated_by) values (v_company, new.id);
    return new;
  end if;

  select * into v_invite from public.user_invites
  where lower(email) = lower(new.email) and accepted_at is null
  for update;
  if not found then
    raise exception 'Public registration is closed. Ask the Super Admin to invite you.';
  end if;

  insert into public.profiles (id, company_id, name, email, role, permissions)
  values (new.id, v_invite.company_id, v_invite.name, lower(new.email), v_invite.role,
          coalesce(v_invite.permissions, private.default_permissions(v_invite.role)));
  update public.user_invites set accepted_at = now() where id = v_invite.id;
  return new;
end $$;

create trigger instech_erp_new_user after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.sync_user_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = lower(new.email) where id = new.id;
  return new;
end $$;

create trigger instech_erp_user_email after update of email on auth.users
  for each row when (new.email is distinct from old.email)
  execute function private.sync_user_email();

-- People may edit their own name, currency and avatar. Only a super admin changes access.
-- auth.uid() is null for the service role and the SQL editor, which are trusted.
create function private.guard_profile()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then
    if (new.id, new.company_id, new.email) is distinct from (old.id, old.company_id, old.email) then
      raise exception 'Account identity cannot be changed here.' using errcode = '42501';
    end if;
    if (new.role, new.permissions, new.status) is distinct from (old.role, old.permissions, old.status) then
      if not private.has_role('superadmin') then
        raise exception 'Only a Super Admin can change access.' using errcode = '42501';
      end if;
      if old.role = 'superadmin' or new.role = 'superadmin' then
        raise exception 'The Super Admin role cannot be granted or changed here.' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.role <> old.role and new.permissions = old.permissions then
    new.permissions := private.default_permissions(new.role);
  end if;
  return new;
end $$;

create trigger guard_profile before update on public.profiles
  for each row execute function private.guard_profile();

create function private.check_project_manager()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = new.profile_id and role = 'project_manager') then
    raise exception 'Only Project Manager accounts can manage a project.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger check_project_manager before insert or update on public.project_managers
  for each row execute function private.check_project_manager();

-- Project managers cannot approve time or change what an admin approved.
create function private.guard_time_log()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and not private.has_role('superadmin', 'admin') then
    if tg_op <> 'INSERT' and old.status = 'approved' then
      raise exception 'This time log is approved. Ask an admin to reopen it.' using errcode = '42501';
    end if;
    if tg_op <> 'DELETE' and new.status in ('approved', 'rejected')
       and (tg_op = 'INSERT' or new.status <> old.status) then
      raise exception 'Only Super Admin/Admin can approve or reject time logs.' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger guard_time_log before insert or update or delete on public.time_logs
  for each row execute function private.guard_time_log();

create function private.fill_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.projects;
begin
  select * into p from public.projects where id = new.project_id and company_id = new.company_id;
  if not found then return new; end if; -- the foreign key reports it
  new.currency      := coalesce(new.currency, p.currency);
  new.rate_snapshot := coalesce(new.rate_snapshot, p.hourly_rate);
  new.fee_amount    := coalesce(new.fee_amount, round(new.amount * p.service_fee_percent / 100, 2));
  new.tax_amount    := coalesce(new.tax_amount, round(new.amount * p.tax_percent / 100, 2));
  new.exchange_rate_snapshot := coalesce(new.exchange_rate_snapshot,
    (select usd_to_pkr_rate from public.currency_settings where company_id = new.company_id), 280);
  return new;
end $$;

create trigger fill_payment before insert on public.payments
  for each row execute function private.fill_payment();

-- ───────────────────────── Currency helpers ─────────────────────────

create function private.convert(p_amount numeric, p_from public.money_currency, p_to public.money_currency, p_rate numeric)
returns numeric language sql immutable set search_path = '' as $$
  select case when p_from = p_to then p_amount when p_to = 'PKR' then p_amount * p_rate else p_amount / p_rate end
$$;

create function private.usd_rate(p_company uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select usd_to_pkr_rate from public.currency_settings where company_id = p_company), 280)
$$;

-- ───────────────────────── Payroll approval ─────────────────────────

create function private.sync_payroll_run(p_run uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs; v_rate numeric;
begin
  select * into r from public.payroll_runs where id = p_run for update;
  v_rate := private.usd_rate(r.company_id);
  delete from public.payroll_run_items where run_id = p_run;
  insert into public.payroll_run_items (run_id, payroll_id)
    select p_run, id from public.payrolls where company_id = r.company_id and month = r.month;
  update public.payroll_runs set (employee_count, gross_total, net_total, deductions_total) = (
    select count(*),
           coalesce(sum(private.convert(gross_salary, currency, 'PKR', v_rate)), 0),
           coalesce(sum(private.convert(net_salary, currency, 'PKR', v_rate)), 0),
           coalesce(sum(private.convert(deductions + advance + loan_deduction + tax, currency, 'PKR', v_rate)), 0)
    from public.payrolls where company_id = r.company_id and month = r.month
  ) where id = p_run;
end $$;

-- Amounts on an approved or paid sheet are what was signed off, so they are locked.
create function private.guard_payroll()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_locked boolean;
begin
  if tg_op in ('INSERT', 'UPDATE') and new.status = 'paid' and new.paid_date is null then
    new.paid_date := current_date;
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;
  -- Deleting a whole company removes everything, locked or not.
  if tg_op = 'DELETE' and not exists (select 1 from public.companies where id = old.company_id) then
    return old;
  end if;
  select exists (
    select 1 from public.payroll_run_items i join public.payroll_runs r on r.id = i.run_id
    where i.payroll_id = old.id and r.status in ('approved', 'paid')
  ) into v_locked;
  if v_locked and (tg_op = 'DELETE' or
     (new.company_id, new.employee_name, new.month, new.currency, new.base_salary, new.allowance, new.bonus, new.overtime, new.deductions, new.advance, new.loan_deduction, new.tax)
     is distinct from
     (old.company_id, old.employee_name, old.month, old.currency, old.base_salary, old.allowance, old.bonus, old.overtime, old.deductions, old.advance, old.loan_deduction, old.tax)
     -- employee_id may only become null, which is what deleting the employee does
     or (new.employee_id is distinct from old.employee_id and new.employee_id is not null)) then
    raise exception 'This payroll is part of an approved salary sheet. Request an amendment before changing it.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger guard_payroll before insert or update or delete on public.payrolls
  for each row execute function private.guard_payroll();

create function private.payroll_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_run uuid;
begin
  for v_run in
    select r.id from public.payroll_runs r
    where r.status in ('draft', 'submitted', 'under_review', 'amendment_requested')
      and ((tg_op <> 'DELETE' and r.company_id = new.company_id and r.month = new.month)
        or (tg_op <> 'INSERT' and r.company_id = old.company_id and r.month = old.month))
  loop
    perform private.sync_payroll_run(v_run);
    insert into public.payroll_run_history (run_id, action, by, comment)
    values (v_run, 'salary_sheet_synced', auth.uid(), 'Payroll rows changed and totals were refreshed automatically.');
  end loop;
  return null;
end $$;

create trigger payroll_changed after insert or update or delete on public.payrolls
  for each row execute function private.payroll_changed();

-- Called by HR: supabase.rpc('submit_payroll_month', { p_month: '2026-12', p_notes: '...' })
-- Submits the month, or resubmits it after an amendment request.
create function public.submit_payroll_month(p_month text, p_notes text default '', p_title text default null)
returns public.payroll_runs language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs; v_company uuid := private.my_company(); v_action text := 'submitted';
begin
  if v_company is null or not private.can('payrolls') then
    raise exception 'Missing payrolls permission.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.payrolls where company_id = v_company and month = p_month) then
    raise exception 'No payroll records found for this month.' using errcode = 'P0002';
  end if;

  select * into r from public.payroll_runs
  where company_id = v_company and month = p_month and status <> 'rejected' for update;
  if found and r.status not in ('draft', 'amendment_requested') then
    raise exception 'A payroll request for this month already exists.' using errcode = '23505';
  elsif found then
    v_action := case r.status when 'draft' then 'submitted' else 'resubmitted_after_amendment' end;
    update public.payroll_runs
    set status = 'submitted', submitted_at = now(), review_comment = '', amendment_reason = ''
    where id = r.id;
  else
    insert into public.payroll_runs (company_id, created_by, month, title, notes)
    values (v_company, auth.uid(), p_month, coalesce(p_title, 'Salary sheet approval - ' || p_month), coalesce(p_notes, ''))
    returning * into r;
  end if;

  perform private.sync_payroll_run(r.id);
  insert into public.payroll_run_history (run_id, action, by, comment) values (r.id, v_action, auth.uid(), coalesce(p_notes, ''));
  select * into r from public.payroll_runs where id = r.id;
  return r;
end $$;

-- Called by an admin: supabase.rpc('review_payroll_run', { p_run_id, p_status: 'approved', p_comment })
create function public.review_payroll_run(p_run_id uuid, p_status public.payroll_run_status, p_comment text default '')
returns public.payroll_runs language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs;
begin
  if not (private.has_role('superadmin', 'admin') and private.can('payrolls')) then
    raise exception 'Only Super Admin/Admin can review salary sheets.' using errcode = '42501';
  end if;
  if p_status not in ('under_review', 'amendment_requested', 'approved', 'rejected', 'paid') then
    raise exception 'Invalid review status.' using errcode = '22023';
  end if;
  select * into r from public.payroll_runs where id = p_run_id and company_id = private.my_company() for update;
  if not found then
    raise exception 'Payroll request not found.' using errcode = 'P0002';
  end if;
  if r.status in ('paid', 'rejected') then
    raise exception 'This salary sheet is already % and can no longer be changed.', r.status using errcode = '55000';
  end if;
  if p_status = 'paid' and r.status <> 'approved' then
    raise exception 'Approve the salary sheet before marking it as paid.' using errcode = '55000';
  end if;

  update public.payroll_runs set
    status = p_status,
    reviewed_by = auth.uid(),
    reviewed_at = now(),
    review_comment = coalesce(p_comment, ''),
    amendment_reason = case when p_status = 'amendment_requested' then coalesce(nullif(p_comment, ''), 'Amendment requested.') else amendment_reason end,
    approved_at = case when p_status = 'approved' then now() when p_status = 'paid' then approved_at end,
    paid_at = case when p_status = 'paid' then now() end
  where id = r.id returning * into r;

  if p_status = 'paid' then
    update public.payrolls set status = 'paid', paid_date = coalesce(paid_date, current_date)
    where id in (select payroll_id from public.payroll_run_items where run_id = r.id);
  end if;
  insert into public.payroll_run_history (run_id, action, by, comment) values (r.id, p_status::text, auth.uid(), coalesce(p_comment, ''));
  return r;
end $$;

-- ───────────────────────── Row Level Security ─────────────────────────

create function private.can_access_project(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project and p.company_id = private.my_company()
      and (private.has_role('superadmin', 'admin')
        or (private.has_role('project_manager')
            and exists (select 1 from public.project_managers m where m.project_id = p.id and m.profile_id = auth.uid())))
  )
$$;

do $$
declare t text;
begin
  foreach t in array array['companies','profiles','user_invites','currency_settings','employees','projects','project_managers','project_assignments','time_logs','payments','expenses','payrolls','payroll_runs','payroll_run_items','payroll_run_history'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- `(select fn())` lets Postgres evaluate the check once per query instead of once per row.
create policy "members read company"      on public.companies for select to authenticated using (id = (select private.my_company()));
create policy "superadmin renames company" on public.companies for update to authenticated
  using (id = (select private.my_company()) and (select private.has_role('superadmin'))) with check (id = (select private.my_company()));

create policy "read own profile"  on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "read team"         on public.profiles for select to authenticated using (company_id = (select private.my_company()));
create policy "update own profile or manage users" on public.profiles for update to authenticated
  using (company_id = (select private.my_company()) and (id = (select auth.uid()) or (select private.has_role('superadmin'))))
  with check (company_id = (select private.my_company()));

create policy "superadmin manages invites" on public.user_invites for all to authenticated
  using (company_id = (select private.my_company()) and (select private.has_role('superadmin')))
  with check (company_id = (select private.my_company()) and (select private.has_role('superadmin')));

create policy "members read rate"       on public.currency_settings for select to authenticated using (company_id = (select private.my_company()));
create policy "superadmin updates rate" on public.currency_settings for update to authenticated
  using (company_id = (select private.my_company()) and (select private.has_role('superadmin'))) with check (company_id = (select private.my_company()));

-- Salary, bank and CNIC details: not for project managers, who use the employee_directory view.
create policy "hr and admins manage employees" on public.employees for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('employees')) and (select private.has_role('superadmin', 'admin', 'hr')))
  with check (company_id = (select private.my_company()) and (select private.can('employees')) and (select private.has_role('superadmin', 'admin', 'hr')));

-- Prices and client terms: not for project managers, who use the pm_projects view.
create policy "admins manage projects" on public.projects for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('projects')) and (select private.has_role('superadmin', 'admin')))
  with check (company_id = (select private.my_company()) and (select private.can('projects')) and (select private.has_role('superadmin', 'admin')));

create policy "admins manage project managers" on public.project_managers for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('projects')) and (select private.has_role('superadmin', 'admin')))
  with check (company_id = (select private.my_company()) and (select private.can('projects')) and (select private.has_role('superadmin', 'admin')));
create policy "pm reads own links" on public.project_managers for select to authenticated using (profile_id = (select auth.uid()));

create policy "project team manages assignments" on public.project_assignments for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('resources')) and private.can_access_project(project_id))
  with check (company_id = (select private.my_company()) and (select private.can('resources')) and private.can_access_project(project_id));

create policy "project team manages time logs" on public.time_logs for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('timeLogs')) and private.can_access_project(project_id))
  with check (company_id = (select private.my_company()) and (select private.can('timeLogs')) and private.can_access_project(project_id));

create policy "admins manage payments" on public.payments for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('payments')) and (select private.has_role('superadmin', 'admin')))
  with check (company_id = (select private.my_company()) and (select private.can('payments')) and (select private.has_role('superadmin', 'admin')));

create policy "expenses permission" on public.expenses for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('expenses')))
  with check (company_id = (select private.my_company()) and (select private.can('expenses')));

create policy "payrolls permission" on public.payrolls for all to authenticated
  using (company_id = (select private.my_company()) and (select private.can('payrolls')))
  with check (company_id = (select private.my_company()) and (select private.can('payrolls')));

-- Salary sheets change only through submit_payroll_month() and review_payroll_run().
create policy "payrolls permission reads runs" on public.payroll_runs for select to authenticated
  using (company_id = (select private.my_company()) and (select private.can('payrolls')));
create policy "admins delete unpaid runs" on public.payroll_runs for delete to authenticated
  using (company_id = (select private.my_company()) and status <> 'paid' and (select private.can('payrolls')) and (select private.has_role('superadmin', 'admin')));
create policy "read run items" on public.payroll_run_items for select to authenticated
  using (exists (select 1 from public.payroll_runs r where r.id = run_id));
create policy "read run history" on public.payroll_run_history for select to authenticated
  using (exists (select 1 from public.payroll_runs r where r.id = run_id));

-- ───────────────────────── Views ─────────────────────────

-- For project managers. These two run with the owner's rights on purpose, because they
-- expose a safe subset of columns; the WHERE clause does the access check.
create view public.employee_directory with (security_barrier = true) as
  select id, employee_name, designation, department, supervisor, work_location, status
  from public.employees
  where company_id = private.my_company() and private.can('employees');

create view public.pm_projects with (security_barrier = true) as
  select p.id, p.name, p.description, p.platform, p.type, p.status, p.client_name, p.priority, p.deadline, p.tags,
         p.start_date, p.end_date, p.delivery_stage, p.health_status, p.completion_percent, p.created_at, p.updated_at,
         coalesce(l.hours, 0) as operational_hours, coalesce(l.entries, 0) as task_update_count, l.last_date as last_activity_on,
         (select count(distinct a.employee_id) from public.project_assignments a where a.project_id = p.id and a.status = 'active') as active_resource_count
  from public.projects p
  left join lateral (select sum(hours) as hours, count(*) as entries, max(date) as last_date from public.time_logs where project_id = p.id) l on true
  where p.company_id = private.my_company() and private.can_access_project(p.id);

-- The views below use the caller's rights, so the policies above apply.

-- Payments with a running total in the project's currency.
create view public.payment_ledger with (security_invoker = true) as
  select pay.*, p.name as project_name, p.platform, p.currency as project_currency,
         round(private.convert(pay.amount, pay.currency, 'USD', pay.exchange_rate_snapshot), 2)     as amount_usd,
         round(private.convert(pay.amount, pay.currency, 'PKR', pay.exchange_rate_snapshot), 2)     as amount_pkr,
         round(private.convert(pay.net_amount, pay.currency, 'USD', pay.exchange_rate_snapshot), 2) as net_amount_usd,
         round(private.convert(pay.net_amount, pay.currency, 'PKR', pay.exchange_rate_snapshot), 2) as net_amount_pkr,
         round(sum(private.convert(pay.amount, pay.currency, p.currency, pay.exchange_rate_snapshot))
           over (partition by pay.project_id order by pay.date, pay.created_at, pay.id), 2)          as cumulative_total
  from public.payments pay join public.projects p on p.id = pay.project_id;

-- Projects with totals. Pending payments are not counted as earned.
create view public.project_overview with (security_invoker = true) as
  select p.*,
         coalesce(m.gross, 0) as total_earned, coalesce(m.fees, 0) as total_fees, coalesce(m.net, 0) as net_earned,
         coalesce(m.pending, 0) as pending_amount, coalesce(m.hours, 0) as total_hours, coalesce(m.entries, 0) as payment_count,
         coalesce(l.hours, 0) as operational_hours, coalesce(l.entries, 0) as task_update_count, l.last_date as last_activity_on,
         (select count(distinct a.employee_id) from public.project_assignments a where a.project_id = p.id and a.status = 'active') as active_resource_count
  from public.projects p
  left join lateral (
    select round(sum(private.convert(amount, currency, p.currency, exchange_rate_snapshot)) filter (where status = 'received'), 2)     as gross,
           round(sum(private.convert(fee_amount, currency, p.currency, exchange_rate_snapshot)) filter (where status = 'received'), 2) as fees,
           round(sum(private.convert(net_amount, currency, p.currency, exchange_rate_snapshot)) filter (where status = 'received'), 2) as net,
           round(sum(private.convert(amount, currency, p.currency, exchange_rate_snapshot)) filter (where status = 'pending'), 2)      as pending,
           sum(hours) filter (where status = 'received') as hours,
           count(*) as entries
    from public.payments where project_id = p.id
  ) m on true
  left join lateral (select sum(hours) as hours, count(*) as entries, max(date) as last_date from public.time_logs where project_id = p.id) l on true;

-- Income, expenses, payroll and profit per month, in PKR and USD. Only money that has moved.
create view public.monthly_finance with (security_invoker = true) as
  with entries as (
    select company_id, to_char(date, 'YYYY-MM') as month, 'income' as kind,
           private.convert(net_amount, currency, 'PKR', exchange_rate_snapshot) as pkr,
           private.convert(net_amount, currency, 'USD', exchange_rate_snapshot) as usd
    from public.payments where status = 'received'
    union all
    select company_id, to_char(date, 'YYYY-MM'), 'expenses',
           private.convert(amount, currency, 'PKR', private.usd_rate(company_id)),
           private.convert(amount, currency, 'USD', private.usd_rate(company_id))
    from public.expenses where status = 'paid'
    union all
    select company_id, month, 'payroll',
           private.convert(net_salary, currency, 'PKR', private.usd_rate(company_id)),
           private.convert(net_salary, currency, 'USD', private.usd_rate(company_id))
    from public.payrolls where status = 'paid'
  )
  select company_id, month,
         round(coalesce(sum(pkr) filter (where kind = 'income'), 0), 2)   as income_pkr,
         round(coalesce(sum(pkr) filter (where kind = 'expenses'), 0), 2) as expenses_pkr,
         round(coalesce(sum(pkr) filter (where kind = 'payroll'), 0), 2)  as payroll_pkr,
         round(coalesce(sum(case when kind = 'income' then pkr else -pkr end), 0), 2) as profit_pkr,
         round(coalesce(sum(usd) filter (where kind = 'income'), 0), 2)   as income_usd,
         round(coalesce(sum(usd) filter (where kind = 'expenses'), 0), 2) as expenses_usd,
         round(coalesce(sum(usd) filter (where kind = 'payroll'), 0), 2)  as payroll_usd,
         round(coalesce(sum(case when kind = 'income' then usd else -usd end), 0), 2) as profit_usd
  from entries
  where (select private.can('reports')) and (select private.has_role('superadmin', 'admin'))
  group by company_id, month;

-- ───────────────────────── Grants ─────────────────────────
-- Nothing is readable without signing in. For signed-in users the policies above decide.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon;
revoke all on all functions in schema private from public, anon;

grant usage on schema public to anon, authenticated, service_role;
grant usage on schema private to authenticated, service_role;
grant execute on function
  private.my_company(), private.has_role(public.user_role[]), private.can(text), private.can_access_project(uuid),
  private.convert(numeric, public.money_currency, public.money_currency, numeric), private.usd_rate(uuid),
  private.default_permissions(public.user_role)
  to authenticated, service_role;
grant execute on function
  public.submit_payroll_month(text, text, text), public.review_payroll_run(uuid, public.payroll_run_status, text)
  to authenticated;

grant select, insert, update, delete on
  public.user_invites, public.employees, public.projects, public.project_managers, public.project_assignments,
  public.time_logs, public.payments, public.expenses, public.payrolls to authenticated;
grant select, update on public.companies, public.profiles, public.currency_settings to authenticated;
grant select, delete on public.payroll_runs to authenticated;
grant select on public.payroll_run_items, public.payroll_run_history,
  public.employee_directory, public.pm_projects, public.payment_ledger, public.project_overview, public.monthly_finance to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;
