# Inventory Management System

A complete shop / inventory management app: products, categories, stock, customers,
suppliers, purchase bills, sales invoices with QR code, POS, stock reports and
settings. Plain HTML + CSS + JavaScript on top of Supabase (no build step).

## Pages

| Page | What it does |
| --- | --- |
| `index.html` | Login (Supabase auth) |
| `dashboard.html` | Today's sales, dues, low stock, recent invoices |
| `products.html` | Add / edit products, search + category + low-stock filter |
| `categories.html` | Category management |
| `stock.html` | Stock IN / OUT, movement history |
| `stock-report.html` | Product-wise and supplier-wise stock value |
| `customers.html` | Customers, credit / paid ledger, receive payment |
| `suppliers.html` | Suppliers, balance, ledger, pay supplier |
| `purchase.html` | New purchase bill (stock comes in automatically) |
| `purchases.html` | Manage purchases, view bill, delete with stock rollback |
| `sell.html` | New invoice: customer, discount, payment, stock check |
| `pos.html` | Touch-friendly POS grid with cart and change calculation |
| `invoice.html?id=…` | Printable invoice with QR code |
| `sells.html` | Manage invoices, filter by date / status / customer |
| `accounts.html` | Cash / bank / bKash / Nagad accounts, balances, ledger, transfer |
| `transactions.html` | Every money movement in one ledger (in / out, auto + manual) |
| `expenses.html` | Expenses with categories, today / month totals |
| `loans.html` | Personal loans — given & taken, repayments, overdue badge |
| `reports.html` | Profit & loss, sales by product, purchases by supplier, expense breakdown |
| `employees.html` | Employees, departments, designations, advances, performance, documents |
| `attendance.html` | Daily attendance sheet, present / late / half-day / absent / leave |
| `leaves.html` | Leave requests with approval; unpaid leave feeds the payroll |
| `payroll.html` | Monthly payroll — build, review, pay from an account |
| `users.html` | Redirects to *Settings → Users & roles* (the tab holds it now) |
| `backup.html` | Redirects to *Settings → Backup* |
| `activity.html` | Redirects to *Settings → Activity* |
| `shop-orders.html` | Public shop orders: review, make an invoice, cancel, read messages |
| `settings.html` | Tabs: shop, contact & delivery, company, **theme**, invoice & currency, account, **users & roles**, **backup**, **activity**, password, database |

## On a phone, a tablet, a laptop

Everything works at every width — the admin pages, POS and the public shop. There is no
separate mobile app and no horizontal scrolling anywhere.

| Width | What happens |
| --- | --- |
| **any width** | The page **fills the window**: the content and the top bar both take all the room beside the sidebar (`--app-max: none`), so a wide monitor has no dead strip down the right and the bar's right end, its bottom border and the top of the page all end on the same line. The bar's row keeps the same inner padding, so the title lines up with the content |
| **≤ 1100px** | Laptop: sidebar stays, four stat cards become two. The dashboard's *Recent invoices* and *Need reorder* cards stay side by side until 1100px, so their tables carry `.fit`: a cell wraps (a long product name takes the next line) instead of pushing the last column — and the **Stock** button — out of the card |
| **861–1023px** | Tablet landscape: POS and the purchase line editor keep their two panes |
| **≤ 860px** | The sidebar becomes a drawer behind the ☰ button: it slides in over a real backdrop (`#navScrim`, below the drawer), the page behind stops scrolling, a backdrop tap / a nav link / `Esc` closes it, and going back to desktop width clears it. The shop's nav folds the same way (`Drawer` in `core.js` drives both) |
| **≤ 700px** | **Tables become cards**: each row prints as *Column name → value* (`data-label`, written by `labelize()` in `i18n.js` — after every language change *and* after every redraw, through one `MutationObserver`). Stat cards use `auto-fit`, so two fit on a phone and one on a very small one |
| **≤ 560px** | Smaller type, the language button stays compact, the role badge hides |
| **≤ 420px** | One column, buttons full width, the cart lines put their controls under the name, the printed invoice shrinks its padding |

**The sidebar** carries the company identity at the top: the logo from
*Settings → Company profile → Logo URL* inside a 34px tile (a light plate behind it,
so a dark or transparent PNG still reads on the navy bar), or the company initials
when the box is blank or the link does not load. Under the last menu group, pinned to
the foot of the bar, sit **Settings** and **Log out** — the two things you reach for
once a day; the top bar keeps its own log-out icon for a wide screen, and on a phone
the drawer's pair is the one a thumb reaches. There is **no *System* group**: *Users &
roles* and *Backup & activity* became tabs of Settings, so the menu ends at HRM and
Settings is the single way in to both.

**One load, like Settings.** A section's tabs are panels, not documents: the page you
leave is not thrown away, it is put aside whole (`Shell.park()` — its markup, its
listeners, its scroll place) and coming back is the same panel put back
(`Shell.revive()`). So the first visit of a tab reads and draws it, and every later
click between the tabs of a section is a swap: no fetch, no database read, no redraw,
no entrance animation — exactly what a Settings topic does. The small progress bar
under the top bar still answers a click that opens a page that *is* new. Only a load
that takes longer than 600ms gets the skeleton, so a slow connection still shows
something instead of a frozen page. The pages put aside are kept out of the document
(a detached node), so they cannot answer to an id or catch a style, and at most eight
are kept — the oldest goes when a ninth is opened. The dashboard stays live from its
one draw.

**One sale, one number.** The quantity on an invoice line is read once, and that
one number is what the line shows, what the invoice says and what leaves the shelf
(`sell.html`'s `lineQty()`, `pos.html`'s `num(l.qty)`; `save_sale()` writes the line
and the movement from the same value). A blank quantity is refused instead of being
sent, and a second click while a sale is being written does nothing.

If a database already carries the wrong number — *"I sold 1 and 2 came off"* — the
invoice is the truth: `sql/13-fix-sale-stock.sql` adds `stock_mismatch_report()`
(what each line sold vs what its movements took, read-only) and
`fix_double_sale_stock()` (rebuild only the sales that disagree, from their invoice
lines). The Stock page shows how many lines disagree with a link to the one click in
**Settings → Database → Stock from the invoices**, which also reports the before/after
stock of every line it touched.

**When it still doubles, name the writer.** `sql/16-diagnose-and-lock.sql` is the
end of "run it again and hope". `stock_writers()` lists **every trigger and function**
that can move a quantity, with the source of its function, marking the ones this repo
installs; `stock_last_sale()` shows the last invoice line next to **every** movement
that moved that product in the same seconds — a row with no reference is the extra one;
`lock_stock_writers()` drops the triggers this app does not install (and says exactly
what it dropped) and re-installs the app's own; `stock_self_test()` sells one unit of a
throw-away product through the real `save_sale()` and reports 5 → 4, one movement, then
deletes everything it made. All four are the **Settings → Database → "One sell of 1
takes 2"** card, in that order, so nobody has to paste SQL to diagnose it.

**One sale line, one stock out.** `sql/15-one-movement-per-line.sql` puts the rule in
the ledger itself: a sale's OUT movement takes its quantity from the invoice line (a
writer that sends 2 for a line that sold 1 is corrected to 1), and a **second**
movement for the same invoice line is cancelled — so an extra trigger from an older
install, a retried request or a hand-written insert cannot take the stock twice, and
the next sale cannot double again. `stock_ledger_report()` shows sold vs moved per
invoice line, and `stock_triggers()` lists **every trigger that can write a quantity**
with the function behind it, marking the ones this repo installs — so an extra writer
is a name in Settings → Database, not a guess.

**A quantity has a history.** `products.quantity` belongs to the movement log: the
trigger keeps it in sync with `stock_movements`, and `products_quantity_guard`
(`sql/02-stock-trigger.sql`) now **refuses** any other write of that column — an app
update, the Supabase table editor, a hand-written statement — with a message that
points at Stock In/Out. A deliberate correction is a repair (`recalc_all_stock()`,
`repost_sale_stock()`, `fix_double_sale_stock()`), and those set the flag that allows
it.

Every change is recorded in `stock_audit` by `sql/14-stock-audit.sql`: what the number
was, what it became, and whether a movement caused it (`movement`), a repair did
(`correct`), or **nothing did** (`direct` — a number that appeared without a sale).
So *"P003 was 26, it is 24, who did that?"* is a row, not a guess:
`stock_history(product)` (one product), `stock_changes(n)` (the shop, newest first),
`stock_unexplained()` (only the changes with no movement behind them). The Stock page
has a **Stock history** card, **Settings → Database** has the same list with a
one-time `stock_audit_backfill()`, and a product's edit panel shows the last few
changes of its own quantity (`products.qtyTrail`). The table is read-only for the
app: a client cannot rewrite the history it is shown.

**Live, not reloading.** The dashboard draws once and then stays live: it asks
Supabase Realtime for the tables it reads (`Shell.live()` in `shell.js`) and redraws
itself when one of them changes — a sale, a purchase, a payment, a stock move — with
no polling and no page reload. A burst of changes (one sale touches sales, products and
accounts) is a single redraw, 400ms after the last one, and the channel is closed the
moment the page leaves, so nothing listens for a page nobody is looking at. Nothing to
configure beyond running `sql/12-realtime.sql` once; without it the page keeps its one
draw and still works.

**The menu is one row per page** — the whole nav is a flat list, and every row is a
page you open in one click. There are no submenus left in the sidebar.

1. **Dashboard** — the first row.
2. **Add product · New sell** — the two things a shop does all day. They stay one
   click from every screen (the product-add form and the POS-style sale page).
   *Add product* is `products.html#new`, a real address, so a bookmark or a reload
   opens the same empty form.
3. **Six sections, six rows, six pages** — Inventory (`products.html`), People
   (`customers.html`), Trading (`sells.html`), Money (`accounts.html`), Reports
   (`reports.html`), HRM (`employees.html`). A role that cannot see a section loses
   its row.

**Every row is the same row** (`.nav-tab`, and `.nav-tab-row` for Dashboard and the
shortcuts): one soft rounded row, same type, same padding, same hover
(`rgba(148,163,184,.12)`), and the same filled brand block for the row you are on.
A row is its **icon and its name, nothing else** — no page count, no arrow/caret, no
left border or inset bar, no uppercase caption.

**No two rows repeat an icon.** Each section has its own mark in `NAV[].icon`
(Inventory = layers, People = a crowd of users, Trading = scale, Money = wallet,
Reports = chart, HRM = boxes); Dashboard and the two shortcuts have theirs. The new
marks (`layers`, `usersMany`, `scale`, `boxes`) live in `SVG` in `core.js`, in the
same family as the rest. *Customers* keeps the plain two-head users icon, so People
and Customers are told apart at a glance.

**A section's other pages are a rail beside the page — Settings' own layout.**
Inventory owns Products, Categories and Stock: the page draws them exactly the way
Settings draws its topics — a 216px white card on the left (`.page-tabs`, same type,
head and active row as `.set-nav`), and the page in the right column, so the rail's
card and the page's first card start and end on the same lines. The page's head is
lifted above the pair (`.page-with-rail`), so its title still spans the page. Below
900px the two columns become one and the rail turns into Settings' swipeable bar, with
an underline on the open row. It is `Shell.pageTabs()` put on every page of a
multi-page section by `Shell.set()`; a redraw of one page updates its head and leaves
the rail where it is. Each tab is a link, so it opens without a reload, and its icon is
the page's own. The menu keeps marking the section's single row while any of the pages
is open, and the top bar reads *section / page* (*Inventory / Categories*), saying the
word once when it would otherwise repeat.

The icon set (`SVG` in `core.js`) is one family: 24px grid, `stroke-width: 1.7`,
`currentColor`, `aria-hidden`, so an icon follows the theme and never announces
itself to a screen reader. Every page icon is in that set — the four status marks
(`ok`, `bad`, `warn`, `info`) included.

Forms never keep two columns on a phone: a page marks a two-column form `.form-grid.cols-2-sm` instead of writing `style="grid-template-columns:1fr 1fr"`, which no media query can override (that is what left *Stock In / Out* cramped on a 360px screen). **Stock In / Out** is laid out for every width, not just a phone:

* the product field is a **search picker** (type a name or SKU, pick from the list) and the picked product shows as a card with its **current stock**, tinted amber when low and red when out;
* a big colour-coded **In / Out** switch, and a large quantity box with **− / +** (thumb-sized 52px on a phone, half-unit steps when the unit is fractional);
* the form and the movement log sit **side by side above 1180px** (form 2fr / log 3fr, the log scrolls on its own), and become **one column** below that — never a squeezed two-column form;
* the log has its own toolbar (search, **All / In / Out** chips, **All time / Today / 7 days / 30 days**), and rows still turn into *label → value* cards ≤700px;
* ≤700px the **Save** button sticks to the bottom of the screen (clear of the iPhone home bar) so the thumb never hunts for it.

Touch devices (`@media (hover: none)`) get bigger tap targets and no sticky `:hover`
styles. Some things are deliberately **not** stacked on a phone: the printed
invoice/report sheet (`.invoice-sheet` keeps a real table — it is paper), a line editor
(`.keep-grid`, e.g. *New purchase*, where the columns are inputs), and two-column
label/value lists such as a report summary (`.no-head` keeps its two columns).

A table that is inside a grid track can never widen it: `.grid > *` is `min-width: 0`,
the card clips at its own border, and a table marked `.fit` wraps its text rather than
scroll — so a card's last column stays inside the card at every width.

## Setup (one time)

1. **Create the tables.** Open Supabase → SQL Editor and run these files in order:

   ```
   sql/01-schema.sql        tables, views, RLS policies, settings row
   sql/02-stock-trigger.sql stock_movements keeps products.quantity in sync
   sql/03-functions.sql     save_sale / delete_sale / save_purchase / delete_purchase
   sql/04-accounts.sql      accounts, transactions, expenses, loans, money triggers
   sql/05-hrm.sql           HRM, payroll, roles & permissions, activity, backup
   sql/06-shop.sql          public shop: catalogue views, orders, messages, RLS
   sql/07-users.sql         admin creates users, roles and passwords
   sql/08-rpc.sql           shop order status: next step + manual override
   sql/09-brand.sql         app_settings.logo_url (the sidebar logo)
   sql/10-shop-views.sql    the shop views are security_invoker (linter fix)
   sql/11-theme.sql         app_settings.theme (one palette for app + shop)
   sql/12-realtime.sql      live pages: those tables in supabase_realtime
   sql/13-fix-sale-stock.sql "sold 1, moved 2": find + repair the sales that disagree
   sql/14-stock-audit.sql  who changed a quantity: the guard + the history
   sql/15-one-movement-per-line.sql one sale line = one stock out (and who else writes)
   sql/16-diagnose-and-lock.sql name every stock writer, lock the foreign ones, self-test
   ```

   The settings page shows a live check of what is missing.

2. **Login.** Sign up / log in with your Supabase user. Every table is readable and
   writable only by a logged-in user (`authenticated_all` RLS policy).

3. **Company info.** Open `settings.html`, fill the company name, address, currency,
   invoice prefix and (if you have one) the **Logo URL**, then save — the sidebar
   shows the logo, or the company initials while it is blank.

4. **Add your team.** `users.html` → *Create user*: name, email, role and a password.
   The login is written straight into Supabase Auth, so the person can sign in on
   `index.html` immediately — no dashboard visit needed. The admin can change a role
   right in the table, reset a password, or switch the account off.

## How stock works

`products.quantity` is never edited directly by the app (except the opening stock
when a product is created). Everything else goes through `stock_movements`:

* Stock In/Out inserts a movement row.
* Purchase / invoice saving inserts movements inside the same database transaction
  as the bill (via the `save_purchase` / `save_sale` functions).
* Deleting a bill deletes its movements, which rolls the stock back.
* The trigger in `sql/02-stock-trigger.sql` is what actually changes the quantity.

**One sale, one unit.** The movement carries the line's own `qty` and the trigger
applies exactly that number — positive for `IN`, negative for `OUT` — so selling 1
takes exactly 1 off, and a two-line invoice moves each line by its own quantity. If a
database already took 10 units for a sale of 1 (an older copy of the trigger), run
`select public.repost_sale_stock();` — or **Settings → Database → Rebuild sale stock**.
It rewrites every sale's movements from `sale_items` (what the customer actually
bought) and lets the trigger roll the wrong number back, so the opening stock is never
touched and running it twice changes nothing. `select * from public.sale_stock_report()`
shows *sold / moved / stock now* per invoice line.

If quantity does not move after saving, the trigger is not installed — run
`sql/02-stock-trigger.sql`. To rebuild all quantities from the movement history, run
`select public.recalc_all_stock();`.

## How money works

Every account (cash drawer, bank, bKash, Nagad, card) has one running balance, built
from `account_transactions`. The app never writes a balance directly — rows are
posted automatically by triggers:

| Business event | Ledger effect |
| --- | --- |
| Invoice saved | money **in** the chosen account (received amount) |
| Customer payment | money **in** |
| Purchase bill | money **out** |
| Supplier payment | money **out** |
| Expense | money **out** |
| Transfer | **out** of one account, **in** to the other |
| Loan given / taken | out / in — repayments reverse it |
| Account opening balance | one row, category `opening` |

When an invoice / bill / payment is edited or deleted, its ledger rows are re-posted or
removed with it, so the balance always matches the documents. On `transactions.html`
the automatic rows carry a 🔒 and cannot be deleted — delete the invoice instead.
Manual rows (`reference_type = 'manual'`) are yours to add and remove.

`reports.html` computes **cost of goods sold** from each sold line x the product's
`cost`, so keep product costs up to date for a correct gross profit.

## HRM and payroll

Attendance, leave and salary hang off `employees`. Each employee has a salary and a
`pay_type`:

* **monthly** — full salary, minus unpaid leave (one day = salary / 30) and minus any
  advance taken that month.
* **daily** — salary x the days marked present / late / half-day that month.

`run_payroll(month)` builds the rows in `salaries`; `pay_salary(month, account)` marks
them paid and writes one **money out** row per employee to `account_transactions`, so
payroll shows up in the accounts page and the profit & loss report like any expense.
`pay_advance()` pays an advance and posts the same kind of row. Running payroll twice
never double-charges: already paid rows are skipped.

Approving leave with `decide_leave()` fills the attendance sheet for paid leave types;
unpaid leave is only used by the payroll calculation.

## Users, roles and passwords

An **admin** creates every login. `users.html`:

| Action | How | What the database does |
| --- | --- | --- |
| Create | *Create user* → name, email, role, password | `create_user()` writes `auth.users` + `auth.identities` + `profiles` |
| Change role | the role dropdown in the row | `set_user_role()` — refuses to demote/disable the last admin |
| Reset password | the shield button | `set_user_password()` writes the same hash to `auth.users` and `profiles` |
| First login | nothing to do | `ensure_my_profile()` creates your own row; the first one in an empty database is `admin` |
| Delete | the trash button | `delete_user()` — removes the login, its identity **and** the profile, so the e-mail can be used again; refuses your own account and the last admin |
| Repair logins | the *Repair logins* button | `repair_user_logins()` fixes auth rows Supabase cannot read (tokens, identity, confirmation) and names accounts whose password must be reset |
| Fix "This record already exists" | nothing to click | `create_user()` calls `fix_auth_tokens()`, which gives every `auth.users` row still on `''` its own token. Needed on older projects where `confirmation_token` / `recovery_token` / `email_change_token_new` are UNIQUE — two rows on `''` make the next insert a duplicate key |
| Disable | the edit form, status = inactive | sign-in is refused |

Only an admin can do this: `create_user()`, `set_user_role()` and `set_user_password()`
check `is_admin()` inside the database, so a page (or a hand-made API call) cannot get
around it. The buttons and the dropdown are hidden for everyone else, and the page tells
them why.

Two narrower rules keep the admin role itself in admin hands:

* a **manager** can be given `Users → Create` in the permission grid, and can then create
  people and change ordinary roles — but he can neither hand out `admin` (in the form or
  the dropdown) nor take it away from an existing admin. `set_user_role()` and
  `create_user()` refuse with *"Only an admin can change the admin role"*.
* the **last active admin** can never be demoted or disabled, by anybody.

### "Your role says Viewer" (the login has no role yet)

The role comes from a row in `profiles`. A login created in the Supabase dashboard —
or with *Sign up* on `index.html` — has an `auth.users` row but **no `profiles` row**, so
`my_role()` answers `viewer` and every button is hidden.

`sql/07-users.sql` adds `ensure_my_profile()`, which `Shell.boot()` calls on every page:

* it creates the missing row (e-mail, `is_active`);
* **the first profile in an empty database becomes `admin`** — otherwise a fresh install
  would have no way in;
* everybody who joins later starts as `viewer`;
* it never changes a row that already exists, so it cannot be used to promote yourself.

So: run `sql/07-users.sql` once, reload the page. If your row already existed and says
`viewer`, an admin has to change it (or use the SQL in the next section).

### "Database error querying schema" on sign-in

That message comes from Supabase's auth service (GoTrue), not from this app, and it does
**not** mean a wrong password: GoTrue could not read the `auth.users` row of that account.
Cause: a login written by an older copy of `create_user()` left a `NULL` in one of the
`NOT NULL` token columns GoTrue scans (`confirmation_token`, `recovery_token`,
`email_change*`, …) or had no `auth.identities` row.

Fix: run `sql/07-users.sql`, then `users.html` → **Repair logins**. It rewrites every
auth row the way GoTrue expects (empty tokens instead of `NULL`, a confirmation date,
the project's `instance_id`, and the e-mail identity) and keeps every role and profile.

Two things worth knowing:

* GoTrue only understands **bcrypt**. `user_hash_password()` now finds `pgcrypto`
  wherever it is installed (Supabase puts it in the `extensions` schema — the old code
  looked in `public`, silently fell back to SHA-256, and wrote a password Supabase could
  never verify). If the repair reports *passwords to reset*, open the shield button on
  that row and set a new password; it is stored as real bcrypt.
* `index.html` now prints this explanation instead of the bare Supabase text.

### "This e-mail already exists" when you create a user

Two different situations, and `users.html` now tells them apart:

* the address **is in the list** — open that row and edit it (or reset its password);
* **nobody in the list has it** — a login an older *Delete* left behind. Deleting used to
  remove only the `profiles` row, so the `auth.users` row (and its e-mail) stayed. Such
  rows are now shown above the permission grid as *"Logins without a user"* with a
  **Free this address** button, and the "already exists" dialog offers the same button.
  `delete_user()` (the trash button) removes the login, its identity and the profile, so
  the address is free straight away afterwards.

From SQL: `select * from public.orphan_logins();` lists them and
`select public.free_orphan_login('someone@example.com');` frees one.

### "This record already exists" when you create the *second* user

Not the e-mail — the e-mail is new. On older Supabase projects the token columns of
`auth.users` (`confirmation_token`, `recovery_token`, `email_change_token_new`) carry a
UNIQUE constraint, and `repair_auth_user()` used to fill them with `''`. The first row may
hold `''`, the second one then collides and the insert fails with

```
duplicate key value violates unique constraint "users_confirmation_token_key"
```

which `users.html` shows as *"This record already exists"*. Fixed in `sql/07-users.sql`:

* `auth_token_value(column, prefix)` returns `''` when the column is not unique, and
  otherwise a random token (`gen_random_uuid()`, no pgcrypto needed);
* `repair_auth_user()` fills tokens through it;
* `fix_auth_tokens()` repairs rows that are already stuck on `''`, and `create_user()`
  calls it before inserting — so the collision cannot come back. Admin-only, and
  `errorMessage()` now appends the duplicated key to the message, e.g.
  `(users_confirmation_token_key)`, so the next surprise names its column.

Re-run `sql/07-users.sql` once and reload `users.html`; nothing else is needed.

### "This record already exists" — `identities_provider_id_provider_unique`

A different duplicate, this time in `auth.identities` (a real Supabase project makes
`(provider_id, provider)` unique). `create_user()` wrote the e-mail identity twice: once
inside `repair_auth_user()`, once again straight after. `provider_id` is `text` there, so
the second insert was not an "already there" no-op — it was a duplicate key, and the whole
create rolled back. A leftover identity from an old delete could collide the same way.

Fixed in `sql/07-users.sql`:

* `create_user()` no longer writes a second identity row — `repair_auth_user()` owns it;
* `repair_auth_user()` catches `unique_violation` and re-points the existing
  `('email', provider_id)` row at this login instead of failing, so a ghost identity left
  by an older delete is repaired rather than blocking the create;
* on an older layout without `provider_id` it still inserts a plain e-mail identity.

Re-run `sql/07-users.sql` once, hard-reload `users.html`, then create the user again.

### "You can see the user list but not change it"

That banner means the account you signed in with is **not an admin**. Anyone can flip the
role in SQL: Supabase dashboard → *SQL editor* →

```sql
update public.profiles set role = 'admin', is_active = true
where lower(email) = lower('you@example.com');
```

(the email of the account you sign in with), then reload the page. `my_role()` reads
`profiles`, so the *Create user* button and the role dropdowns appear immediately. There
is no other way in from the UI: only an existing admin can promote somebody, so this
statement is the bootstrap path when the database has no admin at all.

Passwords are stored as **bcrypt** (`pgcrypto`). `sql/07-users.sql` installs pgcrypto if
the database has it; without it the file falls back to a salted SHA-256 that the
project's own `auth_login()` understands — and that only happens on a bare PostgreSQL,
never on Supabase. The plain password is never written anywhere, and the hash is not
part of any select list, view or page.

*Must change the password at next sign-in* is a checkbox on the create form: the user is
sent to the *My password* card on `settings.html` after login. Everyone can change their
own password there at any time.

An email that already has a login is reused (the role is updated and, when a password is
given, so is the password), so adding someone twice is harmless.

## Roles and permissions

Every user has a `profiles.role`. The seven roles are admin, manager, cashier,
storekeeper, accountant, hrm and viewer. What a role may do per module is stored in
`role_permissions` as `{ "sales": { "view": true, "create": true } }` and edited in
**Users & Roles**. Admin is never restricted; viewer may only look. `sql/05-hrm.sql`
seeds sensible defaults, so a new install works immediately.

The database enforces this through `public.can(module, action)`; the pages call
`requirePermission(module)` and hide buttons marked `data-perm="module:action"`, so a
role without rights does not even see the button. A new login is created in Supabase →
Authentication → Users; then save it once in **Users** with a role.

## The shop website

`shop.html` is a public storefront for customers — **no login, no sidebar**. It uses
the same Supabase project, but an anonymous visitor can only reach what
`sql/06-shop.sql` exposes:

| Page | What the customer sees |
| --- | --- |
| `shop.html` | Hero banner, categories, featured products, search, all products |
| `shop-products.html` | Full catalogue with category chips, search and sorting |
| `shop-product.html?id=…` | Photo, description, brand, price, stock state, quantity, related items |
| `shop-cart.html` | Cart with quantity controls and the running total incl. delivery |
| `shop-checkout.html` | Name, phone, address, payment method → places the order |
| `shop-order.html?no=…` | Receipt with the order number (printable) |
| `shop-track.html` | Order status from the order number + phone |
| `shop-wishlist.html` | Products saved on this device |
| `shop-contact.html` | Contact form, phone, address, social links |

Cart and wishlist live in `localStorage` (`ims.shop.cart`, `ims.shop.wish`), so they
survive a reload without an account. Prices are **never** taken from the browser:
`place_order()` re-reads every price in the database, checks the stock and the minimum
order, then stores the order. Nothing is charged at that point.

**Out of stock is not a choice.** The views never publish an exact quantity, only
`stock_state` (`in` / `low` / `out`), so "out" is a hard stop in three places, and each
one works without the others:

* the product card is dimmed (`.soldout`) and its picture and name are plain text instead
  of links, with a grey *Out of stock* label where the button was — there is nothing to tap;
* `buyable(p)` is checked inside `Store.addToCart()` itself, so a stale card, an old
  bookmark or the console cannot add the line either — it returns `false` and the page
  says *Out of stock*;
* the detail page shows a "sold out, save it to your wishlist" note and no quantity box.

A cart can still go stale (the browser kept it for days, a sale in the owner's app moved
the stock): `shop-cart.html` and `shop-checkout.html` call `Store.pruneCart()` before they
paint, which drops the lines that can no longer be bought and refreshes the prices, then
names what it removed (`shop.removedSoldOut`). With nothing left, checkout shows the empty
cart instead of the form. `place_order()` was already the last lock — the browser could
never order more than the stock.

**The order desk.** New orders appear in `shop-orders.html` (sidebar → Sell → Shop
orders). The list draws **ten rows a page** with a pager and asks the database for that
page (`.range()` + `count: "exact"`), so a shop with 3000 orders opens as fast as one
with 30; the status chips and the *24 order(s)* badge take their numbers from
`order_counts()`, not from the rows on screen, and the search / status chip are part of
the query. Nothing on the page scrolls inside a fixed box any more — the messages are
five a page with the same pager.

Each order has two ways to move:

* **automatic — the next step.** One arrow per row (and a button in the order detail)
  walks the line `new → confirmed → packed → delivered`; the same `set_order_status()`
  is behind the phone and the database, and `ShopStatus.next()` in `core.js` draws the
  arrow, so the two cannot disagree.
* **manual — set the status.** The pencil on a row opens every status with the blocked
  ones greyed out and explained, for what happened outside the app: the customer rang
  to cancel, the parcel came back, a status was clicked by mistake.

The rules live in one place, `can_set_order_status()` in `sql/08-rpc.sql`, with a copy
in `ShopStatus.can()` for the buttons:

* confirming a **not-yet-invoiced** order is still a sale: `set_order_status()` calls
  `confirm_order()`, so the stock leaves and the money is posted — one transaction, and
  a stock error rolls the status back too;
* an order that already has an invoice (`sale_id`) **only moves forward** — confirmed →
  packed → delivered; it is never cancelled and never sent back to `new`;
* an order without an invoice may be set to any of the five (that is the manual case);
* every manual change is written to the activity log with `old -> new`.

Run `sql/08-rpc.sql` after 01 … 07 to get `set_order_status()`, `order_counts()`,
`order_next_status()` and `can_set_order_status()`.

**Company profile.** `settings.html` → *Company profile* edits the company name, trade
name, mobile, website, address, slogan — and the **Logo URL** the sidebar shows (the same
tile preview is drawn under the field, so what you see is what the bar will show).

Settings is **a set of tabs, not one long page**: the rail on the left is a real tab list
(`role="tablist"`, arrow keys / Home / End work) and picking a tab shows only that
section. The address carries the tab (`settings.html#sec-backup` is a real deep link), so
a bookmark or a link in a chat still opens the right one. Each card keeps its own *Save*:

| Tab | What it holds |
|---|---|
| *Shop website* | name, banner, about, theme, open/closed — the view the public pages read |
| *Contact & delivery* | phone, WhatsApp, email, map, delivery charge, minimum order, social links |
| *Company profile* | name, trade name, mobile, website, address, slogan, logo |
| *Theme* | the palette and the type of the whole app and the storefront (see below) |
| *Invoice & currency* | document heading, invoice title, prefix, currency, VAT %, QR toggle |
| *Your account* | your role, the signed-in email, the app language, sign out |
| *Users & roles* | the people, inline role change, create / reset / delete, the permission grid |
| *Backup* | JSON + CSV download, upload & import |
| *Activity* | who did what: search, filter by action, sort, ten rows a page |
| *Password* | change your own password |
| *Database setup* | the health check and the stock-rule repair |

*Users & roles*, *Backup* and *Activity* used to be pages of their own; they are tabs now,
gated by their own permission (`users`, `backup`) — a role without it does not even see the
tab. The old `users.html` / `backup.html` / `activity.html` addresses still work: they
forward to their tab.
A backup file carries the users (profiles) and the roles (`role_permissions`) as well as
the business tables; passwords never leave Supabase Authentication, so after a restore
everyone signs in with the password they already have.

The two company forms are separate on purpose: a *Save* in the invoice card cannot write a
half-finished company name, and neither sends the language (that switch is in *Your
account* and applies at once). Below 900px the rail becomes a swipeable tab bar pinned
under the header — no sideways scroll, no card hidden behind it.
Run `sql/09-brand.sql` once to add the `logo_url` column; without it the field is
simply not saved and the sidebar keeps the initials.

**The menu is a tab strip too.** *Dashboard* is the home row at the top of the sidebar — it
is a page, not a section, so it never becomes a tab. Under it the sections are tabs stacked as a
column of full-width rows (*Inventory, Parties, Trade, Money, Reports, HRM*), and opening one
lists its own pages under it, the way a Settings tab shows its section — one panel at a time, so the 21 menu entries never make
one long list. Switching a tab is instant: it only redraws the sidebar, so no page is opened
and the page behind it keeps its place (arrow keys / Home / End walk the tabs); clicking the
open section again folds the panel back to the dashboard. Opening a page from another section
opens that section's tab, so the row you are on is always in the tab that is open.

**Theme.** `settings.html` → *Theme* sets what used to be hard-coded in `assets/app.css`:
the brand colour, the button fill, the sidebar (background, hover, text), the page and card
backgrounds, the text colours, the corner radius, the typeface, an extra font family and a
text size (85–130%). Every field is a CSS custom property, written on `<html>` by
`assets/theme.js` — so the sidebar, the buttons, the tables, the print sheets and the
storefront all follow one object. Five starting points (Indigo, Emerald, Rose, Amber,
Slate) fill the whole palette in one click; a blank field keeps the stylesheet's own value,
and *Default colours* goes all the way back. The draft repaints as you type and *Save* writes
it once, into `app_settings.theme` (`sql/11-theme.sql`); until that column exists the form
still shows and the app keeps its own colours. The shop reads the same object, so *Shop
website* no longer has a colour list of its own.

**Shop settings.** `settings.html` → *Shop website* edits the shop name, banner, about
text, phone / WhatsApp / email / address, delivery charge, minimum order, free-delivery
threshold, social links, theme colour and the "closed" switch. With the switch off the
shop shows the closed note and refuses new orders.

**Security.** A view in PostgreSQL is `security definer` by default — it reads its
base tables as the **owner** and ignores the visitor's row-level security. Supabase's
linter reports that as **Critical** (*Security Definer View*), and it is right: one
careless grant and a view becomes a back door. All three shop views
(`v_shop_products`, `v_shop_categories`, `v_shop_stats`) are therefore
**`security_invoker`**: a query through them runs with the caller's own rights, so the
policies below are the real boundary. `sql/10-shop-views.sql` moves an existing
database onto that (and `06-shop.sql` creates it that way).

The order matters, and it is the same in both files: **create the views first, switch
the property on afterwards.** `CREATE OR REPLACE VIEW` and `DROP`/`CREATE` never carry
the old reloption, so a switch made before the last create is quietly lost — that is
exactly how the linter kept reporting the finding after a run that looked fine. The
migration therefore sets it in a loop *after* the last create, retries with the
`= on` spelling, and then **reads `pg_class.reloptions` back and raises** if a view is
still definer, so a Critical finding can never be left behind silently.

An invoker view may only read what its caller may read, so:

* `products` / `categories` have a read grant for `anon`, and RLS narrows a product to
  `is_active = true` — the same filter the view applies anyway. Cost and the exact
  quantity are never in the view's column list;
* `v_shop_stats` no longer counts `shop_orders` (private to the owner). The public
  number is one row in `shop_stats`, kept by a trigger: a new order +1, a cancellation
  −1, never below zero;
* `app_settings` is **not** readable by a visitor at all (invoice prefix, VAT, company
  email). The shop takes its name and currency from `shop_settings`, which has its own
  public read policy.

What an anonymous visitor can do is short by design: read the three views and
`shop_settings`, and *call* four functions — `place_order`, `track_order` (needs the
number **and** the phone), `send_message`, `toggle_wishlist`. Every write goes through
those, and every one of them is `security definer` **on purpose** (it must check things
the visitor may not read) with `search_path` pinned. Supabase does not flag them; a
view, by contrast, has no reason to be definer at all.

## Backup

*Settings → Backup & activity* (`backup.html` forwards there) downloads either the whole
database as one JSON document (via the `backup_json()` function, every table — users
included) or a single table as CSV, and it also takes a backup **back in**:

* **Upload a backup** — a real file field (tap anywhere on the box, or drop a file on
  it) for a `.json` made by this page. The file is read in the browser and checked
  *before* any request: wrong app, broken JSON, or bigger than 25 MB is refused with a
  message, and nothing is written.
* the preview lists every table and how many rows it holds, with the total, so the
  wrong file is obvious before clicking *Import*.
* **Import** asks once, then writes table by table in chunks of 200 rows. Nothing is
  deleted: a row whose `id` already exists is **updated** (upsert `onConflict: id`), the
  rest are added; a table with no `id` (`app_settings`) is inserted. The result is
  reported as *n rows imported* or *ok imported / failed*.
* the import itself is written to the activity log, so the next person can see it.

The activity log on the same tab stays short: it draws **10 rows at a time** with a
pager (*Page 2 of 48*, Previous / Next), so the card never grows into an endless page and
no box inside the page scrolls on its own. Rows turn into *label → value* cards ≤700px,
the column heads sort on click, and the search / action filter are unchanged. The count
reads `10 / 480` rather than "items".

**Paging is one shared thing.** `pagerHTML()`, `pageSlice()`, `paintPager()` and
`wirePager()` in `core.js` draw and drive the pager, so *Activity log* and *Stock In /
Out → Recent movements* look and behave the same. Stock movements page **in the
database** (`.range(0, 9)` + `count: "exact"`), so the pager knows the real total
(`1–10 / 23`) without loading every row; the type chip, the date range and the search
are all part of that query, and each starts again at page 1. A search there filters on
the note plus every product whose name/SKU matches (`product_id.in.(…)`), because
`products(name,sku)` is a join and cannot be reached by `or()` on the movement row.
After a save the log jumps to page 1, where the new movement is.

## Page loads and the per-tab cache

Every page is a separate document, so nothing survives a click on a menu link unless it
is kept. The login, the role and its permissions, the company settings and the profile in
the top bar do not change between two pages of one session, and they used to be fetched
again on **every** page load — three round trips before a single product was shown.

They are now kept in `sessionStorage` for the tab, with a 5 minute expiry
(`CACHE_TTL` in `core.js`), and `Shell.boot()` starts them together instead of one after
the other. What is **not** cached: products, sales, purchases and every other business
table — a page still reads its own data fresh.

* the header (name, avatar, role badge) is painted from the cache at once, so it never
  appears empty while a request runs;
* `Settings.save()`, a role change (`Perm.load(true)`) and `clearCache()` write the new
  value back / drop it, so a stale copy cannot survive;
* `logout()` calls `clearCache()` — the next person must not inherit the previous role;
* the settings page's database health check (dozens of probes) runs once per tab and its
  answer is kept too; **Check again** starts over.

## The invoice heading

Two texts on the printed invoice/report come from **Settings → Company profile**
(`app_settings.invoice_title` and `app_settings.doc_heading`):

| Field | Where it appears | Blank means |
| --- | --- | --- |
| **Invoice title** (`invoice_title`) | top right of the invoice, where it says *Invoice* | *Invoice* / *ইনভয়েস* in the app language |
| **Heading above the name** (`doc_heading`) | a small uppercase line above the company name on an invoice **and** on a printed report (`reportSheet()`), e.g. *Sales Invoice* | nothing is printed |

The page `<h1>` in `invoice.html` (screen only, never printed) keeps the translated
*Invoice* and the invoice number. `Settings.save()` retries without a column the database
does not know yet, so the rest of the form still saves on a database that has not run
`sql/01-schema.sql` — run it once to add the two columns.

## Printing

A sale invoice (`invoice.html`) prints on its own sheet: company header, the items, the
totals, the QR code and the signature line.

**Stock report** (*Stock report* → Print) uses the same sheet. It is not a screenshot of
the page: the company header comes from Settings, the table is the rows you filtered
(product-wise or supplier-wise, search, low stock only, out of stock only), the totals and
the summary (units, stock cost, stock retail) are below it, then the footer note and the
signature line. Sidebar, toolbar and buttons never reach the paper.

The helpers live in `assets/core.js`: `reportSheet({ title, subtitle, meta, sections,
summary, note })` builds the sheet from the invoice styles, `printHTML(html, title)` prints
it in a hidden iframe once the stylesheet and fonts are ready. Any report page can use them
with three lines — `reports.html` still prints its own page.

## Language

The whole interface is available in **English** and **বাংলা**. The language switch is
in the top bar (and on the login page). Both are the same control — `.lang-select`, one
shared rule in `app.css` — so the button looks identical before and after signing in: a
compact dropdown, `width: auto` (the base `select` rule is 100% wide, which used to make
the login one look like a form field), and in English + বাংলা only. The choice is stored in
`localStorage` (`ims.lang`) and the company default is in settings.

## QR invoice

Invoices carry a QR code with the invoice URL, so the customer can open the bill on
a phone. It is drawn client-side by `vendor/qrcode.js` (MIT, Kazuhiko Arase) — no
network call, no CDN. Toggle it in settings.

## Troubleshooting

**The ☰ menu does nothing on a phone** (fixed) — two things were wrong, both in the old
listener: a document `click` handler closed the drawer for any tap outside the sidebar,
and the ☰ button is outside the sidebar, so it opened and closed in the same tap; the
backdrop was a `body::after`, which painted over the drawer's own links, so a tap never
reached them. Now `Drawer` in `core.js` owns it (`open/close/toggle/wire`): one real
`#navScrim` element inserted only while open, `z-index` 35 under the drawer's 45 (and the
shop header goes to 50 while open), `Esc` closes, a resize to desktop clears it. If a
phone still shows a dead button, hard-reload so the old `core.js` is out of the cache.

**"column products.cost does not exist"** (or any other *column* error) — your
database was created with an older copy of the schema. Re-run `sql/01-schema.sql`:
the file now contains an *upgrade* block (`alter table … add column if not exists`)
that adds every missing column to tables that already exist. It is safe to run again.

**"new row for relation "products" violates check constraint "products_quantity_check"**
(on *New sale* / POS, usually when the last pieces go) — an older install has a `CHECK`
on `products` written as `quantity > 0`, so the sale that takes the stock to **0** is
refused. 0 is a normal state (out of stock, you can buy it again), and the app never goes
below 0 because `save_sale()` refuses to sell more than there is.

**The fix is in `sql/02-stock-trigger.sql`, not in `01`.** `relax_stock_check()` there
rewrites exactly that bound — `> 0` becomes `>= 0` (and the reversed `0 < quantity`
becomes `0 <= quantity`), any other bound in the same CHECK (e.g. `quantity < 1000`) is
kept, and a healthy database is left untouched. `01-schema.sql` creates the *new* tables'
rule already relaxed, but **nothing in 01 changes a CHECK that already exists**, so
re-running 01 on an old database leaves the error in place. (The in-app message used to
send you to `01-schema.sql`; it now names `02` — verified on a real Postgres, see below.)

Three ways to fix it — and the app offers the first one by itself:

* **The error card, on the page where the sale failed.** Any `23514` that names a
  stock/quantity CHECK brings up a small card (`.stock-fix`, bottom-right, every width)
  with **Allow 0 (out of stock)**. One click calls `relax_stock_check()` and then
  **re-runs the sale that failed**, so the sale goes through without retyping the
  cart — `sell.html`, `pos.html`, `shop-orders.html` (the confirm) and
  `shop-checkout.html` all store the exact call they just made in `window.stockRetry`.
  If the function is not installed yet the card stays open and names the file to run.
  A CHECK on any other table keeps the plain message and no card.
* **Settings → Database health** shows *"Stock rule blocks the last unit"* with the
  same button — it calls `relax_stock_check()` and re-checks the page. Opening
  Settings itself only *reads* (`stock_check_report()`), it never writes.
* **SQL editor** (if the button says the function is missing — that means 02 was never
  run): run `sql/02-stock-trigger.sql`, which relaxes the CHECK itself at the end, or
  just `select public.relax_stock_check();`.

The same rule is what stops a **shop order** from being confirmed: `confirm_order()` →
`save_sale()` has to bring the stock down, so the last unit of anything fails there too
(and the shop order page shows the same message). Since this fix the toast says the same
in the app language instead of showing the raw Postgres text. To see what the constraint
currently says:

```sql
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conrelid = 'public.products'::regclass and contype = 'c';
-- or: select public.stock_check_report();   -- [] / {} means all good
```

**\"null value in column \"qty\" of relation \"stock_movements\" violates not-null
constraint\"** (on *New purchase*, *New invoice*, or a POS sale) — a line was sent with a
blank quantity. Since this fix the page catches it first: *"Every line needs a product and
a quantity greater than zero (line 3)"*, and `save_purchase()` / `save_sale()` refuse the
same thing in SQL with a readable message instead of a null insert. Nothing was saved, so
just fill the quantity in and press Save again.

**"null value in column \"quantity\" of relation \"stock_movements\" violates not-null
constraint"** (on *Complete sale order*, *New sale* or POS) — not a blank box. An older
copy of the schema wrote the movement quantity into a `quantity` column, the app writes
`qty`; that old column is `NOT NULL` **without a default**, so every insert failed.
Fixed in three places, all safe to re-run:

* `sql/01-schema.sql` gives such a `quantity` column `DEFAULT 0` (and fills the old rows);
* `sql/03-functions.sql` adds `stock_move()`, the one function that writes a movement for
  a sale, a purchase and a manual entry — it fills both `qty` and `quantity`;
* `sql/02-stock-trigger.sql` keeps the two columns equal in the trigger and in
  `fix_legacy_movements()`.

Run `sql/01-schema.sql`, `sql/02-stock-trigger.sql` and `sql/03-functions.sql`, then save
the sale again.

If it still happens with a quantity filled in, the database has an extra `NOT NULL`
column on `stock_movements` that this schema does not know about (an older install):

```sql
select * from public.stock_columns();      -- the real columns of your stock tables
```

Re-run `sql/01-schema.sql` (it adds every column of the current schema) or give that
column a default. `select public.add_stock_movement(<product_id>, 'IN', <qty>);` writes one
movement and, if a NOT NULL column is still missing, names it in the error.

**"A database table is missing"** — a whole table is absent. Run `sql/01-schema.sql`
(or `sql/06-shop.sql` for the shop pages: it is the file that creates `shop_orders`,
`shop_messages` and the `v_shop_*` views — the message names it for you).

**"Could not find the function public.create_user"** — run `sql/07-users.sql`. The same
file adds `password_hash`, `must_change_pw` and `last_login_at` to `profiles`; without
it `users.html` can only link logins that already exist in Supabase Authentication.

The upgrade block is generated from the `create table` statements in the same file:
it adds **every column of every table** (`add column if not exists`), so a database
created by any older version of this project ends up identical to a fresh one. It is
regenerated whenever the schema changes, and it is checked statement by statement
against both a fresh database and an old one.

**"A database function is missing"** — the message now names the file, e.g.
*"Run sql/04-accounts.sql"* for `post_account_tx`. Invoice / purchase saving lives in
`sql/03-functions.sql`; the account posting functions (`post_account_tx`, the triggers)
and everything with `account_id` live in `sql/04-accounts.sql`. The Settings page lists
each missing object with its file next to it.

`sql/03-functions.sql` runs on a database that has never seen `sql/04-accounts.sql`:
`save_sale` / `save_purchase` only write `account_id` when that column exists. The order
above is still the right one, because the account pages need `04`.

**Stock does not change after a sale** — the trigger is missing. Run
`sql/02-stock-trigger.sql`. If the upgrade had to add `stock_movements.qty` to an old
table, the rows created before that got a temporary value; run
`select public.fix_legacy_movements();` once, then `select public.recalc_all_stock();`.

**"ERROR: 42703: column \"reference_type\" does not exist"** while running the SQL — the
statement order was wrong in an older copy of the file (an index was created before the
column existed). Fixed: every index now sits *after* the upgrade block, and the whole
file is checked statement by statement against both a fresh and an existing database.

`settings.html` → *Database setup* lists exactly what is missing (table, view, column
or function), so you can tell which file to run.

## Files

```
assets/app.css     design system (layout, cards, tables, forms, POS, print)
assets/shop.css    storefront styles (hero, product cards, cart, checkout, footer)
assets/shop.js     storefront: shop settings, cart + wishlist storage, product cards
assets/i18n.js     every English + বাংলা string
assets/core.js     Supabase client, helpers, toasts, modals, settings, QR drawing
assets/shell.js    sidebar + topbar shared by all pages, and the in-place router
assets/theme.js    one palette for the app and the shop (CSS custom properties)
assets/activity.js Settings -> Activity: the log of who did what
vendor/qrcode.js   QR code generator (MIT)
sql/               database schema, triggers and functions
harness/           node checks (jsdom for the pages, PGlite for the SQL); see below
```

## Tests

`harness/` holds the checks used while fixing bugs. They need Node 18+ and one
`npm i` inside the folder (`node_modules`, `package.json` and the lock file are
git-ignored, so nothing is added to the site):

```
cd harness && npm i
node app-checks.mjs     # every script parses, i18n en/bn parity, error messages
node stock-check.mjs    # the stock CHECK, against a real Postgres (PGlite)
node stock-fix.mjs      # the "Allow 0" card: appears, fixes, repeats the sale
node settings-sections.mjs  # every Settings tab, the panel it opens, and its own Save
node nav-router.mjs     # a sidebar click opens the page in place (no reload), and how it answers
```

`nav-router.mjs` boots the real `dashboard.html` in jsdom, then clicks the real
sidebar links: the address changes with the History API, the view is swapped, the
next page's own script runs and its data is read again — and a page already
visited is served from the copy in hand, with no second fetch. It also holds
Back/Forward, the "you clicked the page you are on" case, pages that must stay a
real visit (the public shop) and the language switch.

`stock-check.mjs` runs `sql/01…03` on an empty database, puts the old strict
`CHECK (quantity > 0)` back, and proves the sale of the last unit fails until
`relax_stock_check()` runs — then that the same sale passes, that selling more than
the stock still fails, and that the stock never goes below 0.

## Deploying

It is a static site: serving the folder is enough (GitHub Pages, Netlify, Cloudflare
Pages, or the Cloudflare Worker already connected to this repo). Only
`https://cdn.jsdelivr.net` is fetched externally, for the Supabase JS client and the
two web fonts.
