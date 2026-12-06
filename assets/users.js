/* ==========================================================================
   users.js - the Users & Roles tab of Settings (and of users.html)

   It used to be a page of its own. The user wanted it inside Settings, in a
   tab, next to the other sections, so the whole logic lives here and both
   pages use it:

     settings.html  ->  URole.mount(host)    (one tab of the page)
     users.html     ->  redirects to settings.html#sec-users

   Two rules never change:
     - only an admin creates a user, changes a role or deletes one; the
       database enforces it too (create_user / set_user_role), and an older
       database without sql/07-users.sql degrades to the role check;
     - a created user can sign in at once: create_user() writes the password
       (bcrypt) and Shell.boot() already proved the login path works.
   ========================================================================== */
const URole = {
  ROLES: ["admin", "manager", "cashier", "storekeeper", "accountant", "hrm", "viewer"],
  MODULES: ["dashboard", "products", "sales", "purchases", "parties", "accounts",
    "reports", "hrm", "payroll", "users", "settings", "backup"],

  /* what a role gets when nothing is saved for it */
  DEFAULTS: {
    manager: {
      dashboard: { view: true }, products: { view: true, create: true, edit: true, delete: true },
      sales: { view: true, create: true, edit: true, delete: true },
      purchases: { view: true, create: true, edit: true, delete: true },
      parties: { view: true, create: true, edit: true, delete: true },
      accounts: { view: true, create: true, edit: true }, reports: { view: true },
      hrm: { view: true, create: true, edit: true }, payroll: { view: true },
      backup: { view: true }
    },
    cashier: {
      dashboard: { view: true }, products: { view: true },
      sales: { view: true, create: true }, parties: { view: true, create: true },
      accounts: { view: true }
    },
    storekeeper: {
      dashboard: { view: true }, products: { view: true, create: true, edit: true },
      purchases: { view: true, create: true }, parties: { view: true }, reports: { view: true }
    },
    accountant: {
      dashboard: { view: true }, accounts: { view: true, create: true, edit: true, delete: true },
      reports: { view: true }, payroll: { view: true, create: true }, parties: { view: true }
    },
    hrm: {
      dashboard: { view: true }, hrm: { view: true, create: true, edit: true, delete: true },
      payroll: { view: true, create: true, edit: true }
    },
    viewer: {}
  },

  state: {
    users: [], employees: [], perms: {}, role: "cashier", me: null,
    search: "", page: 1, myRole: null, busy: false, loaded: false,
    canManageDb: null, missing: false
  },

  /* --------------------------------------------------------------- rights */
  isAdmin() {
    return (this.state.myRole || Perm.role) === "admin";
  },

  canManage() {
    if (this.state.canManageDb !== null) return this.state.canManageDb;
    return this.isAdmin() || Perm.can("users", "create");
  },

  /* -------------------------------------------------------------- loading */
  async load() {
    const st = this.state;
    const read = async (promise, fallback) => {
      try {
        const r = await promise;
        if (r && r.error) throw r.error;
        return must(r);
      } catch (e) {
        return fallback;              // a table this database does not have
      }
    };
    const [profiles, emps, perms, session] = await Promise.all([
      read(db.from("profiles").select("id,email,full_name,phone,role,employee_id,is_active,created_at,last_login_at").order("email"), null),
      read(db.from("employees").select("id,name,code,is_active").order("name"), []),
      read(db.from("role_permissions").select("role,perms"), []),
      getSession()
    ]);
    st.missing = profiles === null;
    st.users = profiles || [];
    st.employees = emps || [];
    st.perms = {};
    (perms || []).forEach((r) => (st.perms[r.role] = r.perms || {}));
    st.me = session && session.user ? session.user.id : null;
    /* the real role comes from the signed-in user's own profile row: Perm may
       still hold the fallback "admin" of a page loaded before the profile */
    const mine = st.users.find((u) => u.id === st.me);
    st.myRole = (mine && mine.role) || (await Perm.fetchRole());
    /* the database is the last word on who may manage users */
    if (st.canManageDb === null) {
      try {
        const { data, error } = await db.rpc("can_manage_users");
        st.canManageDb = error ? null : !!data;
      } catch (e) {
        st.canManageDb = null;
      }
    }
    st.loaded = true;
  },

  permsOf(role) {
    const saved = this.state.perms[role];
    if (saved && Object.keys(saved).length) return saved;
    return this.DEFAULTS[role] || {};
  },

  roleBadge(role) {
    const cls = role === "admin" ? "ok" : role === "viewer" ? "" : "info";
    return '<span class="badge ' + cls + '">' + esc(Perm.label(role)) + "</span>";
  },

  /* ------------------------------------------------------------- the view
     Two cards inside one tab: the people, then what their role may do.
     A user who may only look gets a card saying who can unlock it, instead
     of a page of disabled buttons with no explanation. */
  html() {
    const st = this.state;
    const me = st.users.find((u) => u.id === st.me);
    const canWrite = this.canManage();
    const badge = '<span class="badge ' + (this.isAdmin() ? "ok" : "info") + '" id="usrRoleBadge">' +
      esc(tr("usr.yourRole")) + ": " + esc(Perm.label(st.myRole || (me && me.role) || "viewer")) + "</span>";

    return (
      '<section class="card set-card" data-section="sec-users">' +
      '<div class="card-head" id="sec-users"><h2>' + esc(tr("usr.title")) + "</h2>" +
      '<div class="spacer"></div>' + badge +
      (canWrite
        ? '<button class="btn btn-sm" id="usrRepairBtn" type="button" title="' + esc(tr("usr.repairHint")) + '">' +
          (SVG.shield || "") + esc(tr("usr.repair")) + "</button>" +
          '<button class="btn btn-sm btn-primary" id="usrNewBtn" type="button" data-perm="users:create">' +
          (SVG.plus || "") + esc(tr("usr.createBtn")) + "</button>"
        : "") +
      "</div>" +
      '<div class="card-body">' +
      (st.missing ? '<div class="badge bad mb-1">' + esc(tr("err.missingTableFile", { file: "sql/07-users.sql" })) + "</div>" : "") +
      (canWrite ? "" : this.readOnlyCard(me)) +

      '<div class="toolbar"><div class="search">' + (SVG.search || "") +
      '<input id="usrSearch" type="search" placeholder="' + esc(tr("usr.email")) + '"></div>' +
      '<span class="count" id="usrCount"></span></div>' +
      '<div class="table-wrap"><table class="table has-labels"><thead><tr>' +
      "<th>" + esc(tr("usr.email")) + "</th>" +
      "<th>" + esc(tr("common.name")) + "</th>" +
      "<th>" + esc(tr("usr.role")) + "</th>" +
      "<th>" + esc(tr("common.status")) + "</th>" +
      "<th>" + esc(tr("usr.lastLogin")) + "</th>" +
      '<th class="actions">' + esc(tr("common.actions")) + "</th>" +
      '</tr></thead><tbody id="usrRows"></tbody></table></div>' +
      pagerHTML() +

      /* ---------------- the permission grid ---------------- */
      '<div class="set-sub"><h3>' + esc(tr("usr.permTitle")) + "</h3>" +
      '<p class="note">' + esc(tr("usr.permHint")) + "</p>" +
      '<div id="usrOrphans" class="note mb-1"></div>' +
      '<div class="field mt-1"><label for="roleSel">' + esc(tr("usr.selectRole")) + "</label>" +
      '<select id="roleSel"' + (canWrite ? "" : " disabled") + ">" + this.ROLES.map((r) =>
        '<option value="' + r + '"' + (r === st.role ? " selected" : "") + ">" + esc(Perm.label(r)) + "</option>").join("") +
      "</select></div>" +
      '<div class="table-wrap mt-2"><table class="table perm-table has-labels"><thead><tr>' +
      "<th>" + esc(tr("usr.module")) + "</th>" +
      PERM_ACTIONS.map((a) => '<th class="num">' + esc(tr("usr." + a)) + "</th>").join("") +
      '</tr></thead><tbody id="permRows"></tbody></table></div>' +
      '<div class="btn-row mt-2"><button class="btn" id="usrResetPermBtn" type="button"' + (canWrite ? "" : " disabled") + ">" +
      esc(tr("usr.permReset")) + "</button>" +
      '<button class="btn btn-primary" id="usrSavePermBtn" type="button"' + (canWrite ? "" : " disabled") + ">" +
      esc(tr("common.save")) + "</button></div></div>" +

      "</div></section>"
    );
  },

  /**
   * Why the tab is read-only, and who can unlock it. A user can never promote
   * himself (set_user_role refuses it), so the card says what to ask for.
   */
  readOnlyCard(me) {
    const role = (me && me.role) || this.state.myRole || "viewer";
    const admins = this.state.users.filter((u) => u.role === "admin" && u.is_active !== false);
    if (!me && this.state.me) {
      return (
        '<div class="card mb-2" id="readOnlyCard"><div class="card-body">' +
        '<div class="badge warn">' + esc(tr("usr.readOnly")) + "</div>" +
        '<p class="mt-1 mb-1"><strong>' + esc(tr("usr.noProfile")) + "</strong></p>" +
        '<p class="note mb-1">' + esc(tr("usr.noProfileFix")) + "</p>" +
        "</div></div>"
      );
    }
    const who = admins.map((a) => esc(a.full_name || a.email || "—")).filter((x) => x).join(", ");
    return (
      '<div class="card mb-2" id="readOnlyCard"><div class="card-body">' +
      '<div class="badge warn">' + esc(tr("usr.readOnly")) + "</div>" +
      '<p class="mt-1 mb-1"><strong>' + esc(tr("usr.readOnlyRole", { role: Perm.label(role) })) + "</strong></p>" +
      '<p class="note mb-1">' + esc(tr("usr.readOnlyFix")) + "</p>" +
      (admins.length ? '<p class="note mb-1">' + esc(tr("usr.admins")) + ": " + who + "</p>" : "") +
      (role === "admin" ? '<p class="note mb-1">' + esc(tr("usr.readOnlySelf")) + "</p>" : "") +
      /* the bootstrap path: a copyable statement for the SQL editor. It is
         shown, not run - the page cannot promote itself. */
      '<details class="mt-1"><summary class="note">' + esc(tr("usr.sqlHow")) + "</summary>" +
      '<pre class="note" id="promoteSql" style="white-space:pre-wrap">' +
      esc("update public.profiles set role = 'admin', is_active = true\nwhere lower(email) = lower('" +
        ((me && me.email) || "you@example.com") + "');") + "</pre>" +
      '<div class="btn-row"><button class="btn btn-sm" type="button" id="copySql">' +
      esc(tr("usr.copySql")) + "</button></div></details>" +
      "</div></div>"
    );
  },

  /** Paint the tab into a host element (the Settings panel). */
  async mount(host) {
    if (!host) return;
    if (!this.state.loaded) await this.load();
    host.innerHTML = this.html();
    Perm.apply(host);
    this.wire(host);
    this.paintRows();
    this.paintPerms();
    this.paintOrphans();
  },

  /* --------------------------------------------------------------- wiring */
  wire(host) {
    const st = this.state;
    const on = (id, ev, fn) => {
      const el = $(id);
      if (el) el[ev] = fn;
    };
    on("usrNewBtn", "onclick", () => this.openForm(null));
    on("usrRepairBtn", "onclick", () => this.repairLogins());
    on("usrSearch", "oninput", debounce((e) => {
      st.search = e.target.value.trim().toLowerCase();
      st.page = 1;
      this.paintRows();
    }, 150));
    on("roleSel", "onchange", (e) => {
      st.role = e.target.value;
      this.paintPerms();
    });
    on("usrResetPermBtn", "onclick", () => {
      st.perms[st.role] = JSON.parse(JSON.stringify(this.DEFAULTS[st.role] || {}));
      this.paintPerms();
      toast(tr("usr.permReset"), "info");
    });
    on("usrSavePermBtn", "onclick", () => this.savePerms());
    on("copySql", "onclick", async () => {
      const pre = $("promoteSql");
      try {
        await navigator.clipboard.writeText(pre.textContent);
        toast(tr("usr.copied"), "ok");
      } catch (e) {
        toast(tr("usr.copySql"), "warn");
      }
    });
    const pager = (host || document).querySelector("[data-pager]");
    wirePager(pager, (dir) => {
      st.page += dir;
      this.paintRows();
    });
  },

  /* ---------------------------------------------------------------- rows */
  visible() {
    const st = this.state;
    if (!st.search) return st.users;
    return st.users.filter((u) =>
      ((u.email || "") + " " + (u.full_name || "")).toLowerCase().includes(st.search));
  },

  paintRows() {
    const tb = $("usrRows");
    if (!tb) return;
    const st = this.state;
    const canWrite = this.canManage();
    const rows = this.visible();
    const count = $("usrCount");
    if (count) count.textContent = tr("common.showing", { n: rows.length, total: st.users.length });

    if (!rows.length) {
      tb.innerHTML = '<tr><td class="empty" colspan="6">' + esc(tr("usr.noMatch")) + "</td></tr>";
      const pager = document.querySelector("[data-pager]");
      if (pager) pager.classList.add("hidden");
      return;
    }
    /* ten rows a page - the same number everywhere (core.js PAGE_SIZE) */
    const paged = pageSlice(rows, st.page, PAGE_SIZE);
    st.page = paged.page;
    const heads = [tr("usr.email"), tr("common.name"), tr("usr.role"), tr("common.status"),
      tr("usr.lastLogin"), tr("common.actions")];
    const cell = (i, value, cls) =>
      '<td' + (cls ? ' class="' + cls + '"' : "") + ' data-label="' + esc(heads[i]) + '">' + value + "</td>";

    tb.innerHTML = paged.rows.map((u) => {
      const emp = st.employees.find((e) => String(e.id) === String(u.employee_id));
      const self = u.id === st.me;
      /* the role can be changed inline; the admin's own row stays read-only.
         "admin" is never offered to a non-admin, and a row that already is an
         admin starts on a harmless value, locked, so it cannot be saved. */
      const assignable = this.ROLES.filter((r) => r !== "admin" || this.isAdmin());
      const locked = u.role === "admin" && !this.isAdmin();
      const shown = assignable.includes(u.role) ? u.role : assignable[assignable.length - 1];
      const roleCell = canWrite && !self
        ? '<select class="role-select" data-role-for="' + esc(u.id) + '" data-old="' + esc(shown) + '"' +
          (locked ? ' data-locked="1" title="' + esc(tr("usr.needAdmin")) + '"' : ' title="' + esc(tr("usr.quickRole")) + '"') +
          ' aria-label="' + esc(tr("usr.roleFor", { name: u.email || "" })) + '">' +
          (locked ? '<option value="' + esc(shown) + '">' + esc(Perm.label("admin")) + "</option>" : "") +
          assignable.filter((r) => !locked || r === shown)
            .map((r) => '<option value="' + r + '"' + (r === shown ? " selected" : "") + ">" +
              esc(Perm.label(r)) + "</option>").join("") +
          "</select>"
        : this.roleBadge(u.role);
      return "<tr>" +
        cell(0, esc(u.email || "—") + (self ? ' <span class="badge info">' + esc(tr("usr.you")) + "</span>" : "")) +
        cell(1, esc(u.full_name || "—") + (emp ? '<div class="note">' + esc(emp.name) + "</div>" : "")) +
        cell(2, roleCell) +
        cell(3, u.is_active === false
          ? '<span class="badge bad">' + esc(tr("common.inactive")) + "</span>"
          : '<span class="badge ok">' + esc(tr("common.active")) + "</span>") +
        cell(4, esc(u.last_login_at ? fmtDate(u.last_login_at, true) : tr("usr.never")), "note") +
        cell(5,
          (canWrite ? '<button class="icon-btn" type="button" data-edit="' + esc(u.id) + '" title="' + esc(tr("common.edit")) + '">' + SVG.edit + "</button>" : "") +
          (canWrite ? '<button class="icon-btn" type="button" data-pw="' + esc(u.id) + '" title="' + esc(tr("usr.resetPw")) + '">' + SVG.shield + "</button>" : "") +
          (canWrite && !self
            ? '<button class="icon-btn danger" type="button" data-del="' + esc(u.id) + '" title="' + esc(tr("common.delete")) + '">' + SVG.trash + "</button>"
            : ""), "actions") +
        "</tr>";
    }).join("");

    tb.querySelectorAll("[data-edit]").forEach((b) => {
      b.onclick = () => this.openForm(st.users.find((u) => u.id === b.getAttribute("data-edit")));
    });
    tb.querySelectorAll("[data-pw]").forEach((b) => {
      b.onclick = () => this.openPassword(st.users.find((u) => u.id === b.getAttribute("data-pw")));
    });
    tb.querySelectorAll("[data-del]").forEach((b) => {
      b.onclick = () => this.remove(b.getAttribute("data-del"));
    });
    tb.querySelectorAll("[data-role-for]").forEach((sel) => {
      if (sel.hasAttribute("data-locked")) {
        sel.disabled = true;
        return;
      }
      sel.onchange = () => this.changeRole(sel);
    });
    Perm.apply(tb);
    const pager = document.querySelector("[data-pager]");
    paintPager(pager, paged.page, paged.pages);
  },

  /* ------------------------------------------------------- the permission
     grid: one row per module, one box per action. admin and viewer cannot be
     edited - admin always has everything, viewer only "view". */
  paintPerms() {
    const tb = $("permRows");
    if (!tb) return;
    const st = this.state;
    const p = this.permsOf(st.role);
    const isAdminRole = st.role === "admin";
    const isViewer = st.role === "viewer";
    const heads = [tr("usr.module")].concat(PERM_ACTIONS.map((a) => tr("usr." + a)));
    tb.innerHTML = this.MODULES.map((m) => {
      const cells = PERM_ACTIONS.map((a) => {
        const on = isAdminRole ? true : isViewer ? a === "view" : !!(p[m] && p[m][a]);
        const locked = isAdminRole || isViewer;
        return '<td class="num" data-label="' + esc(tr("usr." + a)) + '">' +
          '<input type="checkbox" data-m="' + m + '" data-a="' + a + '" style="width:auto"' +
          (on ? " checked" : "") + (locked ? " disabled" : "") +
          ' aria-label="' + esc(tr("perm.m." + m) + " — " + tr("usr." + a)) + '"></td>';
      }).join("");
      return '<tr><td data-label="' + esc(heads[0]) + '">' + esc(tr("perm.m." + m)) + "</td>" + cells + "</tr>";
    }).join("");
  },

  async savePerms() {
    const st = this.state;
    if (!this.canManage()) return toast(tr("usr.adminOnly"), "warn");
    if (st.role === "admin" || st.role === "viewer") return toast(tr("usr.permHint"), "info");
    const perms = {};
    document.querySelectorAll("#permRows input[data-m]").forEach((box) => {
      const m = box.getAttribute("data-m");
      const a = box.getAttribute("data-a");
      if (!perms[m]) perms[m] = {};
      perms[m][a] = box.checked;
    });
    try {
      must(await db.from("role_permissions").upsert({ role: st.role, perms, updated_at: new Date().toISOString() }));
      st.perms[st.role] = perms;
      clearCache();                  // the next page must read the new grid
      toast(tr("usr.permSaved"), "ok");
    } catch (err) {
      reportError(err);
    }
  },

  /* ------------------------------------------------ logins left behind by a
     delete: they still hold their address, so "Create user" says "already
     exists" with nobody in the list. Shown (usually none) with a button that
     frees the address. */
  async paintOrphans() {
    const box = $("usrOrphans");
    if (!box || !this.canManage()) return;
    box.innerHTML = "";
    try {
      const { data, error } = await db.rpc("orphan_logins");
      if (error || !data || !data.length) return;
      box.innerHTML =
        '<span class="badge warn">' + esc(tr("usr.orphanTitle", { n: data.length })) + "</span> " +
        data.map((o) => '<button class="btn btn-sm" type="button" data-orphan="' + esc(o.email || "") + '">' +
          esc(o.email || "—") + " · " + esc(tr("usr.freeAddress")) + "</button>").join(" ");
      box.querySelectorAll("[data-orphan]").forEach((b) => {
        b.onclick = () => this.freeOrphan(b.getAttribute("data-orphan"));
      });
    } catch (e) {
      box.innerHTML = "";            // older database: nothing to show
    }
  },

  async freeOrphan(email) {
    if (!(await confirmDialog(tr("usr.freeConfirm", { email })))) return;
    try {
      must(await db.rpc("free_orphan_login", { p_email: email }));
      toast(tr("usr.freed", { email }), "ok", 6000);
      await this.reload();
    } catch (err) {
      reportError(err);
    }
  },

  async reload() {
    this.state.loaded = false;
    try {
      await this.load();
      await this.mount(this.host);
    } catch (err) {
      reportError(err);
    }
  },

  /* ---------------------------------------------------------- role change */
  async changeRole(select) {
    const id = select.getAttribute("data-role-for");
    const old = select.getAttribute("data-old");
    const next = select.value;
    if (next === old) return;
    try {
      must(await db.rpc("set_user_role", { p_user_id: id, p_role: next }));
      toast(tr("usr.roleChanged", { from: Perm.label(old), to: Perm.label(next) }), "ok");
      clearCache();                  // the sidebar of the next page must agree
      await this.reload();
    } catch (err) {
      select.value = old;            // put the select back where it was
      reportError(err);
    }
  },

  /* ------------------------------------------------------------ the form */
  roleOptions(selected, withAdmin) {
    return this.ROLES.filter((r) => withAdmin || r !== "admin" || selected === "admin")
      .map((r) => '<option value="' + r + '"' + (r === selected ? " selected" : "") + ">" +
        esc(Perm.label(r)) + "</option>").join("");
  },

  randomPassword() {
    const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    for (let i = 0; i < 10; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  },

  openForm(u) {
    const st = this.state;
    const editing = !!u;
    const isSelf = editing && u.id === st.me;
    if (!this.canManage()) return toast(tr("usr.adminOnly"), "warn");
    const form = document.createElement("form");
    form.className = "form-grid";
    form.innerHTML =
      '<div class="field" style="grid-column:1/-1"><label for="uemail">' + esc(tr("usr.email")) +
      ' <span class="req">*</span></label>' +
      '<input id="uemail" type="email" required maxlength="160" autocomplete="off" value="' +
      esc(u ? u.email || "" : "") + '"' + (editing ? " readonly" : "") + "></div>" +
      '<div class="field"><label for="uname">' + esc(tr("usr.fullName")) + "</label>" +
      '<input id="uname" maxlength="120" value="' + esc(u ? u.full_name || "" : "") + '"></div>' +
      '<div class="field"><label for="uphone">' + esc(tr("usr.phone")) + "</label>" +
      '<input id="uphone" maxlength="30" value="' + esc(u ? u.phone || "" : "") + '"></div>' +
      '<div class="field"><label for="urole">' + esc(tr("usr.role")) + "</label>" +
      '<select id="urole"' + (isSelf ? " disabled" : "") + ">" + this.roleOptions(u ? u.role : "cashier", this.isAdmin()) +
      "</select>" + (isSelf ? "<small>" + esc(tr("usr.cannotChangeSelf")) + "</small>" : "") + "</div>" +
      '<div class="field"><label for="uactive">' + esc(tr("common.status")) + "</label>" +
      '<select id="uactive"' + (isSelf ? " disabled" : "") + ">" +
      '<option value="1"' + (!u || u.is_active !== false ? " selected" : "") + ">" + esc(tr("common.active")) + "</option>" +
      '<option value="0"' + (u && u.is_active === false ? " selected" : "") + ">" + esc(tr("common.inactive")) + "</option>" +
      "</select><small>" + esc(tr("usr.activeHint")) + "</small></div>" +
      '<div class="field"><label for="uemp">' + esc(tr("usr.employee")) + "</label>" +
      '<select id="uemp"><option value="">—</option>' +
      st.employees.map((e) => '<option value="' + esc(e.id) + '"' +
        (u && String(u.employee_id) === String(e.id) ? " selected" : "") + ">" + esc(e.name) + "</option>").join("") +
      "</select></div>" +
      '<div class="field" style="grid-column:1/-1"><label for="upw">' + esc(tr("usr.password")) + "</label>" +
      '<div style="display:flex;gap:8px">' +
      '<input id="upw" type="password" minlength="6" maxlength="72" autocomplete="new-password" ' +
      'style="flex:1 1 auto" placeholder="' + esc(editing ? tr("usr.passwordKeep") : tr("usr.passwordMin")) + '">' +
      '<button class="btn" type="button" id="genPw">' + esc(tr("usr.generate")) + "</button></div>" +
      "<small>" + esc(editing ? tr("usr.passwordKeep") : tr("usr.passwordHint")) + "</small></div>" +
      (!editing
        ? '<label class="field" style="flex-direction:row;align-items:center;gap:8px;grid-column:1/-1">' +
          '<input id="umust" type="checkbox" style="width:auto"><span>' + esc(tr("usr.mustChange")) + "</span></label>"
        : "") +
      '<p class="note" style="grid-column:1/-1">' + esc(tr("usr.inviteHint")) + "</p>" +
      '<div class="btn-row" style="grid-column:1/-1"><button class="btn btn-primary" type="submit">' +
      esc(editing ? tr("common.update") : tr("usr.createBtn")) + "</button></div>";

    const m = openModal({
      title: editing ? tr("usr.editTitle") : tr("usr.createTitle"),
      body: form,
      size: "lg"
    });

    form.querySelector("#genPw").onclick = () => {
      const input = form.querySelector("#upw");
      input.value = this.randomPassword();
      input.type = "text";
    };

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (st.busy) return;
      const email = form.querySelector("#uemail").value.trim().toLowerCase();
      if (!email) return toast(tr("usr.noEmail"), "warn");
      const role = form.querySelector("#urole").value;
      const password = form.querySelector("#upw").value;
      const active = form.querySelector("#uactive").value === "1";

      /* an existing user can be edited without the create RPC */
      if (editing) {
        if (u.role === "admin" && role !== "admin" && !this.isAdmin()) {
          return toast(tr("usr.lastAdmin"), "warn");
        }
        try {
          if (password && password.length < 6) return toast(tr("usr.passwordMin"), "warn");
          const payload = {
            full_name: form.querySelector("#uname").value.trim() || null,
            phone: form.querySelector("#uphone").value.trim() || null,
            role: isSelf ? u.role : role,
            employee_id: form.querySelector("#uemp").value || null,
            is_active: isSelf ? u.is_active !== false : active
          };
          if (!isSelf && role !== u.role) {
            must(await db.rpc("set_user_role", { p_user_id: u.id, p_role: role, p_active: active }));
            must(await db.from("profiles").update({
              full_name: payload.full_name, phone: payload.phone, employee_id: payload.employee_id
            }).eq("id", u.id));
          } else {
            must(await db.from("profiles").update(payload).eq("id", u.id));
          }
          if (password) {
            must(await db.rpc("set_user_password", { p_user_id: u.id, p_password: password, p_must_change: false }));
          }
          m.close();
          clearCache();
          toast(tr("usr.updated"), "ok");
          await this.reload();
        } catch (err) {
          reportError(err);
        }
        return;
      }

      if (password && password.length < 6) return toast(tr("usr.passwordMin"), "warn");
      st.busy = true;
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        const res = must(await db.rpc("create_user", {
          p_user: {
            email,
            password: password || null,
            full_name: form.querySelector("#uname").value.trim() || null,
            phone: form.querySelector("#uphone").value.trim() || null,
            role,
            employee_id: form.querySelector("#uemp").value || null,
            is_active: active,
            must_change_pw: !!(form.querySelector("#umust") && form.querySelector("#umust").checked)
          }
        }));
        const out = Array.isArray(res) ? res[0] : res;
        const existed = out && out.created === false;
        m.close();
        if (existed) {
          /* a login with this address: either a user of the list, or a login
             an older delete left behind */
          await this.showAddressTaken(out && out.email ? out.email : email, out && out.role);
        } else {
          toast(tr("usr.created"), "ok", 6000);
          if (password) this.showCredentials(out && out.email ? out.email : email, password);
        }
        await this.reload();
      } catch (err) {
        reportError(err);
      } finally {
        st.busy = false;
        submit.disabled = false;
      }
    };
    const nameInput = form.querySelector("#uname");
    if (nameInput && !editing) nameInput.focus();
    else form.querySelector("#uemail").focus();
  },

  openPassword(u) {
    if (!u) return;
    if (!this.canManage()) return toast(tr("usr.adminOnly"), "warn");
    const form = document.createElement("form");
    form.className = "form-grid";
    form.innerHTML =
      '<p class="note" style="grid-column:1/-1">' + esc(u.email || "") + " — " + esc(tr("usr.resetPwQ")) + "</p>" +
      '<div class="field" style="grid-column:1/-1"><label for="npw">' + esc(tr("usr.password")) + "</label>" +
      '<div style="display:flex;gap:8px"><input id="npw" type="text" minlength="6" maxlength="72" style="flex:1 1 auto">' +
      '<button class="btn" type="button" id="gen2">' + esc(tr("usr.generate")) + "</button></div>" +
      "<small>" + esc(tr("usr.passwordMin")) + "</small></div>" +
      '<label class="field" style="flex-direction:row;align-items:center;gap:8px;grid-column:1/-1">' +
      '<input id="must" type="checkbox" style="width:auto"><span>' + esc(tr("usr.mustChange")) + "</span></label>" +
      '<div class="btn-row" style="grid-column:1/-1"><button class="btn btn-primary" type="submit">' +
      esc(tr("usr.resetPw")) + "</button></div>";
    const m = openModal({ title: tr("usr.resetPwTitle"), body: form, size: "lg" });
    form.querySelector("#npw").value = this.randomPassword();
    form.querySelector("#gen2").onclick = () => {
      form.querySelector("#npw").value = this.randomPassword();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const pw = form.querySelector("#npw").value;
      if (pw.length < 6) return toast(tr("usr.passwordMin"), "warn");
      try {
        must(await db.rpc("set_user_password", {
          p_user_id: u.id, p_password: pw, p_must_change: form.querySelector("#must").checked
        }));
        m.close();
        toast(tr("usr.passwordSet"), "ok");
        this.showCredentials(u.email, pw);
      } catch (err) {
        reportError(err);
      }
    };
  },

  /** Show a password once, with a copy button. */
  showCredentials(email, password) {
    const box = document.createElement("div");
    box.innerHTML =
      '<p class="note">' + esc(email || "") + "</p>" +
      '<div class="field"><label for="shownPw">' + esc(tr("usr.password")) + "</label>" +
      '<input id="shownPw" readonly value="' + esc(password) + '"></div>' +
      '<div class="btn-row mt-1"><button class="btn" type="button" id="copyPw">' +
      esc(tr("usr.copyPw")) + "</button></div>";
    openModal({ title: tr("usr.created"), body: box });
    const btn = document.getElementById("copyPw");
    if (btn) {
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(password);
        } catch (e) {
          const input = document.getElementById("shownPw");
          input.select();
          document.execCommand && document.execCommand("copy");
        }
        toast(tr("usr.copied"), "ok");
      };
    }
  },

  /**
   * "This address already exists" - which of the two cases it is, and the fix
   * for the one with nobody in the list. Nothing is deleted without a second
   * confirmation.
   */
  async showAddressTaken(email, role) {
    const inList = this.state.users.some((u) => (u.email || "").toLowerCase() === String(email).toLowerCase());
    const box = document.createElement("div");
    box.innerHTML =
      '<p class="mb-1"><strong>' + esc(tr("usr.emailTaken")) + "</strong></p>" +
      '<p class="note mb-1">' + esc(email) + "</p>" +
      (inList
        ? '<p class="note mb-1">' + esc(tr("usr.takenInList")) + "</p>" +
          '<div class="btn-row"><button class="btn btn-primary" type="button" id="takenOpen">' +
          esc(tr("usr.openThatUser")) + "</button></div>"
        : '<p class="note mb-1">' + esc(tr("usr.takenOrphan", { role: Perm.label(role || "viewer") })) + "</p>" +
          '<div class="btn-row"><button class="btn" type="button" id="takenFree">' +
          esc(tr("usr.freeAddress")) + "</button></div>");
    openModal({ title: tr("usr.createTitle"), body: box });
    const free = document.getElementById("takenFree");
    if (free) {
      free.onclick = async () => {
        if (!(await confirmDialog(tr("usr.freeConfirm", { email })))) return;
        try {
          must(await db.rpc("free_orphan_login", { p_email: email }));
          toast(tr("usr.freed", { email }), "ok", 6000);
          await this.reload();
        } catch (err) {
          reportError(err);
        }
      };
    }
    const openIt = document.getElementById("takenOpen");
    if (openIt) {
      openIt.onclick = () => {
        const u = this.state.users.find((x) => (x.email || "").toLowerCase() === String(email).toLowerCase());
        document.querySelectorAll(".modal-backdrop").forEach((n) => n.remove());
        if (u) this.openForm(u);
      };
    }
  },

  /**
   * Rewrite every login row the way GoTrue expects (tokens, identity,
   * confirmation): a malformed auth.users row is what Supabase reports as
   * "Database error querying schema", not as a wrong password.
   */
  async repairLogins() {
    if (!this.canManage()) return toast(tr("usr.adminOnly"), "warn");
    const ok = await confirmDialog(tr("usr.repairConfirm"), { danger: false, okText: tr("usr.repair") });
    if (!ok) return;
    const btn = $("usrRepairBtn");
    if (btn) btn.disabled = true;
    try {
      const res = must(await db.rpc("repair_user_logins"));
      const out = Array.isArray(res) ? res[0] : res;
      const reset = (out && out.passwords_to_reset) || [];
      toast(tr("usr.repaired", { n: (out && out.repaired) || 0 }), "ok", 6000);
      if (reset.length) {
        /* nothing can be recovered from an old sha256 hash: the admin has to
           set a fresh password (which is now real bcrypt) */
        setTimeout(() => {
          toast(tr("usr.repairReset", { list: reset.join(", ") }), "warn", 12000);
        }, 400);
      }
    } catch (err) {
      reportError(err);
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async remove(id) {
    const st = this.state;
    const u = st.users.find((x) => x.id === id);
    if (!u) return;
    if (!this.canManage()) return toast(tr("usr.adminOnly"), "warn");
    const admins = st.users.filter((x) => x.role === "admin" && x.is_active !== false);
    if (u.role === "admin" && admins.length <= 1) return toast(tr("usr.lastAdmin"), "warn");
    if (!(await confirmDialog(tr("usr.deleteConfirm")))) return;
    try {
      /* delete_user() removes the auth.users row and its identity as well.
         Deleting only the profile left the login behind, so the address still
         said "already exists" while nobody was in the list. */
      if (typeof db.rpc === "function") {
        const { error } = await db.rpc("delete_user", { p_user_id: id });
        if (error && !/Could not find the function|does not exist/i.test(error.message || "")) throw error;
        if (error) must(await db.from("profiles").delete().eq("id", id));
      } else {
        must(await db.from("profiles").delete().eq("id", id));
      }
      toast(tr("usr.deleted"), "ok");
      await this.reload();
    } catch (err) {
      reportError(err);
    }
  }
};
