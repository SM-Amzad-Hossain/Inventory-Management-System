/* "One sale, one stock out": the database must keep one movement per invoice
   line whatever writes it. Run: cd harness && node sale-one-movement.mjs
   sql 01, 02, 03, 13, 14, 15 against a real Postgres (PGlite, pg 16). */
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

async function fresh(files = ["01-schema.sql", "02-stock-trigger.sql", "03-functions.sql",
  "13-fix-sale-stock.sql", "14-stock-audit.sql", "15-one-movement-per-line.sql"]) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid());
    create or replace function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  `);
  for (const f of files) {
    const r = await attempt(() => db.exec(read(f)));
    check(f + " runs", r.ok, r.error);
  }
  return db;
}
const qty = async (db, id) =>
  Number((await db.query("select quantity from public.products where id=$1", [id])).rows[0].quantity);
const sell = (db, id, n, name = "Box") => db.query("select public.save_sale($1::jsonb,$2::jsonb)", [
  JSON.stringify({ total: 25 * n, paid: 0, payment_method: "credit" }),
  JSON.stringify([{ product_id: id, name, qty: n, price: 25, total: 25 * n }])
]);

console.log("\n== a sale of one takes one, every time ==");
const db = await fresh();
await db.query("insert into public.products (name, sku, price, quantity) values ('Box','P003',25,0), ('Pipe','P001',10,0)");
await db.query("insert into public.stock_movements (product_id,type,qty,note) values (1,'IN',26,'opening'), (2,'IN',10,'opening')");
check("Box starts at 26", (await qty(db, 1)) === 26, String(await qty(db, 1)));

for (let i = 1; i <= 3; i++) {
  const r = await attempt(() => sell(db, 1, 1));
  check("sale " + i + " of 1 goes through", r.ok, r.error);
  check("…Box is " + (26 - i), (await qty(db, 1)) === 26 - i, String(await qty(db, 1)));
}
check("three sales of one took exactly three", (await qty(db, 1)) === 23, String(await qty(db, 1)));
const per = (await db.query(`select reference_id, count(*)::int n, sum(qty)::int q
                               from public.stock_movements
                              where reference_type='sale' and product_id=1
                              group by reference_id`)).rows;
check("…and each sale has exactly one OUT movement of 1",
  per.every((r) => Number(r.n) === 1 && Number(r.q) === 1), JSON.stringify(per));

console.log("\n== a second writer cannot make it leave twice ==");
/* an older install with a trigger on sale_items, or a page inserting the
   movement itself: the ledger refuses the duplicate and corrects the number */
const s = (await db.query("select id from public.sales order by id desc limit 1")).rows[0].id;
const dup = await attempt(() => db.query(
  "insert into public.stock_movements (product_id,type,qty,note,reference_type,reference_id) values (1,'OUT',5,'extra','sale',$1)", [s]));
check("a second OUT for the same invoice line is written but emptied",
  dup.ok, dup.error);
check("…so the shelf did not move", (await qty(db, 1)) === 23, String(await qty(db, 1)));
check("…the ledger still has one row per sale line",
  Number((await db.query("select count(*)::int n from public.stock_movements where reference_type='sale' and reference_id=$1", [s])).rows[0].n) === 1);

/* a writer that sends the wrong number: the invoice wins */
const wrong = await attempt(() => db.query(
  "insert into public.stock_movements (product_id,type,qty,note,reference_type,reference_id) values (2,'OUT',9,'wrong','sale',null)"));
check("a movement with no reference is taken as typed (a manual Stock Out)", wrong.ok, wrong.error);
check("…and takes exactly what it says", (await qty(db, 2)) === 1, String(await qty(db, 2)));

/* the invoice's own line of 3: a writer sending 3 gets 3, not 1 */
const three = await db.query("insert into public.products (name, price, quantity) values ('Cable','5',0)");
await db.query("insert into public.stock_movements (product_id,type,qty) values (3,'IN',20)");
const sold = await db.query("select public.save_sale($1::jsonb,$2::jsonb) as r", [
  JSON.stringify({ total: 15, paid: 0, payment_method: "credit" }),
  JSON.stringify([{ product_id: 3, name: "Cable", qty: 3, price: 5, total: 15 }])
]);
const sid = sold.rows[0].r.id;
check("a sale of 3 took 3", (await qty(db, 3)) === 17, String(await qty(db, 3)));
await attempt(() => db.query(
  "insert into public.stock_movements (product_id,type,qty,note,reference_type,reference_id) values (3,'OUT',1,'retry','sale',$1)", [sid]));
check("a retry of that sale does not take another 1", (await qty(db, 3)) === 17, String(await qty(db, 3)));

console.log("\n== the ledger report and the writer audit ==");
const rep = (await db.query("select * from public.stock_ledger_report()")).rows;
check("every invoice line says sold = moved", rep.every((r) => Number(r.sold) === Number(r.moved) && r.ok === true),
  JSON.stringify(rep.filter((r) => !r.ok)));
check("…and exactly one movement row each", rep.every((r) => Number(r.rows_out) === 1),
  JSON.stringify(rep.map((r) => r.rows_out)));
const trg = (await db.query("select * from public.stock_triggers()")).rows;
check("the triggers on the stock tables are listed", trg.length >= 3, JSON.stringify(trg.map((t) => t.trigger_name)));
check("…each with the function behind it", trg.every((t) => !!t.function_name));
check("…and the four we install are recognised as ours",
  ["apply_stock_movement", "products_quantity_guard", "record_stock_audit", "stock_movement_one_per_line"]
    .every((f) => trg.some((t) => t.function_name === f && t.from_our_sql === true)),
  JSON.stringify(trg.filter((t) => !t.from_our_sql).map((t) => t.function_name)));

console.log("\n== a database with an extra writer from an older install ==");
{
  const db2 = await fresh(["01-schema.sql", "02-stock-trigger.sql", "03-functions.sql"]);
  /* the bad trigger an old install could carry: every sale line takes its qty
     AND an extra one - two writers, the reported symptom */
  await db2.exec(`
    create or replace function public.old_sale_stock() returns trigger language plpgsql as $$
    begin
      insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id)
      values (new.product_id, 'OUT', new.qty, 'old trigger', 'sale', new.sale_id);
      insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id)
      values (new.product_id, 'OUT', new.qty, 'old trigger, twice', 'sale', new.sale_id);
      return new;
    end $$;
    drop trigger if exists old_sale_stock on public.sale_items;
    create trigger old_sale_stock after insert on public.sale_items
      for each row execute function public.old_sale_stock();
  `);
  await db2.query("insert into public.products (name, price, quantity) values ('Box', 25, 0)");
  await db2.query("insert into public.stock_movements (product_id,type,qty) values (1,'IN',10)");
  const before = await attempt(() => sell(db2, 1, 1));
  check("with two writers the sale still goes through", before.ok, before.error);
  const wrong = await qty(db2, 1);
  check("…and the shelf is over-counted (the bug is reproduced)", wrong === 7, String(wrong));
  /* now install the guard: the next sale cannot double again */
  await db2.exec(read("15-one-movement-per-line.sql"));
  await sell(db2, 1, 1);
  check("after sql/15 the next sale takes exactly one", (await qty(db2, 1)) === wrong - 1,
    wrong + " -> " + (await qty(db2, 1)));
  const bad = (await db2.query("select * from public.stock_ledger_report()")).rows.filter((r) => !r.ok);
  check("…and the old sales are the only ones the report has to complain about", bad.length >= 1,
    JSON.stringify(bad.map((r) => r.sold + "/" + r.moved)));
  /* and the repair from sql/13 clears the past */
  await db2.exec(read("13-fix-sale-stock.sql"));
  await db2.query("select public.fix_double_sale_stock()");
  const after = (await db2.query("select * from public.stock_ledger_report()")).rows;
  check("the repair brings the old sales in line with their invoices",
    after.every((r) => Number(r.sold) === Number(r.moved)), JSON.stringify(after.filter((r) => !r.ok)));
  check("…and the shelf now says 8 (10 sold-in, 2 genuinely sold)",
    (await qty(db2, 1)) === 8, String(await qty(db2, 1)));
  await db2.close();
}

console.log("\n== the app can show it ==");
{
  const settings = fs.readFileSync(R + "settings.html", "utf8");
  check("Settings can list the writers of the stock", /stock_triggers/.test(settings));
  check("…and the line-by-line ledger", /stock_ledger_report/.test(settings));
  const i18n = fs.readFileSync(R + "assets/i18n.js", "utf8");
  for (const k of ["set.writersTitle", "set.writersOk", "set.ledgerTitle"]) {
    check(k + " exists in both languages",
      (i18n.match(new RegExp('"' + k.replace(/\./g, "\\.") + '":', "g")) || []).length === 2);
  }
  const readme = fs.readFileSync(R + "README.md", "utf8");
  check("README lists sql/15 in the setup order", /sql\/15-one-movement-per-line\.sql/.test(readme));
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
