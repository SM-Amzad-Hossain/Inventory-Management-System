/* Settings is a set of sections, not one long page:
   every card exists, has a working rail entry, and saves only its own fields.
   Run: cd harness && node settings-sections.mjs */
import fs from "fs";
import { JSDOM, VirtualConsole } from "jsdom";

const R = new URL("..", import.meta.url).pathname;
const read = (f) => fs.readFileSync(R + f, "utf8");
let pass = 0, fail = 0;
const check = (n, ok, x) => {
  ok ? (pass++, console.log("  ok   " + n)) : (fail++, console.log("  FAIL " + n + (x ? "  -> " + x : "")));
};
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const SETTINGS = {
  id: 1, company_name: "Acme", trade_name: "Acme Trade", mobile: "017", website: "acme.test",
  address: "Dhaka", slogan: "s", footer: "thanks", doc_heading: "Invoice", invoice_title: "Bill",
  currency: "৳", invoice_prefix: "INV", vat_percent: 5, locale: "en", show_qr: true, logo_url: null
};

async function boot() {
  const html = read("settings.html");
  const inline = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
  const dom = new JSDOM(html.replace(/<script(?![^>]*src=)[^>]*>[\s\S]*?<\/script>/g, ""), {
    url: "http://localhost/settings.html", runScripts: "outside-only", pretendToBeVisual: true,
    virtualConsole: new VirtualConsole()
  });
  const win = dom.window;
  const saves = [];
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  win.Element.prototype.scrollIntoView = function () { win.__lastScrolled = this; };
  win.IntersectionObserver = class { observe() {} disconnect() {} };
  win.scrollTo = () => {};
  win.eval("globalThis.supabase={createClient:()=>globalThis.__db};");
  const table = (rows) => {
    const res = Promise.resolve({ data: rows, error: null, count: rows.length });
    const q = {
      select: () => q, eq: () => q, order: () => q, limit: () => q,
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      then: (ok, bad) => res.then(ok, bad)
    };
    return q;
  };
  win.__db = {
    from: (t) => table(t === "app_settings" ? [SETTINGS] : t === "shop_settings" ? [{ id: 1, shop_name: "Shop" }] : []),
    rpc: (fn, args) => {
      if (fn === "stock_check_report" || fn === "negative_stock") return Promise.resolve({ data: [], error: null });
      if (fn === "my_role") return Promise.resolve({ data: "admin", error: null });
      return Promise.resolve({ data: {}, error: null });
    },
    auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: "u1", email: "a@b.c" } } }, error: null }) }
  };
  // Settings.save is the thing that must receive only the right fields
  win.eval([
    read("config.js"), read("assets/i18n.js"), read("assets/core.js"), read("assets/shell.js"),
    "globalThis.supabase=globalThis.supabase;",
    "Settings.save = function (patch) { window.__saves.push(patch); window.__cache = Object.assign({}, this.cache, patch); this.cache = window.__cache; return Promise.resolve(patch); };",
    "Shell.boot = async function () { Shell.session = { user: { id: 'u1', email: 'a@b.c' } }; this.render = function () { const v = document.createElement('div'); v.id = 'view'; document.body.appendChild(v); return v; }; this.render(); return Shell.session; };",
    "Shell.render = function () { const v = document.createElement('div'); v.id = 'view'; document.body.appendChild(v); return v; };",
    "Shell.view = function () { return document.getElementById('view'); };",
    "requirePermission = async () => true;",
    "logout = () => {};",
    "globalThis.__saves = window.__saves = [];",
    inline
  ].join("\n;\n"));
  // let main() finish (settings load, shop load, render, health check)
  for (let i = 0; i < 25; i++) await tick(20);
  return { win, saves: win.__saves };
}

console.log("\n== the page is split into sections ==");
{
  const { win } = await boot();
  const doc = win.document;
  const cards = [...doc.querySelectorAll(".set-card[data-section]")];
  check("the page rendered", !!doc.querySelector(".set-layout"));
  check("seven sections", cards.length === 7, cards.map((c) => c.dataset.section).join(","));
  const ids = cards.map((c) => c.dataset.section);
  ["sec-shop", "sec-contact", "sec-company", "sec-invoice", "sec-account", "sec-security", "sec-db"]
    .forEach((id) => check("section " + id + " exists", ids.includes(id)));
  check("each section has a heading element to link to",
    [...doc.querySelectorAll(".set-card > .card-head[id]")].length === cards.length);
  check("each section has a rail entry",
    doc.querySelectorAll(".set-nav-link[data-goto]").length === cards.length);
  const labels = [...doc.querySelectorAll(".set-nav-link")].map((a) => a.textContent.trim());
  check("the rail entries are labelled", labels.every((l) => l && l.length > 2), labels.join("|"));
  check("one section is marked as current", doc.querySelectorAll(".set-nav-link.on").length === 1);

  console.log("\n== the company fields are split across two cards ==");
  const company = doc.querySelector('[data-section="sec-company"]');
  const invoice = doc.querySelector('[data-section="sec-invoice"]');
  check("company card has the name", !!company.querySelector("#company_name"));
  check("company card has the logo", !!company.querySelector("#logo_url"));
  check("company card does NOT have the invoice prefix", !company.querySelector("#invoice_prefix"));
  check("invoice card has the prefix", !!invoice.querySelector("#invoice_prefix"));
  check("invoice card has the VAT box", !!invoice.querySelector("#vat_percent"));
  check("invoice card does NOT have the company name", !invoice.querySelector("#company_name"));
  check("the invoice card has its own button", /saveInvoice|Save invoice/.test(invoice.textContent));
  check("the company card has its own button", /saveCompany|Save company/.test(company.textContent));
  check("no duplicate element ids on the page", (() => {
    const all = [...doc.querySelectorAll("[id]")].map((e) => e.id);
    return new Set(all).size === all.length;
  })(), "duplicate id");

  console.log("\n== saving one card writes only that card ==");
  {
    const name = company.querySelector("#company_name");
    name.value = "Acme 2";
    company.querySelector("#setForm").dispatchEvent(new win.Event("submit", { cancelable: true, bubbles: true }));
    await tick(60);
    const last = win.__saves[win.__saves.length - 1];
    check("the company form saved", !!last && last.company_name === "Acme 2", JSON.stringify(last));
    check("…and did not send the invoice fields", last && !("invoice_prefix" in last) && !("vat_percent" in last), JSON.stringify(last));
    check("…nor the app language (it has its own control)", last && !("locale" in last));

    const prefix = invoice.querySelector("#invoice_prefix");
    prefix.value = "SALE";
    invoice.querySelector("#invForm").dispatchEvent(new win.Event("submit", { cancelable: true, bubbles: true }));
    await tick(60);
    const inv = win.__saves[win.__saves.length - 1];
    check("the invoice form saved", !!inv && inv.invoice_prefix === "SALE", JSON.stringify(inv));
    check("…and did not wipe the company name", inv && !("company_name" in inv), JSON.stringify(inv));
    check("…and kept the VAT number as a number", inv && inv.vat_percent === 5, String(inv && inv.vat_percent));
  }

  console.log("\n== the rail jumps, and a deep link works ==");
  {
    win.__lastScrolled = null;
    const link = doc.querySelector('.set-nav-link[data-goto="sec-db"]');
    link.click();
    check("clicking an entry scrolls that card into view", !!win.__lastScrolled &&
      win.__lastScrolled.dataset.section === "sec-db", String(win.__lastScrolled && win.__lastScrolled.dataset.section));
    check("the clicked entry becomes current", link.classList.contains("on"));
    check("the address bar keeps the section", win.location.hash === "#sec-db", win.location.hash);
    check("no second element got marked", doc.querySelectorAll(".set-nav-link.on").length === 1);
  }

  console.log("\n== nothing invisible is left on the page ==");
  {
    check("the account card still has sign out", !!doc.querySelector("#signOutBtn"));
    check("the security card still has the password form", !!doc.querySelector("#pwForm"));
    check("the language selector lives in the account card", !!doc.querySelector("#appLang"));
    check("the database card is still there", !!doc.querySelector("#dbCheck"));
    check("the shop card keeps its save button", !!doc.querySelector("#saveShopBtn"));
    check("no card is empty", [...doc.querySelectorAll(".set-card")].every((c) => c.textContent.trim().length > 20));
    check("no locale <select> was left in a company form", !doc.querySelector("#locale"));
  }
}

console.log("\n== the phone layout (CSS) ==");
{
  const css = read("assets/app.css");
  check("the rail turns into a bar under 900px", /@media \(max-width: 900px\)[\s\S]{0,400}\.set-nav\s*\{[^}]*flex-direction: row/.test(css.replace(/\n/g, " ")));
  check("…and is swipeable, not wrapping", /\.set-nav\s*\{[^}]*overflow-x: auto/.test(css.replace(/\n/g, " ")));
  check("the bar sticks to the top on a phone", /inset-block-start: 0/.test(css));
  check("cards get scroll-margin so the header does not cover the title", /\.set-card \{ scroll-margin-top: 64px; \}/.test(css));
  check("rail entries are 40px on a touch screen", /\.set-nav-link \{ min-height: 40px/.test(css));
  check("no fixed width that could overflow a phone", !/\.set-layout \{[^}]*width: \d{3,}px/.test(css));
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
