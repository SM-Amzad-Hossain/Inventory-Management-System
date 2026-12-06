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
      /* Users & Roles and Backup live inside Settings as tabs now. The links
         stay in the sidebar (they are shortcuts to a tab, not to a page), and
         `active` marks the Settings item itself, because both open it. */
      { href: "settings.html#sec-users", key: "nav.users", icon: "shield", active: "users", module: "users" },
      { href: "settings.html#sec-backup", key: "nav.backup", icon: "download", active: "backup", module: "backup" }
      /* Settings is the first item of the foot block below the nav - see
         sideFoot() - so it is not repeated here. */
    ]
  }
];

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
      ? '<a href="settings.html"' + (onSettings ? ' class="active"' : "") + ">" +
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
    const s = Settings.cache || Settings.defaults;
    const brandName = s.trade_name || s.company_name || tr("app.name");
    // a logo set in Settings -> Company profile; blank keeps the initials tile
    const logoUrl = String(s.logo_url || "").trim();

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
      '<div class="brand">' +
      (logoUrl
        ? '<div class="brand-logo img"><img src="' + esc(logoUrl) + '" alt="' + esc(brandName) + '" ' +
          'onerror="this.parentNode.classList.add(\'empty\');this.remove()"></div>'
        : '<div class="brand-logo">' + esc(initials(brandName)) + "</div>") +
      '<div class="brand-text"><div class="brand-name">' + esc(brandName) + "</div>" +
      '<div class="brand-sub">' + esc(s.slogan || tr("app.tagline")) + "</div></div></div>" +
      '<nav class="nav">' + navHtml + "</nav>" +

      sideFootHTML(active) +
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

  wireChrome() {
    // the ☰ drawer: opening used to close itself (the document click listener
    // treated the button as "outside the sidebar"), and the ::after backdrop
    // covered the links. Drawer (core.js) owns it now.
    Drawer.wire();
    const langSelect = $("langSelect");
    if (langSelect) {
      langSelect.onchange = () => {
        setLang(langSelect.value);
        location.reload();
      };
    }
    const out = $("logoutBtn");
    if (out) out.onclick = () => logout();
    const sideOut = $("sideLogout");
    if (sideOut) sideOut.onclick = () => logout();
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
