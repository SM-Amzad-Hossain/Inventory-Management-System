-- ==========================================================================
-- Phase 5 - an admin can create a user and change their role
--
-- Up to now "New user" could only link a login that already existed in
-- Supabase → Authentication. This file turns it into a real create: an admin
-- (users:create / users:edit) types a name, an email, a role and a password,
-- and create_user() writes the row into auth.users itself, then the profile.
--
-- Login stays the normal Supabase e-mail + password sign-in (index.html →
-- signInWithPassword), so nothing in the frontend had to change.
--
-- Passwords are only ever stored as a bcrypt hash. pgcrypto is used when the
-- database has it (Supabase always does); without it the SQL fallback below
-- stores a hash the project's own auth_login() understands, and sign-in tells
-- you to use the Supabase dashboard instead of silently failing.
--
-- Run after 01 … 06. Safe to re-run.
-- ==========================================================================

-- ------------------------------------------------------------ pgcrypto
do $$
begin
  begin
    -- Supabase keeps extensions in "extensions"
    create extension if not exists pgcrypto with schema extensions;
  exception when others then
    begin
      -- a plain PostgreSQL install puts it in public
      create extension if not exists pgcrypto;
    exception when others then
      raise notice 'pgcrypto is not available: passwords created here can only be checked by auth_login()';
    end;
  end;
end $$;

-- the two hash helpers, so the function body never guesses a schema
create or replace function public.user_hash_password(p_password text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text;
begin
  if coalesce(p_password, '') = '' then
    raise exception 'A password is required' using errcode = '22023';
  end if;
  if length(p_password) < 6 then
    raise exception 'The password must be at least 6 characters' using errcode = '22023';
  end if;

  -- bcrypt when the database has pgcrypto (Supabase always does). Written as
  -- dynamic SQL on purpose: the function must also compile without it.
  begin
    execute 'select crypt($1, gen_salt(''bf''))' into v_hash using p_password;
  exception when undefined_function or invalid_schema_name or feature_not_supported then
    v_hash := null;
  end;

  if v_hash is not null and v_hash like '$2%' then
    return v_hash;
  end if;

  -- no bcrypt in this database: a salted SHA-256 the login can verify.
  -- auth_login() reads the prefix, so both kinds can live side by side.
  return 'sha256$' || encode(sha256(('ims-salt:' || p_password)::bytea), 'hex');
end $$;

-- ------------------------------------------------------------ new columns
alter table public.profiles add column if not exists password_hash   text;
alter table public.profiles add column if not exists last_login_at   timestamptz;
alter table public.profiles add column if not exists created_by      uuid;
alter table public.profiles add column if not exists must_change_pw  boolean not null default false;

create index if not exists profiles_email_idx on public.profiles (lower(email));

-- ------------------------------------------------------------ helpers
-- Every write below checks the caller, never the page.
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce((select role = 'admin' and coalesce(is_active, true)
                     from public.profiles where id = auth.uid()), false);
$$;

create or replace function public.can_manage_users()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.is_admin() or public.can('users', 'create');
$$;

/* ------------------------------------------------- the signed-in user's row
   A login created in the Supabase dashboard (or by "Sign up" on index.html)
   has an auth.users row and NO profiles row. my_role() then falls back to
   'viewer', which is what the app showed: "Your role: Viewer", every button
   hidden, and the users.html fix card could not help because there was no row
   to update. This function creates that row when it is missing:

     * the very first profile in an empty database becomes the admin (there is
       nobody else who could be, and otherwise the install has no way in);
     * everyone else starts as a viewer;
     * it never changes a row that already exists, so it cannot be used to
       promote yourself;
     * it needs no admin, unlike create_user().

   Safe to call on every page load. The app calls it from Shell.boot().       */
create or replace function public.ensure_my_profile()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_role  text;
  v_row   public.profiles;
  v_new   boolean := false;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '28000';
  end if;

  select coalesce(p.email, u.email)
    into v_email
    from (select v_uid as id) x
    left join public.profiles p on p.id = x.id
    left join auth.users u on u.id = x.id;

  select * into v_row from public.profiles where id = v_uid;
  if found then
    -- keep the e-mail in step with the login, but never touch the role
    if v_email is not null and coalesce(v_row.email, '') = '' then
      update public.profiles set email = lower(v_email) where id = v_uid returning * into v_row;
    end if;
    return jsonb_build_object('id', v_row.id, 'email', v_row.email,
                              'role', v_row.role, 'created', false);
  end if;

  v_role := case
    when not exists (select 1 from public.profiles) then 'admin'
    else 'viewer'
  end;
  v_new := true;

  insert into public.profiles (id, email, role, full_name, is_active)
  values (v_uid, lower(coalesce(v_email, '')), v_role,
          nullif(trim(coalesce(v_email, '')), ''), true)
  on conflict (id) do nothing
  returning * into v_row;

  if not found then          -- somebody else created it between the two reads
    select * into v_row from public.profiles where id = v_uid;
    v_new := false;
  end if;

  if v_new then
    -- log_activity's entity_id is a bigint, and a profile id is a uuid
    perform public.log_activity('user_self_join', 'profiles', null,
                                v_row.email || ' → ' || v_row.role || ' (' || v_row.id || ')');
  end if;

  return jsonb_build_object('id', v_row.id, 'email', v_row.email,
                            'role', v_row.role, 'created', v_new);
end $$;

-- one place for the rules, so create_user() and set_user_role() agree
create or replace function public.assert_user_admin(p_action text default 'manage users')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '28000';
  end if;
  if not public.can_manage_users() then
    raise exception 'Only an admin can %', p_action using errcode = '42501';
  end if;
end $$;

/* ------------------------------------------------------------ create user
   p_user = { email, password, full_name, phone, role, employee_id,
              is_active, must_change_pw }

   The auth.users row is written with the columns GoTrue needs; the password
   goes in as bcrypt and email_confirmed_at is set, so the user can sign in
   straight away without a confirmation e-mail. An existing login with the
   same e-mail is reused (its password is only replaced when one is given).  */
create or replace function public.create_user(p_user jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email    text := lower(trim(coalesce(p_user->>'email', '')));
  v_password text := nullif(p_user->>'password', '');
  v_role     text := coalesce(nullif(trim(p_user->>'role'), ''), 'viewer');
  v_name     text := nullif(trim(p_user->>'full_name'), '');
  v_phone    text := nullif(trim(p_user->>'phone'), '');
  v_emp      bigint := nullif(p_user->>'employee_id', '')::bigint;
  v_active   boolean := coalesce((p_user->>'is_active')::boolean, true);
  v_change   boolean := coalesce((p_user->>'must_change_pw')::boolean, false);
  v_id       uuid;
  v_created  boolean := false;
  v_hash     text;
begin
  perform public.assert_user_admin('create a user');

  if coalesce(nullif(trim(p_user->>'role'), ''), 'viewer') = 'admin' and not public.is_admin() then
    raise exception 'Only an admin can give the admin role' using errcode = '42501';
  end if;

  if v_email = '' or v_email not like '%_@_%._%' then
    raise exception 'A valid email is required' using errcode = '22023';
  end if;
  if v_role not in ('admin', 'manager', 'cashier', 'storekeeper', 'accountant', 'hrm', 'viewer') then
    raise exception 'Unknown role: %', v_role using errcode = '22023';
  end if;

  -- reuse a login that already signed up, otherwise make one
  select u.id into v_id from auth.users u where lower(u.email) = v_email limit 1;
  -- a profile without a login (an older install) counts as no existing user
  if v_id is not null and not exists (select 1 from auth.users where id = v_id) then
    v_id := null;
  end if;
  if v_id is null and exists (select 1 from public.profiles where lower(email) = v_email) then
    -- keep the profile row but let the insert below take over its id
    select id into v_id from public.profiles where lower(email) = v_email limit 1;
    insert into auth.users
      (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
       raw_app_meta_data, raw_user_meta_data, is_super_admin, is_sso_user, is_anonymous)
    values
      (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_email,
       public.user_hash_password(coalesce(v_password, gen_random_uuid()::text)), now(), now(), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false, false)
    on conflict (id) do nothing;
    v_created := false;
    v_hash := null;
  end if;

  if v_id is null then
    if v_password is null then
      raise exception 'A password is required for a new user' using errcode = '22023';
    end if;
    v_hash := public.user_hash_password(v_password);
    v_id := gen_random_uuid();
    v_created := true;

    insert into auth.users
      (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
       is_super_admin, is_sso_user, is_anonymous)
    values
      (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       v_email, v_hash, now(), now(), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('full_name', v_name), false, false, false);

    -- GoTrue expects one identity row for the password provider
    begin
      insert into auth.identities
        (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
      values
        (gen_random_uuid(), v_id, v_id, 'email',
         jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
         now(), now(), now());
    exception when undefined_column or undefined_table or not_null_violation then
      raise notice 'auth.identities layout differs; the login still works through auth.users';
    end;
  elsif v_password is not null then
    v_hash := public.user_hash_password(v_password);
    update auth.users u
       set encrypted_password = v_hash,
           email_confirmed_at = coalesce(u.email_confirmed_at, now()),
           updated_at = now()
     where u.id = v_id;
  end if;

  v_hash := coalesce(v_hash, public.user_hash_password(v_password));

  insert into public.profiles
    (id, email, full_name, phone, role, employee_id, is_active,
     password_hash, must_change_pw, created_by, updated_at)
  values
    (v_id, v_email, v_name, v_phone, v_role, v_emp, v_active,
     v_hash, v_change, auth.uid(), now())
  on conflict (id) do update
    set email          = excluded.email,
        full_name      = coalesce(excluded.full_name, public.profiles.full_name),
        phone          = coalesce(excluded.phone, public.profiles.phone),
        role           = excluded.role,
        employee_id    = coalesce(excluded.employee_id, public.profiles.employee_id),
        is_active      = excluded.is_active,
        password_hash  = coalesce(excluded.password_hash, public.profiles.password_hash),
        must_change_pw = excluded.must_change_pw,
        updated_at     = now();

  -- never leave the database without an admin
  if not exists (select 1 from public.profiles where role = 'admin' and coalesce(is_active, true)) then
    update public.profiles set role = 'admin' where id = v_id;
    v_role := 'admin';
  end if;

  begin
    perform public.log_activity(
      case when v_created then 'user.create' else 'user.link' end,
      'profiles', null, v_email || ' → ' || v_role);
  exception when others then
    null; -- the activity log is optional
  end;

  return jsonb_build_object(
    'id', v_id,
    'email', v_email,
    'role', v_role,
    'created', v_created,
    'has_password', v_password is not null
  );
end $$;

/* ---------------------------------------------------------------- roles
   Change a role (and the active flag) of one user. The caller must be an
   admin, and the last active admin can neither be demoted nor disabled.    */
create or replace function public.set_user_role(p_user_id uuid, p_role text, p_active boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old  text;
  v_new  text := nullif(trim(p_role), '');
begin
  perform public.assert_user_admin('change a role');

  if v_new is null or v_new not in ('admin', 'manager', 'cashier', 'storekeeper', 'accountant', 'hrm', 'viewer') then
    raise exception 'Unknown role: %', coalesce(p_role, '') using errcode = '22023';
  end if;

  select role into v_old from public.profiles where id = p_user_id;
  if v_old is null then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  -- the admin role itself is admin-only territory: a manager who was given
  -- users:create may run this function, but he can neither hand out admin nor
  -- take it away from somebody else
  if (v_new = 'admin' or v_old = 'admin') and not public.is_admin() then
    raise exception 'Only an admin can change the admin role' using errcode = '42501';
  end if;

  if v_old = 'admin' and v_new <> 'admin'
     and (select count(*) from public.profiles where role = 'admin' and coalesce(is_active, true)) <= 1 then
    raise exception 'This is the last admin — make someone else an admin first' using errcode = '22023';
  end if;

  if p_active is false and v_old = 'admin'
     and (select count(*) from public.profiles where role = 'admin' and coalesce(is_active, true)) <= 1 then
    raise exception 'You cannot disable the last admin' using errcode = '22023';
  end if;

  update public.profiles
     set role       = v_new,
         is_active  = coalesce(p_active, is_active),
         updated_at = now()
   where id = p_user_id;

  begin
    perform public.log_activity('user.role', 'profiles', null,
      (select email from public.profiles where id = p_user_id) || ': ' || v_old || ' → ' || v_new);
  exception when others then
    null;
  end;

  return jsonb_build_object('id', p_user_id, 'old_role', v_old, 'role', v_new);
end $$;

/* ------------------------------------------------------- reset password
   Admin sets a new password; the user can also change their own.           */
create or replace function public.set_user_password(p_user_id uuid, p_password text, p_must_change boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '28000';
  end if;
  if p_user_id <> auth.uid() and not public.can_manage_users() then
    raise exception 'Only an admin can change another user''s password' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  v_hash := public.user_hash_password(p_password);

  -- one hash in both places, so the website login and auth_login() agree
  update public.profiles
     set password_hash  = v_hash,
         must_change_pw = coalesce(p_must_change, false),
         updated_at     = now()
   where id = p_user_id;

  update auth.users
     set encrypted_password = v_hash,
         updated_at = now()
   where id = p_user_id;

  begin
    perform public.log_activity('user.password', 'profiles', null,
      (select email from public.profiles where id = p_user_id));
  exception when others then
    null;
  end;

  return jsonb_build_object('id', p_user_id, 'ok', true);
end $$;

/* ------------------------------------------------------------- login
   Not used by the website (that signs in through Supabase). It exists so a
   password created here can still be checked when pgcrypto is missing, and
   for any script that wants a simple check.                               */
create or replace function public.auth_login(p_email text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.profiles;
  v_ok  boolean := false;
begin
  select * into v_row from public.profiles
   where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;

  if v_row.id is null or coalesce(v_row.is_active, true) = false then
    raise exception 'Email or password is wrong' using errcode = '28P01';
  end if;

  if v_row.password_hash like '$2%' then
    begin
      v_ok := crypt(p_password, v_row.password_hash) = v_row.password_hash;
    exception when others then
      raise exception 'bcrypt is not available in this database; reset the password from the Supabase dashboard'
        using errcode = '0A000';
    end;
  elsif v_row.password_hash like 'sha256$%' then
    v_ok := v_row.password_hash =
            'sha256$' || encode(sha256(('ims-salt:' || p_password)::bytea), 'hex');
  end if;

  if not v_ok then
    raise exception 'Email or password is wrong' using errcode = '28P01';
  end if;

  update public.profiles set last_login_at = now() where id = v_row.id;
  return jsonb_build_object('id', v_row.id, 'email', v_row.email, 'role', v_row.role);
end $$;

-- ---------------------------------------------------------------- grants
grant execute on function public.create_user(jsonb) to authenticated;
grant execute on function public.set_user_role(uuid, text, boolean) to authenticated;
grant execute on function public.set_user_password(uuid, text, boolean) to authenticated;
grant execute on function public.ensure_my_profile() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.can_manage_users() to authenticated;
grant execute on function public.auth_login(text, text) to authenticated;

-- the new columns hold secrets: nobody but a definer function reads them
revoke all on public.profiles from anon;
do $$
begin
  execute 'revoke select (password_hash) on public.profiles from authenticated';
  execute 'revoke update (password_hash, must_change_pw, created_by) on public.profiles from authenticated';
exception when others then
  raise notice 'column grants on profiles left as they are (%): the RPCs are the write path', sqlerrm;
end $$;

-- ==========================================================================
-- Done. Settings → Database setup now expects sql/07-users.sql.
-- ==========================================================================
