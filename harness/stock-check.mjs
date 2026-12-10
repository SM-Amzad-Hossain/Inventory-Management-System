/* Verify the stock CHECK against a real Postgres (PGlite, pg 16) using the
   repo's own sql files.  Run: cd harness && node stock-check.mjs */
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
  catch (e) { return { ok: false, error: e.message, constraint: e.constraint }; }
};
const allowsZero = (def) => /(quantity\s*>=\s*\(?\s*0|\(?\s*0\s*\)?[^<]*<=\s*quantity)/.test(def || "");

async function fresh() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid());
    create or replace function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  `);
  return db;
}
const defOf = async (db) =>
  (await db.query(`select pg_get_constraintdef(oid) def from pg_constraint
    where conrelid = 'public.products'::regclass and conname = 'products_quantity_check'`)).rows[0]?.def;
const qtyOf = async (db, id) =>
  Number((await db.query("select quantity from public.products where id = $1", [id])).rows[0].quantity);
const sell = (db, productId, qty) =>
  db.query("select public.save_sale($1::jsonb, $2::jsonb) as r", [
    JSON.stringify({ customer_name: "Walk in", subtotal: 100 * qty, discount: 0, vat: 0,
                     total: 100 * qty, paid: 100 * qty, payment_method: "cash" }),
    JSON.stringify([{ product_id: productId, name: "P001", qty, price: 100, total: 100 * qty }])
  ]);

async function scenario(label, constraintDef) {
  console.log("\n== " + label + ": " + constraintDef + " ==");
  const db = await fresh();
  for (const f of ["01-schema.sql", "02-stock-trigger.sql", "03-functions.sql"]) {
    const r = await attempt(() => db.exec(read(f)));
    check(f + " runs", r.ok, r.error);
  }
  await db.exec(`alter table public.products drop constraint if exists products_quantity_check;
                 alter table public.products add constraint products_quantity_check ${constraintDef};`);
  check("the strict rule is in place", !!(await defOf(db)));
  check("it does not allow 0 yet", !allowsZero(await defOf(db)));

  const made = await attempt(() =>
    db.query("insert into public.products (name, price, quantity) values ('P001', 100, 1)"));
  check("P001 has one unit", made.ok, made.error);

  const report = (await db.query("select public.stock_check_report() as r")).rows[0].r;
  check("stock_check_report() names the rule (read-only)", !!report && report.length > 0, JSON.stringify(report));

  const before = await attempt(() => sell(db, 1, 1));
  check("selling the last unit is refused", !before.ok && /products_quantity_check/.test(before.error),
        before.ok ? "sold!" : before.error);

  const fixed = (await db.query("select public.relax_stock_check() as r")).rows[0].r;
  check("relax_stock_check() reports the change", !!fixed && fixed.length > 0, JSON.stringify(fixed));
  check("the rule now allows 0", allowsZero(await defOf(db)), await defOf(db));
  check("the report is empty afterwards",
        (await db.query("select public.stock_check_report() as r")).rows[0].r.length === 0);
  check("re-running relax_stock_check() changes nothing",
        (await db.query("select public.relax_stock_check() as r")).rows[0].r.length === 0);

  const after = await attempt(() => sell(db, 1, 1));
  check("the same sale now goes through", after.ok, after.error);
  check("the stock reached 0", (await qtyOf(db, 1)) === 0, String(await qtyOf(db, 1)));

  const over = await attempt(() => sell(db, 1, 1));
  check("selling more than there is is still refused", !over.ok && /Not enough stock/.test(over.error),
        over.ok ? "sold!" : over.error);
  check("and the stock never went below 0", (await qtyOf(db, 1)) === 0, String(await qtyOf(db, 1)));

  const zero = await attempt(() => db.query("insert into public.products (name, price) values ('P002', 50)"));
  check("a product can be created with 0 stock (the default)", zero.ok, zero.error);
  const restock = await attempt(() =>
    db.query(`insert into public.stock_movements (product_id, type, qty)
              select id, 'IN', 5 from public.products where name = 'P002'`));
  check("a restock works", restock.ok, restock.error);

  // 02 alone repairs a database that is still strict (its DO block at the end)
  /* a deliberate correction (the repair path in sql/02 sets this flag) */
  await db.exec(`select set_config('ims.stock_ok', '1', true);
                 update public.products set quantity = 1 where quantity < 1;
                 select set_config('ims.stock_ok', '0', true);
                 alter table public.products drop constraint products_quantity_check;
                 alter table public.products add constraint products_quantity_check ${constraintDef};`);
  const rerun = await attempt(() => db.exec(read("02-stock-trigger.sql")));
  check("re-running 02-stock-trigger.sql repairs a strict rule by itself", rerun.ok, rerun.error);
  check("…and the rule now allows 0 again", allowsZero(await defOf(db)), await defOf(db));
  await db.close();
}

await scenario("the reported rule", "check (quantity > 0)");
await scenario("the reversed spelling", "check (0 < quantity)");
await scenario("a rule with a second bound", "check (quantity > 0 and quantity < 1000)");

console.log("\n== the message the user sees ==");
const i18n = fs.readFileSync(R + "/assets/i18n.js", "utf8");
const en = i18n.match(/"err\.stockCheck":\s*"([^"]+)"/)[1];
const bnAll = i18n.match(/"err\.stockCheck":\s*"([^"]+)"/g);
check("the hint names sql/02-stock-trigger.sql (the file with the fix)", /sql\/02-stock-trigger\.sql/.test(en), en);
check("the hint no longer names 01-schema.sql", !/01-schema\.sql/.test(en), en);
check("both languages carry the hint", bnAll.length === 2);
check("01-schema.sql points the reader at 02", /02-stock-trigger\.sql/.test(read("01-schema.sql")));

const core = fs.readFileSync(R + "/assets/core.js", "utf8");
check("core.js names 02 in the CHECK branch", /02-stock-trigger\.sql/.test(core));

/* ---------------------------------------------------------------- quantity
   "One sale of 1 took 10 off the stock." The rule is one unit in, one unit
   sold, one unit off: the movement carries the line's own qty, and the
   trigger applies exactly that number - never a bigger one, never the line
   before it. These run the repo's own save_sale() against a real Postgres. */
console.log("\n== a sale moves exactly what it sold ==");
{
  const db = await fresh();
  for (const f of ["01-schema.sql", "02-stock-trigger.sql", "03-functions.sql"]) {
    const r = await attempt(() => db.exec(read(f)));
    check(f + " runs", r.ok, r.error);
  }
  const stock = async (id) =>
    Number((await db.query("select quantity from public.products where id = $1", [id])).rows[0].quantity);
  await db.query("insert into public.products (name, sku, price, quantity) values ('A','A1',100,100), ('B','B1',20,50)");

  const one = await attempt(() => sell(db, 1, 1));
  check("a sale of 1 goes through", one.ok, one.error);
  check("…and takes exactly 1 off the stock", (await stock(1)) === 99, String(await stock(1)));
  const mov = (await db.query("select type, qty from public.stock_movements order by id desc limit 1")).rows[0];
  check("…the movement says 1, not 10", Number(mov.qty) === 1 && mov.type === "OUT", JSON.stringify(mov));

  const four = await attempt(() => sell(db, 1, 4));
  check("a sale of 4 takes 4", four.ok && (await stock(1)) === 95, String(await stock(1)));

  /* two lines: the second must move by its own qty, not the first one's */
  await db.query("select public.save_sale($1::jsonb, $2::jsonb)", [
    JSON.stringify({ customer_name: "X", discount: 0, vat: 0, total: 180, paid: 180, payment_method: "cash" }),
    JSON.stringify([
      { product_id: 1, name: "A", qty: 1, price: 100, total: 100 },
      { product_id: 2, name: "B", qty: 4, price: 20, total: 80 }
    ])
  ]);
  check("line 1 of a two-line sale moved by its own qty", (await stock(1)) === 94, String(await stock(1)));
  check("line 2 moved by its own qty, not the line above", (await stock(2)) === 46, String(await stock(2)));

  /* buy back in */
  const back = await attempt(() =>
    db.query("insert into public.stock_movements (product_id, type, qty) values (1, 'IN', 10)"));
  check("a stock-in of 10 adds exactly 10", back.ok && (await stock(1)) === 104, String(await stock(1)));

  /* deleting a sale rolls exactly its own movement back */
  await db.query("select public.delete_sale((select max(id) from public.sales))");
  check("deleting the sale puts back exactly what it took", (await stock(1)) === 105 && (await stock(2)) === 50,
    (await stock(1)) + " / " + (await stock(2)));

  /* the repair for a database that already carries the wrong number: the
     movements say ten times what was sold, and the products carry the result
     (the reported symptom, exactly) */
  const good1 = await stock(1), good2 = await stock(2);
  /* the movement is the wrong number, so the trigger already took 10 for 1 */
  await db.exec("update public.stock_movements set qty = qty * 10 where reference_type = 'sale'");
  const broken1 = await stock(1), broken2 = await stock(2);
  check("the wrong database really is wrong", broken1 !== good1 || broken2 !== good2, broken1 + " / " + broken2);
  const rep = await attempt(() => db.query("select * from public.repost_sale_stock()"));
  check("repost_sale_stock() runs", rep.ok, rep.error);
  check("…and puts the number back to what the invoices say",
    (await stock(1)) === good1 && (await stock(2)) === good2,
    broken1 + "/" + broken2 + " -> " + (await stock(1)) + "/" + (await stock(2)));
  check("…every movement now equals its invoice line",
    (await db.query(`select count(*)::int n from public.sale_items i
                      join public.stock_movements m on m.reference_type = 'sale' and m.reference_id = i.sale_id
                                                  and m.product_id = i.product_id
                     where m.type = 'OUT' and m.qty <> i.qty`)).rows[0].n === 0);
  check("…and running it again changes nothing",
    (await db.query("select * from public.repost_sale_stock()")).rows.every((r) => Number(r.stock_before) === Number(r.stock_now)));

  /* the read-only report says the same thing, and writes nothing */
  const before = await stock(1);
  const rep2 = await attempt(() => db.query("select * from public.sale_stock_report()"));
  check("sale_stock_report() runs", rep2.ok, rep2.error);
  check("…sold and moved agree on every line",
    (rep2.value.rows || []).every((r) => Number(r.sold) === Number(r.moved)), JSON.stringify(rep2.value && rep2.value.rows[0]));
  check("…and reading it changes no stock", (await stock(1)) === before);
  await db.close();
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
