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
    links: [{ href: "dashboard.html", key: "nav.dashboard", icon: "dashboard", active: "dashboard" }]
  },
  {
    group: "nav.inventory",
    links: [
      { href: "products.html", key: "nav.products", icon: "box", active: "products" },
      { href: "categories.html", key: "nav.categories", icon: "tag", active: "categories" },
      { href: "stock.html", key: "nav.stock", icon: "stock", active: "stock" }
    ]
  },
  {
    group: "nav.parties",
    links: [
      { href: "customers.html", key: "nav.customers", icon: "users", active: "customers" },
      { href: "suppliers.html", key: "nav.suppliers", icon: "truck", active: "suppliers" }
    ]
  },
  {
    group: "nav.trade",
    links: [
      { href: "purchases.html", key: "nav.purchases", icon: "cart", active: "purchases" },
      { href: "sells.html", key: "nav.sells", icon: "receipt", active: "sells" },
      { href: "pos.html", key: "nav.pos", icon: "pos", active: "pos" }
    ]
  },
  {
    group: "nav.money",
    links: [
      { href: "accounts.html", key: "nav.accounts", icon: "wallet", active: "accounts" },
      { href: "transactions.html", key: "nav.transactions", icon: "receipt", active: "transactions" },
      { href: "expenses.html", key: "nav.expenses", icon: "cart", active: "expenses" },
      { href: "loans.html", key: "nav.loans", icon: "users", active: "loans" }
    ]
  },
  {
    group: "nav.reports",
    links: [
      { href: "reports.html", key: "nav.profit", icon: "chart", active: "reports" },
      { href: "stock-report.html", key: "nav.stockReport", icon: "stock", active: "stock-report" }
    ]
  },
  {
    group: "nav.system",
    links: [{ href: "settings.html", key: "nav.settings", icon: "settings", active: "settings" }]
  }
];

const Shell = {
  session: null,
  profile: null,

  async boot(options = {}) {
    this.session = await requireLogin();
    if (!this.session) return null;
    try {
      await Settings.load();
    } catch (e) {
      console.warn("settings", e);
    }
    this.render(options);
    await this.loadProfile();
    applyLang();
    this.wireChrome();
    return this.session;
  },

  render({ active = "", title = "" } = {}) {
    const root = $("app");
    if (!root) return;
    const s = Settings.cache || Settings.defaults;
    const brandName = s.trade_name || s.company_name || tr("app.name");

    const navHtml = NAV.map((g) => {
      const links = g.links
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
      '<select id="langSelect" data-lang-select aria-label="' + esc(tr("common.language")) + '">' + langs + "</select>" +
      '<div class="user-chip"><div class="avatar" id="avatar">?</div><span id="userEmail"></span></div>' +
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
