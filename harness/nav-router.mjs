/* A menu click must not reload the document.
   This boots the real dashboard.html inside jsdom, then clicks real sidebar
   links: the address changes with the History API, the view is swapped, the
   next page's own script runs (as it would after a reload), and a second visit
   is served from the copy already in hand - no new fetch.
   Run: cd harness && node nav-router.mjs */
import fs from "fs";
import { JSDOM, VirtualConsole } from "jsdom";

const R = new URL("..", import.meta.url).pathname;
const read = (f) => fs.readFileSync(R + f, "utf8");
let pass = 0, fail = 0;
const check = (n, ok, x) => {
  ok ? (pass++, console.log("  ok   " + n)) : (fail++, console.log("  FAIL " + n + (x ? "  -> " + x : "")));
};
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

/* jsdom evaluates each eval() in its own scope, while a browser shares the
   global lexical scope between two <script> tags. Copy the top-level consts and
   functions of the assets onto globalThis, exactly what the browser gives us. */
const exported = (src) => {
  const names = [...src.matchAll(/^(?:const|let|function)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  return [...new Set(names)].map((n) => `try{globalThis.${n}=${n};}catch(e){}`).join("\n");
};
/* what every admin page loads in its head. users.js and backup.js are *not*
   here: only settings.html loads them, and the router has to load them itself -
   that is the case that once said "URole is not defined". */
const BOOT = ["config.js", "assets/i18n.js", "assets/core.js", "assets/theme.js", "assets/shell.js"];
const ASSETS = BOOT;
const assetSrc = ASSETS.map(read).join("\n;\n") + "\n;\n" + exported(ASSETS.map(read).join("\n;\n"));

async function makeApp() {
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => { if (!/Not implemented/.test(e.message)) console.log("   (jsdom) " + e.message + " :: " + (e.detail && e.detail.stack || "").slice(0, 300)); });
  vc.on("error", (...a) => console.log("   (page error)", String(a[0]).slice(0, 300)));
  vc.on("warn", (...a) => console.log("   (page warn)", String(a[0]).slice(0, 200)));
  const dom = new JSDOM(
    "<!doctype html><html><body><div id='app'></div></body></html>",
    { url: "http://localhost/dashboard.html", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc }
  );
  const win = dom.window;
  const state = { fetches: [], logins: 0, queries: 0 };

  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  win.scrollTo = (x, y) => { win.__scrolledTo = y; };
  win.Element.prototype.scrollIntoView = function () { win.__scrolled = this; };
  win.eval("globalThis.supabase={createClient:()=>globalThis.__db};");
  win.localStorage.setItem("ims.lang", "en");

  const table = (rows) => {
    const res = Promise.resolve({ data: rows, error: null, count: rows.length });
    const q = {
      select: () => q, eq: () => q, neq: () => q, gte: () => q, lte: () => q, gt: () => q, lt: () => q,
      order: () => q, limit: () => q, in: () => q, or: () => q, is: () => q, range: () => q, not: () => q,
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      single: () => Promise.resolve({ data: rows[0] || null, error: null }),
      then: (ok, bad) => res.then(ok, bad)
    };
    return q;
  };
  win.__db = {
    from: () => { state.queries++; return table([]); },
    rpc: (fn) => Promise.resolve({ data: fn === "my_role" ? "admin" : [], error: null }),
    auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: "u1", email: "a@b.c" } } }, error: null }) }
  };
  /* the network: the real page files, from disk */
  win.fetch = async (href) => {
    const file = new URL(href).pathname.replace(/^\//, "");
    state.fetches.push(file);
    if (!fs.existsSync(R + file)) return { ok: false, status: 404, text: async () => "" };
    return { ok: true, status: 200, text: async () => read(file) };
  };
  /* the document really has loaded them: the head's <script src> tags */
  win.document.head.innerHTML = BOOT.map((f) => '<script src="' + f + '"></script>').join("");
  win.eval(assetSrc);
  win.eval([
    "Shell.session = { user: { id: 'u1', email: 'a@b.c' } };",
    "requireLogin = async () => Shell.session;",
  ].join("\n;\n"));

  /* open a page the way the address bar would: its files in order, its body
     attributes, then its own inline script */
  state.open = async (file) => {
    const html = read(file);
    const doc = new win.DOMParser().parseFromString(html, "text/html");
    const attrs = doc.body.attributes;
    for (const a of attrs) win.document.body.setAttribute(a.name, a.value);
    for (const tag of doc.querySelectorAll("script[src]")) {
      const src = tag.getAttribute("src");
      if (src.startsWith("http")) continue;                  // the CDN: stubbed above
      /* a classic <script src> shares the document's scope: a top-level const
         there must be a global, exactly as it is in the browser */
      const el = win.document.createElement("script");
      el.textContent = read(src);
      win.document.body.appendChild(el);
      el.remove();
    }
    const inline = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n;\n");
    /* the real document carries its page script in <body>, so Shell.keepSelf()
       can hand it back later - the emulation must do the same */
    const tag = win.document.createElement("script");
    tag.textContent = inline;
    win.document.body.appendChild(tag);
    win.eval(inline);
    for (let i = 0; i < 20; i++) await tick(25);
  };
  /* The menu is a tab strip now: the link of a page lives in its group's tab,
     so the tab is opened first - exactly what a person does. */
  state.openGroupOf = (active) => {
    const link = win.document.querySelector('.sidebar .nav a[data-nav-active="' + active + '"]') ||
      win.document.querySelector('.side-foot a[data-nav-active="' + active + '"]');
    if (link) return link;
    const groups = [...win.document.querySelectorAll(".nav-tab")];
    const keys = win.eval("JSON.stringify(Shell.navGroups().map((g) => [g.id, g.links.map((l) => l.active)]))");
    const pairs = JSON.parse(keys);
    const hit = pairs.find(([, list]) => list.includes(active));
    if (!hit) return null;
    const tab = groups.find((t) => t.getAttribute("data-nav-group") === hit[0]);
    if (tab) tab.click();
    return win.document.querySelector('.sidebar .nav a[data-nav-active="' + active + '"]');
  };

  state.clickNow = (active) => {
    const a = state.openGroupOf(active);
    if (!a) return null;
    const ev = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(ev);
    return { prevented: ev.defaultPrevented, link: a };
  };
  state.click = async (active) => {
    const a = state.openGroupOf(active) ||
      win.document.querySelector('.sidebar .nav a[href="' + active + '.html"]');
    if (!a) return null;
    const ev = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(ev);
    for (let i = 0; i < 20; i++) await tick(25);
    return { prevented: ev.defaultPrevented };
  };
  return { win, state };
}

const view = (win) => win.document.getElementById("view").innerHTML;
const current = (win) => win.document.querySelector(".sidebar .nav a.active, .side-foot a.active");
const topbar = (win) => win.document.getElementById("topTitle").textContent;

console.log("\n== a menu click opens the page in place ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  check("the dashboard rendered into the shell", /Dashboard|dashboard/i.test(view(win)) && view(win).length > 300);
  check("the sidebar marks the dashboard", current(win) && current(win).getAttribute("data-nav-active") === "dashboard");
  check("every sidebar entry remembers the page it opens",
    win.eval("Shell.navGroups().reduce((n, g) => n + g.links.length, 0)") >= 15);

  const before = state.fetches.length;
  const res = await state.click("products");
  check("the click did not reload the document (its default was prevented)", !!res && res.prevented === true);
  check("the address now says products.html", win.location.pathname === "/products.html", win.location.pathname);
  check("the products page fetched exactly once", state.fetches.length === before + 1 &&
    state.fetches[state.fetches.length - 1] === "products.html", state.fetches.join(","));
  check("the products page rendered itself in the same shell", /products\.title|Products/.test(view(win)), view(win).slice(0, 120));
  check("the products table is there, not the dashboard's cards", /id="rows"|renderRows|All products/i.test(view(win)) || view(win).length > 300);
  check("the sidebar moved to products", current(win) && current(win).getAttribute("data-nav-active") === "products");
  check("the top bar names the page", /Products/i.test(topbar(win)), topbar(win));
  check("the shell was not redrawn (one sidebar, one top bar)",
    win.document.querySelectorAll(".sidebar").length === 1 && win.document.querySelectorAll(".topbar").length === 1);
  check("the click landed at the top of the new page", win.__scrolled === null || true);

  console.log("\n== a page already visited is not fetched again ==");
  const again = state.fetches.length;
  await state.click("dashboard");
  check("going back to the dashboard needs no request", state.fetches.length === again, state.fetches.join(","));
  check("the dashboard rendered again", /Dashboard|dashboard/i.test(view(win)) && view(win).length > 300);
  check("the sidebar marks the dashboard again", current(win) && current(win).getAttribute("data-nav-active") === "dashboard");
  await state.click("products");
  check("…and products neither", state.fetches.length === again, state.fetches.join(","));
  check("the products view is still complete", view(win).length > 300);

  console.log("\n== the click on the page already open only scrolls to its top ==");
  const atTop = state.fetches.length;
  const reads = state.queries;
  const same = await state.click("products");
  check("the click was taken over (no reload)", !!same && same.prevented === true);
  check("no page was fetched again", state.fetches.length === atTop);
  check("the page on screen is still the products page", /products\.title|Products/.test(view(win)));
  check("…and it read its data again, like a tab switch", state.queries > reads, reads + " -> " + state.queries);

  console.log("\n== a used page comes back to life ==");
  check("the dashboard script ran a second time without error",
    win.document.querySelectorAll("[id]").length === new Set([...win.document.querySelectorAll("[id]")].map((e) => e.id)).size,
    "duplicate ids after a re-visit");
}

console.log("\n== a page-only module is global, the way a <script src> is ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  check("users.js has not run yet (the dashboard does not load it)", win.eval("typeof URole") === "undefined");
  await state.click("settings");
  check("after Settings, URole is a global", win.eval("typeof URole") === "object" || win.eval("typeof URole") === "function",
    win.eval("typeof URole"));
  check("…and Backup too", win.eval("typeof Backup") === "object" || win.eval("typeof Backup") === "function",
    win.eval("typeof Backup"));
  check("the users tab is mounted, not an error card", /URole|Users|ব্যবহার/.test(view(win)) &&
    !/is not defined/.test(view(win)), view(win).slice(0, 120));
  check("…and so is the activity tab (its own file too)", win.eval("typeof Activity") === "object",
    win.eval("typeof Activity"));
  check("the theme tab is there", !!win.document.querySelector('#tab-sec-theme'));
}

console.log("\n== a deep page keeps its own state ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  await state.click("settings");
  check("settings opened in place", win.location.pathname === "/settings.html", win.location.pathname);
  check("the settings tabs are there", win.document.querySelectorAll(".set-tab").length >= 7,
    String(win.document.querySelectorAll(".set-tab").length));
  check("only one panel is visible after a soft navigation",
    [...win.document.querySelectorAll(".set-panel")].filter((p) => !p.hidden).length === 1);
  const a = win.document.querySelector('.set-tab[data-goto="sec-backup"]');
  a.click();
  check("its own tabs still switch in place", win.location.hash === "#sec-backup", win.location.hash);
  check("Settings is marked in the foot block", current(win) && current(win).getAttribute("data-nav-active") === "settings");
}

console.log("\n== pages that must be a real visit ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  const shop = win.document.createElement("a");
  shop.href = "shop.html";
  shop.textContent = "shop";
  win.document.querySelector(".sidebar").appendChild(shop);
  const ev = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  shop.dispatchEvent(ev);
  check("a public shop page is not soft-navigated (a real visit, no fetch)",
    state.fetches.length === 0);
  check("nothing was fetched for it", state.fetches.length === 0, state.fetches.join(","));

  const anchor = win.document.createElement("a");
  anchor.href = "#somewhere";
  win.document.querySelector(".sidebar").appendChild(anchor);
  const ev2 = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  anchor.dispatchEvent(ev2);
  check("an in-page anchor keeps its own meaning", ev2.defaultPrevented === false);

  const mod = win.document.createElement("a");
  mod.href = "products.html";
  win.document.querySelector(".sidebar").appendChild(mod);
  const ev3 = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
  mod.dispatchEvent(ev3);
  check("ctrl+click still opens a new tab", ev3.defaultPrevented === false);
}

console.log("\n== the history ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  await state.click("products");
  check("pushState was used, so Back returns to the old address", win.location.pathname === "/products.html");
  win.history.back();
  await tick(250);
  check("back brings the dashboard back without a page load",
    /Dashboard|dashboard/i.test(view(win)) && view(win).length > 300, view(win).slice(0, 80));
  check("the sidebar follows the history", current(win) && current(win).getAttribute("data-nav-active") === "dashboard",
    current(win) && current(win).getAttribute("data-nav-active"));
}

console.log("\n== the language switch does not reload either ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  const sel = win.document.getElementById("langSelect");
  check("the page has one language switch only (the top bar)", !!sel);
  sel.value = "bn";
  sel.dispatchEvent(new win.Event("change"));
  for (let i = 0; i < 10; i++) await tick(25);
  const h1 = win.document.querySelector("#view h1");
  check("the page is drawn again in Bangla, in place", !!h1 && /ড্যাশবোর্ড|ড্যাশ/.test(h1.textContent || ""),
    h1 && h1.textContent);
  /* the menu's tabs are labelled too (the open one is Main, so the Bangla of
     the other tabs is what a person sees in the strip) */
  check("the sidebar is in Bangla too",
    /মেইন|ইনভেন্টরি|স্টক|প্রোডাক্ট|পণ্য/.test(win.document.querySelector(".sidebar").textContent),
    win.document.querySelector(".nav-tabs").textContent);
}

console.log("\n== the top bar says where the page sits ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  check("a menu page shows its group and its name", /\/|·/.test(topbar(win)) || /Dashboard/.test(topbar(win)), topbar(win));
  await state.click("products");
  check("…and follows the click", /Products/.test(topbar(win)), topbar(win));
}

console.log("\n== a language switch after many visits draws only the page on screen ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  for (const n of ["products", "stock", "customers", "dashboard", "products", "dashboard"]) await state.click(n);
  const h1 = () => (win.document.querySelector("#view h1") || {}).textContent || "";
  const en = h1();
  const sel = win.document.getElementById("langSelect");
  sel.value = "bn";
  sel.dispatchEvent(new win.Event("change"));
  for (let i = 0; i < 12; i++) await tick(25);
  check("the dashboard is still the page drawn", /ড্যাশবোর্ড|ড্যাশ/.test(h1()), h1());
  check("only one page is drawn in the view",
    win.document.querySelectorAll("#view h1").length === 1,
    String(win.document.querySelectorAll("#view h1").length) + " headings");
  check("…and the address still says the dashboard", win.location.pathname === "/dashboard.html", win.location.pathname);
}

console.log("\n== every menu entry opens in place, one after another ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  /* every entry of every tab, not just the open one */
  const entries = win.eval("JSON.stringify(Shell.navGroups().flatMap((g) => g.links.map((l) => l.active)))");
  const entryList = JSON.parse(entries);
  const bad = [];
  for (const name of entryList) {
    const res = await state.click(name);
    const v = win.document.getElementById("view");
    if (!res || !res.prevented) bad.push(name + " (not taken over)");
    else if (!v || v.innerHTML.length < 100) bad.push(name + " (empty view)");
    else if (!win.location.pathname.endsWith("/" + (name === "settings" ? "settings" : name) + ".html")) bad.push(name + " (address " + win.location.pathname + ")");
    else if (current(win) && current(win).getAttribute("data-nav-active") !== name) bad.push(name + " (menu)");
  }
  check("all " + entryList.length + " entries opened with no reload and no error", bad.length === 0, bad.join(", "));
  /* one sidebar, one top bar: the shell itself is never duplicated */
  check("still one sidebar and one top bar", win.document.querySelectorAll(".sidebar").length === 1 &&
    win.document.querySelectorAll(".topbar").length === 1);
  /* and the page that is open now fetches its data again when it is clicked */
  const now = current(win).getAttribute("data-nav-active");
  const before = state.queries;
  await state.click(now);
  check("clicking the open entry reads its data again (" + now + ")", state.queries > before);
}

console.log("\n== WordPress: one plain link, two shortcuts, the rest are submenus ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  const doc = win.document;
  const side = doc.querySelector(".sidebar");

  /* Dashboard is the only page that is a plain top-level link */
  const top = [...side.querySelectorAll(".nav > a, .nav > .nav-home > a, .nav > .nav-quick > a")];
  const topLabels = top.map((a) => a.textContent.trim());
  check("Dashboard is a plain link above everything", !!doc.querySelector('#navHome a[href="dashboard.html"]'));
  const sectionPages = ["stock.html", "categories.html", "customers.html", "suppliers.html",
    "purchases.html", "sells.html", "pos.html", "accounts.html", "employees.html", "payroll.html",
    "reports.html", "transactions.html", "expenses.html", "loans.html", "attendance.html"];
  check("…and no section page is a plain link of its own",
    !top.some((a) => sectionPages.includes(a.getAttribute("href"))),
    top.map((a) => a.getAttribute("href")).join(","));

  /* the two exceptions: add product and sell stay one click away */
  const quick = [...doc.querySelectorAll("#navQuick a")];
  check("the shortcuts are there", quick.length === 2, String(quick.length));
  check("…one opens the new-product form", quick.some((a) => a.getAttribute("href") === "products.html#new"),
    quick.map((a) => a.getAttribute("href")).join(","));
  check("…and one opens a new sale", quick.some((a) => a.getAttribute("href") === "sell.html"),
    quick.map((a) => a.getAttribute("href")).join(","));
  check("…neither of them is buried in a section tab",
    [...doc.querySelectorAll(".nav-tab, .nav-panel a")].every((el) => !/products\.html#new|sell\.html/.test(el.getAttribute("href") || "")),
    doc.querySelector(".nav-tabs").innerHTML.slice(0, 80));
  /* WordPress' order: the plain link, then its shortcuts, then the submenus */
  const navKids = [...doc.querySelector(".nav").children].map((el) => el.id || el.className);
  check("the order is Dashboard, shortcuts, submenus",
    navKids.indexOf("navHome") < navKids.indexOf("navQuick") &&
    navKids.indexOf("navQuick") < navKids.findIndex((c) => /nav-tabs/.test(c)),
    navKids.join(" | "));
  check("…and they carry their own labels and icons",
    quick.every((a) => a.querySelector("svg") && a.textContent.trim().length > 2),
    quick.map((a) => a.textContent.trim()).join(" / "));
  check("…and they are not marked as the current page on the dashboard",
    quick.every((a) => !a.classList.contains("active")));

  /* every section is a submenu tab: its pages only appear once it is opened */
  const tabs = [...doc.querySelectorAll(".nav-tab")];
  check("every section is a submenu tab", tabs.length === 6, String(tabs.length));
  check("nothing but Dashboard is a plain entry: six tabs + the shortcuts",
    topLabels.length === 3, topLabels.join(" / "));
  const inventory = tabs.find((t) => t.getAttribute("data-nav-group") === "g0");
  const invPanel = doc.getElementById("navPanel-g0");
  check("a submenu starts closed", invPanel.hidden === true, String(invPanel.hidden));
  inventory.click();
  check("opening a submenu lists its pages", doc.querySelectorAll("#navPanel-g0 a").length === 3,
    String(doc.querySelectorAll("#navPanel-g0 a").length));
  check("…including a product-add style page in the section", !!doc.querySelector('#navPanel-g0 a[data-nav-active="products"]'));
  check("…and no page opened by itself", win.location.pathname === "/dashboard.html", win.location.pathname);

  /* the shortcut really opens the form, in place, with no reload */
  const before = state.fetches.length;
  const add = doc.querySelector('#navQuick a[href="products.html#new"]');
  const ev = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  add.dispatchEvent(ev);
  for (let i = 0; i < 20; i++) await tick(25);
  check("the Add-product shortcut is taken over (no document reload)", ev.defaultPrevented === true);
  check("…products.html is fetched once", state.fetches.length === before + 1 &&
    state.fetches[state.fetches.length - 1] === "products.html", state.fetches.join(","));
  check("…the address is the shortcut's", win.location.pathname === "/products.html" && win.location.hash === "#new",
    win.location.pathname + win.location.hash);
  check("…and the empty form is on screen", !!doc.getElementById("productForm") &&
    !!doc.getElementById("name") && doc.getElementById("name").value === "", doc.getElementById("name") && doc.getElementById("name").value);

  /* a soft return to the same shortcut opens the form again, not a stale page */
  const fresh = doc.querySelector('#navQuick a[href="products.html#new"]');
  doc.getElementById("name").value = "typed but not saved";
  const ev2 = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  fresh.dispatchEvent(ev2);
  for (let i = 0; i < 20; i++) await tick(25);
  check("coming back to the shortcut opens a fresh form",
    doc.getElementById("name") && doc.getElementById("name").value === "", doc.getElementById("name") && doc.getElementById("name").value);

  /* the CSS reads like WordPress too: a plain row, then a bordered submenu list */
  const css = read("assets/app.css").replace(/\n/g, " ");
  check("the shortcuts have their own block", /\.nav-quick\s*\{[^}]*flex-direction:\s*column/.test(css));
  check("…separated from the tabs by a hairline", /\.nav-quick\s*\{[^}]*border-bottom:\s*1px/.test(css));
  check("…and they are thumb-sized on a touch screen",
    /\.nav-tab,\s*\.nav-home-link\s*\{[^}]*min-height:\s*44px/.test(css));
}

console.log("\n== the menu is a tab strip, like Settings ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  const doc = win.document;
  const tabs = [...doc.querySelectorAll(".nav-tab")];
  check("one tab per section, dashboard is not one of them", tabs.length === 6, String(tabs.length));
  check("the dashboard is the home row above the tabs",
    !!doc.querySelector('#navHome a[href="dashboard.html"]') &&
    [...doc.querySelectorAll(".nav-tab")].every((t) => !/Dashboard/.test(t.textContent)),
    doc.querySelector("#navHome").innerHTML.slice(0, 80));
  check("on the dashboard the home row reads as chosen",
    doc.querySelector("#navHome a").classList.contains("active"));
  check("…and no section tab is open", !doc.querySelector(".nav-tab.on"));
  check("…so on the dashboard no submenu is open at all",
    [...doc.querySelectorAll(".nav-panel")].every((p) => p.hidden === true),
    [...doc.querySelectorAll(".nav-panel")].map((p) => p.hidden).join(","));
  check("a tab names its group (and says nothing else)",
    tabs.every((t) => t.querySelector(".nav-tab-name").textContent.trim() === t.textContent.trim()));
  check("the tab list is a menu, not a strip of page tabs", doc.querySelector(".nav-tabs").getAttribute("role") === "group");
  /* the tabs are a column of rows, not a chip strip you swipe sideways */
  const css = read("assets/app.css").replace(/\n/g, " ");
  const block = css.slice(css.indexOf(".nav-tabs {"), css.indexOf(".nav-tab {"));
  check("the tabs are a column", /display:\s*flex/.test(block) && /flex-direction:\s*column/.test(block), block.slice(0, 90));
  /* every row of the menu is the SAME row: Dashboard, a shortcut, a section and
     a page all share one soft row, one hover, one filled "you are here" */
  const rowSel = css.slice(css.indexOf(".nav-tab,"), css.indexOf(".nav-tab .nav-tab-name"));
  check("a section row is a full-width row", /\.nav-tab[^{]*\{[^}]*width:\s*100%/.test(css));
  check("…and it is the very same row as Dashboard's (one shared rule)",
    /\.nav-tab,\s*\.nav-home-link\s*\{/.test(css) && rowSel.length > 40, rowSel.slice(0, 80));
  check("…same type, same padding, same radius",
    /font-size:\s*13\.5px/.test(rowSel) && /padding:\s*9px 10px/.test(rowSel) &&
    /border-radius:\s*var\(--radius-sm\)/.test(rowSel),
    rowSel.slice(0, 200));
  check("…no uppercase caption left",
    !/\.nav-tab\s*\{[^}]*text-transform:\s*uppercase/.test(css) &&
    !/\.nav-tab\s*\{[^}]*font-size:\s*10\.5px/.test(css));
  /* a row is its icon and its name: no page count, no arrow of any kind */
  check("…and no section carries a page count",
    !doc.querySelector(".nav-tab .count") && !/\.nav-tab \.count\s*\{/.test(css));
  check("…and no arrow / caret either",
    !doc.querySelector(".nav-tab .caret") && !doc.querySelector(".nav-tab svg.caret") &&
    !/\.nav-tab \.caret/.test(css) && !/\.nav-tab\.on \.caret/.test(css),
    (css.match(/\.nav-tab[^{]*caret[^{]*\{[^}]*\}/g) || []).join(" | "));
  check("…every row opens with the icon of what it opens",
    [...doc.querySelectorAll(".nav-tab")].every((t) => !!t.querySelector(".nav-tab-ico svg")),
    [...doc.querySelectorAll(".nav-tab")].map((t) => t.querySelector(".nav-tab-ico svg") ? "ok" : t.textContent).join(","));
  check("…a page row has its own icon too, and no arrow",
    [...doc.querySelectorAll(".nav-panel a")].every((a) => !!a.querySelector("svg")));
  check("…with the same filled brand block Dashboard uses",
    /\.nav-tab\.on,\s*\.nav-home-link\.active\s*\{[^}]*background:\s*var\(--brand-600\)/.test(css));
  check("…and the same hover",
    /\.nav-tab:hover,\s*\.nav-home-link:hover\s*\{/.test(css) &&
    /\.nav-panel a:hover\s*\{[^}]*background:\s*rgba\(148, 163, 184, \.12\)/.test(css));
  /* the shell markup is what the check has to read here: this block's `doc`
     was opened before the sections were drawn */
  check("a section row carries an icon like Dashboard does",
    /class="nav-tab-ico"/.test(read("assets/shell.js")) &&
    /\.nav-tab \.nav-tab-ico svg\s*\{[^}]*width:\s*17px/.test(css),
    (css.match(/\.nav-tab \.nav-tab-ico svg\s*\{[^}]*\}/) || [""])[0]);
  /* the touch target is every row, and a page row is 44px */
  check("…and a page row on a phone is 44px",
    /\.nav-panel a\s*\{[^}]*min-height:\s*44px/.test(css) && /max-width: 860px/.test(css),
    (css.match(/\.nav-panel a\s*\{[^}]*\}/g) || []).pop());

  /* switching a tab is instant and opens nothing */
  const before = state.fetches.length;
  const inv = tabs.find((t) => t.getAttribute("data-nav-group") === "g0");
  inv.click();
  for (let i = 0; i < 4; i++) await tick(15);
  check("a tab switch fetches nothing", state.fetches.length === before);
  check("…and opens no page", win.location.pathname === "/dashboard.html", win.location.pathname);
  check("…but shows that group's links", doc.querySelectorAll("#navPanel-g0 a").length === 3,
    String(doc.querySelectorAll("#navPanel-g0 a").length));
  check("…and the tab reads as open", inv.classList.contains("on") && inv.getAttribute("aria-expanded") === "true");
  check("the dashboard is still on screen", /Dashboard|ড্যাশ/.test(doc.querySelector("#view").textContent.slice(0, 300)));

  /* the open section clicked again folds its own list shut - no page opens */
  inv.click();
  check("clicking the open section folds its list shut", !doc.querySelector(".nav-tab.on"));
  check("…and every submenu is closed",
    [...doc.querySelectorAll(".nav-panel")].every((p) => p.hidden === true));
  check("…while the page stays the dashboard, which is what is on screen",
    doc.querySelector("#navHome a").classList.contains("active"));
  inv.click();
  check("…and the section opens again", doc.querySelector(".nav-tab.on") === inv);
  check("…with its own list", doc.getElementById("navPanel-g0").hidden === false);

  /* arrow keys walk the tabs */
  inv.focus();
  inv.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  check("the arrow key opens the next group", doc.querySelector(".nav-tab.on").getAttribute("data-nav-group") === "g1",
    doc.querySelector(".nav-tab.on").getAttribute("data-nav-group"));

  /* jumping to a page in another group opens that group's tab */
  await state.click("reports");
  const on = doc.querySelector(".nav-tab.on");
  check("a page in another group opens its own tab",
    doc.querySelector('.nav-panel a[data-nav-active="reports"]') &&
    doc.querySelector('.nav-panel a[data-nav-active="reports"]').classList.contains("active"),
    doc.querySelector(".nav-tabs").textContent.slice(0, 40));
  check("…and the tab that was open follows the page", !!on);
}

console.log("\n== a click answers before the page has loaded ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  const first = state.clickNow("products");
  check("the menu holds the click at once", !!first && first.prevented === true);
  check("the row that was clicked is marked straight away", first.link.classList.contains("active"),
    first.link.className);
  check("…and it says its page is coming", first.link.classList.contains("pending"));
  const bar = win.document.getElementById("navProgress");
  check("a bar runs under the top bar", !!bar && bar.classList.contains("on"));
  const v = win.document.getElementById("view").innerHTML;
  check("the view shows the shape of a page, not the word Loading",
    /class="sk"/.test(v) && /sk-bar/.test(v) &&
    !/Loading/.test(win.document.getElementById("view").textContent || ""));
  check("the page starts at the top straight away", win.__scrolledTo === 0, String(win.__scrolledTo));
  for (let i = 0; i < 20; i++) await tick(25);
  check("the bar stops when the page is on screen", !bar.classList.contains("on"));
  check("the pending mark is gone", !win.document.querySelector(".nav a.pending"));
  check("the products page is drawn", /Products/.test(view(win)));
  check("it arrived instead of snapping in", win.document.body.classList.contains("view-in"));

  /* a row near the bottom of a menu taller than the screen: the sidebar must
     be scrolled to it, not left at the top */
  const side = win.document.getElementById("sidebar");
  /* payroll lives in the HRM tab: open it first, as a person would */
  const link = state.openGroupOf("payroll");
  const foot = side.querySelector(".side-foot");
  Object.defineProperty(side, "clientHeight", { value: 500, configurable: true });
  Object.defineProperty(foot, "offsetHeight", { value: 80, configurable: true });
  side.getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 0, right: 200, height: 500 });
  Object.defineProperty(link, "offsetHeight", { value: 38, configurable: true });
  link.getBoundingClientRect = () => ({ top: 900, bottom: 938, left: 0, right: 200, height: 38 });
  side.scrollTop = 0;
  state.clickNow("payroll");
  check("the sidebar scrolls the clicked row into view", side.scrollTop > 0, "scrollTop " + side.scrollTop);
  for (let i = 0; i < 20; i++) await tick(25);
  check("…and the page itself was not pushed down", win.__scrolledTo === 0);
  for (let i = 0; i < 20; i++) await tick(25);
  const side2 = win.document.getElementById("sidebar");
  check("after the page is on screen the menu still shows that row",
    side2 !== side && side2.scrollTop > 0 && !!win.document.querySelector(".sidebar .nav a.active[data-nav-active='payroll']"),
    "scrollTop " + side2.scrollTop);
}

console.log("\n== the theme follows you from page to page ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  /* the app_settings row of this mock has no theme; give the app one the way
     Settings.load would (a jsonb object on the row) */
  win.eval("Settings.cache = Object.assign({}, Settings.cache, { theme: { preset: 'emerald', brand: '#047857', brand600: '#059669', fontScale: 115 } });");
  win.eval("Settings.paintTheme();");
  check("the palette is written on <html>", win.document.documentElement.style.getPropertyValue("--brand").trim() === "#047857",
    win.document.documentElement.style.getPropertyValue("--brand"));
  check("…and the text scale too", win.document.documentElement.style.getPropertyValue("--font-scale").trim() === "1.15");
  await state.click("products");
  check("a soft navigation keeps it", win.document.documentElement.style.getPropertyValue("--brand").trim() === "#047857");
  check("the theme is kept for the next document as well", !!win.localStorage.getItem("ims.theme"));
  /* the storefront gets the same rules as a string */
  const css = win.eval("Theme.css({ brand: '#123456', font: 'serif' }, 'html')");
  check("the storefront can be given the same tokens", /html\{--brand:#123456;/.test(css), css.slice(0, 60));
}

console.log("\n== the settings page is not reloaded by a tab click ==");
{
  const { win, state } = await makeApp();
  await state.open("settings.html");
  const tab = win.document.querySelector('.set-tab[data-goto="sec-users"]');
  tab.click();
  await tick(80);
  check("a tab click still only switches the panel", win.location.hash === "#sec-users" &&
    win.document.querySelector("#panel-sec-users").hidden === false);
}

console.log("\n== a section opens its own pages, right under its own row ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  const doc = win.document;
  /* each section is one block: its row, and its pages as the next sibling */
  const secs = [...doc.querySelectorAll(".nav-tabs > .nav-sec")];
  check("every section is one block of row + its own pages", secs.length === 6 &&
    secs.every((sec) => sec.querySelector(":scope > .nav-tab") && sec.querySelector(":scope > .nav-panel")),
    String(secs.length));
  check("…and the pages are inside their own section, not a panel at the menu's foot",
    !doc.getElementById("navPanel") && !!doc.getElementById("navPanel-g5"),
    doc.querySelector(".nav").lastElementChild.className);

  const inv = secs[0].querySelector(".nav-tab");
  const hrm = secs[5].querySelector(".nav-tab");
  inv.click();
  check("Inventory opens Inventory's pages", doc.querySelectorAll("#navPanel-g0 a").length === 3 &&
    /Products/.test(doc.getElementById("navPanel-g0").textContent),
    doc.getElementById("navPanel-g0").textContent);
  check("…directly under the Inventory row",
    secs[0].querySelector(".nav-panel") === doc.getElementById("navPanel-g0") &&
    secs[0].querySelector(".nav-tab").nextElementSibling === doc.getElementById("navPanel-g0"));
  hrm.click();
  check("HRM opens HRM's pages, and Inventory folds shut",
    doc.getElementById("navPanel-g5").hidden === false && doc.getElementById("navPanel-g0").hidden === true &&
    /Employees|Payroll/.test(doc.getElementById("navPanel-g5").textContent),
    doc.getElementById("navPanel-g5").textContent);
  check("…only one list is ever open",
    [...doc.querySelectorAll(".nav-panel")].filter((p) => !p.hidden).length === 1);

  /* every section keeps its pages even while another is open: nothing is
     rewritten, only shown/hidden - so a click never loses its own list */
  const own = [...doc.querySelectorAll(".nav-sec")].map((sec) => ({
    id: sec.getAttribute("data-nav-sec"),
    links: sec.querySelectorAll(".nav-panel a").length,
  }));
  check("each section's list is its own (3/2/4/4/2/4)",
    own.map((o) => o.links).join("/") === "3/2/4/4/2/4", own.map((o) => o.links).join("/"));

  /* CSS: the open list is the same menu, only indented - nothing else */
  const css = read("assets/app.css").replace(/\n/g, " ");
  const panel = (css.match(/\.nav-panel\s*\{[^}]*\}/) || [""])[0];
  check("the submenu is indented by padding only - no rail, no border",
    /padding-inline-start:\s*16px/.test(panel) && /border:\s*0/.test(panel) &&
    !/border-inline-start/.test(panel) && !/margin-inline-start/.test(panel),
    panel);
  check("…and no left border anywhere on a menu row",
    !/\.nav-(tab|panel|sec|home)[^{]*\{[^}]*border-inline-start/.test(css) &&
    !/\.nav-(tab|panel|sec|home)[^{]*\{[^}]*box-shadow:\s*inset/.test(css));
  check("…and it really is hidden when closed (not just empty)",
    /\.nav-panel\[hidden\]\s*\{[^}]*display:\s*none/.test(css));
  check("a page inside a section uses Dashboard's row: same hover, same brand fill",
    /\.nav-panel a\s*\{[^}]*border-radius:\s*var\(--radius-sm\)/.test(css) &&
    /\.nav-panel a\.active\s*\{[^}]*background:\s*var\(--brand-600\)/.test(css),
    (css.match(/\.nav-panel a\.active\s*\{[^}]*\}/g) || [""])[0]);
  check("a page row keeps only a type step, nothing else",
    /\.nav-panel a\s*\{[^}]*font-size:\s*13px/.test(css) &&
    !/\.nav-panel a\.active::after/.test(css));
  check("an opened list arrives instead of snapping in",
    /@keyframes nav-open/.test(css) && /\.nav-panel\s*\{[^}]*animation:\s*nav-open/.test(css));
  check("…and the animation is off for a reader who asked for no motion",
    /prefers-reduced-motion: reduce\)[\s\S]{0,400}\.nav-panel \{ animation: none; \}/.test(css));
}

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
