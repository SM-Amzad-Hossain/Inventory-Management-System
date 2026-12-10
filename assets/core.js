/* ==========================================================================
   core.js - Supabase client, helpers, settings, UI utilities
   Loaded by every page after config.js and i18n.js.
   ========================================================================== */
const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});
/* a page can reach the client it is given as `db` (Shell.live() listens on it) */
if (typeof window !== "undefined") window.db = db;

const $ = (id) => document.getElementById(id);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

/** HTML-escape user data before putting it in innerHTML. */
function esc(text) {
  const div = document.createElement("div");
  div.textContent = text ?? "";
  return div.innerHTML;
}

/** Number from anything, never NaN. */
function num(v, fallback = 0) {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : fallback;
}

/** num() for a value read off a form: a blank box is NaN, not 0. */
function numOrNaN(v) {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

/** Round to 2 decimals without float noise. */
function r2(n) {
  return Math.round((num(n) + Number.EPSILON) * 100) / 100;
}

const Cur = {
  symbol: "৳",
  format(n) {
    return Number(num(n)).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  },
  /** ৳ 1,250.00 */
  money(n) {
    return Cur.symbol + " " + Cur.format(n);
  },
  /** Compact: 12.5K / 1.2M */
  short(n) {
    const v = num(n);
    const abs = Math.abs(v);
    if (abs >= 1e7) return Cur.symbol + " " + (v / 1e7).toFixed(2) + "Cr";
    if (abs >= 1e5) return Cur.symbol + " " + (v / 1e5).toFixed(2) + "L";
    if (abs >= 1000) return Cur.symbol + " " + (v / 1000).toFixed(1) + "K";
    return Cur.money(v);
  }
};

function todayISO() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

function firstOfMonthISO() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
}

/** Pretty date: 29 Nov 2026 */
function fmtDate(value, withTime) {
  if (!value) return "-";
  const d = new Date(value);
  if (isNaN(d)) return String(value);
  const opts = { day: "2-digit", month: "short", year: "numeric" };
  if (withTime) {
    opts.hour = "2-digit";
    opts.minute = "2-digit";
  }
  return d.toLocaleDateString("en-GB", opts);
}

function debounce(fn, wait = 250) {
  let t;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), wait);
  };
}

/* ---------------------------------------------------------------- toasts */
const ICON = {
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  bad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>'
};

function toast(message, kind = "info", timeout = 3200) {
  let host = $("toasts");
  if (!host) {
    host = document.createElement("div");
    host.id = "toasts";
    host.className = "toasts";
    document.body.appendChild(host);
  }
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.setAttribute("role", "status");
  el.innerHTML = (ICON[kind] || ICON.info) + "<div>" + esc(message) + "</div>";
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = "opacity .2s, transform .2s";
    el.style.opacity = "0";
    el.style.transform = "translateY(-4px)";
    setTimeout(() => el.remove(), 220);
  }, timeout);
}

/* ---------------------------------------------------------------- modals */
function openModal({ title, body, footer, size = "", onMount }) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML =
    '<div class="modal ' + size + '" role="dialog" aria-modal="true">' +
    '<div class="modal-head"><h3>' + esc(title || "") + "</h3>" +
    '<button class="icon-btn" data-x aria-label="' + esc(tr("common.close")) + '">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
    "</button></div>" +
    '<div class="modal-body"></div>' +
    (footer ? '<div class="modal-foot"></div>' : "") +
    "</div>";
  const bodyEl = backdrop.querySelector(".modal-body");
  if (typeof body === "string") bodyEl.innerHTML = body;
  else if (body instanceof Node) bodyEl.appendChild(body);
  if (footer) {
    const footEl = backdrop.querySelector(".modal-foot");
    if (typeof footer === "string") footEl.innerHTML = footer;
    else footEl.appendChild(footer);
  }
  const close = () => {
    backdrop.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector("[data-x]").onclick = close;
  document.body.appendChild(backdrop);
  applyLang();
  if (onMount) onMount(backdrop, close);
  return { el: backdrop, close };
}

function confirmDialog(message, { danger = true, okText } = {}) {
  return new Promise((resolve) => {
    const foot = document.createElement("div");
    foot.className = "btn-row";
    foot.innerHTML =
      '<button class="btn" data-no>' + esc(tr("common.cancel")) + "</button>" +
      '<button class="btn ' + (danger ? "btn-danger" : "btn-primary") + '" data-yes>' +
      esc(okText || tr("common.yes")) + "</button>";
    const m = openModal({
      title: tr("common.confirm"),
      body: '<p class="mb-0">' + esc(message) + "</p>",
      footer: foot
    });
    foot.querySelector("[data-no]").onclick = () => {
      m.close();
      resolve(false);
    };
    foot.querySelector("[data-yes]").onclick = () => {
      m.close();
      resolve(true);
    };
  });
}

/* ------------------------------------------------------------------- sql
   Which file puts which table / view / function into the database. A missing
   object names the file to run, so the message never sends you to the wrong
   one (post_account_tx lives in 04, not 03).                                */
const SQL_FILES = {
  "01-schema.sql": [
    "categories", "products", "customers", "suppliers", "purchases", "purchase_items",
    "sales", "sale_items", "customer_payments", "supplier_payments", "stock_movements",
    "app_settings", "doc_counters", "profiles",
    "v_customer_balance", "v_supplier_balance", "v_supplier_stock"
  ],
  "02-stock-trigger.sql": ["recalc_all_stock", "fix_legacy_movements", "stock_columns",
    "add_stock_movement", "relax_stock_check", "stock_check_report", "negative_stock",
    "repost_sale_stock", "sale_stock_report"],
  "03-functions.sql": ["save_sale", "save_purchase", "delete_sale", "delete_purchase", "next_doc_no",
    "json_number", "stock_move"],
  "04-accounts.sql": [
    "accounts", "account_transactions", "account_transfers",
    "expense_categories", "expenses", "loans", "loan_payments",
    "v_account_balance", "v_loan_balance",
    "post_account_tx"
  ],
  "05-hrm.sql": [
    "departments", "designations", "employees", "attendance", "leave_requests",
    "salaries", "payroll_runs", "salary_advances", "performance_notes",
    "employee_documents", "role_permissions", "activity_log",
    "v_employee_status", "v_attendance_today", "v_payroll_month",
    "set_attendance", "set_attendance_bulk", "run_payroll", "pay_salary",
    "pay_advance", "decide_leave", "my_role", "can", "log_activity", "backup_json"
  ],
  "06-shop.sql": [
    "shop_settings", "shop_orders", "shop_order_items", "shop_messages", "shop_wishlist",
    "v_shop_products", "v_shop_categories", "v_shop_stats",
    "place_order", "track_order", "send_message", "toggle_wishlist", "confirm_order"
  ],
  "07-users.sql": [
    "create_user", "set_user_role", "set_user_password", "auth_login",
    "is_admin", "can_manage_users", "ensure_my_profile", "user_hash_password",
    "repair_auth_user", "repair_user_logins", "pgcrypto_schemas",
    "delete_user", "orphan_logins", "free_orphan_login", "backup_json"
  ],
  "08-rpc.sql": ["set_order_status", "order_counts", "order_next_status", "can_set_order_status"],
  "09-brand.sql": ["logo_url"],
  "11-theme.sql": ["theme"],
  "10-shop-views.sql": ["shop_stats"]
};

/** "sql/04-accounts.sql" for a known name, "" when it is not in the map. */
function sqlFileFor(name) {
  const key = String(name || "").trim().toLowerCase();
  for (const [file, names] of Object.entries(SQL_FILES)) {
    if (names.some((n) => n.toLowerCase() === key)) return "sql/" + file;
  }
  return "";
}

/** The first object name mentioned by a Postgres "not found" error, or "". */
function objectFromError(raw) {
  const text = String(raw || "");
  let m = text.match(/Could not find the (?:function|table|'[^']+' column)[^.\n]*?public\.(\w+)/i);
  if (!m) m = text.match(/function\s+(?:public\.)?([\w"]+)/i);
  if (!m) m = text.match(/relation\s+"?(?:public\.)?([\w"]+)"?\s+does not exist/i);
  if (!m) m = text.match(/Could not find the table 'public\.([\w]+)'/i);
  return m ? m[1].replace(/"/g, "") : "";
}

/* ---------------------------------------------------------------- errors */
function errorMessage(err) {
  if (!err) return tr("err.generic");
  const raw = err.message || err.error_description || String(err);
  const code = err.code || "";
  // a missing COLUMN is the most common upgrade problem, keep it separate
  if (/column\s+[\w."]+\s+does not exist/i.test(raw) || /Could not find the '[^']+' column/i.test(raw)) {
    return tr("err.missingColumn") + "\n(" + raw + ")";
  }
  if (code === "42P01" || /relation\s+"?[\w.]+"?\s+does not exist/i.test(raw) || /Could not find the table/i.test(raw)) {
    const file = sqlFileFor(objectFromError(raw));
    return file ? tr("err.missingTableFile", { file }) + "\n(" + raw + ")" : tr("err.missingTable") + "\n(" + raw + ")";
  }
  if (code === "23514" || /violates check constraint/i.test(raw)) {
    // a stock CHECK written as `quantity > 0` refuses the sale that empties the
    // shelf (0 left is a normal state). Run sql/02-stock-trigger.sql (or
    // Settings -> Database -> Fix): relax_stock_check() there relaxes that one
    // bound to `>= 0` and keeps the rest of the CHECK. 01-schema.sql does not
    // touch an existing CHECK - only 02 does.
    const con = (raw.match(/check constraint \"([^\"]+)\"/i) || [])[1] || "";
    if (!/relation \"stock_movements\"/i.test(raw) && !/^stock_movements_/i.test(con) &&
        (/relation \"products\"/i.test(raw) || /quantity|stock/i.test(raw))) {
      return tr("err.stockCheck", { name: con ? "(" + con + ")" : "" }) + "\n(" + raw + ")";
    }
    return tr("err.check", { name: con ? "(" + con + ")" : "" }) + "\n(" + raw + ")";
  }
  if (code === "42501" || /row-level security|permission denied/i.test(raw)) {
    return tr("err.rls") + "\n(" + raw + ")";
  }
  if (code === "23505" || /duplicate key/i.test(raw)) {
    // name the thing that is duplicated: "duplicate key … sales_invoice_no_key"
    const m = raw.match(/Key \(([^)]+)\)=\(([^)]*)\) already exists/) ||
              raw.match(/duplicate key value violates unique constraint "([^"]+)"/i);
    const what = m ? (m[2] ? m[1] + " = " + m[2] : m[1]) : "";
    return tr("err.duplicate") + (what ? "\n(" + what + ")" : "\n(" + raw + ")");
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) return tr("err.network");
  if (/Failed to fetch|NetworkError/i.test(raw)) return tr("err.network");
  if (/function .* does not exist|Could not find the function/i.test(raw)) {
    const file = sqlFileFor(objectFromError(raw));
    return file ? tr("err.missingFunctionFile", { file }) + "\n(" + raw + ")" : tr("err.missingFunction") + "\n(" + raw + ")";
  }
  if (/schema cache/i.test(raw)) {
    return tr("err.missingColumn") + "\n(" + raw + ")";
  }
  return raw;
}

function reportError(err, prefix) {
  console.error(err);
  toast((prefix ? prefix + ": " : "") + errorMessage(err), "bad", 6000);
  // a stock CHECK is the one error the app can repair itself: one button, no
  // SQL editor, no restart. See stockFix() below.
  if (isStockCheckError(err)) offerStockFix();
}

/* ------------------------------------------------------- the stock rule ---
   An older database can carry `CHECK (quantity > 0)` on products, which
   refuses the sale that takes the last unit down to 0. The repair is a
   function (relax_stock_check(), sql/02-stock-trigger.sql), so the page can
   call it instead of sending the user to the SQL editor. */
function constraintName(err) {
  const raw = (err && (err.message || err.error_description)) || String(err || "");
  return (raw.match(/check constraint \"([^\"]+)\"/i) || [])[1] || "";
}

function isStockCheckError(err) {
  const raw = (err && (err.message || err.error_description)) || String(err || "");
  const code = (err && err.code) || "";
  if (code !== "23514" && !/violates check constraint/i.test(raw)) return false;
  const con = constraintName(err);
  if (/relation \"stock_movements\"/i.test(raw) || /^stock_movements_/i.test(con)) return false;
  // a CHECK that mentions quantity on products is the stock rule; so is any CHECK on products
  return /relation \"products\"/i.test(raw) || /^products_/i.test(con) ||
         /quantity|stock/i.test(raw) || /quantity|stock/i.test(con);
}

/** One click: relax the rule, then run the caller's retry, if it gave one. */
async function fixStockCheck(retry) {
  const changed = await db.rpc("relax_stock_check");
  if (changed.error) throw changed.error;
  const list = (Array.isArray(changed.data) ? changed.data : []).filter(Boolean);
  toast(tr(list.length ? "set.stockCheckFixed" : "set.stockCheckOk", { n: list.length }), "ok", 6000);
  if (typeof retry === "function") return retry();
  return list;
}

/**
 * The last action a page failed on, so the Fix button can write it again after
 * the rule is relaxed. A page sets this right before its own database call:
 *   window.stockRetry = () => db.rpc("save_sale", {...}).then(afterSave, reportError);
 * It must never run by itself - only from the Fix button. It lives on `window`
 * on purpose: the page scripts and this file are separate <script> elements,
 * and an explicit property cannot end up as two different bindings.
 */
function stockRetryFn() {
  return typeof window !== "undefined" && typeof window.stockRetry === "function"
    ? window.stockRetry
    : null;
}

function offerStockFix(retry) {
  // one card at a time, however many toasts failed in a row
  if (document.querySelector("[data-stock-fix]")) return;
  const card = document.createElement("div");
  card.className = "stock-fix";
  card.setAttribute("data-stock-fix", "1");
  card.setAttribute("role", "alertdialog");
  card.innerHTML =
    '<div class="stock-fix-head">' + (ICON.warn || "") +
    "<strong>" + esc(tr("set.stockCheckTitle")) + "</strong></div>" +
    '<p class="stock-fix-text">' + esc(tr("set.stockCheckHint")) + "</p>" +
    '<div class="stock-fix-actions">' +
    '<button class="btn" type="button" data-stock-fix-do>' + esc(tr("set.stockCheckFix")) + "</button>" +
    '<button class="btn btn-sm ghost" type="button" data-stock-fix-no>' + esc(tr("common.close")) + "</button>" +
    "</div>";
  document.body.appendChild(card);

  const close = () => card.remove();
  card.querySelector("[data-stock-fix-no]").onclick = close;
  card.querySelector("[data-stock-fix-do]").onclick = async () => {
    const btn = card.querySelector("[data-stock-fix-do]");
    btn.disabled = true;
    btn.textContent = tr("common.saving");
    try {
      // read at click time: the page stores window.stockRetry right before the
      // call that failed, which can be after this card was drawn
      const again = typeof retry === "function" ? retry : stockRetryFn();
      await fixStockCheck(again);
      close();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = tr("set.stockCheckFix");
      // the function is not installed yet: say which file to run, once
      toast(errorMessage(e), "bad", 8000);
    }
  };
  return card;
}

/** Wrap an async action so failures never go unhandled. */
async function guarded(fn, prefix) {
  try {
    return await fn();
  } catch (err) {
    reportError(err, prefix);
    return undefined;
  }
}

/** Throw a readable error when a Supabase call returns { error }. */
function must({ data, error }) {
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------ per-tab cache
   Every page is a fresh document, so nothing survives a click on a menu link
   unless it is stored here. The role, the permissions, the company settings
   and the profile header do not change between two pages of one session, and
   they used to be fetched again on every single page load. sessionStorage
   keeps them for the tab, and one short expiry (5 min) makes a stale copy
   impossible. Anything that may change (products, sales, ...) is NOT cached.*/
const CACHE_TTL = 5 * 60 * 1000;   // 5 minutes
const cached = (key) => {
  try {
    const raw = sessionStorage.getItem("ims.cache." + key);
    if (!raw) return null;
    const box = JSON.parse(raw);
    if (!box || typeof box.t !== "number" || Date.now() - box.t > CACHE_TTL) return null;
    return box.v;
  } catch (e) {
    return null;
  }
};
const remember = (key, value) => {
  try {
    sessionStorage.setItem("ims.cache." + key, JSON.stringify({ t: Date.now(), v: value }));
  } catch (e) {
    /* private mode / quota: the next page just fetches it again */
  }
};
/** Forget everything cached here (a role change, a settings save, a logout). */
function clearCache() {
  try {
    Object.keys(sessionStorage)
      .filter((k) => k.indexOf("ims.cache.") === 0)
      .forEach((k) => sessionStorage.removeItem(k));
  } catch (e) {
    /* nothing to clear */
  }
}

/* -------------------------------------------------------------- settings */
const Settings = {
  cache: null,
  defaults: {
    company_name: "My Company",
    trade_name: "",
    mobile: "",
    address: "",
    website: "",
    slogan: "",
    footer: "Thank you for your business!",
    currency: "৳",
    locale: "bn",
    invoice_prefix: "INV",
    vat_percent: 0,
    show_qr: true,
    invoice_title: "",
    doc_heading: "",
    logo_url: "",
    /* the colours and the type: see assets/theme.js. Empty = the stylesheet. */
    theme: null
  },
  async load(force = false) {
    if (this.cache && !force) return this.cache;
    if (!force) {
      const kept = cached("settings");
      if (kept) {
        this.cache = Object.assign({}, this.defaults, kept);
        if (this.cache.currency) Cur.symbol = this.cache.currency;
        this.paintTheme();
        return this.cache;
      }
    }
    const { data, error } = await db.from("app_settings").select("*").eq("id", 1).maybeSingle();
    if (error && !/does not exist|schema cache/i.test(error.message)) throw error;
    this.cache = Object.assign({}, this.defaults, data || {});
    if (this.cache.currency) Cur.symbol = this.cache.currency;
    remember("settings", data || {});
    this.paintTheme();
    return this.cache;
  },

  /** What is known right now, without waiting for anything (may be null). */
  peek() {
    if (this.cache) return this.cache;
    const kept = cached("settings");
    if (kept) {
      this.cache = Object.assign({}, this.defaults, kept);
      if (this.cache.currency) Cur.symbol = this.cache.currency;
    }
    return this.cache;
  },
  get(key) {
    return (this.cache && this.cache[key]) ?? this.defaults[key];
  },

  /**
   * Put the saved colours on the page (assets/theme.js). Kept here so a page
   * that resolves the settings - a boot, a cached read, a save - paints the
   * theme without knowing it exists.
   */
  paintTheme() {
    if (typeof Theme === "undefined" || !this.cache) return;
    Theme.apply(this.cache.theme);
    Theme.keep(this.cache.theme);
  },
  async save(patch) {
    const saveRow = async (row) => {
      const res = await db.from("app_settings").upsert(row).select("*").single();
      if (!res.error) return res.data;
      // a database that has not run sql/01-schema.sql yet: drop the columns it
      // does not know about, keep everything else saveable
      const text = String(res.error.message || "");
      const missingCol = (text.match(/column "(?:[\w.]+\.)?([\w]+)" of relation/i) ||
        text.match(/Could not find the '([\w]+)' column/i) || [])[1];
      if (!missingCol || !Object.prototype.hasOwnProperty.call(row, missingCol)) throw res.error;
      const slim = Object.assign({}, row);
      delete slim[missingCol];
      return saveRow(slim);
    };
    const row = Object.assign({ id: 1 }, patch, { updated_at: new Date().toISOString() });
    const data = await saveRow(row);
    this.cache = Object.assign({}, this.defaults, data || {});
    if (this.cache.currency) Cur.symbol = this.cache.currency;
    remember("settings", data || {});
    return this.cache;
  }
};

/* ---------------------------------------------------------- auth helpers */
async function getSession() {
  const { data } = await db.auth.getSession();
  return data.session || null;
}

/** Redirect to login when there is no session, otherwise return it. */
async function requireLogin() {
  const session = await getSession();
  if (!session) {
    const next = encodeURIComponent(location.pathname.split("/").pop() + location.search);
    location.replace("index.html?next=" + next);
    return null;
  }
  return session;
}

async function logout() {
  clearCache();   // the next person must not inherit this role
  await db.auth.signOut();
  location.replace("index.html");
}

/* ----------------------------------------------------------- permissions
   Rows in role_permissions hold { "<module>": { "view": true, ... } }.
   admin may do everything, viewer may only look. The database enforces the
   same rule through public.can(module, action); this copy is here so the UI
   can hide what the user cannot use.                                      */
const PERM_MODULES = [
  "dashboard", "products", "sales", "purchases", "parties", "accounts",
  "reports", "hrm", "payroll", "users", "backup", "settings"
];
const PERM_ACTIONS = ["view", "create", "edit", "delete"];

const Perm = {
  role: null,
  perms: {},
  loaded: false,

  async load(force = false) {
    if (this.loaded && !force) return this;
    // the role and its permissions are the same on every page of one session:
    // read them once, then keep them (sessionStorage, 5 minutes).
    const kept = force ? null : cached("perm");
    if (kept && kept.role) {
      this.role = kept.role;
      this.perms = kept.perms || {};
      this.loaded = true;
      return this;
    }
    this.role = await this.fetchRole();
    if (this.role === "admin") {
      this.perms = {};
      this.loaded = true;
      remember("perm", { role: this.role, perms: {} });
      return this;
    }
    try {
      const { data } = await db.from("role_permissions").select("perms").eq("role", this.role).maybeSingle();
      this.perms = (data && data.perms) || {};
    } catch (e) {
      this.perms = {};
    }
    this.loaded = true;
    remember("perm", { role: this.role, perms: this.perms });
    return this;
  },

  /** The role from the database; admin when the Phase-3 tables are absent. */
  async fetchRole() {
    try {
      const { data, error } = await db.rpc("my_role");
      if (!error && data) return data;
    } catch (e) {
      /* 05-hrm.sql not run yet */
    }
    try {
      const session = await getSession();
      const id = session && session.user && session.user.id;
      if (id) {
        const { data } = await db.from("profiles").select("role").eq("id", id).maybeSingle();
        if (data && data.role) return data.role;
      }
    } catch (e) {
      /* profiles optional */
    }
    return "admin";
  },

  /** can("products", "edit") */
  can(module, action = "view") {
    if (!this.loaded) return true; // never block while loading
    if (this.role === "admin") return true;
    if (this.role === "viewer") return action === "view";
    const m = this.perms && this.perms[module];
    return !!(m && m[action]);
  },

  /** Hide every [data-perm="module:action"] the user may not use. */
  apply(root) {
    const scope = root || document;
    scope.querySelectorAll("[data-perm]").forEach((el) => {
      const [mod, act] = String(el.getAttribute("data-perm")).split(":");
      if (!this.can(mod, act || "view")) el.remove();
    });
  },

  label(role) {
    return tr("role." + (role || "viewer"));
  }
};

/** Boot-time guard: send the user away when they may not open this page. */
async function requirePermission(module, action = "view") {
  await Perm.load();
  if (Perm.can(module, action)) return true;
  const view = (Shell && Shell.view) ? Shell.view() : $("view");
  if (view) {
    view.innerHTML =
      '<div class="card"><div class="card-body">' +
      '<div class="badge bad">' + esc(tr("err.noPermission")) + "</div>" +
      '<p class="note mt-1">' + esc(tr("usr.yourRole")) + ": <strong>" + esc(Perm.label(Perm.role)) + "</strong></p>" +
      '<a class="btn mt-1" href="dashboard.html">' + esc(tr("nav.dashboard")) + "</a></div></div>";
  }
  return false;
}

/* ------------------------------------------------------- shop order status
   Shared by the storefront (assets/shop.js) and by shop-orders.html, so the
   admin page does not have to load the storefront script just for a label. */
const ShopStatus = {
  key(status) {
    const map = {
      new: "shop.statusNew",
      confirmed: "shop.statusConfirmed",
      packed: "shop.statusPacked",
      delivered: "shop.statusDelivered",
      cancelled: "shop.statusCancelled"
    };
    return map[status] || "shop.statusNew";
  },
  cls(status) {
    if (status === "delivered") return "ok";
    if (status === "cancelled") return "bad";
    if (status === "new") return "warn";
    return "info";
  },
  /** The status that comes next, or null at the end of the line. */
  next(status) {
    return { new: "confirmed", confirmed: "packed", packed: "delivered" }[status] || null;
  },
  /** The previous status when moving an order back a step. */
  prev(status) {
    return { confirmed: "new", packed: "confirmed", delivered: "packed" }[status] || null;
  },
  /** Whether an order already has a linked invoice. */
  locked(order) {
    return !!(order && order.sale_id);
  },
  /** Can this order go to that status? Matches can_set_order_status() in sql/08-rpc.sql. */
  can(order, status) {
    if (!order || !status || status === order.status) return false;
    return ["new", "confirmed", "packed", "delivered", "cancelled"].includes(status);
  },
  pay(method) {
    const map = { cod: "shop.cod", bkash: "shop.bkash", nagad: "shop.nagad", bank: "shop.bank" };
    return map[method] || "shop.cod";
  }
};

/* --------------------------------------------------------- formatting bits */
function optionList(items, selected, { emptyLabel } = {}) {
  let html = emptyLabel ? '<option value="">' + esc(emptyLabel) + "</option>" : "";
  items.forEach((it) => {
    html +=
      '<option value="' + esc(it.value) + '"' +
      (String(it.value) === String(selected) ? " selected" : "") + ">" +
      esc(it.label) + "</option>";
  });
  return html;
}

/* ---------------------------------------------------------------- paging
   A long list (the activity log, the stock movements) shows one page at a
   time, not one endless scroll. Both pages use these three helpers so the
   pager looks and behaves the same in both places. */
function pagerHTML() {
  return (
    '<div class="pager hidden" data-pager>' +
    '<button class="btn btn-sm" type="button" data-prev>' + esc(tr("common.prev")) + "</button>" +
    '<span class="pager-text" data-page-text></span>' +
    '<button class="btn btn-sm" type="button" data-next>' + esc(tr("common.next")) + "</button>" +
    "</div>"
  );
}

/** The rows of the current page, and how many pages there are in all. */
/* every list shows ten rows a page: one number, used by every table */
const PAGE_SIZE = 10;

function pageSlice(list, page, size) {
  const pages = Math.max(1, Math.ceil((list || []).length / size));
  const n = Math.min(Math.max(1, page | 0), pages);
  return { rows: (list || []).slice((n - 1) * size, n * size), page: n, pages };
}

/** Draw "Page 2 of 5" and disable the ends. */
function paintPager(host, page, pages) {
  if (!host) return;
  host.classList.toggle("hidden", pages < 2);
  const text = host.querySelector("[data-page-text]");
  if (text) text.textContent = tr("common.page", { n: page, total: pages });
  const back = host.querySelector("[data-prev]");
  const next = host.querySelector("[data-next]");
  if (back) back.disabled = page <= 1;
  if (next) next.disabled = page >= pages;
}

/** go(-1) / go(+1) from the two buttons. */
function wirePager(host, go) {
  if (!host) return;
  const back = host.querySelector("[data-prev]");
  const next = host.querySelector("[data-next]");
  if (back) back.onclick = () => go(-1);
  if (next) next.onclick = () => go(1);
}

/* ---------------------------------------------------------- print a report
   A stock report, a sales report, anything with a table: printed on the same
   "sheet" as a sale invoice (company header, the report table, totals, the
   signature line, the footer note). One document is built and window.print()
   runs on it, so the printout never contains the sidebar or the toolbar.
   The sheet reuses the invoice styles: .invoice-sheet / .inv-head / .inv-foot.

   const html = reportSheet({
     title: "Stock report",                 // already translated
     subtitle: "1 Nov 2026 - 30 Nov 2026",  // optional second line
     meta: [["Date", "29 Nov 2026"]],       // rows in the top-right block
     sections: [{ title: "Product wise", columns: ["SKU", ...], rows: [[...]], foot: [...] }],
     summary: [["Total stock cost", "৳1,200"]],
     note: "optional line under the table"
   });
   printHTML(html, "Stock report");          // opens the print dialog
*/
function reportSheet(config) {
  const o = config || {};
  const st = (Settings && (Settings.cache || Settings.defaults)) || {};
  const sections = o.sections || [];
  const num = Array.isArray(o.meta) ? o.meta : [];
  const widths = o.widths || [];
  const head = o.title || "";
  const sub = o.subtitle || "";

  return (
    '<div class="invoice-sheet report-sheet">' +
    '<div class="inv-head"><div>' +
    (docHeading() ? '<div class="doc-heading">' + esc(docHeading()) + "</div>" : "") +
    '<div class="co-name">' + esc(st.trade_name || st.company_name || tr("app.name")) + "</div>" +
    (st.slogan ? '<div class="muted">' + esc(st.slogan) + "</div>" : "") +
    (st.address ? '<div class="muted">' + esc(st.address) + "</div>" : "") +
    (st.mobile ? '<div class="muted">' + esc(st.mobile) + "</div>" : "") +
    (st.website ? '<div class="muted">' + esc(st.website) + "</div>" : "") +
    '</div><div class="inv-meta">' +
    "<div><strong>" + esc(head) + "</strong></div>" +
    (sub ? "<div>" + esc(sub) + "</div>" : "") +
    num.map(([k, v]) => '<div>' + esc(k) + ': <strong>' + esc(v) + '</strong></div>').join("") +
    "</div></div>" +

    sections.map((sec) => {
      const cols = sec.columns || [];
      const rows = sec.rows || [];
      const blank = (sec.empty || "—");
      return (
        (sec.title ? '<div class="report-sec-title">' + esc(sec.title) + "</div>" : "") +
        "<table><thead><tr>" +
        cols.map((c, i) => '<th' + (sec.right && sec.right[i] ? ' class="num"' : "") +
          (widths[i] ? ' style="width:' + widths[i] + '"' : "") + ">" + esc(c) + "</th>").join("") +
        "</tr></thead><tbody>" +
        (rows.length
          ? rows.map((r) =>
              "<tr>" + r.map(( cell, i ) => '<td' + (sec.right && sec.right[i] ? ' class="num"' : "") + ">" +
                esc(cell === null || cell === undefined ? "—" : cell) + "</td>").join("") + "</tr>"
            ).join("")
          : '<tr><td class="empty" colspan="' + Math.max(cols.length, 1) + '">' + esc(blank) + "</td></tr>") +
        "</tbody>" +
        (sec.foot && sec.foot.length
          ? "<tfoot><tr>" + sec.foot.map((c, i) => '<th' + (sec.right && sec.right[i] ? ' class="num"' : "") + ">" +
              esc(c) + "</th>").join("") + "</tr></tfoot>"
          : "") +
        "</table>"
      );
    }).join("") +

    (Array.isArray(o.summary) && o.summary.length
      ? '<div class="inv-foot"><div class="muted">' + esc(o.note || "") + "</div>" +
        '<div style="min-width:250px">' +
        o.summary.map(([k, v]) => '<div class="row" style="display:flex;justify-content:space-between"><span>' +
          esc(k) + "</span><span>" + esc(v) + "</span></div>").join("") +
        "</div></div>"
      : (o.note ? '<p class="muted" style="margin-top:14px">' + esc(o.note) + "</p>" : "")) +

    '<div class="inv-foot" style="margin-top:26px">' +
    '<div class="muted" style="max-width:380px">' + esc(st.footer || "") + "</div>" +
    '<div class="sign">' + esc(o.signLabel || tr("common.actions")) + "</div>" +
    "</div></div>"
  );
}

/** Print the sheet above on its own: sidebar, toolbar and buttons stay out. */
function printHTML(html, title) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:1200px;border:0;";
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    const win = frame.contentWindow;
    try {
      if (win && typeof win.print === "function") {
        win.focus();
        win.print();
      } else {
        window.print();          // no iframe printing: fall back to the page
      }
    } finally {
      setTimeout(() => frame.remove(), 1500);
    }
  };
  // print once the stylesheet and the fonts are in place, never twice
  const ready = () => {
    const doc = frame.contentDocument;
    const fonts = doc && doc.fonts && doc.fonts.ready;
    if (fonts && fonts.then) fonts.then(() => setTimeout(go, 60), () => setTimeout(go, 60));
    else setTimeout(go, 200);
  };

  frame.onload = ready;
  document.body.appendChild(frame);

  const doc = frame.contentDocument;
  const css = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
    .map((l) => '<link rel="stylesheet" href="' + l.href + '">')
    .join("");
  doc.open();
  doc.write(
    '<!DOCTYPE html><html lang="' + esc(document.documentElement.lang || "en") + '"><head><meta charset="utf-8">' +
    "<title>" + esc(title || document.title) + "</title>" + css +
    '<style>@page{margin:12mm}body{background:#fff;margin:0;padding:0}' +
    ".invoice-sheet{border:0;padding:0;max-width:none;margin:0}</style></head><body>" + html + "</body></html>"
  );
  doc.close();
  if (doc.readyState === "complete") ready();
}

/** What an invoice is called: the Settings text, else the app language. */
function docTitle() {
  const custom = String((Settings.get && Settings.get("invoice_title")) || "").trim();
  return custom || tr("sell.view");
}

/** A line printed above the company name on an invoice or a report. */
function docHeading() {
  return String((Settings.get && Settings.get("doc_heading")) || "").trim();
}

function statusBadge(total, paid) {
  const due = r2(num(total) - num(paid));
  if (due <= 0.009) return '<span class="badge ok">' + esc(tr("cust.paid")) + "</span>";
  if (num(paid) <= 0) return '<span class="badge bad">' + esc(tr("common.due")) + "</span>";
  return '<span class="badge warn">' + esc(tr("common.due")) + "</span>";
}

function initials(name) {
  return String(name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

/** Simple QR <canvas> renderer on top of vendor/qrcode.js. */
function drawQR(canvas, text, size = 108) {
  if (!canvas || typeof qrcode !== "function") return;
  const qr = qrcode(0, "M");
  qr.addData(String(text));
  qr.make();
  const count = qr.getModuleCount();
  const cell = Math.floor(size / count);
  const px = cell * count;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = px * dpr;
  canvas.height = px * dpr;
  canvas.style.width = px + "px";
  canvas.style.height = px + "px";
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = "#0f172a";
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
    }
  }
}

/* Small inline SVG icon set used by the shell and pages. */
/* ------------------------------------------------------------------ drawer
   The ☰ button on a phone/tablet. Two bugs used to hide it:
     1. a document click listener closed the drawer for any tap outside the
        sidebar - the ☰ button itself is outside it, so the menu opened and
        closed in the same tap;
     2. the backdrop was a ::after on the body, so it covered the whole screen
        (the sidebar included) and no tap could get through to the links.
   The backdrop is now a real element that is inserted only while the drawer is
   open, so the order is: tap a link -> it is the first thing hit.
   The admin shell (body.nav-open) and the shop (#shopHeader.nav-open) both use
   this, so one behaviour everywhere. */
const Drawer = {
  /** The element that gets .nav-open: the body, or the shop header. */
  host() {
    const header = document.getElementById("shopHeader");
    return header && header.querySelector(".shop-nav") ? header : document.body;
  },
  isOpen() {
    return this.host().classList.contains("nav-open");
  },
  isDrawerOnly() {
    // both media queries that fold the navigation: 860px (admin) / 860px (shop)
    return typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(max-width: 860px)").matches
      : false;
  },
  open() {
    const host = this.host();
    host.classList.add("nav-open");
    document.body.classList.add("nav-blocked");
    if (!document.getElementById("navScrim")) {
      const scrim = document.createElement("div");
      scrim.id = "navScrim";
      scrim.className = "nav-scrim";
      scrim.setAttribute("aria-hidden", "true");
      scrim.addEventListener("click", () => this.close());
      document.body.appendChild(scrim);
    }
    const btn = this.button();
    if (btn) btn.setAttribute("aria-expanded", "true");
  },
  close() {
    this.host().classList.remove("nav-open");
    document.body.classList.remove("nav-blocked");
    const scrim = document.getElementById("navScrim");
    if (scrim) scrim.remove();
    const btn = this.button();
    if (btn) btn.setAttribute("aria-expanded", "false");
  },
  toggle() {
    if (this.isOpen()) this.close();
    else this.open();
  },
  button() {
    return document.getElementById("menuBtn") || document.getElementById("shopBurger");
  },
  /** Wire the ☰ button (called after every render; safe to repeat). */
  wire() {
    const btn = this.button();
    if (!btn) return;
    this.wired = this.wired || {};
    btn.setAttribute("aria-expanded", this.isOpen() ? "true" : "false");
    btn.setAttribute("aria-controls", "sidebar");
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggle();
    };
    // a tap on a link inside the drawer closes it (the page navigates anyway).
    // Marked, because wire() runs again whenever the shell or the shop header
    // is redrawn - the handler must not pile up.
    const host = this.host();
    host.querySelectorAll(".nav a, .shop-nav-link").forEach((a) => {
      if (a.dataset.drawerLink === "1") return;
      a.dataset.drawerLink = "1";
      a.addEventListener("click", () => this.close());
    });
    // one global listener each, however many times wire() runs
    if (this.wired.global) return;
    this.wired.global = true;
    // Esc closes the drawer
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.isOpen()) this.close();
    });
    // widening the window back to desktop: never leave a stale drawer/scrim
    if (typeof window !== "undefined" && window.addEventListener) {
      window.addEventListener("resize", () => {
        if (!this.isDrawerOnly() && (this.isOpen() || document.getElementById("navScrim"))) this.close();
      });
      window.addEventListener("orientationchange", () => this.close());
    }
  }
};

const SVG = {
  dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="3" width="7.5" height="8" rx="2"/><rect x="13.5" y="3" width="7.5" height="5" rx="2"/><rect x="13.5" y="11" width="7.5" height="10" rx="2"/><rect x="3" y="14" width="7.5" height="7" rx="2"/></svg>',
  box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.5 8.2 12 3.5 3.5 8.2v7.6L12 20.5l8.5-4.7V8.2Z"/><path d="m3.7 8.3 8.3 4.6 8.3-4.6M12 12.9v7.5"/><path d="m7.8 6 8.4 4.6v3.2"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.6 13.2 13.2 20.6a1.8 1.8 0 0 1-2.6 0L3.5 13.5V4.5a1 1 0 0 1 1-1h9l7.1 7.1a1.8 1.8 0 0 1 0 2.6Z"/><circle cx="7.6" cy="7.6" r="1.5"/></svg>',
  stock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="3.5" width="18" height="17" rx="2.5"/><path d="M3 8.5h18M8.5 8.5v12M15.5 8.5v12M3 15h18"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3.5 3.5v15a2 2 0 0 0 2 2h15"/><path d="m7 15 3.5-4 3 2.5L19 7"/><path d="M19 7h-3.5M19 7v3.5"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="9" cy="8" r="3.4"/><path d="M2.6 20.2a6.6 6.6 0 0 1 12.8 0"/><path d="M16.6 4.9a3.4 3.4 0 0 1 0 6.4M17.8 14.4a6.6 6.6 0 0 1 3.6 5.6"/></svg>',
  truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2.5 6.5h11a1 1 0 0 1 1 1v9h-12a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z"/><path d="M14.5 9.5h3.2l3.8 3.9v3.1h-7"/><circle cx="6.5" cy="18.5" r="1.9"/><circle cx="17.5" cy="18.5" r="1.9"/></svg>',
  cart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="9.5" cy="20" r="1.6"/><circle cx="18" cy="20" r="1.6"/><path d="M2.5 3.5h2.6l2.4 11a1.8 1.8 0 0 0 1.8 1.4h8.3a1.8 1.8 0 0 0 1.7-1.3L21 7.2H6.2"/></svg>',
  receipt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5.5 2.5h13v19l-3.2-1.9-3.3 1.9-3.3-1.9-3.2 1.9v-19Z"/><path d="M9 7.5h6M9 11.5h6M9 15.5h3.5"/></svg>',
  pos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="12.5" rx="2.2"/><path d="M7.5 20.5h9M12 16.5v4"/><path d="M7 8.5h4M7 12h2"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="3.1"/><path d="M19.1 14.3a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1h.2a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5 1Z"/></svg>',
  logins: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="10.5" width="18" height="10.5" rx="2.2"/><path d="M7.5 10.5V7a4.5 4.5 0 0 1 9 0v3.5"/><path d="M12 14.5v2.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M16.8 3.3a2.6 2.6 0 0 1 3.6 3.6L8 19.4 3 21l1.6-5L16.8 3.3Z"/><path d="m14.6 5.5 3.6 3.6"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3.5 6.2h17M9 6.2V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2.2"/><path d="M6 6.2 7 20a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-13.8"/><path d="M10 10.5v6.5M14 10.5v6.5"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2 12s3.7-6.5 10-6.5S22 12 22 12s-3.7 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="10.8" cy="10.8" r="7"/><path d="m16 16 4.5 4.5"/></svg>',
  print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6.5 9V3.5h11V9"/><path d="M6.5 18H4.5a1 1 0 0 1-1-1v-6.5a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1V17a1 1 0 0 1-1 1h-2"/><rect x="6.5" y="14" width="11" height="7" rx="1.2"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 4.5h3.5a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H15"/><path d="M10 16.5 5.5 12 10 7.5M5.5 12H16"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/><path d="m8.5 15.5 2.2 2.2 4.3-4.6"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M8 2.8v4M16 2.8v4M3 10h18"/><path d="M7.5 14h2M11 14h2M14.5 14h2M7.5 17.5h2M11 17.5h2"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 2.8 4.5 5.8v6.1c0 4.5 3.2 8 7.5 9.3 4.3-1.3 7.5-4.8 7.5-9.3V5.8L12 2.8Z"/><path d="m8.8 11.8 2.3 2.3 4.3-4.5"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v11.5m0 0 4.2-4.2M12 14.5 7.8 10.3"/><path d="M4.5 16.5v2.2A2.3 2.3 0 0 0 6.8 21h10.4a2.3 2.3 0 0 0 2.3-2.3v-2.2"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H18a1 1 0 0 1 1 1v2.5"/><rect x="3" y="7.5" width="18" height="12" rx="2.3"/><circle cx="16.5" cy="13.5" r="1.2" fill="currentColor" stroke="none"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.4 5.6a5 5 0 0 0-7.1 0L12 6.9l-1.3-1.3a5 5 0 1 0-7 7.1L12 21l8.3-8.3a5 5 0 0 0 .1-7.1Z"/></svg>',
  store: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3.2 9.2h17.6l-1.4-5.1A1.6 1.6 0 0 0 17.9 3H6.1a1.6 1.6 0 0 0-1.5 1.1L3.2 9.2Z"/><path d="M4.5 9.2V20a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V9.2"/><path d="M9.5 21v-6.2h5V21"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6.4 3.2h3.1l1.5 3.9-2 1.4a12.4 12.4 0 0 0 5.5 5.5l1.4-2 3.9 1.5v3.1a2 2 0 0 1-2.2 2A17.6 17.6 0 0 1 4.4 5.4a2 2 0 0 1 2-2.2Z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 21.5s7-6.3 7-12a7 7 0 1 0-14 0c0 5.7 7 12 7 12Z"/><circle cx="12" cy="9.8" r="2.6"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2.3"/><path d="m3.8 6.6 8.2 5.8 8.2-5.8"/></svg>',
  arrowLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M19 12H5m0 0 6 6m-6-6 6-6"/></svg>',
  arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14m0 0-6-6m6 6-6 6"/></svg>',
  minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 21V9.5m0 0 4.2 4.2M12 9.5 7.8 13.7"/><path d="M4.5 7.5V5.3A2.3 2.3 0 0 1 6.8 3h10.4a2.3 2.3 0 0 1 2.3 2.3v2.2"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.5 11.5a8.5 8.5 0 1 0-2.6 6.6"/><path d="M20.5 4.5v7h-7"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.4l3.4 2"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3.5 5.5h17l-6.5 7.7V20l-4-2.2v-4.6L3.5 5.5Z"/></svg>',
  /* ---- menu icons that no other row already uses -----------------------------
     The sidebar gives every row its own mark: two rows with the same picture
     read as the same thing, so a section that would repeat another section's
     icon gets its own (layers, usersMany, scale, boxes) instead. Same family as
     the rest: 24px grid, stroke 1.7, currentColor, no fill. */
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m12 3 8.5 4.4L12 11.8 3.5 7.4 12 3Z"/><path d="m3.5 12 8.5 4.4 8.5-4.4"/><path d="m3.5 16.6 8.5 4.4 8.5-4.4"/></svg>',
  handshake: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2.8 12.4 6 9.2l4 1.6 2-2 4 1.6 2.4-2.4"/><path d="m21.2 11.6-3.7 5.1a1.7 1.7 0 0 1-2.4.3l-3-2.3"/><path d="M2.8 12.4 6.6 17a1.7 1.7 0 0 0 2.4.3l1.6-1.2"/><path d="M9.9 9.4 8.2 7.6a1.6 1.6 0 0 0-2.2 0L3 10.6"/></svg>',
  scale: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v16M7.5 20h9"/><path d="M12 6.5 5 8.4l-2 5.1a4.1 4.1 0 0 0 8.2 0L9 8.4"/><path d="M12 6.5l7 1.9 2 5.1a4.1 4.1 0 0 1-8.2 0l2.2-5.1"/></svg>',
  boxes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8.4 3 12 5.1 15.6 3 19.4 5.2v4.2L15.6 11.6 12 9.5l-3.6 2.1-3.8-2.2V5.2L8.4 3Z"/><path d="m4.6 5.2 3.8 2.2 3.6-2.1 3.6 2.1 3.8-2.2M8.4 7.4v4.2"/><path d="M8.4 13 12 15.1 15.6 13 19.4 15.2v4.2L15.6 21.6 12 19.5l-3.6 2.1-3.8-2.2v-4.2L8.4 13Z"/><path d="m4.6 15.2 3.8 2.2 3.6-2.1 3.6 2.1 3.8-2.2M8.4 17.4v4.2"/></svg>',
  /* a crowd: three heads, for a row that holds many people */
  usersMany: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="8.4" r="3.1"/><path d="M6.1 20.4a6.1 6.1 0 0 1 11.8 0"/><circle cx="5" cy="9.6" r="2.2"/><path d="M1.6 19.2a4.2 4.2 0 0 1 4.4-4.4"/><circle cx="19" cy="9.6" r="2.2"/><path d="M22.4 19.2a4.2 4.2 0 0 0-4.4-4.4"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m12 3.4 2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6L3.3 9.8l6-.9L12 3.4Z"/></svg>',
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="m8.2 12.3 2.6 2.6 5-5.2"/></svg>',
  bad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.2M12 16.8v.2"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.2"/></svg>'
};


/* the toast icons double as state icons in cards and buttons */
Object.keys(ICON).forEach((k) => {
  if (!SVG[k]) SVG[k] = ICON[k];
});
