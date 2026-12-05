-- ==========================================================================
-- Phase 7 - the sidebar shows the company logo, not just its initials
--
-- Settings -> Company profile gets a "Logo URL" field, and the sidebar / the
-- login-style header use it. Until this file runs the column does not exist
-- and the app simply keeps drawing the initials (no error - the settings
-- page only writes the column when the database has it).
--
-- Run after 01 … 08. Safe to re-run.
-- ==========================================================================

-- a picture of the logo (published link from Supabase Storage, an
-- https URL, or a data: URI for a small file)
alter table public.app_settings add column if not exists logo_url text;

-- the sidebar is white-text-on-dark; a very light logo disappears on it, so
-- the app puts a light tile behind it (app.css .brand-logo.img). Nothing to
-- store for that - it is a style, not a setting.

-- settings.html reads app_settings with select("*"), so no grant change is
-- needed; make sure a row exists for the admin to edit.
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
