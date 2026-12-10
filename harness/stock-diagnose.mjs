/* "One sell of 1, two out of the stock - and running the sql again does not
   help": find the other writer, lock it out, and prove the result.
   Run: cd harness && node stock-diagnose.mjs */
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

const CORE = ["01-schema.sql", "02-stock-trigger.sql", "03-functions.sql",
  "13-fix-sale-stock.sql", "14-stock-audit.sql", "15-one-movement-per-line.sql",
  "16-diagnose-and-lock.sql"];

async function fresh(extra = []) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid());
    create or replace function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  `);
  for (const f of CORE.concat(extra)) {
    const r = await attempt(() => db.exec(read(f)));
    check(f + " runs", r.ok, r.error);
  }
  return db;
}
const qty = async (db, id) =>
  Number((await db.query("select quantity from public.products where id=$1", [id])).rows[0].quantity);
const sell = (db, id, n = 1, name = "Box") => db.query("select public.save_sale($1::jsonb,$2::jsonb) as r", [
  JSON.stringify({ total: 25 * n, paid: 0, payment_method: "credit" }),
  JSON.stringify([{ product_id: id, name, qty: n, price: 25, total: 25 * n }])
]).then((x) => x.rows[0].r);

/* The bad trigger an older install can carry: for every sale line it takes the
   stock itself, with a manual movement that does not name the invoice. The
   app's save_sale() then takes it again, so a sale of 1 moves 2 - and sql/15
   cannot tell that manual row from a real Stock Out. The reported bug. */
const OLD_TRIGGER = `
create or replace function public.old_install_sale_stock() returns trigger
language plpgsql as $$
begin
  insert into public.stock_movements (product_id, type, qty, note)
  values (new.product_id, 'OUT', new.qty, 'old install deduction');
  return new;
end $$;
create trigger sale_items_old_deduct after insert on public.sale_items
  for each row execute function public.old_install_sale_stock();
`;

console.log("\n== reproducing the report: 1 sold, 2 out ==");
const db = await fresh();
await db.query("insert into public.products (name, sku, price, quantity) values ('Box','P003',25,0)");
await db.query("insert into public.stock_movements (product_id,type,qty) values (1,'IN',26)");
check("26 on the shelf", (await qty(db, 1)) === 26, String(await qty(db, 1)));
await db.exec(OLD_TRIGGER);
await sell(db, 1, 1);
const now = await qty(db, 1);
check("…the old trigger brings the bug back (26 -> 24 for a sale of 1)", now === 24, String(now));

console.log("\n== the diagnosis names the writer ==");
const writers = (await db.query("select * from public.stock_writers()")).rows;
const extra = writers.filter((w) => w.kind === "trigger" && !w.ours);
check("the unknown trigger is found", extra.length >= 1, JSON.stringify(extra.map((w) => w.name)));
check("…with its table and the event", extra.some((w) => w.table_name === "sale_items" && /INSERT/.test(w.event || "")),
  JSON.stringify(extra));
check("…with the source of the function behind it", /insert into public.stock_movements/.test(extra[0].body || ""),
  (extra[0].body || "").slice(0, 80));
check("the app's own triggers are not listed as unknown",
  writers.filter((w) => w.ours).length >= 4, String(writers.filter((w) => w.ours).length));

const last = (await db.query("select * from public.stock_last_sale()")).rows;
const inv = last.filter((r) => r.part === "invoice line");
/* every movement of this sale: the ones that name the invoice, and any that
   name nothing but moved the same product in the same seconds */
const mov = last.filter((r) => r.part !== "invoice line");
check("the last sale says sold 1", inv.length === 1 && Number(inv[0].qty) === 1, JSON.stringify(inv));
/* the opening stock is in the same window, so it is listed too (and marked as
   having no reference): what matters is that the SECOND deducting row is seen */
const out = mov.filter((r) => Number(r.qty) === 1);
check("…and two movements of 1 took it: the app's, and the old trigger's",
  out.length === 2, JSON.stringify(mov.map((r) => r.part + ": " + r.note)));
check("…so the second one is visible, with its note", mov.some((r) => /old install/.test(r.note || "")),
  JSON.stringify(mov.map((r) => r.note)));

console.log("\n== the lock: drop the other writer, keep the app's ==");
const locked = (await db.query("select * from public.lock_stock_writers()")).rows;
check("it reports what it did", locked.length >= 1, JSON.stringify(locked.slice(0, 3)));
check("it dropped the old trigger", locked.some((r) => r.action === "dropped trigger" && /sale_items\.sale_items_old_deduct/i.test(r.detail)),
  JSON.stringify(locked));
check("…and re-installed / confirmed the app's own",
  locked.filter((r) => r.action === "ok" || r.action === "installed trigger").length >= 3,
  JSON.stringify(locked.map((r) => r.action)));
const after = (await db.query("select * from public.stock_writers()")).rows.filter((w) => w.kind === "trigger" && !w.ours);
check("no unknown writer is left", after.length === 0, JSON.stringify(after.map((w) => w.name)));

const good = await qty(db, 1);
await sell(db, 1, 1);
check("the next sale of 1 takes exactly one (" + good + " -> " + (good - 1) + ")",
  (await qty(db, 1)) === good - 1, String(await qty(db, 1)));
await sell(db, 1, 1);
check("…and so does the one after it", (await qty(db, 1)) === good - 2, String(await qty(db, 1)));

console.log("\n== a rogue trigger that writes ONE movement is already harmless ==");
{
  const db3 = await fresh();
  await db3.query("insert into public.products (name, price, quantity) values ('Box', 25, 0)");
  await db3.query("insert into public.stock_movements (product_id,type,qty) values (1,'IN',10)");
  await db3.exec(`
    create or replace function public.one_extra_sale_stock() returns trigger language plpgsql as $$
    begin
      insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id)
      values (new.product_id, 'OUT', new.qty, 'rogue', 'sale', new.sale_id);
      return new;
    end $$;
    create trigger sale_items_one_extra after insert on public.sale_items
      for each row execute function public.one_extra_sale_stock();
  `);
  await sell(db3, 1, 1);
  check("a sale of 1 still takes exactly one (the second movement is a no-op)",
    (await qty(db3, 1)) === 9, String(await qty(db3, 1)));
  await db3.close();
}

console.log("\n== the self test proves it on the user's own database ==");
const st = (await db.query("select * from public.stock_self_test()")).rows;
check("it runs four steps", st.length === 4, JSON.stringify(st.map((r) => r.step)));
check("stock 5 before, 4 after a sale of 1",
  st[0].ok === true && st[1].ok === true &&
  Number(st[0].actual) === 5 && Number(st[1].actual) === 4,
  JSON.stringify(st.slice(0, 2)));
check("one unit moved, one movement row",
  st[2].ok === true && st[3].ok === true && Number(st[3].actual) === 1, JSON.stringify(st.slice(2)));
check("…and it left no test product behind",
  Number((await db.query("select count(*)::int n from public.products where sku='__SELFTEST__'")).rows[0].n) === 0);
check("…nor a test sale", Number((await db.query("select count(*)::int n from public.sales where customer_name='self test'")).rows[0].n) === 0);

console.log("\n== the same fix through the app ==");
{
  const settings = fs.readFileSync(R + "settings.html", "utf8");
  check("Settings can list the writers with their source", /stock_writers/.test(settings));
  check("…show the last sale movement by movement", /stock_last_sale/.test(settings));
  check("…lock out the unknown ones in one click", /lock_stock_writers/.test(settings));
  check("…and run the self test", /stock_self_test/.test(settings));
  const i18n = fs.readFileSync(R + "assets/i18n.js", "utf8");
  for (const k of ["set.fixTitle", "set.fixWriters", "set.fixLock", "set.fixTest", "set.fixLastSale"]) {
    check(k + " exists in both languages",
      (i18n.match(new RegExp('"' + k.replace(/\./g, "\\.") + '":', "g")) || []).length === 2);
  }
  const readme = fs.readFileSync(R + "README.md", "utf8");
  check("README lists sql/16 in the setup order", /sql\/16-diagnose-and-lock\.sql/.test(readme));
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
