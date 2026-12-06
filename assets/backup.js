/* ==========================================================================
   backup.js - the file part of Settings: download, upload, restore

   The activity log used to live under these cards and made one tab answer two
   questions ("give me a file" and "what happened yesterday"). It is its own
   tab now - assets/activity.js - and this file only knows about files:

     settings.html  ->  Backup.mount(host)        (Settings -> Backup)
     backup.html    ->  redirects to settings.html#sec-backup

   Two rules kept the page honest and are kept here:
     - nothing is written before the file has been read and checked;
     - a row whose id already exists is updated, never silently duplicated.
   If the SQL has not been run, every piece still renders: the tab says so.
   ========================================================================== */
const Backup = {
  MAX_MB: 25,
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
    upload: null,        // { name, size, at, version, tables: [{ table, rows, known }], total }
    file: null,          // the chosen File, read again on import
    busy: false
  },

  /* --------------------------------------------------------------- view */
  /* One card: download + upload, then the activity log under it. The panel
     lives inside the Settings stack, so it is a card without a page head. */
  html() {
    return (
      '<section class="card set-card" data-section="sec-backup">' +
      '<div class="card-head" id="sec-backup"><h2>' + esc(tr("bak.title")) + "</h2>" +
      '<div class="spacer"></div><span class="badge ok">' + esc(tr("bak.ready")) + "</span></div>" +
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
      "</div></section>"
    );
  },

  /** Paint the tab into a host element (the Settings panel). */
  async mount(host) {
    if (!host) return;
    host.innerHTML = this.html();
    Perm.apply(host);
    this.wire(host);
    this.paintUpload();
    this.paintCount();
  },

  /* ------------------------------------------------------------- painting */
  /** How many rows a table has, in the note under the CSV button. */
  countText(n) {
    return String(n);
  },

  paintCount() {
    const out = $("bakCountOut");
    if (out && !out.textContent) out.textContent = "";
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
    on("bakClear", "onclick", () => {
      st.upload = null;
      st.file = null;
      this.paintUpload();
    });
    on("bakImportBtn", "onclick", () => this.importBackup());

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
    } catch (err) {
      reportError(err);
    } finally {
      st.busy = false;
      if (btn) btn.disabled = false;
    }
  }
};
