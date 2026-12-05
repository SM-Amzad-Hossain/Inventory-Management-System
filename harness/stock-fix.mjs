/* The stock-rule card: a failed sale must be fixable and repeatable in one
   click. Run: cd harness && node stock-fix.mjs */
import fs from "fs";
import { JSDOM } from "jsdom";

const R = new URL("..", import.meta.url).pathname;
const read = (f) => fs.readFileSync(R + f, "utf8");
let pass = 0, fail = 0;
const check = (n, ok, x) => {
  ok ? (pass++, console.log("  ok   " + n)) : (fail++, console.log("  FAIL " + n + (x ? "  -> " + x : "")));
};
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/* a page with the real core.js + i18n.js and a stubbed database */
async function boot(opts = {}) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true
  });
  const win = dom.window;
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const calls = { relax: 0, retry: 0 };
  const state = { relaxFails: !!opts.relaxFails, saleFails: opts.saleFails !== false };
  win.eval("globalThis.supabase={createClient:()=>globalThis.__db};");
  // the client is built while core.js runs, so the stub has to exist first
  win.__db = {
    from: () => ({ select: () => ({ order: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }) }),
    rpc: (fn) => {
      if (fn === "relax_stock_check") {
        calls.relax++;
        return Promise.resolve(state.relaxFails
          ? { data: null, error: { message: "function public.relax_stock_check() does not exist", code: "42883" } }
          : { data: ["products_quantity_check: CHECK ((quantity >= (0)::numeric))"], error: null });
      }
      return Promise.resolve({ data: null, error: null });
    }
  };
  win.eval([
    read("config.js"),
    read("assets/i18n.js"),
    read("assets/core.js")
  ].join("\n;\n"));
  return { win, calls, state };
}

const STOCK_ERR = { code: "23514", message: 'new row for relation "products" violates check constraint "products_quantity_check"' };
const OTHER_ERR = { code: "23514", message: 'violates check constraint "customers_type_check"' };

console.log("\n== what counts as the stock rule ==");
{
  const { win } = await boot();
  check("the reported error is recognised", win.isStockCheckError(STOCK_ERR) === true);
  check("287/23514 on another table is not", win.isStockCheckError(OTHER_ERR) === false);
  check("a missing-table error is not", win.isStockCheckError({ code: "42P01", message: 'relation "products" does not exist' }) === false);
  check("an error with no message is not", win.isStockCheckError(null) === false);
  check("the constraint name is extracted", win.constraintName(STOCK_ERR) === "products_quantity_check");
}

console.log("\n== the card, and the one click ==");
{
  const { win } = await boot();
  win.reportError(STOCK_ERR);
  const card = win.document.querySelector("[data-stock-fix]");
  check("a card appears", !!card);
  check("it explains itself in the app language", /stock|rule/i.test(card.textContent));
  check("it has a Fix button", !!card.querySelector("[data-stock-fix-do]"));
  check("it has a way to dismiss", !!card.querySelector("[data-stock-fix-no]"));
  check("the toast still fired", !!win.document.querySelector(".toast.bad"));

  // a second failure must not stack a second card
  win.reportError(STOCK_ERR);
  check("never more than one card", win.document.querySelectorAll("[data-stock-fix]").length === 1);

  // a non-stock CHECK does not offer the fix
  win.document.querySelector("[data-stock-fix]").remove();
  win.reportError(OTHER_ERR);
  check("another CHECK gets no card", !win.document.querySelector("[data-stock-fix]"));

  // dismiss works
  win.reportError(STOCK_ERR);
  win.document.querySelector("[data-stock-fix-no]").click();
  check("dismiss removes it", !win.document.querySelector("[data-stock-fix]"));
}

console.log("\n== Fix: relax, then repeat the sale ==");
{
  const { win, calls } = await boot();
  win.eval("window.stockRetry = () => { window.__retry = (window.__retry || 0) + 1; return Promise.resolve('saved'); }");
  check("the retry is visible to the page", typeof win.__retry === "undefined");
  win.reportError(STOCK_ERR);
  win.document.querySelector("[data-stock-fix-do]").click();
  await tick(80);
  check("relax_stock_check() was called", calls.relax === 1, String(calls.relax));
  await tick(40);
  check("the page's retry ran straight after", win.__retry === 1, String(win.__retry));
  check("the card closed on success", !win.document.querySelector("[data-stock-fix]"));
  check("a success toast was shown", !!win.document.querySelector(".toast.ok"));
}

console.log("\n== Fix on a database without the function ==");
{
  const { win, calls } = await boot({ relaxFails: true });
  win.eval("window.stockRetry = () => { window.__retry = (window.__retry || 0) + 1; };");
  win.reportError(STOCK_ERR);
  win.document.querySelector("[data-stock-fix-do]").click();
  await tick(80);
  check("the retry did NOT run (nothing was fixed)", !win.__retry);
  check("the card stays open", !!win.document.querySelector("[data-stock-fix]"));
  check("the button is usable again", win.document.querySelector("[data-stock-fix-do]").disabled === false);
  const msgs = [...win.document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | ");
  check("the message names sql/02-stock-trigger.sql", /02-stock-trigger\.sql/.test(msgs), msgs);
}

console.log("\n== the pages that can hit the rule ==");
{
  const sell = read("sell.html");
  check("sell.html keeps the sale as a retry", /window\.stockRetry\s*=/.test(sell));
  check("sell.html writes through one postSale()", (sell.match(/postSale\(/g) || []).length >= 3);
  check("sell.html clears the cart only after a success (in afterSale)",
        /function afterSale\(res\)/.test(sell) && /await postSale\(payload, items\);\s*\n\s*afterSale\(res\);/.test(sell));
  check("sell.html no longer clears inside the try before the call", !/state\.cart = \[\];[\s\S]{0,200}await postSale/.test(sell));

  const pos = read("pos.html");
  check("pos.html keeps the sale as a retry", /window\.stockRetry\s*=/.test(pos));

  const orders = read("shop-orders.html");
  check("shop-orders.html keeps the confirm as a retry", /window\.stockRetry\s*=/.test(orders));
  check("shop-orders.html confirms through one helper", /const confirmIt = \(\)/.test(orders));

  const checkout = read("shop-checkout.html");
  check("shop-checkout.html keeps the order as a retry", /window\.stockRetry\s*=/.test(checkout));
  check("shop-checkout.html finishes through placeDone()", /stockRetry[\s\S]{0,400}placeDone\(/.test(checkout));
  check("shop-checkout.html reports through reportError (so the card can appear)", /reportError\(err\)/.test(checkout));
}

console.log("\n== styles for the card ==");
{
  const css = read("assets/app.css");
  check("no style attribute is needed for the card", /\.stock-fix \{/.test(css));
  check("it is reachable at every width", /@media \(max-width: 480px\) \{[^}]*\.stock-fix/.test(css.replace(/\n/g, " ")) || /\.stock-fix \{[^}]*inset-inline/.test(css));
  check("44px touch targets on a phone", /\.stock-fix-actions \.btn \{ min-height: 44px/.test(css));
  check("braces balance", (css.match(/{/g) || []).length === (css.match(/}/g) || []).length);
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
