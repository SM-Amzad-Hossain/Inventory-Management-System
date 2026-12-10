/* "P003 was 26, now it is 24, and no sale says why." Run: cd harness && node stock-audit.mjs
   The repo's sql files against a real Postgres (PGlite, pg 16):
   the guard that refuses a direct write of products.quantity, and the audit
   trail that says which change moved a number. */
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";

const R = new URL("..", import.meta.url).pathname;
const read = (f) => fs.readFileSync(R + "/sql/" + f, "utf8");
let pass = 0, fail = 0;
const check = (n, ok, x) => {
  ok ? (pass++, console.log("  ok   " + n)) : (fail++, console.log("  FAIL " + n + (x ? "  -> " + x : "")));
};
const attempt = async (fn) => {
  try { return { ok: true, value: await fn() }; }
  catch (e) { return { ok: false, error: e.message }; }
};

async function fresh() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid());
    create or replace function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  `);
  for (const f of ["01-schema.sql", "02-stock-trigger.sql", "03-functions.sql", "13-fix-sale-stock.sql", "14-stock-audit.sql"]) {
    const r = await attempt(() => db.exec(read(f)));
    check(f + " runs", r.ok, r.error);
  }
  return db;
}
const qty = async (db, id) => Number((await db.query("select quantity from public.products where id=$1", [id])).rows[0].quantity);
const sell = (db, id, n) => db.query("select public.save_sale($1::jsonb,$2::jsonb)", [
  JSON.stringify({ total: 25 * n, paid: 0, payment_method: "credit" }),
  JSON.stringify([{ product_id: id, name: "Box", qty: n, price: 25, total: 25 * n }])
]);

console.log("\n== the number can only move through a movement ==");
const db = await fresh();
await db.query("insert into public.products (name, sku, price, cost, quantity) values ('Box','P003',25,20,0)");
const init = await attempt(() => db.query("insert into public.stock_movements (product_id,type,qty,note) values (1,'IN',26,'opening stock')"));
check("an opening movement of 26 puts 26 on the shelf", init.ok && (await qty(db, 1)) === 26, String(await qty(db, 1)));

/* the reported symptom, by hand: 26 -> 24 with nothing behind it */
const direct = await attempt(() => db.query("update public.products set quantity = 24 where id = 1"));
check("writing products.quantity directly is refused", !direct.ok, direct.ok ? "it went through" : "");
check("…with a message that says what to do instead",
  /movement|Stock In|add_stock_movement/.test(direct.error || ""), direct.error);
check("…and the product kept 26", (await qty(db, 1)) === 26, String(await qty(db, 1)));

const meta = await attempt(() => db.query("update public.products set price = 25, cost = 20, name = 'Box ' where id = 1"));
check("every other column still edits normally", meta.ok, meta.error);
check("…and the quantity did not move", (await qty(db, 1)) === 26, String(await qty(db, 1)));

console.log("\n== the history says what moved a number ==");
await sell(db, 1, 1);
check("the sale took exactly one (26 -> 25)", (await qty(db, 1)) === 25, String(await qty(db, 1)));
const hist = (await db.query("select * from public.stock_history(1)")).rows;
check("two changes are on the record", hist.length === 2, JSON.stringify(hist.map((h) => h.delta)));
const [last, first] = hist;
check("newest first: the sale, -1", Number(last.delta) === -1 && Number(last.qty_before) === 26 && Number(last.qty_after) === 25,
  JSON.stringify(last));
check("…and it names the movement that caused it", /OUT/.test(last.context || ""), last.context);
check("the opening stock: 0 -> 26, +26", Number(first.delta) === 26 && first.context && /opening stock/.test(first.context),
  JSON.stringify(first));
check("both are 'movement'", hist.every((h) => h.kind === "movement"), hist.map((h) => h.kind).join(","));

console.log("\n== a deliberate repair is on the record as one ==");
await db.query("select public.recalc_all_stock()");
const after = (await db.query("select * from public.stock_history(1)")).rows;
check("recalc_all_stock() moved nothing (the number was already right)", after.length === 2, String(after.length));
/* a real correction: 25 in the shelf, one unit more in the log */
await db.query("insert into public.stock_movements (product_id,type,qty,note) values (1,'IN',1,'count fix')");
check("a Stock In of 1 takes 25 -> 26", (await qty(db, 1)) === 26, String(await qty(db, 1)));
/* now sabotage the past: a movement deleted by hand leaves the number behind */
await db.query("delete from public.stock_movements where note = 'count fix'");
check("deleting that movement puts it back to 25", (await qty(db, 1)) === 25, String(await qty(db, 1)));
check("the log shows the +1 and the -1 as movements (the delete is a movement rollback)",
  (await db.query("select count(*)::int n from public.stock_history(1)")).rows[0].n === 4);

console.log("\n== a database that was already wrong: the backfill ==");
{
  /* the reported database, built the way it happened: a trigger existed later
     than the numbers, so the product carries 24 while its movements say 25 */
  const db2 = await fresh();
  await db2.query("insert into public.products (name, sku, price, quantity) values ('Box','P003',25,0)");
  await db2.query("insert into public.stock_movements (product_id,type,qty,note) values (1,'IN',26,'opening')");
  /* the way it happened: that database had no guard when the number was written */
  await db2.exec("alter table public.products disable trigger products_quantity_guard");
  await db2.query("update public.products set quantity = 24 where id = 1");
  await db2.exec("alter table public.products enable trigger products_quantity_guard");
  check("the product now says 24 while its movements add up to 26", (await qty(db2, 1)) === 24);
  /* even with the guard off (that is the older database), the recorder saw the
     write and marked it: it is not a movement, it is a number that appeared */
  const direct = (await db2.query("select * from public.stock_audit where kind = 'direct'")).rows;
  check("the direct write was recorded as 'direct' the moment it happened", direct.length === 1,
    JSON.stringify(direct));
  const n = (await db2.query("select public.stock_audit_backfill() as n")).rows[0].n;
  /* the movements and the gap are already on the record: the backfill has
     nothing left to add, which is what a second run must always say */
  check("…so the backfill has nothing to add on a database that ran 14 before", Number(n) === 0, String(n));
  const gap = (await db2.query("select * from public.stock_unexplained()")).rows;
  check("…and the missing 2 is on the record as 'direct' (no movement behind it)",
    gap.length === 1 && Number(gap[0].delta) === -2 && gap[0].kind === "direct", JSON.stringify(gap));
  check("…so — where did 2 pieces go? — the answer is a row, not a guess",
    Number(gap[0].qty_before) === 26 && Number(gap[0].qty_after) === 24, JSON.stringify(gap[0]));
  check("running the backfill again adds nothing", Number((await db2.query("select public.stock_audit_backfill() as n")).rows[0].n) === 0);
  check("stock_changes() lists it too", (await db2.query("select * from public.stock_changes(10)")).rows.length >= 1);
  await db2.close();
}

console.log("\n== the app can reach it ==");
{
  const settings = fs.readFileSync(R + "settings.html", "utf8");
  check("Settings -> Database has a Stock history card", /stock_changes/.test(settings) && /set\.auditTitle/.test(settings));
  check("…and can backfill a database that has no history yet", /stock_audit_backfill/.test(settings));
  const stock = fs.readFileSync(R + "stock.html", "utf8");
  check("the Stock page shows the history", /stock_changes/.test(stock) && /stock\.historyTitle/.test(stock));
  const products = fs.readFileSync(R + "products.html", "utf8");
  check("a product's edit panel shows where its number came from", /stock_history/.test(products) && /qtyTrail/.test(products));
  const css = fs.readFileSync(R + "assets/app.css", "utf8");
  check("a change with no movement is marked, not hidden", /tr\.row-warn/.test(css) && /\.qty-trail/.test(css));
  const i18n = fs.readFileSync(R + "assets/i18n.js", "utf8");
  for (const k of ["set.auditTitle", "set.audit_direct", "stock.historyTitle", "products.qtyTrail"]) {
    check(k + " exists in both languages", (i18n.match(new RegExp('"' + k.replace(".", "\\.") + '":', "g")) || []).length === 2);
  }
  const readme = fs.readFileSync(R + "README.md", "utf8");
  check("README lists sql/14 in the setup order", /sql\/14-stock-audit\.sql/.test(readme));
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
