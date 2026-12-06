/* ==========================================================================
   backup.js - the backup + activity-log part of Settings (and of backup.html)

   It was a whole page of its own (backup.html). The user asked for it inside
   Settings, next to the other sections, and for the sections to be tabs - so
   the logic moved here and both pages use the same code:

     settings.html  ->  Backup.mount(host)        (one tab of the page)
     backup.html    ->  redirects to settings.html#sec-backup

   Two rules kept the page honest and are kept here:
     - nothing is written before the file has been read and checked;
     - a row whose id already exists is updated, never silently duplicated.
   If the SQL has not been run, every piece still renders: the tab says so,
   and the activity log card just stays empty.
   ========================================================================== */
const Backup = {
  MAX_MB: 25,
  PAGE_SIZE: 10,
  /* tables a CSV export can pull */
  TABLES: [
    "products", "categories", "customers", "suppliers", "sales", "sale_items",
    "purchases", "purchase_items", "customer_payments", "supplier_payments",
    "stock_movements", "accounts", "account_transactions", "expenses",
    "expense_categories", "loans", "loan_payments",
    "employees", "attendance", "leave_requests", "salaries", "salary_advances",
    "profiles", "role_permissions"
  ],

  /* tables the file carries even when the SQL function does not know them */
  EXTRA: ["profiles", "role_permissions"],

  state: {
    logs: [],
    search: "",
    kind: "",
    sort: "",
    page: 1,
    upload: null,        // { name, size, at, version, tables: [{ table, rows, known }], total }
    file: null,          // the chosen File, read again on import
    busy: false,
    missing: false       // activity_log is not in this database yet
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
      // 05-hrm.sql not run: the card says so instead of a red toast on open
      this.state.logs = [];
      this.state.missing = true;
    }
    return this.state.logs;
  },

  /* --------------------------------------------------------------- view */
  /* One card: download + upload, then the activity log under it. The panel
     lives inside the Settings stack, so it is a card without a page head. */
  html() {
    const st = this.state;
    return (
      '<section class="card set-card" data-section="sec-backup">' +
      '<div class="card-head" id="sec-backup"><h2>' + esc(tr("bak.title")) + "</h2>" +
      '<div class="spacer"></div><span class="badge ' + (st.missing ? "warn" : "ok") + '">' +
      esc(tr(st.missing ? "bak.noLog" : "bak.ready")) + "</span></div>" +
      '<div class="card-body">' +
      '<p class="note mb-1">' + esc(tr("bak.hint")) + "</p>" +

      /* ---------- download ---------- */
      '<div class="set-sub"><h3>' + esc(tr("bak.download")) + "</h3>" +
      '<div class="form-grid">' +
      '<div class="field"><label for="bakCsvTable">' + esc(tr("bak.table")) + "</label>" +
      '<select id="bakCsvTable">' +
      this.TABLES.map((t) => '<option value="' + t + '">' + t + "</option>").join("") +
      "</select></div>" +
      '<div class="field"><label>&nbsp;</label><div class="btn-row">' +
      '<button class="btn" id="bakCsvBtn" type="button" data-perm="backup:create">' + (SVG.download || "") + esc(tr("bak.export")) + "</button>" +
      '<button class="btn" id="bakCountBtn" type="button">' + esc(tr("bak.rows")) + "</button>" +
      "</div></div></div>" +
      '<div id="bakCountOut" class="note"></div>' +
      '<div class="btn-row mt-2">' +
      '<button class="btn btn-primary" id="bakJsonBtn" type="button" data-perm="backup:create">' + (SVG.download || "") + esc(tr("bak.json")) + "</button>" +
      "</div>" +
      '<p class="note mt-1">' + esc(tr("bak.withUsers")) + "</p></div>" +

      /* ---------- upload ---------- */
      '<div class="set-sub"><h3>' + esc(tr("bak.upload")) + "</h3>" +
      '<p class="note">' + esc(tr("bak.uploadHint")) + "</p>" +
      '<label class="file-drop" id="bakDrop" for="bakFile">' +
      '<span class="file-drop-ico">' + (SVG.box || "") + "</span>" +
      '<span class="file-drop-main"><b>' + esc(tr("bak.chooseFile")) + "</b>" +
      '<span class="note">' + esc(tr("bak.fileHint")) + "</span></span>" +
      '<input id="bakFile" class="sr-only" type="file" accept=".json,application/json" tabindex="-1"></label>' +
      '<div id="bakFileInfo" class="file-info hidden"></div>' +
      '<div id="bakPreview" class="up-preview"></div>' +
      '<div class="btn-row mt-2 hidden" id="bakActions">' +
      '<button class="btn" id="bakClear" type="button">' + esc(tr("common.cancel")) + "</button>" +
      '<button class="btn btn-primary" id="bakImportBtn" type="button" data-perm="backup:create">' + (SVG.download || "") + esc(tr("bak.import")) + "</button>" +
      "</div>" +
      '<p class="hint mt-2">' + esc(tr("bak.restoreWarn")) + "</p></div>" +

      /* ---------- the activity log ---------- */
      '<div class="set-sub"><h3>' + esc(tr("bak.activity")) + ' <span class="count" id="bakLogCount"></span></h3>' +
      '<div class="toolbar bak-toolbar">' +
      '<div class="search">' + (SVG.search || "") +
      '<input id="bakSearch" type="search" placeholder="' + esc(tr("bak.user")) + " / " + esc(tr("bak.detail")) + '"></div>' +
      '<select id="bakKind"><option value="">' + esc(tr("common.all")) + "</option>" +
      ["create", "update", "delete", "login", "backup"].map((k) =>
        '<option value="' + k + '">' + esc(k) + "</option>").join("") +
      "</select>" +
      '<button class="btn btn-sm btn-danger" id="bakClearBtn" type="button" data-perm="backup:delete">' + esc(tr("bak.clear")) + "</button>" +
      "</div>" +
      '<div class="table-wrap"><table class="table bak-table has-labels"><thead><tr>' +
      '<th class="sortable" data-sort="at">' + esc(tr("bak.when")) + "</th>" +
      '<th class="sortable" data-sort="email">' + esc(tr("bak.user")) + "</th>" +
      '<th class="sortable" data-sort="action">' + esc(tr("bak.action")) + "</th>" +
      "<th>" + esc(tr("bak.entity")) + "</th>" +
      "<th>" + esc(tr("bak.detail")) + "</th>" +
      '</tr></thead><tbody id="bakRows"></tbody></table></div>' +
      pagerHTML() +
      "</div>" +

      "</div></section>"
    );
  },

  /** Paint the tab into a host element (the Settings panel). */
  async mount(host) {
    if (!host) return;
    if (!this.state.logs.length && !this.state.missing) await this.load();
    host.innerHTML = this.html();
    Perm.apply(host);
    this.wire(host);
    this.paintSort(host);
    this.paint();
  },

  /* ------------------------------------------------------------- painting */
  countText(n, total) {
    return String(n) + " / " + String(total);
  },

  paintSort(host) {
    (host || document).querySelectorAll(".bak-table th[data-sort]").forEach((th) => {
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
    const tb = $("bakRows");
    if (!tb) return;
    const st = this.state;
    const rows = this.visible();
    const paged = pageSlice(rows, st.page, this.PAGE_SIZE);
    st.page = paged.page;
    const count = $("bakLogCount");
    if (count) count.textContent = this.countText(rows.length, st.logs.length);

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

    on("bakJsonBtn", "onclick", () => this.downloadJson());
    on("bakCsvBtn", "onclick", () => this.downloadCsv());
    on("bakCountBtn", "onclick", () => this.countRows());
    on("bakSearch", "oninput", debounce((e) => {
      st.search = e.target.value.trim().toLowerCase();
      st.page = 1;
      this.paint();
    }, 150));
    on("bakKind", "onchange", (e) => {
      st.kind = e.target.value;
      st.page = 1;
      this.paint();
    });
    on("bakClearBtn", "onclick", () => this.clearLog());
    on("bakClear", "onclick", () => {
      st.upload = null;
      st.file = null;
      this.paintUpload();
    });
    on("bakImportBtn", "onclick", () => this.importBackup());

    root.querySelectorAll(".bak-table th[data-sort]").forEach((th) => {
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

    const input = $("bakFile");
    const drop = $("bakDrop");
    if (input) {
      input.onchange = async () => {
        const file = input.files && input.files[0];
        input.value = "";                 // picking the same file twice works
        if (file) await this.readFile(file);
      };
    }
    if (drop) {
      ["dragenter", "dragover"].forEach((ev) =>
        drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.add("over");
        }));
      ["dragleave", "drop"].forEach((ev) =>
        drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.remove("over");
        }));
      drop.addEventListener("drop", async (e) => {
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) await this.readFile(file);
      });
    }
    /* dropping anywhere else must not replace the page */
    root.addEventListener("dragover", (e) => e.preventDefault());
    root.addEventListener("drop", (e) => e.preventDefault());
  },

  async readFile(file) {
    if (file.size > this.MAX_MB * 1024 * 1024) {
      toast(tr("bak.fileTooBig", { mb: this.MAX_MB }), "bad");
      return;
    }
    toast(tr("bak.reading"), "info");
    try {
      this.state.file = file;
      this.state.upload = await this.readBackupFile(file);
      this.paintUpload();
    } catch (err) {
      this.state.upload = null;
      this.state.file = null;
      this.paintUpload();
      toast(errorMessage(err), "bad");
    }
  },

  /* ------------------------------------------------------------- exports */
  saveBlob(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  },

  async downloadJson() {
    const btn = $("bakJsonBtn");
    if (btn) btn.disabled = true;
    try {
      toast(tr("bak.working"), "info");
      /* the users (profiles) and the roles table travel with the rest of the
         database: a restore without them gives every login the default role.
         backup_json() (sql/05-hrm.sql) may not know profiles on an older
         database, so the two tables are read here and merged in - no SQL to
         re-run, the file is complete either way. */
      const data = must(await db.rpc("backup_json")) || {};
      const tables = (data && typeof data.tables === "object" && data.tables) ? data.tables : {};
      for (const t of this.EXTRA) {
        if (Array.isArray(tables[t]) && tables[t].length) continue;
        try {
          const rows = must(await db.from(t).select("*").limit(20000));
          if (rows && rows.length) tables[t] = rows;
        } catch (e) {
          /* that table is not in this database yet */
        }
      }
      data.tables = tables;
      const text = JSON.stringify(data, null, 1);
      this.saveBlob(new Blob([text], { type: "application/json" }), "backup-" + todayISO() + ".json");
      toast(tr("bak.exported"), "ok");
      this.log("JSON backup downloaded");
      await this.load();
      this.paint();
    } catch (err) {
      reportError(err);
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async downloadCsv() {
    const table = $("bakCsvTable").value;
    const btn = $("bakCsvBtn");
    if (btn) btn.disabled = true;
    try {
      const rows = must(await db.from(table).select("*").limit(20000)) || [];
      if (!rows.length) {
        toast(tr("common.noData"), "warn");
        return;
      }
      const cols = Object.keys(rows[0]);
      const csvCell = (v) => {
        if (v === null || v === undefined) return "";
        if (typeof v === "object") return JSON.stringify(v);
        return String(v);
      };
      const csv = [cols.join(",")].concat(
        rows.map((r) => cols.map((c) => '"' + csvCell(r[c]).replace(/"/g, '""') + '"').join(","))
      ).join("\n");
      this.saveBlob(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }), table + "-" + todayISO() + ".csv");
      toast(tr("bak.exported"), "ok");
    } catch (err) {
      reportError(err);
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async countRows() {
    const table = $("bakCsvTable").value;
    const out = $("bakCountOut");
    if (!out) return;
    try {
      const { count, error } = await db.from(table).select("*", { count: "exact", head: true });
      if (error) throw error;
      out.textContent = table + ": " + tr("bak.rows") + " " + (count === null || count === undefined ? "?" : count);
    } catch (err) {
      out.textContent = errorMessage(err);
    }
  },

  async log(detail) {
    try {
      await db.rpc("log_activity", { p_action: "backup", p_entity: "database", p_detail: detail });
    } catch (e) {
      /* logging is optional */
    }
  },

  async clearLog() {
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
  },

  /* -------------------------------------------------------------- import
     A backup this app wrote has the shape
       { app, version, exported_at, tables: { products: [...], … } }
     Anything else is refused before a single request is sent. Nothing is
     deleted: rows are added, and a row whose id exists is updated. */
  readBackupFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(tr("bak.badJson")));
      reader.onload = () => {
        let data;
        try {
          data = JSON.parse(String(reader.result || ""));
        } catch (e) {
          reject(new Error(tr("bak.badJson")));
          return;
        }
        const tables = data && data.tables;
        if (!tables || typeof tables !== "object" || Array.isArray(tables)) {
          reject(new Error(tr("bak.badFile")));
          return;
        }
        const rows = Object.keys(tables).map((t) => {
          const list = Array.isArray(tables[t]) ? tables[t] : [];
          return {
            table: t,
            rows: list.length,
            known: /^[a-z_][a-z0-9_]*$/.test(t) && data.app === "inventory-management-system"
          };
        });
        const total = rows.reduce((n, r) => n + r.rows, 0);
        resolve({
          name: file.name,
          size: file.size,
          at: data.exported_at || null,
          version: data.version || null,
          tables: rows,
          total
        });
      };
      reader.readAsText(file);
    });
  },

  paintUpload() {
    const info = $("bakFileInfo");
    const preview = $("bakPreview");
    const actions = $("bakActions");
    if (!info || !preview || !actions) return;
    const u = this.state.upload;
    if (!u) {
      info.classList.add("hidden");
      info.innerHTML = "";
      preview.innerHTML = "";
      actions.classList.add("hidden");
      const drop = $("bakDrop");
      if (drop) drop.classList.remove("has-file");
      return;
    }
    info.classList.remove("hidden");
    info.innerHTML =
      '<span class="file-name" title="' + esc(u.name) + '">' + esc(u.name) + "</span>" +
      '<span class="note">' + esc(Math.max(1, Math.round(u.size / 1024)) + " KB") +
      (u.at ? " · " + esc(fmtDate(String(u.at), true)) : "") + "</span>";
    const drop = $("bakDrop");
    if (drop) drop.classList.add("has-file");

    if (!u.total) {
      preview.innerHTML = '<p class="note">' + esc(tr("bak.emptyBackup")) + "</p>";
      actions.classList.add("hidden");
      return;
    }
    preview.innerHTML =
      '<div class="up-head">' + esc(tr("bak.preview")) + " · " +
      esc(tr("bak.tablesCount", { n: u.tables.filter((t) => t.rows).length })) + " · " +
      esc(u.total + " " + tr("bak.rows").toLowerCase()) + "</div>" +
      '<div class="up-tables">' + u.tables.filter((t) => t.rows).map((t) =>
        '<span class="up-chip' + (t.known ? "" : " bad") + '"><code>' + esc(t.table) + "</code>" +
        "<b>" + esc(String(t.rows)) + "</b></span>").join("") + "</div>";
    actions.classList.remove("hidden");
    Perm.apply(actions);
  },

  async importBackup() {
    const st = this.state;
    if (st.busy) return;                       // one action, one request
    const u = st.upload;
    if (!u || !u.total) return;
    if (!(await confirmDialog(tr("bak.importConfirm", { n: u.total, file: u.name }), { danger: false, okText: tr("bak.import") })))
      return;
    const btn = $("bakImportBtn");
    st.busy = true;
    if (btn) btn.disabled = true;
    try {
      /* the preview only kept the counts, so read the file again */
      const file = st.file;
      if (!file) {
        toast(tr("bak.badFile"), "bad");
        return;
      }
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error(tr("bak.badJson")));
        reader.onload = () => {
          try {
            resolve(JSON.parse(String(reader.result || "")));
          } catch (e) {
            reject(new Error(tr("bak.badJson")));
          }
        };
        reader.readAsText(file);
      });
      const tables = (data && data.tables) || {};
      let ok = 0;
      let failed = 0;
      toast(tr("bak.importing"), "info");
      /* one table at a time, in chunks: a whole database in one request would
         be several MB and time out */
      for (const table of Object.keys(tables)) {
        const list = Array.isArray(tables[table]) ? tables[table] : [];
        if (!list.length) continue;
        if (!/^[a-z_][a-z0-9_]*$/.test(table)) {
          failed += list.length;
          continue;
        }
        /* rows with an id are merged (a duplicate id is updated); a table
           without one (app_settings) is only inserted */
        const byId = list.every((r) => r && r.id !== undefined && r.id !== null);
        const opts = byId ? { onConflict: "id" } : { ignoreDuplicates: true };
        for (let i = 0; i < list.length; i += 200) {
          const chunk = list.slice(i, i + 200);
          try {
            const res = await db.from(table).upsert(chunk, opts);
            if (res && res.error) throw res.error;
            ok += chunk.length;
          } catch (e) {
            failed += chunk.length;
          }
        }
      }
      if (failed) toast(tr("bak.importPartial", { ok, failed }), "warn");
      else toast(tr("bak.imported", { n: ok }), "ok");
      await this.log("Backup imported: " + u.name + " (" + ok + " rows)");
      st.upload = null;
      st.file = null;
      this.paintUpload();
      await this.load();
      st.page = 1;
      this.paint();
    } catch (err) {
      reportError(err);
    } finally {
      st.busy = false;
      if (btn) btn.disabled = false;
    }
  }
};
