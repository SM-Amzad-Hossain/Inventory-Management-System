/* ==========================================================================
   theme.js - the colours and the type of the whole app, in one place

   Settings -> Theme writes a small object (app_settings.theme, one jsonb
   column). This file turns that object into CSS custom properties on <html>,
   so the sidebar, the buttons, the cards and the print sheets all follow it -
   there is no second stylesheet and no build step.

     Theme.apply(tokens)      write tokens onto <html>
     Theme.preview(tokens)    paint a draft without saving it
     Theme.clearPreview()     back to what is saved
     Theme.css(tokens, scope) the same rules as a string (the storefront)

   A token that is left empty means "keep the app.css default", so an old
   database, a half-filled form or a missing column all end up looking like the
   app always did.
   ========================================================================== */
const Theme = {
  /* every token the form can change: [key, css variable, label key] */
  FIELDS: [
    ["brand", "--brand", "t.brand"],
    ["brand600", "--brand-600", "t.brandDark"],
    ["brand50", "--brand-50", "t.brandSoft"],
    ["side", "--side", "t.sidebarBg"],
    ["side2", "--side-2", "t.sidebarHover"],
    ["sideText", "--side-text", "t.sidebarText"],
    ["bg", "--bg", "t.pageBg"],
    ["surface", "--surface", "t.cardBg"],
    ["text", "--text", "t.textColor"],
    ["muted", "--muted", "t.mutedColor"],
    ["radius", "--radius", "t.radius"],
    ["btnRadius", "--radius-sm", "t.btnRadius"]
  ],

  /* the font stacks the form offers. A shop owner can type any family name,
     but these four cover what a browser already has. */
  FONTS: {
    inter: '"Inter", "Hind Siliguri", system-ui, -apple-system, "Segoe UI", sans-serif',
    bengali: '"Hind Siliguri", "Inter", system-ui, sans-serif',
    system: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
    serif: 'Georgia, "Noto Serif Bengali", "Times New Roman", serif'
  },

  /* named starting points, so nobody has to pick eleven colours by hand */
  PRESETS: {
    indigo: { brand: "#4338ca", brand600: "#4f46e5", brand50: "#eef2ff", side: "#0f172a", side2: "#1e293b", sideText: "#cbd5e1", bg: "#f4f6fb", surface: "#ffffff", text: "#0f172a", muted: "#64748b" },
    emerald: { brand: "#047857", brand600: "#059669", brand50: "#ecfdf5", side: "#052e26", side2: "#0b3b31", sideText: "#c7e7dd", bg: "#f3f8f6", surface: "#ffffff", text: "#0b1f1a", muted: "#5c7a72" },
    rose: { brand: "#be123c", brand600: "#e11d48", brand50: "#fff1f3", side: "#2b0b14", side2: "#3b1220", sideText: "#f0c9d4", bg: "#faf5f6", surface: "#ffffff", text: "#1f0a11", muted: "#7c5763" },
    amber: { brand: "#b45309", brand600: "#d97706", brand50: "#fffbeb", side: "#291a06", side2: "#3a260c", sideText: "#efdcbe", bg: "#fdf9f0", surface: "#ffffff", text: "#1f1505", muted: "#7a6a4f" },
    slate: { brand: "#334155", brand600: "#475569", brand50: "#f1f5f9", side: "#0b1220", side2: "#172033", sideText: "#cbd5e1", bg: "#f5f7fa", surface: "#ffffff", text: "#0f172a", muted: "#64748b" }
  },

  /* what the form starts with: empty = the app.css default */
  defaults() {
    return {
      preset: "indigo",
      brand: "", brand600: "", brand50: "",
      side: "", side2: "", sideText: "",
      bg: "", surface: "", text: "", muted: "",
      radius: "",
      btnRadius: "",
      font: "inter",
      fontFamily: "",
      fontScale: 100
    };
  },

  /** A stored object, cleaned and merged onto the defaults. */
  clean(raw) {
    const out = this.defaults();
    const src = raw && typeof raw === "object" ? raw : {};
    Object.keys(out).forEach((k) => {
      if (src[k] === undefined || src[k] === null) return;
      if (k === "fontScale") {
        const n = Math.round(Number(src[k]));
        if (Number.isFinite(n)) out[k] = Math.min(130, Math.max(85, n));
        return;
      }
      if (k === "radius" || k === "btnRadius") {
        const v = String(src[k]).trim();
        /* a bare number is pixels: 14 -> 14px */
        out[k] = /^\d+$/.test(v) ? v + "px" : v;
        return;
      }
      /* a token ends up in a stylesheet (Theme.css) and in a style attribute:
         it may hold a colour, a px value or a family name, never a rule */
      out[k] = String(src[k]).replace(/[;{}<>]/g, "").trim();
    });
    out.font = this.FONTS[out.font] ? out.font : "inter";
    /* a family name, never something that could close the CSS rule */
    out.fontFamily = String(out.fontFamily || "").replace(/[;{}<>"]/g, "").trim();
    return out;
  },

  /** The saved theme (from the settings cache), already cleaned. */
  current() {
    const s = (typeof Settings !== "undefined" && Settings.peek && Settings.peek()) || null;
    return this.clean(s && s.theme);
  },

  /** The font stack for a theme object. */
  fontStack(t) {
    const base = this.FONTS[t.font] || this.FONTS.inter;
    return t.fontFamily ? '"' + t.fontFamily + '", ' + base : base;
  },

  /**
   * Write the tokens onto <html>. Only the ones with a value are written, so a
   * blank field keeps the stylesheet's own colour.
   */
  apply(tokens) {
    const t = this.clean(tokens);
    const root = document.documentElement;
    this.FIELDS.forEach(([key, css]) => {
      const value = t[key];
      if (value) root.style.setProperty(css, value);
      else root.style.removeProperty(css);
    });
    root.style.setProperty("--font", this.fontStack(t));
    const scale = t.fontScale === 100 ? "" : String(t.fontScale / 100);
    if (scale) root.style.setProperty("--font-scale", scale);
    else root.style.removeProperty("--font-scale");
    return t;
  },

  /** Paint a draft (the form's live preview) without saving it. */
  preview(tokens) {
    return this.apply(tokens);
  },

  /** Back to the saved theme. */
  clearPreview() {
    return this.apply(this.current());
  },

  /** Remember the theme for the next page of this tab (browser cache). */
  keep(tokens) {
    try { localStorage.setItem("ims.theme", JSON.stringify(this.clean(tokens))); } catch (e) { /* private mode */ }
  },

  /**
   * The theme the next page draws before its first frame: the copy kept for the
   * session, so a menu click never flashes the old colours. The database still
   * wins once app_settings has been read (Settings.load -> Theme.apply).
   */
  boot() {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem("ims.theme") || "null"); } catch (e) { /* bad json */ }
    return this.apply(kept || this.current());
  },

  /**
   * The same tokens as a stylesheet string, for a document that does not read
   * app_settings (the storefront reads shop_settings).
   */
  css(tokens, scope) {
    const t = this.clean(tokens);
    const rules = this.FIELDS.filter(([k]) => t[k]).map(([k, css]) => css + ":" + t[k] + ";");
    rules.push("--font:" + this.fontStack(t) + ";");
    if (t.fontScale && t.fontScale !== 100) rules.push("--font-scale:" + t.fontScale / 100 + ";");
    return (scope || ":root") + "{" + rules.join("") + "}";
  },

  /** One of the named starting points, as a draft for the form. */
  presetOf(name) {
    const p = this.PRESETS[name] || this.PRESETS.indigo;
    return this.clean(Object.assign({}, this.defaults(), p, { preset: name }));
  }
};
