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
  await db.exec(`update public.products set quantity = 1 where quantity < 1;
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

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
