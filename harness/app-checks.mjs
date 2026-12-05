/* App-side checks: every script parses, i18n parity, and the toast a 23514
   stock error produces points at the file that really fixes it.
   Run: cd harness && node app-checks.mjs */
import fs from "fs";
import { JSDOM } from "jsdom";

const R = new URL("..", import.meta.url).pathname;
const read = (f) => fs.readFileSync(R + f, "utf8");
let pass = 0, fail = 0;
const check = (n, ok, x) => {
  ok ? (pass++, console.log("  ok   " + n)) : (fail++, console.log("  FAIL " + n + (x ? "  -> " + x : "")));
};

/* 1. every asset script parses */
fs.readdirSync(R + "assets").filter((f) => f.endsWith(".js")).forEach((f) => {
  let ok = true, msg = "";
  try { new Function(read("assets/" + f)); } catch (e) { ok = false; msg = e.message; }
  check("parses: assets/" + f, ok, msg);
});

/* 2. every page's inline script parses */
fs.readdirSync(R).filter((f) => f.endsWith(".html")).forEach((f) => {
  const bodies = [...read(f).matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  let ok = true, msg = "";
  bodies.forEach((b) => { try { new Function(b); } catch (e) { ok = false; msg = e.message; } });
  check("parses inline script: " + f, ok, msg);
});

/* 3. i18n: same key set in en and bn */
const i18n = read("assets/i18n.js");
const en = i18n.slice(i18n.indexOf("en: {"), i18n.indexOf("bn: {"));
const bn = i18n.slice(i18n.indexOf("bn: {"));
const keys = (chunk) => new Set([...chunk.matchAll(/^\s{4}"([a-zA-Z0-9_.]+)":/gm)].map((m) => m[1]));
const kEn = keys(en), kBn = keys(bn);
check("en and bn have the same key count", kEn.size === kBn.size, kEn.size + " vs " + kBn.size);
check("no key missing from bn", [...kEn].every((k) => kBn.has(k)), [...kEn].filter((k) => !kBn.has(k)).slice(0, 4).join(","));
check("no key missing from en", [...kBn].every((k) => kEn.has(k)), [...kBn].filter((k) => !kEn.has(k)).slice(0, 4).join(","));

/* 4. every tr() / data-i18n key the shop pages use exists */
const used = new Set();
[...fs.readdirSync(R).filter((f) => f.startsWith("shop") && f.endsWith(".html"))].forEach((f) => {
  const src = read(f);
  [...src.matchAll(/tr\(\s*"([^"]+)"/g)].forEach((m) => used.add(m[1]));
  [...src.matchAll(/data-i18n(?:-ph)?="([^"]+)"/g)].forEach((m) => used.add(m[1]));
});
const dynamic = (k) => /\.$/.test(k) || k === "shop.nav";
check("every shop key exists in en (" + used.size + ")", [...used].filter((k) => !dynamic(k) && !kEn.has(k)).length === 0,
      [...used].filter((k) => !dynamic(k) && !kEn.has(k)).join(","));
check("every shop key exists in bn", [...used].filter((k) => !dynamic(k) && !kBn.has(k)).length === 0);

/* 5. the toast for a stock CHECK error names the file / the button that fixes it */
{
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", runScripts: "outside-only" });
  const win = dom.window;
  win.eval([
    read("config.js"),
    "globalThis.supabase={createClient:()=>({from:()=>({select:()=>({order:()=>({order:()=>Promise.resolve({data:[],error:null})})})})})};",
    read("assets/i18n.js"),
    read("assets/core.js"),
    "globalThis.__msg=errorMessage;"
  ].join("\n;\n"));
  const stock = win.__msg({
    code: "23514",
    message: 'new row for relation "products" violates check constraint "products_quantity_check"'
  });
  check("the stock toast names sql/02-stock-trigger.sql as the manual way", /sql\/02-stock-trigger\.sql/.test(stock), stock);
  check("the stock toast does not send the user to 01-schema.sql", !/sql\/01-schema\.sql/.test(stock), stock);
  check("the stock toast points at the Fix button too", /Fix/.test(stock), stock);
  check("the stock toast keeps the constraint name", /products_quantity_check/.test(stock), stock);
  const other = win.__msg({ code: "23514", message: 'violates check constraint "customers_type_check"' });
  check("a non-stock CHECK keeps the generic hint", /sql\/01-schema\.sql/.test(other), other);
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
