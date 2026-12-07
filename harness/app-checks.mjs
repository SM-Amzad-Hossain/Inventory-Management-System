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

/* 6. the top bar and the page are one width: both fill the window beside the
      sidebar (no cap left over from the 1520px one, which left a dead strip of
      background down the right of a wide monitor), and their inner paddings
      stay in step at every breakpoint. */
{
  /* comments explain a lot in this sheet; a selector inside one is not a rule */
  const css = read("assets/app.css").replace(/\/\*[\s\S]*?\*\//g, "");
  /* the body of the first real `sel { ... }` rule */
  const rule = (sel) => {
    const i = css.indexOf("\n" + sel + " {") >= 0 ? css.indexOf("\n" + sel + " {") : css.indexOf(sel + " {");
    if (i < 0) return "";
    return css.slice(i, css.indexOf("}", i));
  };
  const maxOf = (b) => (b.match(/max-width:\s*([^;]+);/) || [])[1] || "";
  const bar = rule(".topbar");
  const inner = rule(".topbar-in");
  const content = rule(".content");
  const appMax = (css.match(/--app-max:\s*([^;]+);/) || [])[1] || "";
  check("the page column is capped by the one token", maxOf(content) === "var(--app-max)", maxOf(content));
  check("…and the bar is capped by the very same one", maxOf(bar) === maxOf(content), maxOf(bar));
  check("…which is `none`: the page uses the whole window, not 1520px of it", appMax === "none", appMax);
  check("…so no old 1440/1520 override is left to fight it",
    !/\.(content|topbar)\s*\{[^}]*max-width:\s*1[0-9]{3}px/.test(css),
    (css.match(/\.(content|topbar)\s*\{[^}]*\}/g) || []).join(" | "));
  check("…and nothing caps the page in px anywhere else either",
    !/--app-max:\s*1[0-9]{3}px/.test(css) && !/max-width:\s*1520px/.test(css),
    (css.match(/[^{}]*max-width:\s*1[0-9]{3}px[^;}]*/g) || []).join(" | ").slice(0, 160));
  check("the bar's row fills the bar", /width:\s*100%/.test(inner), inner.slice(0, 90));
  check("…and lays the controls out in one flex row", /display:\s*flex/.test(inner) && /align-items:\s*center/.test(inner));

  /* the bar is a plain (block) box, NOT a flex container: a flex item with a
     max-width can still be stretched to the line's full width by the parent
     align rules, which would put the bar back at the window edge */
  check("the bar is not stretched by a nested flex",
    /display:\s*flex/.test(inner) && !/display:\s*(inline-)?flex/.test(bar),
    bar.slice(0, 90));

  /* the row's padding equals the content's, at every breakpoint */
  const body = (px) => {
    const i = css.indexOf("@media (max-width: " + px + "px) {");
    if (i < 0) return "";
    let depth = 0;
    for (let j = i; j < css.length; j++) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") { depth--; if (!depth) return css.slice(i, j); }
    }
    return "";
  };
  const padIn = (text, sel, prop) => {
    const i = text.indexOf(sel + " {");
    if (i < 0) return null;
    const body2 = text.slice(i, text.indexOf("}", i));
    const m = body2.match(new RegExp(prop + ":\\s*(\\d+)px"));
    return m ? m[1] : null;
  };
  check("desktop: the title and the page start on the same line",
    padIn(inner, "", "padding-inline") === "20" && padIn(content, "", "padding") === "20",
    padIn(inner, "", "padding-inline") + " / " + padIn(content, "", "padding"));
  for (const px of [860, 420]) {
    const b = body(px);
    check("the row and the page pad the same at " + px + "px",
      padIn(b, ".topbar-in", "padding-inline") === padIn(b, ".content", "padding") &&
      !!padIn(b, ".topbar-in", "padding-inline"),
      padIn(b, ".topbar-in", "padding-inline") + " / " + padIn(b, ".content", "padding"));
  }
  const five = body(560);
  check("…and nothing re-tightens the bar on a small phone (the page keeps 14px)",
    !/\.topbar-in\s*\{[^}]*padding/.test(five), (five.match(/\.topbar-in\s*\{[^}]*\}/) || [""])[0]);
}

/* 7. a card may never be widened by the table inside it (the dashboard's
      "Need reorder" card had its Stock button pushed outside the card and a
      scrollbar along the card's bottom): a grid track may shrink below its
      child's content width, the card clips, and the two dashboard tables wrap
      instead of scroll while they sit side by side. */
{
  const css = read("assets/app.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (sel) => {
    const i = css.indexOf("\n" + sel + " {") >= 0 ? css.indexOf("\n" + sel + " {") : css.indexOf(sel + " {");
    return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
  };
  check("a grid track can shrink below a wide child's width",
    /grid-template-columns:\s*minmax\(0,\s*2fr\)\s*minmax\(0,\s*1fr\)/.test(rule(".grid.side")),
    rule(".grid.side").slice(0, 120));
  check("…because every grid child carries min-width: 0",
    /\.grid\s*>\s*\*\s*\{[^}]*min-width:\s*0/.test(css),
    (css.match(/\.grid\s*>\s*\*\s*\{[^}]*\}/) || [""])[0]);
  const wrap = rule(".table-wrap");
  check("a table scrolls inside its card, never past it",
    /max-width:\s*100%/.test(wrap) && /overflow-x:\s*auto/.test(wrap), wrap.slice(0, 140));
  check("…and a sideways swipe does not scroll the page behind",
    /overscroll-behavior-x:\s*contain/.test(wrap), wrap.slice(0, 160));

  const dash = read("dashboard.html");
  const tables = [...dash.matchAll(/<table class="table([^"]*)"/g)].map((m) => m[1].trim());
  check("both dashboard cards hold a .fit table", tables.length === 2 && tables.every((c) => /\bfit\b/.test(c)), tables.join(" | "));
  check("a .fit table wraps its text instead of scrolling",
    /\.fit td\s*\{[^}]*white-space:\s*normal/.test(css) || /table\.table\.fit th, table\.table\.fit td \{[^}]*white-space:\s*normal/.test(css),
    (css.match(/table\.table\.fit[^{]*\{[^}]*\}/g) || []).join(" | ").slice(0, 200));
  check("…but a number and the action column still keep one line",
    /table\.table\.fit td\.actions/.test(css) && /table\.table\.fit td\.num/.test(css),
    (css.match(/table\.table\.fit[^{]*\{[^}]*\}/g) || []).join(" | ").slice(0, 200));

  /* the wrap is only needed while the two cards share a row (>=1100px); below
     that they stack and every table gets the page's full width again */
  let sideRules = "";
  const m = css.indexOf("@media (max-width: 1100px)");
  if (m > -1) {
    let depth = 0;
    for (let j = m; j < css.length; j++) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") { depth--; if (!depth) { sideRules = css.slice(m, j); break; } }
    }
  }
  check("below 1100px the stacked tables go back to normal", /\.fit th, table\.table\.fit td \{[^}]*nowrap/.test(sideRules), sideRules.slice(0, 120));
  check("the card title cannot push the card's button out either",
    /\.card > \.card-head > h2[^{]*\{[^}]*min-width:\s*0/.test(css),
    (css.match(/\.card > \.card-head > h2[^{]*\{[^}]*\}/g) || [""])[0]);
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
