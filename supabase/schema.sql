-- LIFEMANAGER: tablas para sincronizar los datos locales por cuenta.
-- Este archivo solo define el esquema. No crea ni modifica el trigger
-- require_signup_invitation ni la tabla private.signup_invites.

create table public.tasks (
  user_id uuid not null default auth.uid()
    references auth.users (id) on delete cascade,
  id text not null check (length(id) > 0),
  title text not null check (length(trim(title)) between 1 and 100),
  priority text not null check (priority in ('low', 'medium', 'high')),
  "dueDate" date,
  completed boolean not null,
  "createdAt" date,
  "updatedAt" date,
  primary key (user_id, id)
);

create index tasks_user_due_date_idx
  on public.tasks (user_id, "dueDate");


-- La aplicación guarda ingresos y gastos en la misma colección `transactions`.
-- El campo `type` conserva esa distinción para evitar duplicar el modelo.
create table public.transactions (
  user_id uuid not null default auth.uid()
    references auth.users (id) on delete cascade,
  id text not null check (length(id) > 0),
  title text not null check (length(trim(title)) between 1 and 80),
  amount numeric(11, 2) not null
    check (amount > 0 and amount <= 999999999),
  date date not null,
  type text not null check (type in ('income', 'expense')),
  category text not null,
  "createdAt" timestamptz,
  primary key (user_id, id),
  check (
    (type = 'income' and category in (
      'Salario', 'Freelance', 'Inversiones', 'Ventas', 'Otros ingresos'
    ))
    or
    (type = 'expense' and category in (
      'Vivienda', 'Alimentación', 'Transporte', 'Servicios', 'Salud',
      'Ocio', 'Educación', 'Otros gastos'
    ))
  )
);

create index transactions_user_date_idx
  on public.transactions (user_id, date desc);

create index transactions_user_type_date_idx
  on public.transactions (user_id, type, date desc);


-- `lifemanager-theme` se guarda aparte del objeto de tareas y movimientos.
-- Si no existe una preferencia local, la aplicación usa el tema claro.
create table public.user_settings (
  user_id uuid primary key default auth.uid()
    references auth.users (id) on delete cascade,
  theme text not null default 'light'
    check (theme in ('light', 'dark'))
);


alter table public.tasks enable row level security;
alter table public.transactions enable row level security;
alter table public.user_settings enable row level security;

grant usage on schema public to authenticated;

revoke all on table public.tasks
  from public, anon, authenticated;
revoke all on table public.transactions
  from public, anon, authenticated;
revoke all on table public.user_settings
  from public, anon, authenticated;

grant select, insert, update, delete
  on table public.tasks, public.transactions, public.user_settings
  to authenticated;


create policy tasks_select_own
  on public.tasks for select to authenticated
  using ((select auth.uid()) = user_id);

create policy tasks_insert_own
  on public.tasks for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy tasks_update_own
  on public.tasks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy tasks_delete_own
  on public.tasks for delete to authenticated
  using ((select auth.uid()) = user_id);


create policy transactions_select_own
  on public.transactions for select to authenticated
  using ((select auth.uid()) = user_id);

create policy transactions_insert_own
  on public.transactions for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy transactions_update_own
  on public.transactions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy transactions_delete_own
  on public.transactions for delete to authenticated
  using ((select auth.uid()) = user_id);


create policy user_settings_select_own
  on public.user_settings for select to authenticated
  using ((select auth.uid()) = user_id);

create policy user_settings_insert_own
  on public.user_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy user_settings_update_own
  on public.user_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy user_settings_delete_own
  on public.user_settings for delete to authenticated
  using ((select auth.uid()) = user_id);
