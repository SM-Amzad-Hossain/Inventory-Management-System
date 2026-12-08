/* "I sold 1 item, but 2 came off the stock." Run: cd harness && node sale-qty.mjs
   The repo's own sql files, against a real Postgres (PGlite, pg 16):
   01-schema, 02-stock-trigger, 03-functions, 13-fix-sale-stock.
   The invoice is the truth; a sale's OUT movements must add up to what the
   invoice sold. This suite breaks a sale the way the report describes (a second
   OUT movement for a sale of 1), then proves the repair finds it, fixes exactly
   it, and leaves a correct sale alone. */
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
  for (const f of ["01-schema.sql", "02-stock-trigger.sql", "03-functions.sql", "13-fix-sale-stock.sql"]) {
    const r = await attempt(() => db.exec(read(f)));
    check(f + " runs", r.ok, r.error);
  }
  return db;
}
const qty = async (db, id) =>
  Number((await db.query("select quantity from public.products where id = $1", [id])).rows[0].quantity);
const sell = (db, productId, n) =>
  db.query("select public.save_sale($1::jsonb, $2::jsonb) as r", [
    JSON.stringify({ customer_name: "Walk in", discount: 0, vat: 0, total: 100 * n, paid: 100 * n, payment_method: "cash" }),
    JSON.stringify([{ product_id: productId, name: "P001", qty: n, price: 100, total: 100 * n }])
  ]).then((r) => r.rows[0].r);

console.log("\n== a sale of one takes one ==");
const db = await fresh();
await db.exec("insert into public.products (name, sku, price, quantity) values ('P001','A1',100,10), ('P002','B1',50,10)");
const s1 = await sell(db, 1, 1);
check("the sale went through", !!s1 && !!s1.id, JSON.stringify(s1));
check("the invoice line says 1", (await db.query("select qty from public.sale_items where sale_id = $1", [s1.id])).rows[0].qty == 1);
check("the stock went 10 -> 9", (await qty(db, 1)) === 9, String(await qty(db, 1)));
check("…and the report has nothing to say about it", (await db.query("select * from public.stock_mismatch_report()")).rows.length === 0);

console.log("\n== the reported symptom: a sale of 1 that moves 2 ==");
/* what an older page did: it wrote the movement itself, then save_sale() wrote
   it again - two OUT rows of 1 for one unit sold */
await db.query("insert into public.stock_movements (product_id, type, qty, reference_type, reference_id) values (1,'OUT',1,'sale',$1)", [s1.id]);
check("the shelf now says 8 (two units gone for one sold)", (await qty(db, 1)) === 8, String(await qty(db, 1)));
const rep = (await db.query("select * from public.stock_mismatch_report()")).rows;
check("the report finds exactly that line", rep.length === 1, JSON.stringify(rep));
check("…sold 1, moved 2, extra 1", rep[0] && Number(rep[0].sold) === 1 && Number(rep[0].moved) === 2 && Number(rep[0].extra) === 1,
  JSON.stringify(rep[0]));
check("…and says it is two movement rows", rep[0] && Number(rep[0].movements) === 2, JSON.stringify(rep[0] && rep[0].movements));
check("stock_mismatch_count() says 1", Number((await db.query("select public.stock_mismatch_count() as n")).rows[0].n) === 1);

console.log("\n== the repair ==");
const fixed = (await db.query("select * from public.fix_double_sale_stock()")).rows;
check("it reports the line it touched", fixed.length === 1, JSON.stringify(fixed));
check("…stock before 8, now 9", fixed[0] && Number(fixed[0].stock_before) === 8 && Number(fixed[0].stock_now) === 9,
  JSON.stringify(fixed[0]));
check("the shelf says 9 again", (await qty(db, 1)) === 9, String(await qty(db, 1)));
check("the sale now has one movement of 1",
  (await db.query("select count(*)::int n, sum(qty)::int q from public.stock_movements where reference_type='sale' and reference_id=$1", [s1.id])).rows[0].q === 1,
  JSON.stringify((await db.query("select count(*)::int n, sum(qty)::int q from public.stock_movements where reference_type='sale' and reference_id=$1", [s1.id])).rows[0]));
check("the report is empty", (await db.query("select * from public.stock_mismatch_report()")).rows.length === 0);
check("running it again changes nothing", (await db.query("select * from public.fix_double_sale_stock()")).rows.length === 0);
check("the stock did not move on the second run", (await qty(db, 1)) === 9, String(await qty(db, 1)));

console.log("\n== it touches the broken sale only ==");
const s2 = await sell(db, 2, 3);
check("a correct sale of 3 went through", (await qty(db, 2)) === 7, String(await qty(db, 2)));
/* break the first sale again, leave the second alone */
await db.query("insert into public.stock_movements (product_id, type, qty, reference_type, reference_id) values (1,'OUT',1,'sale',$1)", [s1.id]);
check("product 1 is wrong (8), product 2 is right (7)", (await qty(db, 1)) === 8 && (await qty(db, 2)) === 7);
const one = (await db.query("select * from public.fix_double_sale_stock($1)", [s1.id])).rows;
check("repairing sale 1 reports one line", one.length === 1 && Number(one[0].product_id) === 1, JSON.stringify(one));
check("…sale 1 is right again", (await qty(db, 1)) === 9, String(await qty(db, 1)));
check("…and sale 2 was not touched", (await qty(db, 2)) === 7, String(await qty(db, 2)));

console.log("\n== a sale that moved too little ==");
/* a movement that was deleted by hand: the invoice sold 3, only 2 left the shelf */
await db.query("delete from public.stock_movements where reference_type='sale' and reference_id=$1", [s2.id]);
check("the shelf says 10 for a sale of 3 (7 + 3 back)", (await qty(db, 2)) === 10, String(await qty(db, 2)));
const low = (await db.query("select * from public.stock_mismatch_report()")).rows;
check("the report finds it too (extra -3)", low.length === 1 && Number(low[0].extra) === -3, JSON.stringify(low));
await db.query("select * from public.fix_double_sale_stock()");
check("the repair puts it right (10 -> 7)", (await qty(db, 2)) === 7, String(await qty(db, 2)));
check("…and the report is empty again", (await db.query("select * from public.stock_mismatch_report()")).rows.length === 0);

console.log("\n== the app writes one movement per line (no double write in this repo) ==");
{
  /* the pages must NOT write a sale movement themselves - save_sale() does it.
     A page that inserts into stock_movements with reference_type 'sale' is the
     bug this suite repairs. */
  const pages = fs.readdirSync(R).filter((f) => f.endsWith(".html"));
  const offenders = pages.filter((f) => {
    const src = fs.readFileSync(R + f, "utf8");
    return /stock_movements[\s\S]{0,200}reference_type[\s\S]{0,80}['"]sale['"]/.test(src) ||
      /db\s*\.from\(\s*["']stock_movements["']\s*\)[\s\S]{0,240}save_sale/.test(src);
  });
  check("no page writes its own sale movement", offenders.length === 0, offenders.join(", "));
  const settings = fs.readFileSync(R + "settings.html", "utf8");
  check("Settings offers the repair (fix_double_sale_stock)", /fix_double_sale_stock/.test(settings));
  check("…and falls back to repost_sale_stock on a database without 13", /repost_sale_stock/.test(settings));
  check("…and reports how many invoice lines disagree", /stock_mismatch_report/.test(settings));
  const i18n = fs.readFileSync(R + "assets/i18n.js", "utf8");
  check("the mismatch message exists in both languages",
    (i18n.match(/"set\.movesWrong":/g) || []).length === 2);
  const readme = fs.readFileSync(R + "README.md", "utf8");
  check("README lists sql/13 in the setup order", /sql\/13-fix-sale-stock\.sql/.test(readme));

  /* the page side of "one item, two quantities": the line's number is read once
     and used for the invoice, the cart and the retry; a blank box is refused;
     one click cannot write the sale twice */
  const sell = fs.readFileSync(R + "sell.html", "utf8");
  check("sell.html reads a line's quantity through one helper", /const lineQty = /.test(sell));
  check("…and sends that number, not the raw box", /qty: lineQty\(l\)/.test(sell));
  check("…refuses a line with no quantity instead of sending it", /const bad = state\.cart\.find/.test(sell));
  check("…cannot write the same sale twice (a second click while saving)", /if \(state\.saving\) return;/.test(sell));
  const pos = fs.readFileSync(R + "pos.html", "utf8");
  check("pos.html sends one number per line (num(l.qty))", /qty: num\(l\.qty\)/.test(pos));
  check("…and cannot charge twice", /if \(state\.saving\) return;/.test(pos));
  const stock = fs.readFileSync(R + "stock.html", "utf8");
  check("the stock page reads the mismatch count", /stock_mismatch_count/.test(stock));
  check("…and shows the warning with the one click that fixes it", /stock\.mismatchTitle/.test(stock) && /settings\.html#sec-db/.test(stock));
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
