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

-- where is pgcrypto? Supabase: extensions. A plain install: public.
create or replace function public.pgcrypto_schemas()
returns text[]
language sql
stable
as $$
  select coalesce(array_agg(n.nspname order by (n.nspname = 'extensions') desc, n.nspname), array[]::text[])
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'pgcrypto';
$$;

-- the two hash helpers, so the function body never guesses a schema
create or replace function public.user_hash_password(p_password text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash   text;
  v_schema text;
begin
  if coalesce(p_password, '') = '' then
    raise exception 'A password is required' using errcode = '22023';
  end if;
  if length(p_password) < 6 then
    raise exception 'The password must be at least 6 characters' using errcode = '22023';
  end if;

  -- bcrypt when the database has pgcrypto (Supabase always does). Written as
  -- dynamic SQL on purpose: the function must also compile without it.
  -- Supabase installs pgcrypto into the `extensions` schema and this function
  -- runs with search_path = public, so crypt() has to be qualified - otherwise
  -- the call fails, the SHA-256 fallback is stored, and GoTrue (which only
  -- understands bcrypt) can never verify that password. That is what made a
  -- user created from users.html fail to sign in.
  foreach v_schema in array public.pgcrypto_schemas() loop
    begin
      execute format('select %I.crypt($1, %I.gen_salt(''bf''))', v_schema, v_schema)
        into v_hash using p_password;
    exception when undefined_function or invalid_schema_name or feature_not_supported or others then
      v_hash := null;
    end;
    exit when v_hash is not null;
  end loop;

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

/* ---------------------------------------------------- a unique e-mail token
   GoTrue keeps tokens in auth.users. On older Supabase projects
   confirmation_token / recovery_token / email_change_token_new are UNIQUE, so
   writing '' into two rows (or NULL into two rows) breaks the sign-up of the
   second person with "duplicate key value violates unique constraint" - which
   the app shows as "This record already exists."

   So the token columns get a per-user value instead: empty when the column
   allows it, a short random string when it is unique.                    */
create or replace function public.auth_token_value(p_column text, p_prefix text default '')
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_is_unique boolean;
begin
  -- is there a unique constraint / unique index on this column?
  select exists (
    select 1 from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.conrelid = 'auth.users'::regclass and c.contype = 'u' and a.attname = p_column
  ) or exists (
    select 1 from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
     where i.indrelid = 'auth.users'::regclass and i.indisunique and a.attname = p_column
  ) into v_is_unique;

  if not v_is_unique then
    return '';
  end if;

  -- random text, no extension needed (gen_random_bytes needs pgcrypto, which a
  -- Supabase project may keep in another schema)
  return p_prefix || replace(gen_random_uuid()::text, '-', '');
end $$;

/* -------------------------------------------------- the auth row GoTrue reads
   GoTrue answers "Database error querying schema" (HTTP 500) - not "invalid
   login credentials" - when the auth.users row it reads is malformed. The usual
   culprits are a NULL in one of the NOT NULL token columns it scans
   (confirmation_token, recovery_token, email_change*, reauthentication_token),
   a NULL email_change_confirm_status, or a missing auth.identities row.

   A row written by an old copy of create_user() could have them, and the column
   set differs between Supabase versions, so this repairs whatever exists:
   every token column is set where it is NULL, the status to 0, and the e-mail
   identity is created when it is missing. A token column that is UNIQUE on
   older projects cannot take '' twice, so it gets a random value instead
   (auth_token_value). Safe to run on any row.                              */
create or replace function public.repair_auth_user(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_col   text;
  v_email text;
  v_row   record;
  v_data  jsonb;
begin
  if p_id is null then
    return false;
  end if;

  select coalesce(u.email, p.email) into v_email
    from auth.users u left join public.profiles p on p.id = u.id
   where u.id = p_id;

  -- every NOT NULL text column GoTrue scans (NULL breaks sign-in). A column
  -- that is UNIQUE as well gets a random value, otherwise the second user
  -- would collide with the first one's '' - see auth_token_value().
  foreach v_col in array array[
      'confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change',
      'email_change_token_current', 'phone_change', 'phone_change_token',
      'reauthentication_token'
  ] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'auth' and table_name = 'users' and column_name = v_col) then
      execute format(
        'update auth.users set %1$I = public.auth_token_value(%1$L, %1$L || ''-'')
          where id = $1 and (%1$I is null or (%1$I = '''' and public.auth_token_value(%1$L, %1$L || ''-'') is not null))',
        v_col) using p_id;
    end if;
  end loop;

  if exists (select 1 from information_schema.columns
              where table_schema = 'auth' and table_name = 'users' and column_name = 'email_change_confirm_status') then
    execute 'update auth.users set email_change_confirm_status = 0 where id = $1 and email_change_confirm_status is null'
      using p_id;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = 'auth' and table_name = 'users' and column_name = 'banned_until') then
    execute 'update auth.users set banned_until = null where id = $1 and banned_until > now() and deleted_at is null'
      using p_id;
  end if;

  -- GoTrue always writes the project's instance id; copy the one an existing
  -- row already has (the admin who signed up) so the new row looks native
  if exists (select 1 from information_schema.columns
              where table_schema = 'auth' and table_name = 'users' and column_name = 'instance_id') then
    execute 'update auth.users set instance_id = coalesce(
                (select u2.instance_id from auth.users u2
                  where u2.instance_id is not null and u2.id <> $1
                  order by u2.created_at nulls last limit 1),
                ''00000000-0000-0000-0000-000000000000''::uuid)
              where id = $1 and (instance_id is null
                                 or instance_id = ''00000000-0000-0000-0000-000000000000''::uuid)' using p_id;
  end if;

  -- a confirmed address, or GoTrue refuses the password grant
  update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now())
   where id = p_id and email is not null;

  -- the password grant looks the user up through an e-mail identity
  if v_email is not null and not exists (
      select 1 from auth.identities where user_id = p_id and provider = 'email') then
    v_data := jsonb_build_object('sub', p_id::text, 'email', lower(v_email), 'email_verified', true);
    begin
      insert into auth.identities
        (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
      values
        (gen_random_uuid(), p_id, p_id::text, 'email', v_data, now(), now(), now());
    exception
      when unique_violation then
        -- (provider_id, provider) is UNIQUE on a real project: an identity left
        -- behind by an older delete still points at this id. Re-point it.
        begin
          execute 'update auth.identities set user_id = $1, identity_data = $2, updated_at = now()
                    where provider = ''email'' and provider_id::text = $1::text'
            using p_id, v_data;
        exception when others then
          raise notice 'auth.identities already holds this provider id (%)', v_email;
        end;
      when others then
        -- an older layout without provider_id: an e-mail identity without it is
        -- enough for the password grant
        begin
          insert into auth.identities (id, user_id, provider, identity_data, created_at, updated_at)
          values (gen_random_uuid(), p_id, 'email', v_data, now(), now());
        exception when unique_violation then
          null;   -- already there
        when others then
          raise notice 'auth.identities could not be repaired for %', v_email;
        end;
    end;
  end if;

  return true;
end $$;

/* fix the unique tokens
   Repairs the state that makes the NEXT create_user() fail with
   "duplicate key value violates unique constraint users_..._token_key":
   auth.users has UNIQUE token columns and rows that still share ''.
   Only the rows sitting on ''/NULL are touched, so a real token is kept.
   Safe to run any number of times.                                          */
create or replace function public.fix_auth_tokens()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   record;
  v_col   text;
  v_val   text;
  v_cur   text;
  v_fixed integer := 0;
begin
  perform public.assert_user_admin('repair login tokens');

  foreach v_col in array array[
      'confirmation_token', 'recovery_token', 'email_change', 'email_change_token_new',
      'email_change_token_current', 'phone_change', 'phone_change_token',
      'reauthentication_token'
  ] loop
    continue when not exists (select 1 from information_schema.columns
                               where table_schema = 'auth' and table_name = 'users'
                                 and column_name = v_col);
    -- '' back means the column is not unique: sharing '' is legal there
    v_val := public.auth_token_value(v_col, v_col || '-');
    continue when coalesce(v_val, '') = '';

    for v_row in select u.id from auth.users u loop
      execute format('select %I::text from auth.users where id = $1', v_col)
        into v_cur using v_row.id;
      continue when coalesce(v_cur, '') <> '';

      begin
        execute format('update auth.users set %I = $2 where id = $1', v_col)
          using v_row.id, v_val;
        v_fixed := v_fixed + 1;
      exception when unique_violation then
        null;   -- a later call gets a fresh value anyway
      end;
    end loop;
  end loop;

  return jsonb_build_object('tokens_repaired', v_fixed);
end $$;
grant execute on function public.fix_auth_tokens() to authenticated;

/* ------------------------------------------------------------ delete user
   The trash button used to delete only the profiles row. The auth.users row
   (and its identity) stayed behind, so the address was still taken: the next
   "Create user" with that e-mail answered "already exists" although nobody was
   in the list any more. This removes the login too, in one transaction.

   Refuses to remove your own account or the last active admin.               */
create or replace function public.delete_user(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role  text;
  v_email text;
begin
  perform public.assert_user_admin('delete a user');
  if p_user_id = auth.uid() then
    raise exception 'You cannot delete your own account' using errcode = '42501';
  end if;

  select role, email into v_role, v_email from public.profiles where id = p_user_id;
  if v_role is null then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  if v_role = 'admin'
     and (select count(*) from public.profiles where role = 'admin' and coalesce(is_active, true)) <= 1 then
    raise exception 'This is the last admin — make someone else an admin first' using errcode = '22023';
  end if;

  -- identities first: some installs do not cascade from auth.users
  begin
    delete from auth.identities where user_id = p_user_id;
  exception when undefined_table then
    null;
  end;

  delete from public.profiles where id = p_user_id;
  begin
    delete from auth.users where id = p_user_id;
  exception when foreign_key_violation then
    -- something still points at the login; the e-mail is free anyway because
    -- the profile is gone, and create_user() reuses the orphan row
    null;
  end;

  begin
    perform public.log_activity('user.delete', 'profiles', null, v_email || ' (' || v_role || ')');
  exception when others then
    null;
  end;

  return jsonb_build_object('id', p_user_id, 'email', v_email, 'role', v_role, 'ok', true);
end $$;

/* ------------------------------------------------- free a taken address
   For rows an older delete left behind: profiles gone, auth.users kept.
   Lists them, and removes the login when the e-mail is no longer used by any
   profile - so the address can be created again from users.html.            */
create or replace function public.orphan_logins()
returns table (id uuid, email text, last_sign_in_at timestamptz, has_profile boolean)
language sql
security definer
set search_path = public
as $$
  select u.id, u.email, u.last_sign_in_at, exists (select 1 from public.profiles p where p.id = u.id)
    from auth.users u
   where not exists (select 1 from public.profiles p where p.id = u.id)
     and u.email is not null
   order by u.created_at desc nulls last;
$$;
grant execute on function public.orphan_logins() to authenticated;

create or replace function public.free_orphan_login(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  perform public.assert_user_admin('free a login');
  if v_email = '' then
    raise exception 'An email is required' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where lower(email) = v_email) then
    raise exception 'That e-mail still belongs to a user in the list' using errcode = '22023';
  end if;

  select u.id into v_id from auth.users u where lower(u.email) = v_email limit 1;
  if v_id is null then
    return jsonb_build_object('found', false, 'email', v_email);
  end if;

  begin
    delete from auth.identities where user_id = v_id;
  exception when undefined_table then
    null;
  end;
  delete from auth.users where id = v_id;

  return jsonb_build_object('found', true, 'removed', true, 'email', v_email);
end $$;
grant execute on function public.free_orphan_login(text) to authenticated;

/* ------------------------------------------------- every login at once
   The button on users.html calls this; it also fixes rows created before the
   fix was installed. Only an admin may run it.

   Two things are repaired:
     * the auth.users row: tokens, status, instance_id, confirmation, identity
       (a NULL there is what GoTrue reports as "Database error querying schema")
     * a password stored by the broken version as sha256$...: GoTrue only
       understands bcrypt, so the admin is handed the e-mail to reset. Nothing
       can be recovered from a hash, so those are counted, not guessed.       */
create or replace function public.repair_user_logins()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row      record;
  v_count    integer := 0;
  v_reset    text[] := array[]::text[];
  v_needs_pw text[];
begin
  perform public.assert_user_admin('repair user logins');
  for v_row in select p.id, p.email, p.password_hash from public.profiles p
                join auth.users u on u.id = p.id
               order by p.created_at nulls last loop
    perform public.repair_auth_user(v_row.id);
    v_count := v_count + 1;
    if coalesce(v_row.password_hash, '') like 'sha256$%' then
      v_reset := v_reset || coalesce(v_row.email, v_row.id::text);
    end if;
  end loop;

  -- rows with no login at all cannot sign in; name them too
  v_needs_pw := array(select coalesce(p.email, p.id::text) from public.profiles p
                       where not exists (select 1 from auth.users u where u.id = p.id));

  return jsonb_build_object(
    'repaired', v_count,
    'passwords_to_reset', to_jsonb(v_reset),
    'without_login', to_jsonb(v_needs_pw)
  );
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

  -- an existing row is repaired (tokens, identity, confirmation) before we
  -- touch it: a malformed one is what makes GoTrue answer
  -- "Database error querying schema" instead of signing in
  if v_id is not null then
    perform public.repair_auth_user(v_id);
  end if;

  if v_id is null then
    if v_password is null then
      raise exception 'A password is required for a new user' using errcode = '22023';
    end if;

    -- the INSERT below leaves the token columns to their default (usually '')
    -- and on an older project those columns are UNIQUE: a row that still holds
    -- '' would make this insert fail with "duplicate key". Give the rows still
    -- on '' their own token first, so a create never collides.
    perform public.fix_auth_tokens();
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

    -- GoTrue scans these and errors out on a NULL ("Database error querying
    -- schema"). They have defaults on a real Supabase, but not on every
    -- version, and a column list that names a missing column fails outright -
    -- so they are filled in by the helper below, which checks what exists.
    perform public.repair_auth_user(v_id);

    -- GoTrue expects one identity row for the password provider. The call to
    -- repair_auth_user() above already writes it - and re-points a row that an
    -- older delete left behind. Inserting a second identity here is what used
    -- to fail the whole create with identities_provider_id_provider_unique.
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
         updated_at = now(),
         email_confirmed_at = coalesce(email_confirmed_at, now())
   where id = p_user_id;

  -- a password reset should also repair a row GoTrue cannot read
  perform public.repair_auth_user(p_user_id);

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
  v_row    public.profiles;
  v_ok     boolean := false;
  v_schema text;
begin
  select * into v_row from public.profiles
   where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;

  if v_row.id is null or coalesce(v_row.is_active, true) = false then
    raise exception 'Email or password is wrong' using errcode = '28P01';
  end if;

  if v_row.password_hash like '$2%' then
    -- same schema hunt as user_hash_password(): Supabase keeps pgcrypto in
    -- `extensions`, not in public
    foreach v_schema in array public.pgcrypto_schemas() loop
      begin
        execute format('select %I.crypt($1, $2) = $2', v_schema) into v_ok
          using p_password, v_row.password_hash;
      exception when others then
        v_ok := null;
      end;
      exit when v_ok is not null;
    end loop;
    if v_ok is null then
      raise exception 'bcrypt is not available in this database; reset the password from the Supabase dashboard'
        using errcode = '0A000';
    end if;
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
grant execute on function public.repair_auth_user(uuid) to authenticated;
grant execute on function public.auth_token_value(text, text) to authenticated;
grant execute on function public.delete_user(uuid) to authenticated;
grant execute on function public.repair_user_logins() to authenticated;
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
