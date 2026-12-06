/* ==========================================================================
   activity.js - who did what (the activity log), a tab of its own

   It used to sit under the backup card, which made one tab answer two
   questions: "give me a file" and "what happened yesterday". The user asked
   for the log on its own, so it is here:

     settings.html  ->  Activity.mount(host)     (Settings -> Activity)
     backup.html    ->  redirects to settings.html#sec-activity

   Same rules as the rest of the app: nothing to install, and a database
   without activity_log (sql/05-hrm.sql) still paints the tab - it says the log
   is not installed instead of failing.
   ========================================================================== */
const Activity = {
  state: {
    logs: [],
    search: "",
    kind: "",
    sort: "",
    page: 1,
    missing: false,      // activity_log is not in this database yet
    loaded: false
  },

  /* ------------------------------------------------------------- loading */
  async load() {
    try {
      const r = await db.from("activity_log")
        .select("id,at,email,action,entity,entity_id,detail")
        .order("at", { ascending: false })
        .limit(500);
      if (r && r.error) throw r.error;
      this.state.logs = must(r) || [];
      this.state.missing = false;
    } catch (e) {
      // 05-hrm.sql not run: the tab says so instead of a red toast on open
      this.state.logs = [];
      this.state.missing = true;
    }
    this.state.loaded = true;
    return this.state.logs;
  },

  /* --------------------------------------------------------------- view */
  html() {
    const st = this.state;
    const kinds = ["create", "update", "delete", "login", "backup"];
    return (
      '<section class="card set-card" data-section="sec-activity">' +
      '<div class="card-head" id="sec-activity"><h2>' + esc(tr("act.title")) + "</h2>" +
      '<div class="spacer"></div><span class="badge ' + (st.missing ? "warn" : "ok") + '">' +
      esc(tr(st.missing ? "bak.noLog" : "bak.ready")) + "</span></div>" +
      '<div class="card-body">' +
      '<p class="note mb-1">' + esc(tr("act.hint")) + "</p>" +
      '<div class="toolbar act-toolbar">' +
      '<div class="search">' + (SVG.search || "") +
      '<input id="actSearch" type="search" placeholder="' + esc(tr("bak.user")) + " / " + esc(tr("bak.detail")) + '"></div>' +
      '<select id="actKind"><option value="">' + esc(tr("common.all")) + "</option>" +
      kinds.map((k) => '<option value="' + k + '">' + esc(tr("act.kind." + k)) + "</option>").join("") +
      "</select>" +
      '<button class="btn btn-sm" id="actReload" type="button">' + (SVG.refresh || "") + esc(tr("act.reload")) + "</button>" +
      '<button class="btn btn-sm btn-danger" id="actClearBtn" type="button" data-perm="backup:delete">' +
      esc(tr("bak.clear")) + "</button>" +
      "</div>" +
      '<p class="note" id="actCount"></p>' +
      '<div class="table-wrap"><table class="table act-table has-labels"><thead><tr>' +
      '<th class="sortable" data-sort="at">' + esc(tr("bak.when")) + "</th>" +
      '<th class="sortable" data-sort="email">' + esc(tr("bak.user")) + "</th>" +
      '<th class="sortable" data-sort="action">' + esc(tr("bak.action")) + "</th>" +
      "<th>" + esc(tr("bak.entity")) + "</th>" +
      "<th>" + esc(tr("bak.detail")) + "</th>" +
      '</tr></thead><tbody id="actRows"></tbody></table></div>' +
      pagerHTML() +
      "</div></section>"
    );
  },

  /** Paint the tab into a host element (the Settings panel). */
  async mount(host) {
    if (!host) return;
    /* one read per visit: the log is what changed since last time, so a cached
       list would be exactly the wrong thing to show */
    await this.load();
    host.innerHTML = this.html();
    Perm.apply(host);
    this.wire(host);
    this.paintSort(host);
    this.paint();
  },

  /* ------------------------------------------------------------- painting */
  paintSort(host) {
    (host || document).querySelectorAll(".act-table th[data-sort]").forEach((th) => {
      const on = th.getAttribute("data-sort") === this.state.sort;
      th.classList.toggle("sorted", on);
      th.setAttribute("aria-sort", on ? "ascending" : "none");
    });
  },

  visible() {
    const st = this.state;
    const list = st.logs.slice().sort((a, b) => {
      if (!st.sort) return 0;             // the database order (newest first)
      const x = String(a[st.sort] || "").toLowerCase();
      const y = String(b[st.sort] || "").toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return list.filter((l) => {
      if (st.kind && l.action !== st.kind) return false;
      if (!st.search) return true;
      return ((l.email || "") + " " + (l.detail || "") + " " + (l.entity || "") + " " + (l.action || ""))
        .toLowerCase().includes(st.search);
    });
  },

  paint() {
    const tb = $("actRows");
    if (!tb) return;
    const st = this.state;
    const rows = this.visible();
    const paged = pageSlice(rows, st.page, PAGE_SIZE);
    st.page = paged.page;
    const count = $("actCount");
    if (count) count.textContent = tr("act.count", { shown: rows.length, total: st.logs.length });

    if (!rows.length) {
      tb.innerHTML = '<tr><td class="empty" colspan="5">' +
        esc(tr(st.missing ? "bak.noLogHint" : st.logs.length ? "bak.noMatchFilter" : "bak.empty")) + "</td></tr>";
    } else {
      const kind = { create: "ok", update: "info", delete: "bad", login: "", backup: "warn" };
      /* every cell carries its own label: on a phone the table becomes a card */
      const cell = (label, value, cls) =>
        '<td class="' + (cls || "") + '" data-label="' + esc(label) + '">' + value + "</td>";
      const heads = [tr("bak.when"), tr("bak.user"), tr("bak.action"), tr("bak.entity"), tr("bak.detail")];
      tb.innerHTML = paged.rows.map((l) => "<tr>" +
        cell(heads[0], '<span class="text-muted nowrap">' + esc(fmtDate(String(l.at), true)) + "</span>") +
        cell(heads[1], esc(l.email || "—"), "bak-who") +
        cell(heads[2], '<span class="badge ' + (kind[l.action] || "") + '">' + esc(l.action) + "</span>") +
        cell(heads[3], l.entity
          ? "<code>" + esc(l.entity) + (l.entity_id ? " #" + esc(l.entity_id) : "") + "</code>"
          : "—") +
        cell(heads[4], esc(l.detail || "—"), "wrap") +
        "</tr>").join("");
    }
    const host = tb.closest("section");
    paintPager(host ? host.querySelector("[data-pager]") : null, paged.page, paged.pages);
  },

  /* -------------------------------------------------------------- wiring */
  wire(host) {
    const st = this.state;
    const root = host || document;
    const on = (id, ev, fn) => {
      const el = $(id);
      if (el) el[ev] = fn;
    };

    on("actSearch", "oninput", debounce((e) => {
      st.search = e.target.value.trim().toLowerCase();
      st.page = 1;
      this.paint();
    }, 150));
    on("actKind", "onchange", (e) => {
      st.kind = e.target.value;
      st.page = 1;
      this.paint();
    });
    on("actReload", "onclick", async () => {
      await this.mount(host);            // one fresh read, same panel
    });
    on("actClearBtn", "onclick", () => this.clear());

    root.querySelectorAll(".act-table th[data-sort]").forEach((th) => {
      th.onclick = () => {
        const key = th.getAttribute("data-sort");
        st.sort = st.sort === key ? "" : key;
        st.page = 1;
        this.paintSort(root);
        this.paint();
      };
    });
    /* one page of ten rows; a page change starts at the top of the list */
    wirePager(root.querySelector("[data-pager]"), (dir) => {
      st.page += dir;
      this.paint();
    });
  },

  async clear() {
    if (!(await confirmDialog(tr("bak.clearConfirm")))) return;
    try {
      must(await db.from("activity_log").delete().gte("id", 0).select("id"));
      toast(tr("bak.cleared"), "ok");
      await this.load();
      this.state.page = 1;
      this.paint();
    } catch (err) {
      reportError(err);
    }
  }
};
