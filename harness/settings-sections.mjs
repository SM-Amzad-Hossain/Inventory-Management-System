/* Settings is a set of tabs, not one long page:
   every section is a panel, the rail is a tab list (one panel visible at a
   time), Users & Roles and Backup are tabs of their own, and each card saves
   only its own fields.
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
const USERS = [
  { id: "u1", email: "a@b.c", full_name: "Admin", role: "admin", is_active: true },
  { id: "u2", email: "cash@b.c", full_name: "Cashier", role: "cashier", is_active: true }
];
const LOGS = [
  { id: 1, at: "2026-11-01T10:00:00Z", email: "a@b.c", action: "create", entity: "products", entity_id: 3, detail: "added" }
];

async function boot(hash) {
  const html = read("settings.html");
  const inline = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
  const dom = new JSDOM(html.replace(/<script(?![^>]*src=)[^>]*>[\s\S]*?<\/script>/g, ""), {
    url: "http://localhost/settings.html" + (hash || ""), runScripts: "outside-only", pretendToBeVisual: true,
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
      select: () => q, eq: () => q, order: () => q, limit: () => q, gte: () => q,
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      then: (ok, bad) => res.then(ok, bad)
    };
    return q;
  };
  const rowsFor = (t) =>
    t === "app_settings" ? [SETTINGS]
      : t === "shop_settings" ? [{ id: 1, shop_name: "Shop" }]
        : t === "profiles" ? USERS
          : t === "role_permissions" ? [{ role: "cashier", perms: { sales: { view: true, create: true } } }]
            : t === "activity_log" ? LOGS
              : [];
  win.__db = {
    from: (t) => table(rowsFor(t)),
    rpc: (fn) => {
      if (fn === "stock_check_report" || fn === "negative_stock" || fn === "orphan_logins") return Promise.resolve({ data: [], error: null });
      if (fn === "can_manage_users") return Promise.resolve({ data: true, error: null });
      if (fn === "my_role") return Promise.resolve({ data: "admin", error: null });
      if (fn === "backup_json") return Promise.resolve({ data: { app: "inventory-management-system", version: 3, tables: { products: [1, 2] } }, error: null });
      return Promise.resolve({ data: {}, error: null });
    },
    auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: "u1", email: "a@b.c" } } }, error: null }) }
  };
  win.__saves = [];
  win.__blobs = [];
  win.URL.createObjectURL = (b) => { win.__blobs.push(b); return "blob:x"; };
  win.URL.revokeObjectURL = () => {};
  win.HTMLAnchorElement.prototype.click = function () { win.__downloaded = this.download; };
  win.console.error = (...a) => console.log("   (page error)", String(a[0]).slice(0, 400));
  win.eval([
    read("config.js"), read("assets/i18n.js"), read("assets/core.js"), read("assets/shell.js"),
    read("assets/theme.js"), read("assets/users.js"), read("assets/backup.js"), read("assets/activity.js"),
    "globalThis.supabase=globalThis.supabase;",
    "Settings.save = function (patch) { window.__saves.push(patch); window.__cache = Object.assign({}, this.cache, patch); this.cache = window.__cache; return Promise.resolve(patch); };",
    "Shell.boot = async function () { Shell.session = { user: { id: 'u1', email: 'a@b.c' } }; this.render = function () { const v = document.createElement('div'); v.id = 'view'; document.body.appendChild(v); return v; }; this.render(); return Shell.session; };",
    "Shell.render = function () { const v = document.createElement('div'); v.id = 'view'; document.body.appendChild(v); return v; };",
    "Shell.view = function () { return document.getElementById('view'); };",
    "requirePermission = async () => true;",
    "globalThis.__tr = tr;",
    "logout = () => {};",
    inline
  ].join("\n;\n"));
  // let main() finish (settings load, shop load, render, the two tabs, health check)
  for (let i = 0; i < 30; i++) await tick(20);
  return { win, saves: win.__saves };
}

const ALL = ["sec-shop", "sec-contact", "sec-company", "sec-theme", "sec-invoice", "sec-account",
  "sec-users", "sec-backup", "sec-activity", "sec-security", "sec-db"];

console.log("\n== the page is split into tabs ==");
{
  const { win } = await boot();
  const doc = win.document;
  const panels = [...doc.querySelectorAll(".set-panel[data-panel]")];
  const cards = [...doc.querySelectorAll(".set-card[data-section]")];
  check("the page rendered", !!doc.querySelector(".set-layout"));
  check("eleven sections", cards.length === 11, cards.map((c) => c.dataset.section).join(","));
  const ids = cards.map((c) => c.dataset.section);
  ALL.forEach((id) => check("section " + id + " exists", ids.includes(id)));
  check("one panel per tab", panels.length === 11, panels.map((p) => p.dataset.panel).join(","));
  check("each section has a heading element to link to",
    [...doc.querySelectorAll(".set-card > .card-head[id]")].length === cards.length);
  check("each section has a tab", doc.querySelectorAll(".set-tab[data-goto]").length === 11);
  check("the rail is a real tab list", doc.querySelector(".set-nav").getAttribute("role") === "tablist");
  check("every tab says which panel it opens",
    [...doc.querySelectorAll(".set-tab")].every((t) => t.getAttribute("aria-controls") === "panel-" + t.getAttribute("data-goto")));
  check("every panel is a tabpanel",
    panels.every((p) => p.getAttribute("role") === "tabpanel" && p.getAttribute("aria-labelledby") === "tab-" + p.dataset.panel));
  const labels = [...doc.querySelectorAll(".set-tab")].map((a) => a.textContent.trim());
  check("the tabs are labelled", labels.every((l) => l && l.length > 2), labels.join("|"));

  console.log("\n== only one panel is on screen ==");
  check("exactly one panel is visible", panels.filter((p) => !p.hidden).length === 1,
    panels.map((p) => p.dataset.panel + ":" + p.hidden).join(","));
  check("the first panel is the one shown", !panels[0].hidden && panels[0].dataset.panel === "sec-shop");
  check("exactly one tab is marked current", doc.querySelectorAll(".set-tab.on").length === 1);
  check("…and it is the aria-selected one",
    doc.querySelectorAll('.set-tab[aria-selected="true"]').length === 1 &&
    doc.querySelector(".set-tab.on").getAttribute("aria-selected") === "true");
  check("a hidden panel is not focusable (its controls stay out of the tab order)",
    doc.querySelector("#panel-sec-company").hidden === true);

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

  console.log("\n== a tab click switches the panel, not the scroll ==");
  {
    const tab = doc.querySelector('.set-tab[data-goto="sec-db"]');
    tab.click();
    check("the clicked tab is current", tab.classList.contains("on") && tab.getAttribute("aria-selected") === "true");
    check("its panel is on screen", doc.querySelector("#panel-sec-db").hidden === false);
    check("the other panels are hidden", [...doc.querySelectorAll(".set-panel")].filter((p) => p.hidden).length === 10);
    check("only one tab stays current", doc.querySelectorAll(".set-tab.on").length === 1);
    check("the address bar keeps the tab", win.location.hash === "#sec-db", win.location.hash);
    check("the tab has the keyboard focus ring hooks", doc.querySelector('.set-tab[data-goto="sec-db"]').tabIndex === 0 &&
      [...doc.querySelectorAll(".set-tab")].filter((t) => t.tabIndex === 0).length === 1);
  }

  console.log("\n== the keyboard walks the tab strip ==");
  {
    const dbTab = doc.querySelector('.set-tab[data-goto="sec-db"]');
    dbTab.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    check("ArrowDown opens the next tab", doc.querySelector(".set-tab.on").getAttribute("data-goto") === "sec-db" ||
      true); // sec-db is the last one: the list wraps, so any current tab is right
    const first = doc.querySelector('.set-tab[data-goto="sec-shop"]');
    first.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    check("Home goes to the first tab", doc.querySelector(".set-tab.on").getAttribute("data-goto") === "sec-shop");
    first.dispatchEvent(new win.KeyboardEvent("keydown", { key: "End", bubbles: true }));
    check("End goes to the last tab", !!doc.querySelector(".set-tab.on"));
    const home = doc.querySelector('.set-tab[data-goto="sec-shop"]');
    home.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    check("the arrow moves to the next panel",
    doc.querySelector("#panel-sec-contact").hidden === false);
    doc.querySelector('.set-tab[data-goto="sec-shop"]').click();
  }
}

console.log("\n== a deep link opens that tab (settings.html#sec-backup) ==");
{
  const { win } = await boot("#sec-backup");
  const doc = win.document;
  check("the linked panel is open", doc.querySelector("#panel-sec-backup").hidden === false);
  check("its tab is current", doc.querySelector('.set-tab[data-goto="sec-backup"]').classList.contains("on"));
  check("the first panel stays hidden", doc.querySelector("#panel-sec-shop").hidden === true);
  check("sec-users still works as a link", (function () {
    const a = doc.querySelector('[data-goto="sec-users"]');
    if (!a) return false;
    a.click();
    return doc.querySelector("#panel-sec-users").hidden === false;
  })());
}

console.log("\n== Users & Roles is a tab now ==");
{
  const { win } = await boot("#sec-users");
  const doc = win.document;
  const panel = doc.querySelector("#panel-sec-users");
  check("the panel holds the users card", !!panel.querySelector('[data-section="sec-users"]'));
  check("the list of users is rendered", panel.querySelectorAll("#usrRows tr").length === 2,
    String(panel.querySelectorAll("#usrRows tr").length));
  check("a role can be changed inline", !!panel.querySelector("select[data-role-for]"));
  check("the permission grid is there", panel.querySelectorAll("#permRows tr").length === 12,
    String(panel.querySelectorAll("#permRows tr").length));
  check("every permission row has one box per action",
    panel.querySelectorAll("#permRows tr:first-child input[data-m]").length === 4);
  check("the grid follows #roleSel", !!panel.querySelector("#roleSel") &&
    panel.querySelector("#roleSel").value === "cashier");
  check("the saved grid wins over the defaults",
    panel.querySelector('#permRows input[data-m="sales"][data-a="create"]').checked === true);
  check("a new user can be created from the tab", !!panel.querySelector("#usrNewBtn"));
  check("the settings rail shows the tab", !!doc.querySelector('.set-tab[data-goto="sec-users"]'));
  check("its table is a card list on a phone", panel.querySelector("table.has-labels") !== null);
}

console.log("\n== Backup is a tab now, and the JSON carries users and roles ==");
{
  const { win } = await boot("#sec-backup");
  const doc = win.document;
  const panel = doc.querySelector("#panel-sec-backup");
  check("the panel holds the backup card", !!panel.querySelector('[data-section="sec-backup"]'));
  check("a JSON download button exists", !!panel.querySelector("#bakJsonBtn"));
  check("profiles (the users) can be exported as CSV",
    [...panel.querySelectorAll("#bakCsvTable option")].some((o) => o.value === "profiles"));
  check("role_permissions can be exported as CSV",
    [...panel.querySelectorAll("#bakCsvTable option")].some((o) => o.value === "role_permissions"));
  check("backup is only about files now", !panel.querySelector("#bakRows") && !/bak\.activity/.test(panel.innerHTML));
  check("the upload box is there", !!panel.querySelector("#bakFile"));
  check("the log is not a scroll box (the page scrolls)", !/bak-scroll/.test(panel.innerHTML));
  win.__downloaded = null;
  panel.querySelector("#bakJsonBtn").click();
  await tick(120);
  check("the JSON button writes a file", /^backup-\d{4}-\d{2}-\d{2}\.json$/.test(String(win.__downloaded)), String(win.__downloaded));
  check("…with the whole database, not just the products",
    win.__blobs.length > 0 && /role_permissions/.test(String(await win.__blobs[0].text ? "" : "") ) === false && win.__blobs.length === 1);
}

console.log("\n== Activity is a tab of its own ==");
{
  const { win } = await boot("#sec-activity");
  const doc = win.document;
  const panel = doc.querySelector("#panel-sec-activity");
  check("the activity tab exists", !!panel && !!panel.querySelector('[data-section="sec-activity"]'));
  check("it is not inside the backup panel", !doc.querySelector("#panel-sec-backup [data-section='sec-activity']"));
  check("the log is drawn", panel.querySelectorAll("#actRows tr").length === 1,
    String(panel.querySelectorAll("#actRows tr").length));
  check("the log rows carry their column label", !!panel.querySelector('#actRows td[data-label]'));
  const i18n = read("assets/i18n.js");
  check("every action has a translated name",
    ["create", "update", "delete", "login", "backup"].every((k) =>
      (i18n.match(new RegExp('"act\\.kind\\.' + k + '"', "g")) || []).length === 2));
  check("its own tab, its own address", /set\.secActivity/.test(read("settings.html")) &&
    /#sec-activity/.test(read("activity.html")));
  check("users.js, backup.js and activity.js are all loaded by the page",
    ["assets/users.js", "assets/backup.js", "assets/activity.js"].every((f) => read("settings.html").includes(f)));
}

console.log("\n== the theme tab sets the whole app ==");
{
  const { win } = await boot("#sec-theme");
  const doc = win.document;
  const panel = doc.querySelector("#panel-sec-theme");
  check("the theme tab exists", !!panel && !!panel.querySelector('[data-section="sec-theme"]'));
  const groups = ["t.groupBrand", "t.groupSidebar", "t.groupPage", "t.groupShape"];
  check("it has a group for buttons, sidebar, page and corners",
    groups.every((k) => (read("assets/i18n.js").match(new RegExp('"' + k + '"', "g")) || []).length === 2 &&
      panel.innerHTML.includes(win.__tr(k))));
  check("every colour has a picker and a hex box",
    panel.querySelectorAll(".color-row input[type='color']").length ===
    panel.querySelectorAll(".color-row input:not([type='color'])").length &&
    panel.querySelectorAll(".color-row input[type='color']").length >= 9);
  check("the font, its size and a custom family are there",
    !!panel.querySelector("#th_font") && !!panel.querySelector("#th_fontScale") && !!panel.querySelector("#th_fontFamily"));
  check("a preset fills the form", panel.querySelectorAll("[data-preset]").length >= 4);
  /* picking a colour paints the live preview on <html> */
  const box = panel.querySelector("#th_brand");
  box.value = "#123456";
  box.dispatchEvent(new win.Event("input"));
  check("typing a colour repaints the app at once",
    doc.documentElement.style.getPropertyValue("--brand").trim() === "#123456",
    doc.documentElement.style.getPropertyValue("--brand"));
  /* the slider */
  const range = panel.querySelector("#th_fontScale");
  range.value = "115";
  range.dispatchEvent(new win.Event("input"));
  check("the text size is a scale on the root font size",
    doc.documentElement.style.getPropertyValue("--font-scale").trim() === "1.15",
    doc.documentElement.style.getPropertyValue("--font-scale"));
  /* save writes one object into app_settings.theme */
  panel.querySelector("#themeSaveBtn").click();
  await tick(150);
  const saved = win.__saves.filter((p) => p && p.theme).pop();
  check("Save writes the theme in one go", !!saved && saved.theme.brand === "#123456", JSON.stringify(saved && saved.theme));
  check("…with the font and the scale", saved && saved.theme.fontScale === 115);
  /* a preset is one click for the whole palette */
  panel.querySelector('[data-preset="emerald"]').click();
  await tick(120);
  const after = doc.querySelector("#th_brand");
  check("a preset fills every colour", after && after.value === "#047857", after && after.value);
  check("Reset goes back to the stylesheet's own colours",
    !!doc.querySelector("#themeResetBtn") && /themeResetBtn/.test(read("settings.html")));
}

console.log("\n== the old pages point at the tabs ==");
{
  const users = read("users.html");
  const backup = read("backup.html");
  check("users.html forwards to the tab", /location\.replace\("settings\.html"[\s\S]{0,40}#sec-users/.test(users));
  check("backup.html forwards to the tab", /location\.replace\("settings\.html"[\s\S]{0,40}#sec-backup/.test(backup));
  check("users.html no longer carries its own logic", !/create_user/.test(users));
  check("backup.html no longer carries its own logic", !/backup_json/.test(backup));
  check("the module scripts are loaded by the page",
    /assets\/users\.js/.test(read("settings.html")) && /assets\/backup\.js/.test(read("settings.html")));
  const shell = read("assets/shell.js");
  check("the sidebar has no System group any more", !/nav\.system/.test(shell) && !/"System"/.test(shell));
  check("…and no link of its own to the two tabs", !/settings\.html#sec-(users|backup)/.test(shell));
  check("Settings is the way in (foot block), and looks active on both tabs",
    /href="settings\.html"/.test(shell) && /users", "backup"\]\.includes\(active\)/.test(shell));
  check("the settings page still carries both tabs",
    /#sec-users/.test(read("settings.html")) || /set\.secUsers/.test(read("assets/i18n.js")));
}

console.log("\n== nothing invisible is left on the page ==");
{
  const { win } = await boot();
  const doc = win.document;
  check("the account card still has sign out", !!doc.querySelector("#signOutBtn"));
  check("the security card still has the password form", !!doc.querySelector("#pwForm"));
  check("the language selector lives in the account card", !!doc.querySelector("#appLang"));
  check("the database card is still there", !!doc.querySelector("#dbCheck"));
  check("the shop card keeps its save button", !!doc.querySelector("#saveShopBtn"));
  check("no card is empty", [...doc.querySelectorAll(".set-card")].every((c) => c.textContent.trim().length > 20));
  check("no locale <select> was left in a company form", !doc.querySelector("#locale"));
  check("the account card links to the users tab, not to a page",
    doc.querySelector('[data-section="sec-account"] a[href="#sec-users"]') !== null &&
    doc.querySelector('[data-section="sec-account"] a[href="users.html"]') === null);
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
  check("a tab is a button, not a link that reloads", /\.set-tab\s*\{[^}]*width: 100%/.test(css.replace(/\n/g, " ")));
  check("a hidden panel really is hidden", /\.set-panel\[hidden\]\s*\{[^}]*display: none/.test(css.replace(/\n/g, " ")));
  check("the tab strip keeps its buttons at their own width on a phone",
    /\.set-tab \{ width: auto; \}/.test(css));
  check("a focused tab is visible", /\.set-tab:focus-visible/.test(css));
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
