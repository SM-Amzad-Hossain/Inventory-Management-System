-- ==========================================================================
-- Phase 8 - one theme object for the admin app and the storefront
--
-- Settings -> Theme writes a small JSON object into app_settings.theme:
--
--   { "preset":"indigo", "brand":"#4338ca", "brand600":"#4f46e5",
--     "side":"#0f172a", "bg":"#f4f6fb", "radius":"12px",
--     "font":"inter", "fontFamily":"", "fontScale":100 }
--
-- assets/theme.js turns each key into the CSS custom property of app.css
-- (--brand, --side, --bg, --radius, --font …), so every screen - including the
-- print sheets - follows it. The storefront reads shop_settings.theme, which
-- Settings -> Theme also writes (the name of the preset), so a shop page and
-- the admin app do not drift apart.
--
-- Until this file runs nothing breaks: the theme form is still visible, the
-- Save button just has nothing to write, and every page keeps the colours
-- app.css ships with. Safe to re-run.
-- ==========================================================================

alter table public.app_settings add column if not exists theme jsonb;

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- the storefront's own colour choice stays a small text column, so shop.css
-- keeps working without a JSON parse (sql/06-shop.sql already creates it;
-- this is only for a database that ran the shop file before that column).
alter table public.shop_settings add column if not exists theme text not null default 'emerald';
