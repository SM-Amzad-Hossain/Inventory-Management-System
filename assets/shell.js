/* ==========================================================================
   shell.js - sidebar + topbar shared by every page
   Usage in a page:
     <div id="app"></div>
     <script src="shell.js"></script> ... page script ...
     Shell.boot({ active: "products", title: "products.title" });
   ========================================================================== */
/* The menu is a list of PAGES - one row, one page, one click.

   * Dashboard is the first row.
   * QUICK is the pair a shop uses all day long - add a product and make a sale.
     They stay one click away, exactly the way WordPress keeps "New post" out of
     the Posts submenu.
   * NAV is the rest: each row is a page (Inventory, People, Trading, Money,
     Reports, HRM). There are no submenus any more: the page itself carries
     tabs for its section (Products / Categories / Stock on the inventory page)
     - see pageTabs() - so nothing is pushed two clicks away.
   * Every row has its OWN icon: two rows with the same picture read as the same
     thing, so a new section never repeats another's icon (see ICONS below). */
/* Shortcuts, not a location: a shop adds a product and takes money all day, so
   those two pages sit one click from every screen instead of inside a section's
   tab. They are never marked "you are here" - the section tab says where you
   are, and one menu never marks two rows. */
const QUICK = [
  { href: "products.html#new", key: "nav.addProduct", icon: "plus", module: "products" },
  { href: "sell.html", key: "sell.new", icon: "receipt", module: "sales" }
];

const NAV = [
  {
    /* ONE page per section (`href`), and its one icon. `pages` are the pages
       that belong to the same section: a section page links to them as its own
       tabs, and the menu marks this row while any of them is open (see
       belongs). No `pages` = a page that stands alone (Inventory, People). */
    href: "products.html",
    page: "products",
    key: "nav.inventory",
    icon: "layers",
    module: "products",
    pages: [
      { href: "products.html", key: "nav.products", icon: "box", active: "products", module: "products" },
      { href: "categories.html", key: "nav.categories", icon: "tag", active: "categories", module: "products" },
      { href: "stock.html", key: "nav.stock", icon: "stock", active: "stock", module: "products" }
    ]
  },
  {
    href: "customers.html",
    page: "customers",
    key: "nav.parties",
    icon: "usersMany",
    module: "parties",
    pages: [
      { href: "customers.html", key: "nav.customers", icon: "users", active: "customers", module: "parties" },
      { href: "suppliers.html", key: "nav.suppliers", icon: "truck", active: "suppliers", module: "parties" }
    ]
  },
  {
    href: "sells.html",
    page: "sells",
    key: "nav.trade",
    icon: "scale",
    module: "sales",
    pages: [
      { href: "purchases.html", key: "nav.purchases", icon: "cart", active: "purchases", module: "purchases" },
      { href: "sells.html", key: "nav.sells", icon: "receipt", active: "sells", module: "sales" },
      { href: "pos.html", key: "nav.pos", icon: "pos", active: "pos", module: "sales" },
      { href: "shop-orders.html", key: "shopord.nav", icon: "store", active: "shop-orders", module: "sales" }
    ]
  },
  {
    href: "accounts.html",
    page: "accounts",
    key: "nav.money",
    icon: "wallet",
    module: "accounts",
    pages: [
      { href: "accounts.html", key: "nav.accounts", icon: "wallet", active: "accounts", module: "accounts" },
      { href: "transactions.html", key: "nav.transactions", icon: "receipt", active: "transactions", module: "accounts" },
      { href: "expenses.html", key: "nav.expenses", icon: "cart", active: "expenses", module: "accounts" },
      { href: "loans.html", key: "nav.loans", icon: "users", active: "loans", module: "accounts" }
    ]
  },
  {
    href: "reports.html",
    page: "reports",
    key: "nav.reports",
    icon: "chart",
    module: "reports",
    pages: [
      { href: "reports.html", key: "nav.profit", icon: "chart", active: "reports", module: "reports" },
      { href: "stock-report.html", key: "nav.stockReport", icon: "stock", active: "stock-report", module: "reports" }
    ]
  },
  {
    href: "employees.html",
    page: "employees",
    key: "nav.hrm",
    icon: "boxes",
    module: "hrm",
    pages: [
      { href: "employees.html", key: "nav.employees", icon: "users", active: "employees", module: "hrm" },
      { href: "attendance.html", key: "nav.attendance", icon: "check", active: "attendance", module: "hrm" },
      { href: "leaves.html", key: "nav.leaves", icon: "calendar", active: "leaves", module: "hrm" },
      { href: "payroll.html", key: "nav.payroll", icon: "wallet", active: "payroll", module: "payroll" }
    ]
  }
  /* No system group: Users & roles and Backup & activity are tabs of Settings
     now, and Settings is the first item of the foot block - see sideFoot(). */
];

/* Every row of the menu carries its own icon, and no two sections share one.
   A section's page may reuse an icon inside its own section (Categories keeps
   the tag, Payroll keeps the wallet): those rows never sit side by side in the
   menu, because a section's pages are not in the menu any more. */
const ICONS = NAV.map((g) => g.icon);

/* The pages a menu click must open as a real visit, never as a tab: the public
   shop (its own header/footer, its own script, no #app) and the login page.
   They are named here because the router has to know before it fetches one.
   shop-orders.html is *not* one of them - it is the shop's order inbox, an
   admin page like the rest. */
const REAL_VISITS = new Set([
  "index.html", "shop.html", "shop-products.html", "shop-product.html",
  "shop-cart.html", "shop-checkout.html", "shop-order.html", "shop-track.html",
  "shop-wishlist.html", "shop-contact.html"
]);

/* The foot of the sidebar: Settings and Log out, pinned under the last nav
   group. Settings is still gated by the "settings" permission (the nav always
   was), and Log out is what the icon in the top bar did. */
function sideFootHTML(active) {
  const settingsOk = Perm.can("settings", "view");
  // the two tabs inside Settings mark Settings as open too
  const onSettings = ["settings", "users", "backup"].includes(active);
  return (
    '<div class="side-foot">' +
    (settingsOk
      ? '<a href="settings.html" data-nav-active="settings"' + (onSettings ? ' class="active"' : "") + ">" +
        SVG.settings + "<span>" + esc(tr("nav.settings")) + "</span></a>"
      : "") +
    '<button type="button" class="side-logout" id="sideLogout">' +
    SVG.logout + "<span>" + esc(tr("nav.logout")) + "</span></button>" +
    "</div>"
  );
}

const Shell = {
  session: null,
  profile: null,

  async boot(options = {}) {
    this.session = await requireLogin();
    if (!this.session) return null;
    /* a page is booted once and then kept in hand (see revive): a second boot
       of the same page - a click on the entry of the page that is open, a
       history move back to it - is answered with the page that is already
       drawn, not by clearing it and reading everything again */
    const file = location.href.split(/[?#]/)[0];
    if (this.revive(file)) {
      this._navDone = true;
      clearTimeout(this._slowTimer);
      this.busy(false);
      return this.session;
    }
    // every page can be opened again without a reload (see Shell.navigate): the
    // page script of a returned-to page boots itself a second time, and it gets
    // a clean view instead of the one it rendered before it left.
    this._options = options;
    this.paintView();
    this.mountRouter();
    this.trackWrites();
    this.rememberEntry();
    this.keepSelf();
    // A login made in the Supabase dashboard has no profiles row, and my_role()
    // then answers 'viewer' — every button hidden, with nothing to fix. This RPC
    // creates the row (the first one in an empty database becomes the admin) and
    // never changes a row that already exists. Silently ignored on a database
    // where sql/07-users.sql has not been run.
    let joined = null;
    // The company settings, the role/permissions and the profile header are
    // cached for the tab (core.js), so a second page load needs no request for
    // any of them. What is left is started together instead of one after the
    // other: every menu click used to wait for three round trips in a row.
    const known = !!cached("profile");
    const settingsDone = Settings.load().catch((e) => console.warn("settings", e));
    const permDone = Perm.load().catch((e) => console.warn("permissions", e));
    const profileDone = this.loadProfile();          // fetch only, paints later
    const joinDone = known
      ? Promise.resolve()
      : db
          .rpc("ensure_my_profile")
          .then(({ data }) => {
            if (data && data.created) joined = data;
          })
          .catch(() => {
            /* older database */
          });
    await Promise.all([settingsDone, permDone]);
    this.render(options);
    this.paintProfile();                             // header + role badge
    await Promise.all([profileDone, joinDone]);
    this.paintProfile();                             // in case it arrived late
    applyLang();
    this.wireChrome();
    if (joined) {
      // say it once, so nobody wonders where the role came from
      toast(tr(joined.role === "admin" ? "usr.joinedAdmin" : "usr.joinedViewer"));
    }
    return this.session;
  },

  render({ active = "", title = "" } = {}) {
    const root = $("app");
    if (!root) return;
    this.active = active;
    this.title = title;
    const s = Settings.cache || Settings.defaults;
    const brandName = s.trade_name || s.company_name || tr("app.name");
    // a logo set in Settings -> Company profile; blank keeps the initials tile
    const logoUrl = String(s.logo_url || "").trim();

    /* The menu is one row per PAGE: Dashboard, the two shortcuts and the six
       sections (Inventory, People, Trading, Money, Reports, HRM). A row is an
       icon and its name - no submenu, no arrow, no count - and every row has
       its own icon. A section's other pages (Categories, Stock, POS, …) are
       tabs on the page itself: see pageTabs(). */
    const current = this.groupOf(active);
    const onNewProduct = active === "products" && typeof location !== "undefined" && location.hash === "#new";
    const navHtml = this.navGroups()
      .map(
        (g) =>
          '<a class="nav-tab' + (!onNewProduct && current.page === g.page ? " active" : "") + '"' +
          ' href="' + g.href + '" data-nav-active="' + g.page + '">' +
          '<span class="nav-tab-ico" aria-hidden="true">' + (SVG[g.icon] || "") + "</span>" +
          '<span class="nav-tab-name">' + esc(tr(g.key)) + "</span></a>"
      )
      .join("");
    const quickHtml = this.navQuickHTML(active);

    /* the menu is rebuilt with the shell: keep it where it was, or a click on a
       row near the bottom would bring the sidebar back at its first row */
    const prevSide = $("sidebar");
    const sideScroll = prevSide ? prevSide.scrollTop : 0;

    const langs = LANGS.map(
      (l) => '<option value="' + l.code + '"' + (l.code === currentLang() ? " selected" : "") + ">" + esc(l.label) + "</option>"
    ).join("");

    root.innerHTML =
      '<div class="layout">' +
      '<aside class="sidebar" id="sidebar">' +
      '<div class="brand">' +
      (logoUrl
        ? '<div class="brand-logo img"><img src="' + esc(logoUrl) + '" alt="' + esc(brandName) + '" ' +
          'onerror="this.parentNode.classList.add(\'empty\');this.remove()"></div>'
        : '<div class="brand-logo">' + esc(initials(brandName)) + "</div>") +
      '<div class="brand-text"><div class="brand-name">' + esc(brandName) + "</div>" +
      '<div class="brand-sub">' + esc(s.slogan || tr("app.tagline")) + "</div></div></div>" +
      '<div class="nav">' +
      '<div class="nav-home" id="navHome">' + this.navHomeHTML(active) + "</div>" +
      quickHtml +
      '<div class="nav-tabs" role="group" aria-label="' + esc(tr("nav.menu")) + '">' + navHtml + "</div>" +
      "</div>" +

      sideFootHTML(active) +
      "</aside>" +
      '<div class="main">' +
      '<header class="topbar">' +
      '<div class="nav-progress" id="navProgress" aria-hidden="true"></div>' +
      /* one row, inside the same centred column as the page (see .topbar-in):
         the bar's right end and the content's right end are the same line, the
         title's left end and the page's left end too - at any window width */
      '<div class="topbar-in">' +
      '<button class="menu-btn" id="menuBtn" type="button" aria-label="menu">' + SVG.menu + "</button>" +
      '<div class="page-title" id="topTitle">' + this.crumbs(active, title) + "</div>" +
      '<div class="spacer"></div>' +
      '<select id="langSelect" class="lang-select" data-lang-select aria-label="' + esc(tr("common.language")) + '">' + langs + "</select>" +
      '<div class="user-chip"><div class="avatar" id="avatar">?</div><span id="userEmail"></span>' +
      '<span class="badge" id="roleBadge"></span></div>' +
      '<button class="icon-btn" id="logoutBtn" type="button" title="' + esc(tr("nav.logout")) + '">' + SVG.logout + "</button>" +
      "</div>" +
      "</header>" +
      '<main class="content" id="view"></main>' +
      "</div></div>";

    if (sideScroll) {
      const side = $("sidebar");
      if (side) side.scrollTop = sideScroll;
    }
    this.revealNav(document.querySelector('.sidebar a.active, .side-foot a.active'));
  },

  async loadProfile() {
    const kept = cached("profile");
    if (kept) {
      this.profile = kept;
      return;                       // painted by paintProfile(), no request
    }
    try {
      const { data } = await db.from("profiles").select("full_name, email").eq("id", this.session.user.id).maybeSingle();
      if (data) {
        this.profile = data;
        remember("profile", data);
      }
    } catch (e) {
      /* profiles table optional */
    }
  },

  /** Write the header (name, avatar, role badge) - no request, safe to repeat. */
  paintProfile() {
    const email = (this.session && this.session.user && this.session.user.email) || "";
    const display = (this.profile && (this.profile.full_name || this.profile.email)) || email;
    const emailEl = $("userEmail");
    const avatarEl = $("avatar");
    if (emailEl) emailEl.textContent = display;
    if (avatarEl) avatarEl.textContent = initials(display);
    const roleBadge = $("roleBadge");
    if (roleBadge && Perm.role) {
      roleBadge.textContent = Perm.label(Perm.role);
      roleBadge.className = "badge " + (Perm.role === "admin" ? "ok" : "info");
      roleBadge.title = tr("usr.yourRole");
    }
  },

  /* ------------------------------------------------------------- routing
     A menu click no longer reloads the document. The page it goes to is
     fetched, its view is swapped in and its script is evaluated - a "soft"
     navigation, like the Settings tabs but for the rest of the sidebar. The
     address changes with the History API, so a bookmark, a refresh and
     back/forward all land on the page they name. The first visit of a page in
     this tab fetches it (and it is then kept); every later visit runs the copy
     already in hand, like a tab that was only switched to. A page that cannot
     work that way (one from another folder, or a public shop page with its own
     header) gets a real navigation. */

/** The view of this page, emptied for a fresh render (also when the page is
      opened again through a menu click: it mounts itself into the view). The
      page that was on screen is kept first (see park()), so it can come back. */
  paintView() {
    const v = this.view();
    if (!v) return;
    this.park();
    v.innerHTML = "";
  },

  /* ------------------------------------------------- the pages kept in hand
     Settings keeps its panels: `hidden` on the one you are not looking at, and
     a tab click is a class change. A section behaves the same now - the page
     you leave is not thrown away, it is put aside whole (its markup, its
     listeners, its scroll place), and coming back puts the same thing back.
     That is the whole difference between "a load" and "a tab": one visit, one
     read, one draw - and every later click between the tabs of a section is a
     swap of two elements, with no request and no redraw anywhere.

     The copy is held OUT of the document (a detached node), so it cannot
     answer to an id, be found by a selector, or catch a style: a parked page
     is invisible to everything until it is put back.
     ------------------------------------------------------------------ */

  /** The pages put aside, by file. On the window like `pages`, so a second
      copy of this file shares one store. */
  get kept() {
    if (!window.__imsKept) window.__imsKept = { byFile: {}, order: [] };
    return window.__imsKept;
  },

  /** What belongs to the page on screen, to give it back when it returns. */
  snapshot() {
    return {
      active: this.active,
      title: this.title,
      options: this._options || {},
      langDraw: this._pageLangDraw || null,
      refresh: window.__pageRefresh || null,
      leave: window.__pageLeave || null,
      resume: window.__pageResume || null,
      live: this._live.page || null,
      changeSeq: this._changeSeq || 0,
      scroll: window.scrollY || 0
    };
  },

  /**
   * Put the page that is on screen aside - still drawn, still alive - under the
   * file it came from. A view with nothing in it (or a skeleton on its way in)
   * is not worth keeping: that page is simply re-read on its next visit.
   */
  park() {
    const v = this.view();
    if (!v || !this.activeHref || !v.firstElementChild) return;
    const file = this.activeHref.split(/[?#]/)[0];
    if (!file || v.querySelector(".sk")) return;
    const box = document.createElement("div");
    box.className = "page-kept";
    while (v.firstChild) box.appendChild(v.firstChild);
    const kept = this.kept;
    delete kept.byFile[file];                    // one copy: the last visit wins
    kept.byFile[file] = { file, node: box, snap: this.snapshot() };
    kept.order = kept.order.filter((f) => f !== file).concat(file);
    /* a long session keeps the last few pages, not every page ever opened */
    while (kept.order.length > 8) {
      const gone = kept.order.shift();
      delete kept.byFile[gone];
    }
  },

  /** The page that was drawn for `file`, put aside, or null. */
  keptCopy(file) {
    const rec = this.kept.byFile[file];
    return rec && rec.node && rec.node.firstElementChild ? rec : null;
  },

  /**
   * Put a page that is already drawn back on screen and make it the open one -
   * no fetch, no script, no read: the same DOM, the same listeners, the same
   * scroll place - the way Settings shows a panel it kept. Returns false when
   * there is nothing to bring back (the first visit); then it loads as usual.
   */
  revive(file) {
    const v = this.view();
    const rec = this.keptCopy(file);
    if (!v || !rec) return false;
    this.park();                                 // the page on screen is kept too
    while (rec.node.firstChild) v.appendChild(rec.node.firstChild);
    delete this.kept.byFile[file];
    this.kept.order = this.kept.order.filter((f) => f !== file);

    /* the page is not a stranger: its own callbacks are handed back to it, it
       is told it is on screen again, and the shell follows it (menu, title,
       language, crumb) without running a line of its script */
    const snap = rec.snap || {};
    this.active = snap.active || this.active;
    this.title = snap.title || this.title;
    this._options = snap.options || this._options;
    this._pageLangDraw = snap.langDraw || null;
    window.__pageRefresh = snap.refresh || null;
    window.__pageLeave = snap.leave || null;
    window.__pageResume = snap.resume || null;
    this._live.page = snap.live || null;
    if (typeof window.__pageResume === "function") {
      try { window.__pageResume(); } catch (e) { /* a page that does not listen */ }
    }
    /* a page that was live is live again: the channel is reopened for its
       tables, and if anything changed while it was parked it updates its real
       data quietly in the background (no skeleton, no scroll, no flash). When
       nothing changed, zero queries run so tab swaps stay instant. */
    const livePage = this._live.page;
    const dirty = (snap.changeSeq || 0) !== (this._changeSeq || 0);
    if (livePage) {
      const tok = ++this._live.token;
      this._live.key = livePage.key;
      this.subscribe(livePage.key, tok).then(() => {
        if (tok !== this._live.token || !dirty) return;
        clearTimeout(this._live.timer);
        this._live.timer = setTimeout(() => {
          if (tok !== this._live.token) return;
          this._live.timer = null;
          Promise.resolve().then(() => livePage.draw()).catch((e) => reportError(e));
        }, 80);
      });
    } else if (dirty && typeof window.__pageRefresh === "function") {
      setTimeout(() => {
        if (typeof window.__pageRefresh === "function") {
          Promise.resolve().then(() => window.__pageRefresh()).catch((e) => reportError(e));
        }
      }, 80);
    }

    if (snap.title) this.setTitle(snap.title);
    else {
      const page = (this.pageCopy(file) || {}).page || {};
      if (page.title) this.setTitle(page.title);
      else if (page.docTitle) {
        const el = $("topTitle");
        if (el) el.textContent = page.docTitle.replace(/\s*-\s*Inventory$/, "");
        document.title = page.docTitle;
      }
    }
    const lang = document.getElementById("langSelect");
    if (lang) lang.value = currentLang();
    applyLang();
    this.paintCrumb(this.active);
    this.markNav(this.active);
    v.querySelectorAll(".page-tab[data-page-tab]").forEach((t) => {
      const on = t.getAttribute("data-page-tab") === this.active;
      t.classList.toggle("on", on);
      if (on) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    });
    this.revealActiveTab(v);
    this._reviveScroll = snap.scroll || 0;
    this._keptSwap = true;
    return true;
  },

  /**
   * Register the page this document *is*, so coming back to it through the
   * sidebar is instant (its script is right here, no fetch, no reload).
   */
  keepSelf() {
    const file = location.href.split(/[?#]/)[0];
    if (this.pageCopy(file)) return;
    const body = document.body;
    const info = this.pageInfo(body);
    if (!info.title) info.docTitle = (document.title || "").replace(/\s*-\s*Inventory$/, "").trim();
    this.keepPage(file, {
      urls: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src"))
        .filter((src) => !/^(https?:)?\/\//i.test(src)),
      inline: [...body.querySelectorAll("script:not([src])")].map((s) => s.textContent).join("\n;\n"),
      page: info,
      title: document.title
    });
  },

  /* The address of a document that was opened the normal way is part of the
     history too, so Back from the next page lands on it (and popstate can then
     serve it from the copy in hand, not a network document). */
  rememberEntry() {
    try {
      const href = location.href.split("#")[0];
      if (history.state && history.state.href === href) return;
      history.replaceState({ href }, "", location.href);
    } catch (e) {
      /* file://: the browser's own history is enough */
    }
  },

  mountRouter() {
    if (this._router) return;
    this._router = true;

    // moving through history gives back the page - no reload, no network page
    window.addEventListener("popstate", () => {
      const url = location.href;
      this.navigate(url, { push: false });
    });
    // a browser that restores from its cache (bfcache) must not keep a stale menu
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) this.refresh();
    });
  },

  /**
   * Open `href` the way a SETTINGS TAB would - once, then never again.
   *
   * A section's tabs are one page's panels, not four documents: the first time
   * a tab is opened its page is read and drawn; going back to a tab that was
   * already drawn puts the SAME DOM back on screen, exactly as Settings keeps
   * its panels and only flips `hidden`. Nothing is fetched, nothing is
   * re-read from the database, nothing is redrawn - so a click between tabs
   * cannot be a "load" at all, it is a swap of two elements.
   *
   * The kept copy is put aside as a whole node, still alive, so the page's own
   * listeners (a search box that is typing, a form half filled, a scroll
   * position) are still the ones in charge when it comes back, and the page
   * script is not run a second time (that would redeclare its names).
   *
   * A menu row that is NOT a tab (Dashboard from Settings, a section from
   * another section) is a different page and runs normally: it draws itself
   * once, and `Shell.refresh()` still refreshes it from the sidebar.
   *
   * `push:false` is a history move (the address is already right).
   */
  async navigate(href, { push = true } = {}) {
    let url;
    try {
      url = new URL(href, location.href);
    } catch (e) {
      location.href = href;
      return;
    }
    // only a page next to this one, and only an admin page: the public shop has
    // its own header/footer and must be a real visit
    const here = location.href.split(/[?#]/)[0];
    const there = url.href.split(/[?#]/)[0];
    const sameFolder = there.slice(0, there.lastIndexOf("/")) === here.slice(0, here.lastIndexOf("/"));
    const file = there.slice(there.lastIndexOf("/") + 1);
    if (!sameFolder || !/\.html$/.test(file) || REAL_VISITS.has(file)) {
      if (push) location.href = url.href;
      return;
    }

    const key = String(href);
    /* "the page already open" is about what is on screen, not about the
       address: after a soft navigation the address is the new page while the
       old one may still be drawn */
    const openFile = this.activeHref ? this.activeHref.split(/[?#]/)[0] : here;
    const sameFile = there === openFile;
    const v = this.view();

    // a click on the page already open is a click on the tab that is already on:
    // it goes to the top and nothing else - a page is read once per visit, and
    // this is the same visit (the data is live, see Shell.live(); a page that is
    // not live is refreshed when it is opened again from another page)
    if (sameFile) {
      if (!push) return;
      if (url.hash && document.getElementById(url.hash.slice(1))) {
        document.getElementById(url.hash.slice(1)).scrollIntoView({ block: "start" });
      } else if (v) {
        try { v.scrollIntoView({ block: "start" }); } catch (e) { window.scrollTo(0, 0); }
      }
      return;
    }

    // 1. away: the current page says goodbye (it stops its timers, forgets
    //    its handlers) and the view shows the click was taken
    this._navDone = false;
    /* the page that is leaving is put aside FIRST, while it is still whole: its
       callbacks, its live channel and its scroll place belong to the copy that
       will come back (see revive) - they are forgotten only after this */
    this.savingView = { active: this.active, html: v ? v.innerHTML : "" };
    this.park();
    if (this.active && typeof window.__pageLeave === "function") {
      try { window.__pageLeave(); } catch (e) { /* a page that does not listen */ }
    }
    window.__pageLeave = null;
    window.__pageRefresh = null;
    this._pageLangDraw = null;                 // the page that is leaving draws no more
    this.unlive();                             // …and stops listening for changes
    this._live.page = null;
    /* No skeleton here. The page that is on screen STAYS on screen until the
       next one has drawn its first frame (its script swaps the view itself) -
       switching a tab must not blank the page and flash a loader; that is what
       Settings already felt like. Only a navigation that takes longer than a
       blink shows the skeleton, so a slow network still gets an answer. */
    clearTimeout(this._slowTimer);
    this._slowTimer = setTimeout(() => {
      const view = this.view();
      if (!view || this._navDone) return;
      view.innerHTML = this.loadingHTML();      // the page that was there is kept (park())
    }, 600);
    /* the menu answers the click at once: the entry turns and a small bar runs
       under the top bar until the page is on screen - a page that loads after
       the click is not a page that ignored the click */
    this.markNav(this.pendingNav = this.navKeyFor(there));
    this.pendingQuick = (file === "products.html" && url.hash === "#new")
      ? "products.html#new"
      : (file === "sell.html" ? "sell.html" : "");
    this.markNav(this.pendingNav);
    this.busy(true);
    Drawer.close();
    window.scrollTo(0, 0);                     // a tab switch starts at the top

    // 2. there: what that page says about itself, and its own script. The copy
    //    is kept, so a second visit does not hit the network at all.
    let page;
    try {
      let copy = this.pageCopy(there);
      /* a copy without its script (nothing to run) is worth re-reading once */
      if (!copy || !copy.inline || !copy.inline.trim()) {
        delete this.pages[there];
        copy = await this.loadPage(url.href, there);
      }
      page = copy.page;
    } catch (err) {
      this.failNavigation(key, err);
      return;
    }

    // 3. the address and the shell first, so a slow page already looks right
    if (push) {
      try {
        history.pushState({ href: url.href }, "", url.href);
      } catch (e) {
        /* file://: the address bar keeps the old URL, the page still opens */
      }
    }
    this.active = page.active;
    this.title = page.title || page.docTitle || "";
    if (page.title) this.setTitle(page.title);
    else if (page.docTitle) {
      const el = $("topTitle");
      if (el) el.textContent = page.docTitle.replace(/\s*-\s*Inventory$/, "");
      document.title = page.docTitle;
    }
    this.markNav(page.active);
    applyLang();                                // labels already on the page that stay
    this.paintCrumb(page.active);

    // 4. run the new page's own scripts, in order, the way the document would:
    //    they boot, load their data and render into the (now empty) view
    const token = (this._navToken || 0) + 1;
    this._navToken = token;
    /* back to a tab that is already drawn: put it back, do not load it again */
    if (this.revive(there)) {
      this.lastNav = { key, file, at: Date.now(), kept: true };
      window.scrollTo(0, 0);
      this.activeHref = url.href;
      this._navDone = true;
      clearTimeout(this._slowTimer);
      this._slowTimer = 0;
      this.pendingNav = "";
      this.pendingQuick = "";
      this.markNav(this.active);
      this.busy(false);
      this.appear();
      if (this.onNavigated) this.onNavigated(url);
      return;
    }
    this.paintView();                          // a fresh view for the new page
    try {
      await this.runPageFiles(this.pageCopy(there), url.href);
    } catch (err) {
      this.failNavigation(key, err);
      return;
    }
    this.lastNav = { key, file, at: Date.now() };
    /* the click that started a navigation is over before its script has even
       been read: mark the menu now, not only inside the new page's render() */
    if (this._navToken === token) {
      this.markNav(this.active);
      this.paintCrumb(this.active);
    }
    window.scrollTo(0, 0);
    this.activeHref = url.href;
    this._navDone = true;
    clearTimeout(this._slowTimer);
    this._slowTimer = 0;
    this.pendingNav = "";                      // the row shows as the open one only
    this.pendingQuick = "";
    this.markNav(this.active);                 // …and its group tab opens with it
    this.busy(false);                          // the page is on screen: bar off
    this.appear();                             // …and it arrives instead of snapping in
    if (this.onNavigated) this.onNavigated(url);
  },

  /* The pages this tab has already visited: what the page says about itself
     and its own script. A few KB each - never the whole HTML, never the data.
     A getter, so a second copy of this file (the document's and the one a
     navigation runs) cannot end up with two different stores. */
  get pages() {
    if (!window.__imsPages) window.__imsPages = {};
    return window.__imsPages;
  },

  pageCopy(file) {
    return this.pages[file] || null;
  },

  keepPage(file, copy) {
    this.pages[file] = copy;
  },

  /** The skeleton, its <script src> files (in order) and its <title>. */
  async loadPage(href, file) {
    const res = await fetch(href, { credentials: "same-origin" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const body = doc.body;
    if (!body || !body.querySelector("#app")) {
      location.href = href;                    // not one of ours: a real visit
      throw new Error("not an app page");
    }
    /* every file the page asks for (one the document already loaded is not
       fetched again - see runPageFiles) and its own inline script */
    const urls = [...doc.querySelectorAll("script[src]")]
      .map((s) => s.getAttribute("src"))
      // the supabase library comes from a CDN and the document already has it
      .filter((src) => !/^(https?:)?\/\//i.test(src));
    const inline = [...body.querySelectorAll("script:not([src])")].map((s) => s.textContent).join("\n;\n");
    const info = this.pageInfo(body);
    if (!info.title) info.docTitle = (doc.title || "").replace(/\s*-\s*Inventory$/, "").trim();
    const copy = { urls, inline, page: info, title: doc.title || "" };
    this.keepPage(file, copy);
    return copy;
  },

  /**
   * Run the scripts the page carries, in its own order.
   *
   *  - a shared file the document already loaded (config.js, assets/*.js) is
   *    not run again: its names are taken, and a second run would only be a
   *    redeclaration error;
   *  - a file only this page loads (users.js, backup.js) runs once, then stays
   *    loaded for the tab, the way it would in a browser - and it is run as a
   *    classic <script> (a script element), not by eval: `const URole` has to
   *    become a *global* binding, or the page script cannot see it;
   *  - the page's own inline script runs on every visit, wrapped in a function
   *    so its top-level names are fresh - the browser keeps one global scope
   *    for the whole document, and two pages both declare `state`.
   */
  async runPageFiles(copy, href) {
    if (this.running === href) return;         // a page cannot boot itself twice
    if (!copy) throw new Error("No copy of " + href);
    this.running = href;
    try {
      const booted = this.bootScripts();
      for (const src of copy.urls) {
        const abs = new URL(src, href).href;
        if (booted.has(abs) || this.assets[abs]) continue;    // already in hand
        const res = await fetch(abs, { credentials: "same-origin" });
        if (!res.ok) throw new Error("HTTP " + res.status + " " + src);
        const code = await res.text();
        this.assets[abs] = true;
        await this.runClassic(code, abs);
      }
      if (copy.inline && copy.inline.trim()) {
        await this.runClassic("(function(){\n" + copy.inline + "\n})()", href);
      }
    } finally {
      this.running = null;
    }
  },

  /**
   * Run a file the way a <script src> would. Done with a script element and not
   * with eval() on purpose: eval() gives a file its own scope, so `const URole`
   * stayed private to users.js and settings.html said "URole is not defined".
   * A classic script shares the document's global scope, so a top-level const
   * there is the same name the page script reads.
   */
  runClassic(code, url) {
    if (!code || !code.trim()) return Promise.resolve();
    const body = document.body || document.head || document.documentElement;
    if (this.scriptsRun()) {
      /* an inline <script> runs the moment it is inserted, so the file is
         already done when appendChild() returns */
      const tag = document.createElement("script");
      tag.textContent = code + "\n//# sourceURL=" + url;
      body.appendChild(tag);
      tag.remove();
      return Promise.resolve();
    }
    /* no script execution here (a page under a strict CSP, an emulator): eval
       still runs the code, it just cannot make a top-level const global */
    try {
      (0, eval)(code + "\n//# sourceURL=" + url);
    } catch (err) {
      return Promise.reject(err);
    }
    return Promise.resolve();
  },

  /** Does a script element actually run in this document? Asked once. */
  scriptsRun() {
    if (this._scriptsRun !== undefined) return this._scriptsRun;
    this._scriptsRun = false;
    try {
      const body = document.body || document.head || document.documentElement;
      const probe = document.createElement("script");
      probe.textContent = "window.__imsScriptProbe = 1;";
      body.appendChild(probe);
      probe.remove();
      this._scriptsRun = window.__imsScriptProbe === 1;
      try { delete window.__imsScriptProbe; } catch (e) { /* not deletable */ }
    } catch (e) {
      this._scriptsRun = false;
    }
    return this._scriptsRun;
  },

  /** The files this document itself loaded (<script src> in the head). */
  bootScripts() {
    if (this._bootScripts) return this._bootScripts;
    const set = new Set();
    document.querySelectorAll("script[src]").forEach((el) => {
      try { set.add(new URL(el.getAttribute("src"), location.href).href); } catch (e) { /* relative */ }
    });
    this._bootScripts = set;
    return set;
  },

  /** The page scripts already loaded in this tab. */
  assets: {},

  /**
   * Read what a page wants to say about itself: <body data-shell-active="...">
   * and data-shell-title="i18n.key". A page that names neither is a page whose
   * script calls Shell.boot() with its own options - then the file name and
   * the title the script sets are used (see Shell.setTitle / paintCrumb).
   */
  pageInfo(body) {
    const active = body.getAttribute("data-shell-active") || "";
    const title = body.getAttribute("data-shell-title") || "";
    return { active, title };
  },

  /** A navigation that failed: put the old page back and let the browser do it. */
  failNavigation(key, err) {
    this.pendingNav = "";
    this.pendingQuick = "";
    this._navDone = true;
    clearTimeout(this._slowTimer);
    this._slowTimer = 0;
    this.busy(false);
    const kept = this.savingView;
    const v = this.view();
    /* the page that was put aside comes straight back (a tab that did not
       switch, not a shell that emptied itself) */
    const file = this.activeHref ? this.activeHref.split(/[?#]/)[0] : "";
    if (file && this.revive(file)) {
      reportError(err);
      return;
    }
    if (v && kept && kept.html) {
      v.innerHTML = kept.html;
      this.markNav(kept.active);                // the menu says the page that is really open
      reportError(err);
      return;
    }
    location.href = key;                        // nothing to restore: a real visit
  },

  /* ------------------------------------------------------------- the menu
     One row per page. A section that owns several pages (Inventory: Products,
     Categories, Stock) still gets ONE menu row: its own page carries the others
     as tabs, and the row stays marked while any of them is open.
     ------------------------------------------------------------------ */

  /** The rows of the menu, filtered by permission. `page` is where a click goes. */
  navGroups() {
    return NAV.map((g) => {
      const pages = (g.pages || []).filter((l) => !l.module || Perm.can(l.module, "view"));
      const allowed = !g.module || Perm.can(g.module, "view");
      return {
        id: g.page,
        page: g.page,
        href: g.href,
        key: g.key,
        icon: g.icon,
        links: pages,
        shown: allowed || pages.length > 0
      };
    }).filter((g) => g.shown);
  },

  /** The menu row a page belongs to (a section page marks its section's row). */
  groupOf(active) {
    const list = this.navGroups();
    if (!active || active === "dashboard") return { page: "dashboard", key: "nav.dashboard", links: [] };
    const own = list.find((g) => g.page === active);
    if (own) return own;
    const hit = list.find((g) => g.links.some((l) => l.active === active));
    return hit || { page: active, key: "", links: [] };
  },

  /**
   * The pages of the section a page is open in, as the tabs the page itself
   * shows under its title: Products / Categories / Stock on Inventory, Sell /
   * POS / Purchases / Shop orders on Trading. A section of one page (People)
   * has nothing to tab, so nothing is drawn - the menu row already is the page.
   */
  pageTabs(active) {
    const row = this.groupOf(active);
    if (!row || !row.links || row.links.length < 2) return "";
    const tabs = row.links
      .map(
        (l) =>
          '<a class="page-tab' + (l.active === active ? " on" : "") + '" href="' + l.href + '"' +
          (l.active === active ? ' aria-current="page"' : "") + ' data-page-tab="' + l.active + '">' +
          (SVG[l.icon] || "") + "<span>" + esc(tr(l.key)) + "</span></a>"
      )
      .join("");
    return (
      '<nav class="page-tabs" aria-label="' + esc(tr(row.key)) + '">' +
      '<div class="page-tabs-head">' + esc(tr(row.key)) + "</div>" +
      '<div class="page-tabs-in">' + tabs + "</div></nav>"
    );
  },

  /** The row of the page on screen (a menu click may load slowly). */
  syncNavTab() {
    this.markNav(this.pendingNav || this.active);
  },

  /** Which menu row is marked right now. */
  currentNavGroup() {
    const on = $("sidebar") && $("sidebar").querySelector(".nav-tab.active");
    return on ? on.getAttribute("data-nav-active") : "";
  },

  /** The sidebar entry a file belongs to (a page may say so itself). */
  navKeyFor(file) {
    const copy = this.pageCopy(file);
    if (copy && copy.page && copy.page.active) return copy.page.active;
    const name = String(file).split("/").pop().replace(/\.html$/, "");
    const here = name + ".html";
    for (const g of NAV) {
      /* its own page first (the section's row), then any page of its section */
      if (g.href === here) return g.page;
      if (g.pages) for (const l of g.pages) if (l.href.split(/[?#]/)[0] === here) return l.active;
    }
    return name;
  },

  /**
   * The placeholder while the next page boots: grey bars in the shape of a
   * page (a title, a card, rows) instead of the word "Loading…". It reads as
   * the page arriving, not as the app thinking.
   */
  loadingHTML() {
    const bar = (w, h) => '<div class="sk-bar" style="width:' + w + (h ? ";height:" + h + "px" : "") + '"></div>';
    return (
      '<div class="sk" id="skView" role="status" aria-live="polite" aria-label="' + esc(tr("common.loading")) + '">' +
      '<div class="sk-head">' + bar("38%", 20) + bar("22%", 12) + "</div>" +
      '<div class="card"><div class="card-body">' +
      bar("100%", 12) +
      Array.from({ length: 6 }, () => '<div class="sk-row">' + bar("18%") + bar("100%") + bar("26%") + "</div>").join("") +
      "</div></div></div>"
    );
  },

  /** The new view slides in a few pixels, the way a tab's content arrives. */
  appear() {
    const v = this.view();
    /* the <main> is rebuilt on every Shell.render (the page's own boot), so the
       marker is put on the body instead - one element that outlives a page */
    if (!v) return;
    document.body.classList.remove("view-in");
    void document.body.offsetWidth;            // restart the animation
    document.body.classList.add("view-in");
    /* a page brought back from the deck is already "there": it must not make
       the same entrance a freshly loaded page makes */
    document.body.classList.toggle("kept-swap", !!this._keptSwap);
    this._keptSwap = false;
  },

  /** A running bar under the top bar while a page is on its way. */
  busy(on) {
    const bar = $("navProgress");
    if (!bar) return;
    if (on) this._busyCount = (this._busyCount || 0) + 1;
    else this._busyCount = Math.max(0, (this._busyCount || 0) - 1);
    if (on) bar.classList.add("on");
    else if (!this._busyCount) bar.classList.remove("on");
  },

  /** Mark the sidebar entry of `active` (no re-render, so nothing else changes). */
  markNav(active) {
    if (!active) return;
    const onNewProduct = this.pendingQuick === "products.html#new" ||
      (!this.pendingNav && active === "products" && typeof location !== "undefined" && location.hash === "#new");
    const onNewSell = this.pendingQuick === "sell.html" ||
      (!this.pendingNav && active === "sell");
    const home = $("navHome");
    if (home) {
      const dash = home.querySelector("a");
      if (dash) dash.classList.toggle("active", active === "dashboard" && !onNewProduct && !onNewSell);
    }
    const quick = $("navQuick");
    if (quick) {
      quick.querySelectorAll("a").forEach((a) => {
        const href = a.getAttribute("href") || "";
        const on = (href === "products.html#new" && onNewProduct) || (href === "sell.html" && onNewSell);
        a.classList.toggle("active", on);
        a.classList.toggle("pending", on && !!this.pendingQuick);
        if (on) this.revealNav(a);
      });
    }
    document.querySelectorAll(".sidebar .nav-tabs a, .side-foot a").forEach((a) => {
      const on = !onNewProduct && !onNewSell && a.getAttribute("data-nav-active") === active;
      a.classList.toggle("active", on);
      // a row clicked while its page is still coming: the chosen row is the one
      // that reads as chosen, with a dot pulsing at its end (see app.css)
      a.classList.toggle("pending", on && !!this.pendingNav);
      if (on) this.revealNav(a);
    });
  },

  /**
   * Keep the chosen row in view. A menu of 21 entries is taller than a phone
   * screen, so a click on a row near the bottom used to scroll the page to the
   * top and leave the sidebar showing the *top* of the menu - the row that was
   * clicked was then nowhere in sight and it looked as if the tab had not
   * moved. Only the sidebar's own scroll box is touched, never the page.
   */
  revealNav(a) {
    const side = $("sidebar");
    if (!side || !a || !side.contains(a)) return;
    try {
      const top = a.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
      const bottom = top + a.offsetHeight;
      const viewTop = side.scrollTop;
      const viewBottom = viewTop + side.clientHeight;
      const foot = side.querySelector(".side-foot");
      const room = side.clientHeight - (foot ? foot.offsetHeight : 0);
      if (top < viewTop + 8) side.scrollTop = Math.max(0, top - 8);
      else if (bottom > viewBottom && bottom > viewTop + room) side.scrollTop = bottom - room;
    } catch (e) {
      /* no layout (a test, a hidden drawer): nothing to scroll */
    }
  },

  repaintNav() {
    if (!this.active) return;
    this.markNav(this.active);
  },

  /** The breadcrumb in the top bar (falls back to the plain title). */
  paintCrumb(active) {
    const el = $("topTitle");
    if (!el) return;
    el.innerHTML = this.crumbs(active, this.title);
  },

  navLabel(active) {
    for (const g of NAV) {
      if (g.pages) for (const l of g.pages) if (l.active === active) return tr(l.key);
      if (g.page === active) return tr(g.key);
    }
    if (active === "settings") return tr("nav.settings");
    return "";
  },

  /**
   * "Group / Page" in the top bar, e.g. *Inventory / Products*. The group is
   * what a menu click leaves behind while the next page loads, so the bar
   * always says where the click went; a page that is not in the menu (an
   * invoice) keeps its own title.
   */
  crumbs(active, titleKey) {
    const label = active ? this.navLabel(active) : "";
    if (!label) return esc(titleKey ? tr(titleKey) : "");
    /* "Inventory / Products": the menu row (the page's section) then the page.
       On a section's own page the two are the same word, so it is said once. */
    const row = this.groupOf(active);
    const section = row && row.key ? tr(row.key) : "";
    if (!section || section === label) return esc(label);
    return esc(section) + ' <span class="crumb-sep">/</span> ' + esc(label);
  },

  /** Re-read the open page: its data, not the document (a menu click on it). */
  async refresh() {
    if (typeof window.__pageRefresh === "function") {
      try { await window.__pageRefresh(); } catch (e) { reportError(e); }
    }
  },

  /* ------------------------------------------------------------- live data
     One page is on screen at a time, and it is the only thing that reads. A
     page that wants fresh data without a reload (and without asking again and
     again) does:

         async function draw() { Shell.set(htmlFor(await loadAll())); }
         await Shell.live("dashboard", draw);

     `live` draws once, then redraws when the database says a row changed -
     Supabase Realtime on the tables named here. A burst of changes (a sale
     touching products, stock_movements and sales) is one redraw, 400ms after
     the last one, so a page never flickers its way through a transaction.
     The channel is closed the moment the page leaves (or a new page claims it),
     so nothing keeps listening for a page nobody is looking at, and a browser
     without Realtime - or a database with it switched off - simply keeps the
     one draw it made: the page still works, it just is not live. */
  _live: { token: 0, channel: null, key: "", timer: null, page: null },
  _changeSeq: 0,

  noteWrite() {
    this._changeSeq = (this._changeSeq || 0) + 1;
  },

  /** Track DB mutations once per tab so parked pages silently refresh real data
      when revisited after a sale/purchase/edit, with zero queries when idle. */
  trackWrites() {
    if (this._writesTracked) return;
    const client = this.liveClient();
    if (!client) return;
    this._writesTracked = true;
    const self = this;
    const READ_RPCS = new Set([
      "my_role", "can", "ensure_my_profile", "is_admin", "can_manage_users",
      "orphan_logins", "pgcrypto_schemas", "backup_json", "order_counts",
      "stock_columns", "stock_check_report", "negative_stock", "sale_stock_report",
      "stock_mismatch_report", "stock_mismatch_count", "stock_history",
      "stock_changes", "stock_unexplained", "stock_triggers", "stock_ledger_report",
      "stock_writers", "stock_last_sale", "track_order", "json_number"
    ]);
    const wrapMutator = (q) => {
      if (!q || typeof q !== "object") return q;
      const proxy = new Proxy(q, {
        get(t, k) {
          if (k === "then") {
            return (ok, bad) => t.then.call(t, (r) => {
              if (!r || !r.error) self.noteWrite();
              return ok ? ok(r) : r;
            }, bad);
          }
          const v = Reflect.get(t, k, t);
          if (typeof v !== "function") return v;
          return (...args) => {
            const next = v.apply(t, args);
            if (next === t) return proxy;
            return next && typeof next.then === "function" ? wrapMutator(next) : next;
          };
        }
      });
      return proxy;
    };
    if (typeof client.from === "function") {
      const origFrom = client.from.bind(client);
      client.from = function (...args) {
        const q = origFrom(...args);
        if (!q || typeof q !== "object") return q;
        return new Proxy(q, {
          get(t, k) {
            const v = Reflect.get(t, k, t);
            if (typeof v !== "function") return v;
            if (k === "insert" || k === "update" || k === "upsert" || k === "delete") {
              return (...mArgs) => wrapMutator(v.apply(t, mArgs));
            }
            return v.bind(t);
          }
        });
      };
    }
    if (typeof client.rpc === "function") {
      const origRpc = client.rpc.bind(client);
      client.rpc = function (fn, ...rest) {
        const res = origRpc(fn, ...rest);
        if (READ_RPCS.has(String(fn || "")) || !res || typeof res.then !== "function") return res;
        return res.then((r) => {
          if (!r || !r.error) self.noteWrite();
          return r;
        });
      };
    }
  },

  async live(key, draw, opts = {}) {
    const tok = ++this._live.token;
    const run = async () => {
      try { await draw(); } catch (e) { reportError(e); }
    };
    if (opts.immediate !== false) {
      await run();
      if (tok !== this._live.token) return;          // the page left while drawing
    }
    /* what a return to this page needs: its tables and its one draw. A tab
       switch puts the page aside and takes it back (revive), so the channel is
       reopened for it without a line of its script running again. */
    this.unlive();                                 // the last page's channel goes
    this._live.token = tok;
    this._live.key = key;
    this._live.page = { key, draw };               // this page is the live one
    await this.subscribe(key, tok);
  },

  /** The client, if this build of supabase-js can listen at all. */
  liveClient() {
    const c = window.db || (typeof db !== "undefined" ? db : null);
    return c && (c.channel ? c : c.client) || null;
  },

  /** Listen on the tables of `key`; a change calls the page that is on screen. */
  async subscribe(key, tok) {
    const client = this.liveClient();
    if (!client || !client.channel) return;        // no Realtime: the one draw stands
    const tables = [].concat(key).filter(Boolean);
    if (!tables.length) return;
    const run = () => {
      const page = this._live.page;
      if (tok !== this._live.token || !page) return;
      Promise.resolve()
        .then(() => page.draw())
        .catch((e) => reportError(e));
    };
    let ch;
    try {
      ch = client.channel("page:" + tables.join(","));
      tables.forEach((t) => {
        ch.on(
          "postgres_changes",
          { event: "*", schema: "public", table: t },
          () => {
            this.noteWrite();
            if (tok !== this._live.token) return;
            clearTimeout(this._live.timer);
            this._live.timer = setTimeout(() => {
              if (tok === this._live.token) run();
            }, 400);
          }
        );
      });
      await ch.subscribe();
    } catch (e) {
      return;                                      // older client: keep what was drawn
    }
    if (tok !== this._live.token) {                 // the page left while subscribing
      try { if (client.removeChannel) client.removeChannel(ch); } catch (e) { /* gone */ }
      return;
    }
    this._live.channel = ch;
  },

  /** Stop listening - a page calls this when it is replaced. */
  unlive() {
    const ch = this._live.channel;
    this._live.channel = null;
    this._live.page = null;
    clearTimeout(this._live.timer);
    this._live.timer = null;
    this._live.key = "";
    if (!ch) return;
    try {
      const client = this.liveClient();
      if (client && client.removeChannel) client.removeChannel(ch);
    } catch (e) { /* already gone */ }
  },

  /**
   * A page hands the shell the one thing it must do when the language changes
   * (draw itself again in the new language). Two things make this worth a
   * method instead of a plain addEventListener: a page script runs again on
   * every visit, so plain listeners piled up one per visit - and after a soft
   * navigation the old page's listener must be forgotten, or it would draw a
   * page that is no longer on screen.
   */
  onLangChange(draw) {
    this._pageLangDraw = draw;
    if (this._langWired) return;
    this._langWired = true;
    document.addEventListener("langchange", (e) => {
      if (!this._pageLangDraw) return;
      try { this._pageLangDraw(e); } catch (err) { reportError(err); }
    });
  },

  wireChrome() {
    // the ☰ drawer: opening used to close itself (the document click listener
    // treated the button as "outside the sidebar"), and the ::after backdrop
    // covered the links. Drawer (core.js) owns it now.
    Drawer.wire();
    this.wireNav();
    const langSelect = $("langSelect");
    if (langSelect) {
      langSelect.onchange = () => {
        /* no reload: setLang() announces "langchange" and every page redraws
           itself in the new language (its own listener does Shell.render +
           its data again). A page with no listener keeps its text until the
           next visit — the shell is redrawn here in any case. */
        const pageDraws = this._pageLangDraw;
        setLang(langSelect.value);
        if (!pageDraws) {
          Shell.render(Shell._options || {});
          applyLang();
        }
        this.repaintNav();
      };
    }
    const out = $("logoutBtn");
    if (out) out.onclick = () => logout();
    const sideOut = $("sideLogout");
    if (sideOut) sideOut.onclick = () => logout();
  },

  /**
   * The sidebar and the foot. One bubbling listener on the <aside> serves every
   * tab and every link in it, so a re-render (which puts a new <aside> in the
   * page) rebinds it by itself - see the _navEl guard below. A click on a group
   * tab switches the panel in place; a click on a page opens that page without
   * a reload; a click a link already handled (defaultPrevented) or one the
   * browser means for another tab is left alone.
   */
  wireNav() {
    const side = $("sidebar");
    if (!side) return;
    /* a re-render (Shell.render after a soft navigation) puts a new <aside> in
       the page: the listener belongs to the element, not to the shell */
    if (this._navEl === side) return;
    this._navEl = side;
    /* Every click inside the sidebar and the foot block arrives here, whether
       it hit a link or something inside it. `closest` walks up from whatever
       was clicked, and the <a> is the one that carries the href. */
    /* a menu row is a plain link: the click listener below opens its page with
       no reload, and a keyboard user tabs through the rows like any links */
    side.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const node = e.target;
      const a = node && node.closest ? node.closest("a[href]") : null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      if (!side.contains(a)) return;
      const href = a.getAttribute("href") || "";
      // an in-page anchor (#sec-db), a link off the app, a javascript: link:
      // all of those keep their own meaning
      if (!href || href.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(href)) return;
      if (/^https?:\/\//i.test(href) && !href.startsWith(location.origin)) return;
      e.preventDefault();
      this.navigate(href);
    });
  },

  /**
   * The first row of the menu: Dashboard. The same row as every other page -
   * an icon and its name - and chosen only on the dashboard itself.
   */
  navHomeHTML(active) {
    if (!Perm.can("dashboard", "view")) return "";
    return (
      '<a href="dashboard.html" data-nav-active="dashboard" class="nav-tab-row' +
      (active === "dashboard" ? " active" : "") + '">' +
      '<span class="nav-tab-ico" aria-hidden="true">' + (SVG.dashboard || "") + "</span>" +
      "<span>" + esc(tr("nav.dashboard")) + "</span></a>"
    );
  },

  /**
   * The shortcuts under Dashboard: *Add product* and *New sell*. They are
   * links to a page, so they open like one (no tab), and they are filtered by
   * the same permission as the page itself - a cashier never sees "Add
   * product" if products are not theirs to touch.
   */
  navQuickHTML(active) {
    const items = QUICK.filter((q) => !q.module || Perm.can(q.module, "view"));
    if (!items.length) return "";
    const onNewProduct = active === "products" && typeof location !== "undefined" && location.hash === "#new";
    const onNewSell = active === "sell";
    return (
      '<div class="nav-quick" id="navQuick" role="group" aria-label="' + esc(tr("nav.shortcuts")) + '">' +
      items
        .map((q) => {
          const on = (q.href === "products.html#new" && onNewProduct) || (q.href === "sell.html" && onNewSell);
          return (
            '<a href="' + q.href + '" data-quick="' + q.href.split("#")[0] + '" class="nav-tab-row' + (on ? " active" : "") + '">' +
            '<span class="nav-tab-ico" aria-hidden="true">' + (SVG[q.icon] || "") + "</span>" +
            "<span>" + esc(tr(q.key)) + "</span></a>"
          );
        })
        .join("") +
      "</div>"
    );
  },

  /** The main content container. */
  view() {
    return $("view");
  },

  setTitle(key) {
    const el = $("topTitle");
    const active = this.active || (this._options && this._options.active) || "";
    // "Group / Page", the same crumb a menu click leaves behind
    if (el) el.innerHTML = this.crumbs(active, key);
    document.title = tr(key) + " - " + tr("app.name");
  },

  /**
   * Put HTML in the view area.
   *
   * A section that owns several pages draws its tabs as a RAIL BESIDE the page,
   * the way Settings draws its topics (.set-layout / .set-nav): the two stay
   * two columns, so the rail's card and the page's first card start and end on
   * the same lines. The page's head (its <h1> and sub) is lifted out of its own
   * column and put above the pair, so the title still spans the page instead of
   * being squeezed next to the rail.
   *
   * A page with no siblings (Dashboard, a one-page section, an invoice) is put
   * in the view untouched - no wrapper, no rail. A page can opt out of the rail
   * with `Shell.set(html, { tabs: false })` (a printable sheet, a POS screen).
   */
  set(html, opts) {
    const v = this.view();
    if (!v) return v;
    const tabs = !opts || opts.tabs !== false ? this.pageTabs(this.active) : "";
    if (!tabs) {
      v.innerHTML = '<div class="page">' + html + "</div>";
      return v;
    }
    /* the head is the first thing every page's markup starts with */
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    const head = wrap.firstElementChild && wrap.firstElementChild.classList.contains("page-head")
      ? wrap.firstElementChild
      : null;
    const headHtml = head ? head.outerHTML : "";
    if (head) head.remove();
    v.innerHTML =
      headHtml +
      '<div class="page-with-rail">' + tabs +
      '<div class="page-rail-main">' + wrap.innerHTML + "</div></div>";
    this.wirePageTabs(v);
    this.wireRailHead(v, headHtml);
    this.revealActiveTab(v);
    return v;
  },

  /** Scroll the horizontal mobile tab strip so the active tab is in view
      without moving the page vertically. */
  revealActiveTab(root) {
    const scope = root || this.view();
    if (!scope) return;
    const nav = scope.querySelector(".page-tabs, .set-nav, .sub-tabs");
    if (!nav) return;
    const active = nav.querySelector(".page-tab.on, .set-nav-link.on, .sub-tab.on");
    if (!active) return;
    try {
      if (nav.scrollWidth <= nav.clientWidth + 2) return;
      const targetLeft = active.offsetLeft - Math.max(0, (nav.clientWidth - active.offsetWidth) / 2);
      nav.scrollLeft = Math.max(0, targetLeft);
    } catch (e) { /* no layout */ }
  },

  /**
   * A page redraws only its right column on a search, a delete or a language
   * change (it hands Shell.set() the same head + cards again). The rail and the
   * head above it are the shell's: take the fresh head, leave the rail (and its
   * scroll place) exactly as it is.
   */
  wireRailHead(root, headHtml) {
    const main = root && root.querySelector(":scope > .page-with-rail > .page-rail-main");
    if (!main || !headHtml) return;
    let head = root.querySelector(":scope > .page-head");
    if (!head) {
      head = document.createElement("div");
      head.className = "page-head";
      root.insertBefore(head, root.firstChild);
    }
    if (head.outerHTML.replace(/\s+/g, " ").trim() !== headHtml.replace(/\s+/g, " ").trim()) {
      head.outerHTML = headHtml;
    }
  },

  /** A section tab is a link like a menu row: it opens without a reload. */
  wirePageTabs(root) {
    if (!root || root.dataset.tabsWired === "1") return;
    root.dataset.tabsWired = "1";
    root.addEventListener("click", (e) => {
      const a = e.target && e.target.closest ? e.target.closest(".page-tab[href]") : null;
      if (!a || !root.contains(a)) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      root.querySelectorAll(".page-tab").forEach((t) => {
        const on = t === a;
        t.classList.toggle("on", on);
        if (on) t.setAttribute("aria-current", "page");
        else t.removeAttribute("aria-current");
      });
      this.navigate(a.getAttribute("href"));
    });
  }
};
