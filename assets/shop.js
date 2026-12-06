/* ==========================================================================
   shop.js - everything the public storefront shares
   Loaded by every shop-*.html page after config.js, i18n.js and core.js.
   No login, no sidebar: the shop is what a customer sees.
   ========================================================================== */
const SHOP_LANG_KEY = "ims.lang";

/* ------------------------------------------------------------- cart/store */
/**
 * May this product go in the cart at all?
 * The public view never shows the real quantity, only `stock_state`
 * (out | low | in), so "out" is the one hard stop: the shop may not take an
 * order it knows it cannot fill. `in_stock` is the older boolean, kept as a
 * fallback for a cached row from before the views were migrated.
 */
function buyable(p) {
  if (!p) return false;
  if (p.stock_state) return p.stock_state !== "out";
  if (typeof p.in_stock === "boolean") return p.in_stock;
  return true;
}

const Store = {
  CART: "ims.shop.cart",
  WISH: "ims.shop.wish",
  ADDR: "ims.shop.addr",

  read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  },

  write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* private mode: the cart simply does not persist */
    }
  },

  /** [{ product_id, name, price, unit, image_url, qty }] */
  cart() {
    return this.read(this.CART, []);
  },
  setCart(lines) {
    this.write(this.CART, lines);
    paintCounts();
  },
  /** Adds the line and returns false when the product is out of stock. */
  addToCart(product, qty = 1) {
    if (!buyable(product)) return false;
    const lines = this.cart();
    const hit = lines.find((l) => String(l.product_id) === String(product.id));
    if (hit) hit.qty = num(hit.qty) + num(qty);
    else
      lines.push({
        product_id: product.id,
        name: product.name,
        price: num(product.price),
        unit: product.unit || "pcs",
        image_url: product.image_url || "",
        qty: num(qty)
      });
    this.setCart(lines);
    return true;
  },
  /**
   * Drop the lines that can no longer be bought. The cart lives in the
   * browser, so it can be older than the stock: a product sold out (or was
   * withdrawn) while the tab sat open. Prices are refreshed too - the database
   * re-reads them at checkout anyway, so the page should not show an old one.
   * Returns the names it had to take out; nothing is touched if the catalogue
   * cannot be read.
   */
  async pruneCart() {
    const lines = this.cart();
    if (!lines.length) return [];
    let products = [];
    try {
      products = (await Shop.catalogue()).products;
    } catch (e) {
      return [];
    }
    const byId = {};
    products.forEach((p) => {
      byId[String(p.id)] = p;
    });
    const gone = [];
    const keep = [];
    lines.forEach((l) => {
      const p = byId[String(l.product_id)];
      if (!p || !buyable(p)) {
        gone.push(l.name);
        return;
      }
      l.price = num(p.price);
      if (p.name) l.name = p.name;
      if (p.image_url !== undefined) l.image_url = p.image_url || "";
      keep.push(l);
    });
    if (gone.length) this.setCart(keep);
    return gone;
  },

  setQty(productId, qty) {
    const lines = this.cart();
    const hit = lines.find((l) => String(l.product_id) === String(productId));
    if (!hit) return;
    hit.qty = Math.max(1, num(qty));
    this.setCart(lines);
  },
  removeFromCart(productId) {
    this.setCart(this.cart().filter((l) => String(l.product_id) !== String(productId)));
  },
  clearCart() {
    this.setCart([]);
  },
  cartCount() {
    return this.cart().reduce((n, l) => n + num(l.qty), 0);
  },
  cartTotal() {
    return r2(this.cart().reduce((n, l) => n + num(l.price) * num(l.qty), 0));
  },

  /** wishlist = array of product ids */
  wish() {
    return this.read(this.WISH, []);
  },
  inWish(id) {
    return this.wish().some((x) => String(x) === String(id));
  },
  toggleWish(id) {
    const list = this.wish();
    const at = list.findIndex((x) => String(x) === String(id));
    if (at >= 0) list.splice(at, 1);
    else list.push(id);
    this.write(this.WISH, list);
    paintCounts();
    return at < 0;
  },

  /** the delivery details the customer typed last time */
  address() {
    return this.read(this.ADDR, {});
  },
  saveAddress(details) {
    this.write(this.ADDR, details || {});
  },

  /** a stable random token for this browser, used by the wishlist RPC */
  device() {
    const KEY = "ims.shop.device";
    let token = localStorage.getItem(KEY);
    if (!token) {
      token = "d" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      try {
        localStorage.setItem(KEY, token);
      } catch (e) {
        /* ignore */
      }
    }
    return token;
  }
};

/* ------------------------------------------------------------------ shop */
const Shop = {
  settings: null,
  /** table names that 06-shop.sql creates */
  needed: ["shop_settings", "v_shop_products", "v_shop_categories", "v_shop_stats"],

  defaults: {
    shop_name: "",
    tagline: "",
    about: "",
    phone: "",
    whatsapp: "",
    email: "",
    address: "",
    map_url: "",
    logo_url: "",
    banner_url: "",
    banner_title: "",
    banner_text: "",
    currency: "৳",
    delivery_charge: 0,
    min_order: 0,
    free_delivery_over: 0,
    payment_note: "",
    facebook: "",
    instagram: "",
    youtube: "",
    tiktok: "",
    show_stock: false,
    is_open: true,
    closed_note: "",
    theme: "emerald"
  },

  async load(force = false) {
    if (this.settings && !force) return this.settings;
    // the shop settings do not change between two pages of one visit: keep the
    // copy for the tab (5 minutes) instead of asking again on every page.
    if (!force) {
      const kept = cached("shop");
      if (kept) {
        this.settings = Object.assign({}, this.defaults, kept);
        if (this.settings.currency) Cur.symbol = this.settings.currency;
        this.applyTheme();
        return this.settings;
      }
    }
    let row = null;
    try {
      const { data, error } = await db.from("shop_settings").select("*").eq("id", 1).maybeSingle();
      // a missing table is not a crash here: the shop still opens with defaults
      if (error && !/does not exist|schema cache|Could not find/i.test(error.message)) throw error;
      row = data || null;
    } catch (e) {
      row = null;
    }
    this.settings = Object.assign({}, this.defaults, row || {});
    if (this.settings.currency) Cur.symbol = this.settings.currency;
    this.applyTheme();
    if (row) remember("shop", row);
    return this.settings;
  },

  name() {
    const s = this.settings || this.defaults;
    return s.shop_name || (Settings.cache && (Settings.cache.trade_name || Settings.cache.company_name)) || tr("shop.name");
  },

  /**
   * The shop's colours. Two layers, so the storefront and the admin app never
   * drift apart:
   *   - shop_settings.theme names a preset (emerald / indigo / …) - shop.css
   *     has a rule for each name;
   *   - app_settings.theme (Settings -> Theme) is the whole palette, written on
   *     <html> as the same custom properties the admin app uses. Anything left
   *     blank there keeps the shop's own colour.
   */
  applyTheme() {
    const theme = (this.settings && this.settings.theme) || "emerald";
    document.documentElement.setAttribute("data-shop-theme", theme);
    try {
      if (typeof Theme !== "undefined" && Settings.cache && Settings.cache.theme) {
        Theme.apply(Settings.cache.theme);
      }
    } catch (e) {
      /* theme.js not on this page: the preset above is enough */
    }
  },

  /** Products, categories and stats in one go; each part is optional. */
  async catalogue() {
    const out = { products: [], categories: [], stats: null };
    const [p, c, s] = await Promise.all([
      db.from("v_shop_products").select("*").order("featured", { ascending: false }).order("name"),
      db.from("v_shop_categories").select("*").order("name"),
      db.from("v_shop_stats").select("*").maybeSingle()
    ]);
    if (p.error) throw p.error;
    out.products = p.data || [];
    if (!c.error) out.categories = c.data || [];
    if (!s.error) out.stats = s.data || null;
    return out;
  },

  async product(id) {
    const { data, error } = await db.from("v_shop_products").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data || null;
  },

  /** colour for the placeholder tile when a product has no image */
  tint(seed) {
    const palette = ["#0f766e", "#7c3aed", "#b45309", "#0369a1", "#be123c", "#4d7c0f"];
    const text = String(seed ?? "");
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 9973;
    return palette[h % palette.length];
  },

  /** A product picture, or a coloured tile with the first letter. */
  image(p, cls) {
    const klass = cls || "shop-thumb";
    if (p && p.image_url) {
      return '<div class="' + klass + '"><img src="' + esc(p.image_url) + '" alt="' + esc(p.name || "") +
        '" loading="lazy" onerror="this.parentNode.classList.add(\'noimg\');this.remove()"></div>';
    }
    return '<div class="' + klass + ' noimg" style="--tint:' + this.tint(p && p.id) + '">' +
      "<span>" + esc(initials(p && p.name)) + "</span></div>";
  },

  statusKey(status) {
    return ShopStatus.key(status);
  },

  statusClass(status) {
    return ShopStatus.cls(status);
  },

  paymentKey(method) {
    return ShopStatus.pay(method);
  },

  /** The message for a missing 06-shop.sql */
  missingMessage() {
    return tr("err.missingTableFile", { file: "sql/06-shop.sql" });
  }
};

/* ------------------------------------------------------------- chrome bits */
function shopCounts() {
  return { cart: Store.cartCount(), wish: Store.wish().length };
}

/** Update every cart / wishlist badge on the page. */
function paintCounts() {
  const c = shopCounts();
  $$("[data-cart-count]").forEach((el) => {
    el.textContent = c.cart ? String(c.cart) : "";
    el.classList.toggle("hidden", !c.cart);
  });
  $$("[data-wish-count]").forEach((el) => {
    el.textContent = c.wish ? String(c.wish) : "";
    el.classList.toggle("hidden", !c.wish);
  });
}

function shopLangSelect() {
  return (
    '<select class="shop-lang lang-select" data-lang-select aria-label="' + esc(tr("common.language")) + '">' +
    LANGS.map(
      (l) =>
        '<option value="' + l.code + '"' + (l.code === currentLang() ? " selected" : "") + ">" +
        esc(l.label) + "</option>"
    ).join("") +
    "</select>"
  );
}

/**
 * Draw the header + footer that every shop page uses.
 * `active` is one of home | shop | contact | track | cart | wish.
 */
function shopShell(active) {
  const header = document.getElementById("shopHeader");
  const footer = document.getElementById("shopFooter");
  const s = Shop.settings || Shop.defaults;

  if (header) {
    const link = (href, key, icon) =>
      '<a href="' + href + '" class="shop-nav-link' + (active === key ? " active" : "") + '">' +
      (icon ? SVG[icon] || "" : "") + "<span>" + esc(tr("shop.nav" + key.charAt(0).toUpperCase() + key.slice(1))) + "</span></a>";

    header.innerHTML =
      '<div class="shop-bar">' +
      '<a class="shop-brand" href="shop.html">' +
      (s.logo_url
        ? '<img class="shop-logo" src="' + esc(s.logo_url) + '" alt="">'
        : '<span class="shop-logo letter">' + esc(initials(Shop.name())) + "</span>") +
      '<span class="shop-brand-text"><strong>' + esc(Shop.name()) + "</strong>" +
      (s.tagline ? "<small>" + esc(s.tagline) + "</small>" : "") +
      "</span></a>" +
      '<button class="shop-burger" id="shopBurger" type="button" aria-label="menu">' + SVG.menu + "</button>" +
      '<nav class="shop-nav" id="shopNav">' +
      link("shop.html", "home") +
      link("shop-products.html", "shop") +
      link("shop-track.html", "track") +
      link("shop-contact.html", "contact") +
      "</nav>" +
      '<div class="shop-tools">' +
      shopLangSelect() +
      '<a class="shop-tool" href="shop-wishlist.html" title="' + esc(tr("shop.wishlist")) + '">' + SVG.heart +
      '<span class="pill hidden" data-wish-count></span></a>' +
      '<a class="shop-tool" href="shop-cart.html" title="' + esc(tr("shop.cart")) + '">' + SVG.cart +
      '<span class="pill hidden" data-cart-count></span></a>' +
      "</div></div>" +
      (s.is_open === false
        ? '<div class="shop-closed">' + esc(s.closed_note || tr("shop.closedNote")) + "</div>"
        : "");

    // same drawer behaviour as the admin sidebar; Drawer finds #shopHeader
    Drawer.wire();
    const lang = header.querySelector("[data-lang-select]");
    if (lang) lang.onchange = () => setLang(lang.value);
  }

  if (footer) {
    const social = [
      ["facebook", s.facebook],
      ["instagram", s.instagram],
      ["youtube", s.youtube],
      ["tiktok", s.tiktok]
    ]
      .filter(([, url]) => url)
      .map(([k, url]) => '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(tr("set." + k)) + "</a>")
      .join("");

    footer.innerHTML =
      '<div class="shop-foot">' +
      '<div><div class="shop-foot-brand">' + esc(Shop.name()) + "</div>" +
      (s.about ? '<p class="shop-foot-text">' + esc(s.about) + "</p>" : "") +
      (s.address ? '<p class="shop-foot-text">' + esc(s.address) + "</p>" : "") +
      "</div>" +
      "<div><h4>" + esc(tr("shop.callUs")) + "</h4>" +
      (s.phone ? '<p class="shop-foot-text"><a href="tel:' + esc(s.phone) + '">' + esc(s.phone) + "</a></p>" : "") +
      (s.whatsapp ? '<p class="shop-foot-text"><a href="https://wa.me/' + esc(String(s.whatsapp).replace(/\D/g, "")) + '" target="_blank" rel="noopener">' + esc(tr("set.whatsapp")) + "</a></p>" : "") +
      (s.email ? '<p class="shop-foot-text"><a href="mailto:' + esc(s.email) + '">' + esc(s.email) + "</a></p>" : "") +
      '<p class="shop-foot-text">' + esc(tr("shop.hours")) + "</p></div>" +
      "<div><h4>" + esc(tr("shop.navContact")) + "</h4>" +
      '<p class="shop-foot-text"><a href="shop-contact.html">' + esc(tr("shop.contactTitle")) + "</a></p>" +
      '<p class="shop-foot-text"><a href="shop-track.html">' + esc(tr("shop.trackTitle")) + "</a></p>" +
      '<p class="shop-foot-text"><a href="index.html">' + esc(tr("shop.adminLogin")) + "</a></p>" +
      (social ? '<div class="shop-socials">' + social + "</div>" : "") +
      "</div>" +
      '<div class="shop-foot-bar">© ' + new Date().getFullYear() + " " + esc(Shop.name()) +
      " — " + esc(tr("shop.footerNote")) + "</div></div>";
  }

  paintCounts();
  applyLang();
}

/** Boot every shop page: settings, header, footer, language. */
async function shopBoot(active) {
  try {
    await Settings.load();
  } catch (e) {
    /* company settings optional */
  }
  try {
    await Shop.load();
  } catch (e) {
    /* shop settings optional */
  }
  /* the palette from Settings -> Theme is read after the shop's own preset, so
     it wins - the storefront and the admin app show the same colours */
  try { Shop.applyTheme(); } catch (e) { /* theme.js not here */ }
  shopShell(active);
  document.addEventListener("langchange", () => {
    shopShell(active);
    document.dispatchEvent(new CustomEvent("shoplang"));
  });
  return Shop.settings;
}

/** Show a friendly card instead of a crash when 06-shop.sql has not run. */
function shopError(host, err) {
  const text = /does not exist|schema cache|Could not find|relation/i.test((err && err.message) || "")
    ? Shop.missingMessage()
    : errorMessage(err);
  if (host) {
    host.innerHTML =
      '<div class="shop-empty"><div class="shop-empty-icon">' + SVG.warn + "</div>" +
      "<h3>" + esc(tr("shop.loadError")) + "</h3>" +
      '<p class="text-muted">' + esc(text) + "</p>" +
      '<a class="shop-btn" href="shop.html">' + esc(tr("shop.backToShop")) + "</a></div>";
  }
  return text;
}

/* ------------------------------------------------------- product card HTML */
function productCard(p) {
  const out = !buyable(p);
  const stock =
    p.stock_state === "out"
      ? '<span class="shop-chip bad">' + esc(tr("shop.outOfStock")) + "</span>"
      : p.stock_state === "low"
      ? '<span class="shop-chip warn">' + esc(tr("shop.lowStock")) + "</span>"
      : '<span class="shop-chip ok">' + esc(tr("shop.inStock")) + "</span>";
  const wished = Store.inWish(p.id);
  // an out-of-stock product is not a choice: the card is dimmed, its picture
  // and name are plain text instead of links to the detail page, and the
  // add-to-cart button is replaced by a label (a disabled button still reads
  // as "something to press" on a phone)
  const media = Shop.image(p, "shop-thumb") + stock;
  return (
    '<article class="shop-card' + (out ? " soldout" : "") + '" data-id="' + esc(p.id) + '">' +
    (out
      ? '<div class="shop-card-media">' + media + "</div>"
      : '<a class="shop-card-media" href="shop-product.html?id=' + esc(p.id) + '">' + media + "</a>") +
    '<div class="shop-card-body">' +
    (p.category_name ? '<div class="shop-card-cat">' + esc(p.category_name) + "</div>" : "") +
    (out
      ? '<span class="shop-card-name">' + esc(p.name) + "</span>"
      : '<a class="shop-card-name" href="shop-product.html?id=' + esc(p.id) + '">' + esc(p.name) + "</a>") +
    '<div class="shop-card-price">' + Cur.money(p.price) +
    ' <span class="text-muted">/ ' + esc(p.unit || "pcs") + "</span></div>" +
    '<div class="shop-card-actions">' +
    (out
      ? '<button class="shop-btn sm" type="button" disabled data-soldout="' + esc(p.id) + '">' +
        esc(tr("shop.outOfStock")) + "</button>"
      : '<button class="shop-btn sm" data-add="' + esc(p.id) + '">' +
        SVG.cart + esc(tr("shop.addToCart")) + "</button>") +
    '<button class="shop-heart' + (wished ? " on" : "") + '" data-wish="' + esc(p.id) +
    '" type="button" title="' + esc(tr("shop.wishlist")) + '" aria-label="' + esc(tr("shop.wishlist")) + '">' +
    SVG.heart + "</button>" +
    "</div></div></article>"
  );
}

/** Wire the add-to-cart / wishlist buttons inside a container. */
function wireProductCards(root, products) {
  const scope = root || document;
  const byId = {};
  (products || []).forEach((p) => {
    byId[String(p.id)] = p;
  });

  scope.querySelectorAll("[data-add]").forEach((btn) => {
    btn.onclick = () => {
      const p = byId[btn.getAttribute("data-add")];
      if (!p) return;
      // the view may have gone stale (a sale in the owner's app, another tab):
      // the switch is the last word, not the button that was painted
      if (Store.addToCart(p, 1) === false) {
        toast(tr("shop.outOfStock"), "warn");
        return;
      }
      toast(tr("shop.added"), "ok");
      paintCounts();
    };
  });

  scope.querySelectorAll("[data-wish]").forEach((btn) => {
    btn.onclick = () => {
      const on = Store.toggleWish(btn.getAttribute("data-wish"));
      btn.classList.toggle("on", on);
      toast(tr(on ? "shop.wishlistAdded" : "shop.wishlistRemoved"), "ok");
      // the database copy is a nice-to-have; the local list always works
      db.rpc("toggle_wishlist", {
        p_device: Store.device(),
        p_product_id: num(btn.getAttribute("data-wish"))
      }).then(() => {});
    };
  });
}
