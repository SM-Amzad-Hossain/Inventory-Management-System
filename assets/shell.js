/* ==========================================================================
   shell.js - sidebar + topbar shared by every page
   Usage in a page:
     <div id="app"></div>
     <script src="shell.js"></script> ... page script ...
     Shell.mount({ active: "products", title: "products.title" });
   ========================================================================== */
const NAV = [
  {
    group: "nav.main",
    links: [{ href: "dashboard.html", key: "nav.dashboard", icon: "dashboard", active: "dashboard", module: "dashboard" }]
  },
  {
    group: "nav.inventory",
    links: [
      { href: "products.html", key: "nav.products", icon: "box", active: "products", module: "products" },
      { href: "categories.html", key: "nav.categories", icon: "tag", active: "categories", module: "products" },
      { href: "stock.html", key: "nav.stock", icon: "stock", active: "stock", module: "products" }
    ]
  },
  {
    group: "nav.parties",
    links: [
      { href: "customers.html", key: "nav.customers", icon: "users", active: "customers", module: "parties" },
      { href: "suppliers.html", key: "nav.suppliers", icon: "truck", active: "suppliers", module: "parties" }
    ]
  },
  {
    group: "nav.trade",
    links: [
      { href: "purchases.html", key: "nav.purchases", icon: "cart", active: "purchases", module: "purchases" },
      { href: "sells.html", key: "nav.sells", icon: "receipt", active: "sells", module: "sales" },
      { href: "pos.html", key: "nav.pos", icon: "pos", active: "pos", module: "sales" },
      { href: "shop-orders.html", key: "shopord.nav", icon: "store", active: "shop-orders", module: "sales" }
    ]
  },
  {
    group: "nav.money",
    links: [
      { href: "accounts.html", key: "nav.accounts", icon: "wallet", active: "accounts", module: "accounts" },
      { href: "transactions.html", key: "nav.transactions", icon: "receipt", active: "transactions", module: "accounts" },
      { href: "expenses.html", key: "nav.expenses", icon: "cart", active: "expenses", module: "accounts" },
      { href: "loans.html", key: "nav.loans", icon: "users", active: "loans", module: "accounts" }
    ]
  },
  {
    group: "nav.reports",
    links: [
      { href: "reports.html", key: "nav.profit", icon: "chart", active: "reports", module: "reports" },
      { href: "stock-report.html", key: "nav.stockReport", icon: "stock", active: "stock-report", module: "reports" }
    ]
  },
  {
    group: "nav.hrm",
    links: [
      { href: "employees.html", key: "nav.employees", icon: "users", active: "employees", module: "hrm" },
      { href: "attendance.html", key: "nav.attendance", icon: "check", active: "attendance", module: "hrm" },
      { href: "leaves.html", key: "nav.leaves", icon: "calendar", active: "leaves", module: "hrm" },
      { href: "payroll.html", key: "nav.payroll", icon: "wallet", active: "payroll", module: "payroll" }
    ]
  },
  {
    group: "nav.system",
    links: [
      { href: "users.html", key: "nav.users", icon: "shield", active: "users", module: "users" },
      { href: "backup.html", key: "nav.backup", icon: "download", active: "backup", module: "backup" },
      { href: "settings.html", key: "nav.settings", icon: "settings", active: "settings", module: "settings" }
    ]
  }
];

const Shell = {
  session: null,
  profile: null,

  async boot(options = {}) {
    this.session = await requireLogin();
    if (!this.session) return null;
    // A login made in the Supabase dashboard has no profiles row, and my_role()
    // then answers 'viewer' — every button hidden, with nothing to fix. This RPC
    // creates the row (the first one in an empty database becomes the admin) and
    // never changes a row that already exists. Silently ignored on a database
    // where sql/07-users.sql has not been run.
    let joined = null;
    try {
      const { data } = await db.rpc("ensure_my_profile");
      if (data && data.created) joined = data;
    } catch (e) {
      /* older database */
    }
    try {
      await Settings.load();
    } catch (e) {
      console.warn("settings", e);
    }
    try {
      await Perm.load();
    } catch (e) {
      console.warn("permissions", e);
    }
    this.render(options);
    await this.loadProfile();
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
    const s = Settings.cache || Settings.defaults;
    const brandName = s.trade_name || s.company_name || tr("app.name");

    const navHtml = NAV.map((g) => {
      const links = g.links
        .filter((l) => !l.module || Perm.can(l.module, "view"))
        .map(
          (l) =>
            '<a href="' + l.href + '"' + (l.active === active ? ' class="active"' : "") + ">" +
            (SVG[l.icon] || "") + "<span>" + esc(tr(l.key)) + "</span></a>"
        )
        .join("");
      return (
        '<div class="nav-group"><div class="nav-group-title">' + esc(tr(g.group)) + "</div>" + links + "</div>"
      );
    }).join("");

    const langs = LANGS.map(
      (l) => '<option value="' + l.code + '"' + (l.code === currentLang() ? " selected" : "") + ">" + esc(l.label) + "</option>"
    ).join("");

    root.innerHTML =
      '<div class="layout">' +
      '<aside class="sidebar" id="sidebar">' +
      '<div class="brand"><div class="brand-logo">' + esc(initials(brandName)) + "</div>" +
      '<div class="brand-text"><div class="brand-name">' + esc(brandName) + "</div>" +
      '<div class="brand-sub">' + esc(s.slogan || tr("app.tagline")) + "</div></div></div>" +
      '<nav class="nav">' + navHtml + "</nav>" +
      "</aside>" +
      '<div class="main">' +
      '<header class="topbar">' +
      '<button class="menu-btn" id="menuBtn" type="button" aria-label="menu">' + SVG.menu + "</button>" +
      '<div class="page-title" id="topTitle">' + esc(title ? tr(title) : "") + "</div>" +
      '<div class="spacer"></div>' +
      '<select id="langSelect" class="lang-select" data-lang-select aria-label="' + esc(tr("common.language")) + '">' + langs + "</select>" +
      '<div class="user-chip"><div class="avatar" id="avatar">?</div><span id="userEmail"></span>' +
      '<span class="badge" id="roleBadge"></span></div>' +
      '<button class="icon-btn" id="logoutBtn" type="button" title="' + esc(tr("nav.logout")) + '">' + SVG.logout + "</button>" +
      "</header>" +
      '<main class="content" id="view"></main>' +
      "</div></div>";
  },

  async loadProfile() {
    const email = (this.session && this.session.user && this.session.user.email) || "";
    const emailEl = $("userEmail");
    const avatarEl = $("avatar");
    let display = email;
    try {
      const { data } = await db.from("profiles").select("full_name, email").eq("id", this.session.user.id).maybeSingle();
      if (data) display = data.full_name || data.email || email;
      this.profile = data || null;
    } catch (e) {
      /* profiles table optional */
    }
    if (emailEl) emailEl.textContent = display;
    if (avatarEl) avatarEl.textContent = initials(display);
    const roleBadge = $("roleBadge");
    if (roleBadge && Perm.role) {
      roleBadge.textContent = Perm.label(Perm.role);
      roleBadge.className = "badge " + (Perm.role === "admin" ? "ok" : "info");
      roleBadge.title = tr("usr.yourRole");
    }
  },

  wireChrome() {
    const menuBtn = $("menuBtn");
    if (menuBtn) menuBtn.onclick = () => document.body.classList.toggle("nav-open");
    document.addEventListener("click", (e) => {
      if (document.body.classList.contains("nav-open") && e.target.closest(".sidebar") === null) {
        document.body.classList.remove("nav-open");
      }
    });
    const langSelect = $("langSelect");
    if (langSelect) {
      langSelect.onchange = () => {
        setLang(langSelect.value);
        location.reload();
      };
    }
    const out = $("logoutBtn");
    if (out) out.onclick = () => logout();
  },

  /** The main content container. */
  view() {
    return $("view");
  },

  setTitle(key) {
    const el = $("topTitle");
    if (el) el.textContent = tr(key);
    document.title = tr(key) + " - " + tr("app.name");
  },

  /** Put HTML in the view area. */
  set(html) {
    const v = this.view();
    if (v) v.innerHTML = html;
    return v;
  }
};
