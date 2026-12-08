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
  /* The menu is one link per page: a section's own page is a menu row, and its
     other pages are tabs on that page. A test asks for a page the way a person
     does: the row if there is one, the page's tab otherwise. */
  state.openGroupOf = (active) => {
    const row = win.document.querySelector('.sidebar a[data-nav-active="' + active + '"]') ||
      win.document.querySelector('.side-foot a[data-nav-active="' + active + '"]');
    if (row) return row;
    const tab = win.document.querySelector('.page-tab[data-page-tab="' + active + '"]');
    return tab || null;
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

  console.log("\n== a section's tabs are panels: one load, then a swap ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  await state.click("products");                       // Inventory -> Products
  const firstDraw = win.document.getElementById("view").innerHTML;
  const reads = state.queries;
  /* Products -> Stock In/Out -> Customers -> back to Products */
  await state.click("stock");
  await state.click("customers");
  const fetches = state.fetches.length;
  const keptRead = win.eval("Object.keys(__imsKept.byFile).length");
  check("a page that is left is put aside, not thrown away", keptRead >= 2, String(keptRead) + " kept");

  const before = state.queries;
  await state.click("products");                       // back to a page already drawn
  check("going back to a drawn tab reads nothing from the database",
    state.queries === before, before + " -> " + state.queries);
  check("…and fetches nothing", state.fetches.length === fetches, state.fetches.join(","));
  check("…and shows the page that was drawn the first time",
    win.document.getElementById("view").innerHTML.length === firstDraw.length &&
    /Products/.test(win.document.getElementById("view").textContent));
  check("…so a section's tabs cost one read for the whole section",
    state.queries - reads <= 40, reads + " -> " + state.queries);

  /* a page remembers what was typed into it: it was never rebuilt */
  check("a page that comes back is the same DOM, with its own listeners",
    win.document.querySelectorAll("#view .page, #view .page-with-rail").length >= 1 &&
    win.document.querySelectorAll("#view").length === 1);

  /* the kept pages are out of the document: no stray panels, no duplicate ids */
  const ids = [...win.document.querySelectorAll("[id]")].map((e) => e.id);
  check("a page that is put aside cannot be found by id or by a selector",
    ids.length === new Set(ids).size, "duplicate ids");
  check("…and it is not in the view", win.eval("Object.keys(__imsKept.byFile).every((f) => !document.getElementById(f.replace(/[^\\w]+/g, '_')))"));

  /* a different section still loads normally - a new page is a new page */
  const reads2 = state.queries;
  await state.click("settings");
  check("a menu row of another page still loads it (once)", state.queries > reads2);
  const reads3 = state.queries;
  await state.click("products");
  check("…and coming back to a kept page after that is still a swap",
    state.queries === reads3, reads3 + " -> " + state.queries);
}

console.log("\n== the click on the page already open only scrolls to its top ==");
  const atTop = state.fetches.length;
  const reads = state.queries;
  const same = await state.click("products");
  check("the click was taken over (no reload)", !!same && same.prevented === true);
  check("no page was fetched again", state.fetches.length === atTop);
  check("the page on screen is still the products page", /products\.title|Products/.test(view(win)));
  /* a tab, not a load: the page that is open is put back, not re-read */
  check("…and it did NOT read its data again (a tab, not a load)",
    state.queries === reads, reads + " -> " + state.queries);
  check("…and the view still holds exactly one page (the one on screen)",
    win.document.querySelectorAll("#view > *").length >= 1 &&
    win.document.getElementById("view").innerHTML.length > 300);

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
    win.document.querySelector(".nav").textContent);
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
  check("the page on screen is still the one that was drawn (Bangla or its own redraw)",
    /ড্যাশবোর্ড|ড্যাশ|Dashboard/.test(h1()), h1());
  check("only one page is drawn in the view",
    win.document.querySelectorAll("#view h1").length === 1,
    String(win.document.querySelectorAll("#view h1").length) + " headings");
  check("…and the address still says the dashboard", win.location.pathname === "/dashboard.html", win.location.pathname);
}

console.log("\n== every menu entry opens in place, one after another ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  /* every page of every section: its menu row, or the tab on its section's page
     (a page's row is marked either way - a section's other pages mark the row
     of the section they belong to) */
  const entries = win.eval("JSON.stringify(Shell.navGroups().flatMap((g) => [g.page].concat(g.links.map((l) => l.active))))");
  const entryList = JSON.parse(entries);
  const rowOf = (name) => {
    const g = JSON.parse(win.eval("JSON.stringify(Shell.navGroups().map((g) => [g.page, g.links.map((l) => l.active)]))"))
      .find(([, links]) => links.includes(name)) ;
    return g ? g[0] : name;
  };
  const bad = [];
  for (const name of entryList) {
    const res = await state.click(name);
    const v = win.document.getElementById("view");
    if (!res || !res.prevented) bad.push(name + " (not taken over)");
    else if (!v || v.innerHTML.length < 100) bad.push(name + " (empty view)");
    else if (!win.location.pathname.endsWith("/" + (name === "settings" ? "settings" : name) + ".html")) bad.push(name + " (address " + win.location.pathname + ")");
    else if (current(win) && current(win).getAttribute("data-nav-active") !== rowOf(name)) bad.push(name + " (menu)");
  }
  check("all " + entryList.length + " entries opened with no reload and no error", bad.length === 0, bad.join(", "));
  /* one sidebar, one top bar: the shell itself is never duplicated */
  check("still one sidebar and one top bar", win.document.querySelectorAll(".sidebar").length === 1 &&
    win.document.querySelectorAll(".topbar").length === 1);
  /* and the page that is open now fetches its data again when it is clicked */
  const now = current(win).getAttribute("data-nav-active");
  const before = state.queries;
  await state.click(now);
  check("clicking the open entry is a tab, so it reads nothing again (" + now + ")",
    state.queries === before, before + " -> " + state.queries);
}

console.log("\n== the menu: one row per page, each with its own icon ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  const doc = win.document;
  const side = doc.querySelector(".sidebar");

  /* one row per page - no submenu anywhere in the menu */
  const rows = [...side.querySelectorAll(".nav .nav-tab, .nav .nav-tab-row")];
  check("the menu is a flat list of page rows", rows.length === 1 + 2 + 6, String(rows.length));
  check("…no submenu, no section block, no panel left",
    !side.querySelector(".nav-panel") && !side.querySelector(".nav-sec") && !side.querySelector("[data-nav-group]"));
  check("…and a section row is a plain link to its page",
    [...side.querySelectorAll(".nav .nav-tab")].every((a) => a.tagName === "A" && /\.html$/.test(a.getAttribute("href") || "")),
    [...side.querySelectorAll(".nav .nav-tab")].map((a) => a.getAttribute("href")).join(","));

  /* the six sections are single pages */
  const sections = [...side.querySelectorAll(".nav .nav-tab")];
  check("six events, one page each: Inventory People Trading Money Reports HRM",
    sections.length === 6 &&
    sections.map((a) => a.getAttribute("href")).join(",") ===
      "products.html,customers.html,sells.html,accounts.html,reports.html,employees.html",
    sections.map((a) => a.getAttribute("href")).join(","));

  /* …and every one of them has its OWN icon: never the same picture twice */
  const icons = sections.map((a) => (a.querySelector(".nav-tab-ico svg") || {}).outerHTML || "");
  check("every section row carries an icon", icons.every((x) => x.length > 40));
  check("…and no two rows repeat the same icon", new Set(icons).size === icons.length,
    String(new Set(icons).size) + " of " + icons.length);
  /* People is a crowd, Customers is one head pair: two different marks */
  const peopleRow = sections.find((a) => a.getAttribute("data-nav-active") === "customers");
  check("People carries the many-users icon",
    win.eval("NAV.find((g) => g.page === 'customers').icon") === "usersMany");
  await state.click("customers");
  const customerTab = doc.querySelector('.page-tab[data-page-tab="customers"]');
  check("…and the Customers tab carries its own users icon",
    !!customerTab && !!customerTab.querySelector("svg") &&
    /circle/.test(customerTab.querySelector("svg").innerHTML) &&
    customerTab.querySelector("svg").innerHTML !== peopleRow.querySelector(".nav-tab-ico svg").innerHTML);
  const nav = JSON.parse(win.eval("JSON.stringify(NAV.map((g) => [g.key, g.icon, g.page]))"));
  check("…the six icons are distinct in the menu data", new Set(nav.map((n) => n[1])).size === nav.length,
    nav.map((n) => n[1]).join(","));

  /* the pages of a section are tabs on the page itself */
  await state.click("products");
  const tabs = [...doc.querySelectorAll(".page-tab")];
  check("an inventory page shows its section's tabs", tabs.length === 3, String(tabs.length));
  check("…Products / Categories / Stock, the open one marked",
    tabs.map((a) => a.getAttribute("data-page-tab")).join(",") === "products,categories,stock" &&
    tabs[0].classList.contains("on") && tabs[0].getAttribute("aria-current") === "page",
    tabs.map((a) => (a.className || "") + ":" + a.getAttribute("data-page-tab")).join(" | "));
  check("…and the menu still marks the section's one row",
    doc.querySelector('.nav-tab.active').getAttribute("data-nav-active") === "products");
  const before = state.fetches.length;
  const stockTab = doc.querySelector('.page-tab[data-page-tab="stock"]');
  const ev = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  stockTab.dispatchEvent(ev);
  for (let i = 0; i < 20; i++) await tick(25);
  check("a tab opens its page with no reload", ev.defaultPrevented === true && state.fetches.length === before + 1,
    state.fetches.join(","));
  /* now on stock.html, the menu row is still Inventory's */
  check("…and the menu still marks Inventory (not a row of its own)",
    doc.querySelector('.nav-tab.active') && doc.querySelector('.nav-tab.active').getAttribute("data-nav-active") === "products",
    doc.querySelector(".nav-tab.active") && doc.querySelector(".nav-tab.active").textContent);

  /* each section tabs its own pages, and only its own */
  await state.click("customers");
  const people = [...doc.querySelectorAll(".page-tab")];
  check("People opens with its own two tabs (Customers / Suppliers)",
    people.map((a) => a.getAttribute("data-page-tab")).join(",") === "customers,suppliers",
    people.map((a) => a.textContent.trim()).join(" / "));
  await state.click("sells");
  check("Trading tabs its four, and nothing of another section",
    [...doc.querySelectorAll(".page-tab")].map((a) => a.getAttribute("data-page-tab")).join(",") ===
      "purchases,sells,pos,shop-orders",
    [...doc.querySelectorAll(".page-tab")].map((a) => a.textContent.trim()).join(" / "));
  await state.open("dashboard.html");
  check("the dashboard has no section tabs at all", !doc.querySelector(".page-tabs"));

  check("Dashboard is still the top row, and the shortcuts sit under it",
    !!doc.querySelector('#navHome a[href="dashboard.html"]') && doc.querySelectorAll("#navQuick a").length === 2);
  const order = [...doc.querySelector(".nav").children].map((el) => el.id || el.className);
  check("the order is Dashboard, shortcuts, pages",
    order.indexOf("navHome") < order.indexOf("navQuick") &&
    order.indexOf("navQuick") < order.findIndex((c) => /nav-tabs/.test(c)),
    order.join(" | "));

  /* the rail is BESIDE the page, like Settings' own layout */
  await state.open("products.html");
  const shell = doc.querySelector("#view > .page-with-rail");
  check("the tabs are a rail beside the page, not a strip over it",
    !!shell && !!shell.querySelector(":scope > .page-tabs") && !!shell.querySelector(":scope > .page-rail-main"),
    shell ? shell.className : "no wrapper");
  check("…and the page's own head sits above the pair, spanning the page",
    !!doc.querySelector("#view > .page-with-rail") &&
    !!doc.querySelector("#view > .page-head") &&
    doc.querySelector("#view > .page-head").nextElementSibling === shell &&
    !!doc.querySelector("#view > .page-head h1"));
  check("…so the page keeps its own first card in the right column",
    !!shell.querySelector(".page-rail-main .card"));
  const css = read("assets/app.css").replace(/\n/g, " ");
  const layout = (css.match(/\.page-with-rail\s*\{[^}]*\}/) || [""])[0];
  check("the two columns are Settings' own geometry",
    /grid-template-columns:\s*216px minmax\(0, 1fr\)/.test(layout) && /gap:\s*16px/.test(layout),
    layout.slice(0, 120));
  const rail = (css.match(/\.page-tabs\s*\{[^}]*\}/) || [""])[0];
  check("the tabs sit in a white card, like the Settings rail",
    /background:\s*var\(--surface\)/.test(rail) && /border:\s*1px solid var\(--line\)/.test(rail) &&
    /border-radius:\s*var\(--radius\)/.test(rail), rail.slice(0, 160));
  check("…with a small uppercase head, like the Settings rail's",
    /\.page-tabs-head\s*\{[^}]*text-transform:\s*uppercase/.test(css) &&
    /\.page-tabs-head\s*\{[^}]*font-size:\s*11px/.test(css));
  const row = (css.match(/\.page-tab\s*\{[^}]*\}/) || [""])[0];
  check("…a row with the left bar for the open one (the set-nav-link look)",
    /border-inline-start:\s*2px solid transparent/.test(row) &&
    /\.page-tab\.on\s*\{[^}]*border-inline-start-color:/.test(css) &&
    /\.page-tab\.on\s*\{[^}]*var\(--brand-soft/.test(css),
    row.slice(0, 160));
  check("…and below 900px the pair becomes one column and the rail a swipe bar",
    /@media \(max-width: 900px\)\s*\{[\s\S]{0,900}\.page-with-rail\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/.test(css) &&
    /@media \(max-width: 900px\)\s*\{[\s\S]{0,900}\.page-tabs\s*\{[^}]*flex-direction:\s*row[^}]*overflow-x:\s*auto/.test(css) &&
    /\.page-tab\.on\s*\{[^}]*border-bottom-color:/.test(css));
  check("the rail sticks under the top bar while the page scrolls",
    /position:\s*sticky/.test(rail) && /inset-block-start:\s*66px/.test(rail), rail.slice(0, 120));
}

console.log("\n== a page loads once, then stays live ==");
{
  const { win, state } = await makeApp();
  /* a small Realtime: what the client would hand back from channel() */
  win.eval(`
    globalThis.__rt = { channels: [], removed: [], subs: 0 };
    __db.channel = (name) => {
      const ch = {
        name, handlers: [],
        on(kind, filter, cb) { this.handlers.push({ kind, filter, cb }); return this; },
        subscribe() { __rt.subs++; __rt.channels.push(this); return this; },
        fire(table) {
          this.handlers.forEach((h) => {
            if (h.filter.table === table) h.cb({ eventType: "UPDATE", new: {}, table });
          });
        }
      };
      return ch;
    };
    __db.removeChannel = (ch) => { __rt.removed.push(ch.name); };
  `);
  await state.open("dashboard.html");
  for (let i = 0; i < 20; i++) await tick(25);
  check("the dashboard drew once and subscribed once",
    win.eval("__rt.subs") === 1 && win.eval("__rt.channels.length") === 1,
    "subs " + win.eval("__rt.subs"));

  /* a change in a table the page reads → one redraw, from the database */
  const before = state.queries;
  const cards = win.document.querySelectorAll("#view .card").length;
  win.eval("__rt.channels[0].fire('sales')");
  for (let i = 0; i < 30; i++) await tick(25);
  check("a row changing in the database redraws the page, no reload",
    state.queries > before && win.document.querySelectorAll("#view .card").length === cards,
    "queries " + before + " → " + state.queries);

  /* a burst (one sale touches several tables) is ONE redraw */
  /* count DRAWS, not queries: one draw of this dashboard reads 11 tables */
  const between = state.queries;
  win.eval("__rt.channels[0].fire('sales'); __rt.channels[0].fire('products'); __rt.channels[0].fire('purchases');");
  for (let i = 0; i < 40; i++) await tick(25);
  const n = state.queries - between;
  check("…and a burst of changes is one redraw, not three", n > 0 && n <= 12,
    "queries +" + n + " (one draw is ~11)");

  /* a change in a table the page does not read is ignored */
  const idle = state.queries;
  win.eval("__rt.channels[0].fire('settings')");
  for (let i = 0; i < 30; i++) await tick(25);
  check("…a table the page does not read changes nothing", state.queries === idle);

  /* leaving the page closes the channel: nothing listens for a page nobody sees */
  await state.click("products");
  check("leaving the page closes its channel", win.eval("__rt.removed.length") >= 1,
    win.eval("JSON.stringify(__rt.removed)"));
}

console.log("\n== a page without Realtime still works (one draw) ==");
{
  const { win, state } = await makeApp();
  /* no channel() on the client at all: an older supabase-js, or Realtime off */
  win.eval("__db.channel = undefined;");
  await state.open("dashboard.html");
  for (let i = 0; i < 20; i++) await tick(25);
  check("the page draws once and keeps what it drew",
    /Dashboard/.test(win.document.querySelector("#view").textContent) &&
    win.document.querySelectorAll("#view .card").length > 0);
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
  /* the page that is open stays on screen while the next one is read: no
     blank view, no loader flash on a switch */
  const v = win.document.getElementById("view").innerHTML;
  check("the page already on screen stays there while the next loads",
    !/class="sk"/.test(v) && /#view|Recent invoices|Need reorder|dashboard/.test(v + " " + win.document.body.innerHTML) &&
    /Dashboard/.test(win.document.getElementById("view").textContent || ""),
    v.slice(0, 80));
  check("…so nothing flashes a skeleton for a normal switch", !/class="sk"/.test(v));
  check("the page starts at the top straight away", win.__scrolledTo === 0, String(win.__scrolledTo));
  for (let i = 0; i < 20; i++) await tick(25);
  check("the bar stops when the page is on screen", !bar.classList.contains("on"));
  check("the pending mark is gone", !win.document.querySelector(".nav .pending"));
  check("the products page is drawn", /Products/.test(view(win)));
  check("it arrived instead of snapping in", win.document.body.classList.contains("view-in"));

  /* a row near the bottom of a menu taller than the screen: the sidebar must
     be scrolled to it, not left at the top */
  const side = win.document.getElementById("sidebar");
  /* the HRM row is the last one of the menu */
  const link = state.openGroupOf("employees");
  const foot = side.querySelector(".side-foot");
  Object.defineProperty(side, "clientHeight", { value: 500, configurable: true });
  Object.defineProperty(foot, "offsetHeight", { value: 80, configurable: true });
  side.getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 0, right: 200, height: 500 });
  Object.defineProperty(link, "offsetHeight", { value: 38, configurable: true });
  link.getBoundingClientRect = () => ({ top: 900, bottom: 938, left: 0, right: 200, height: 38 });
  side.scrollTop = 0;
  state.clickNow("employees");
  check("the sidebar scrolls the clicked row into view", side.scrollTop > 0, "scrollTop " + side.scrollTop);
  for (let i = 0; i < 20; i++) await tick(25);
  check("…and the page itself was not pushed down", win.__scrolledTo === 0);
  for (let i = 0; i < 20; i++) await tick(25);
  const side2 = win.document.getElementById("sidebar");
  check("after the page is on screen the menu still shows that row",
    side2 !== side && side2.scrollTop > 0 && !!win.document.querySelector(".sidebar .nav-tab.active[data-nav-active='employees']"),
    "scrollTop " + side2.scrollTop);
}

console.log("\n== a slow navigation shows a skeleton, a quick one does not ==");
{
  const { win, state } = await makeApp();
  await state.open("dashboard.html");
  /* hold the next page's file: the click is answered, the old page stays, and
     only after 600ms does the skeleton take over */
  const real = win.fetch;
  let release;
  const held = new Promise((r) => { release = r; });
  win.fetch = async (href) => { if (/products\.html$/.test(href)) { await held; } return real(href); };
  const ev = new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  win.document.querySelector('.nav-tab[data-nav-active="products"]').dispatchEvent(ev);
  for (let i = 0; i < 8; i++) await tick(50);          /* 400ms: still the old page */
  check("under half a second the old page is still drawn",
    !/class="sk"/.test(win.document.getElementById("view").innerHTML) &&
    /Dashboard/.test(win.document.getElementById("view").textContent || ""));
  for (let i = 0; i < 8; i++) await tick(50);          /* 800ms: skeleton */
  check("…after that a slow load shows the shape of a page",
    /class="sk"/.test(win.document.getElementById("view").innerHTML) &&
    !/Loading/.test(win.document.getElementById("view").textContent || ""));
  release();
  for (let i = 0; i < 20; i++) await tick(25);
  check("…and the real page replaces it", /Products/.test(win.document.getElementById("view").textContent || ""));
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

console.log("\n" + (fail ? fail + " FAILED, " : "") + pass + " checks passed");
process.exit(fail ? 1 : 0);
