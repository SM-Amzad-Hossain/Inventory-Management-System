/* A static snapshot of the Settings page (real renderShell, stubbed data). */
import fs from "fs";
import { JSDOM, VirtualConsole } from "jsdom";
const R = new URL("..", import.meta.url).pathname;
const read = (f) => fs.readFileSync(R + f, "utf8");

const SETTINGS = { id:1, company_name:"Acme Trading", trade_name:"Acme Trade", mobile:"01711 000000",
  website:"acme.example", address:"12 Mirpur Road, Dhaka 1216", slogan:"Stock you can count on",
  footer:"Thank you for your business", doc_heading:"Sales Invoice", invoice_title:"Invoice",
  currency:"৳", invoice_prefix:"INV", vat_percent:5, locale:"bn", show_qr:true, logo_url:null };

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url:"http://localhost/settings.html", runScripts:"outside-only", pretendToBeVisual:true, virtualConsole:new VirtualConsole() });
const win = dom.window;
win.matchMedia = () => ({ matches:false, addEventListener(){}, removeEventListener(){} });
win.Element.prototype.scrollIntoView = function(){ win.__lastScrolled = this; };
win.IntersectionObserver = class { observe(){} disconnect(){} };
win.eval("globalThis.supabase={createClient:()=>globalThis.__db};");
const table = (rows) => { const res = Promise.resolve({ data:rows, error:null, count:rows.length });
  const q = { select:()=>q, eq:()=>q, order:()=>q, limit:()=>q, maybeSingle:()=>Promise.resolve({data:rows[0]||null,error:null}), then:(a,b)=>res.then(a,b) }; return q; };
const USERS = [
  { id:"u1", email:"amzad@acme.example", full_name:"Amzad Hossain", role:"admin", is_active:true, last_login_at:"2026-11-28T09:12:00Z" },
  { id:"u2", email:"cash@acme.example", full_name:"Rina Akter", role:"cashier", is_active:true, last_login_at:"2026-11-27T17:40:00Z" },
  { id:"u3", email:"store@acme.example", full_name:"Jamil Uddin", role:"storekeeper", is_active:true },
  { id:"u4", email:"old@acme.example", full_name:"Mita Das", role:"viewer", is_active:false }
];
const LOGS = [
  { id:5, at:"2026-11-28T09:20:00Z", email:"amzad@acme.example", action:"backup", entity:"database", detail:"JSON backup downloaded" },
  { id:4, at:"2026-11-28T09:14:00Z", email:"amzad@acme.example", action:"update", entity:"role_permissions", detail:"cashier: sales.create" },
  { id:3, at:"2026-11-28T08:02:00Z", email:"cash@acme.example", action:"create", entity:"sales", entity_id:411, detail:"INV-0411 · ৳1,250" },
  { id:2, at:"2026-11-27T18:31:00Z", email:"store@acme.example", action:"update", entity:"products", entity_id:22, detail:"quantity 4 → 40" }
];
win.__db = {
  from: (t) => table(t === "app_settings" ? [SETTINGS]
    : t === "shop_settings" ? [{ id:1, shop_name:"Acme Shop", is_open:true }]
    : t === "profiles" ? USERS
    : t === "role_permissions" ? [{ role:"cashier", perms:{ sales:{ view:true, create:true } } }]
    : t === "activity_log" ? LOGS
    : []),
  rpc: (fn) => fn === "my_role" || fn === "can_manage_users" ? Promise.resolve({ data:"admin", error:null })
    : fn === "backup_json" ? Promise.resolve({ data:{ app:"inventory-management-system", version:4, tables:{} }, error:null })
    : Promise.resolve({ data:[], error:null }),
  auth: { getSession: () => Promise.resolve({ data:{ session:{ user:{ id:"u1", email:"amzad@acme.example" } } }, error:null }) }
};
win.eval([
  read("config.js"), read("assets/i18n.js"), read("assets/core.js"), read("assets/shell.js"),
  read("assets/users.js"), read("assets/backup.js"),
  "Settings.save = () => Promise.resolve({});",
  "Shell.boot = async function () { Shell.session = { user:{ id:'u1', email:'amzad@acme.example' } }; Shell.render(); return Shell.session; };",
  "Shell.render = function () { const v = document.createElement('div'); v.id='view'; document.body.appendChild(v); return v; };",
  "Shell.view = function () { return document.getElementById('view'); };",
  "requirePermission = async () => true; logout = () => {};",
  read("settings.html").match(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/)[1]
].join("\n;\n"));

for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 20));
/* one snapshot per tab: a demo of the whole page would only show the first
   panel, because the others are hidden exactly like on the real page */
const snap = (id) => {
  win.document.querySelector('.set-tab[data-goto="' + id + '"]').click();
  const html = win.document.getElementById("view").innerHTML;
  /* the demo page has no script of its own: bake the state in, so a panel is
     visible exactly where the real page would show it */
  return html
    .replace(new RegExp('(data-panel="' + id + '"[^>]*) hidden', "g"), "$1")
    .replace(/class="set-tab on"/g, 'class="set-tab"')
    .replace(new RegExp('id="tab-' + id + '"([^>]*?) class="set-tab"'), 'id="tab-' + id + '"$1 class="set-tab on"')
    .replace(new RegExp('(id="tab-' + id + '"[^>]*?)aria-selected="false"'), '$1aria-selected="true"')
    .replace(new RegExp('(id="tab-' + id + '"[^>]*?)tabindex="-1"'), '$1tabindex="0"');
};

const page = (w, label, view) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Settings tabs</title>
<link rel="stylesheet" href="../assets/app.css">
<style>body{background:var(--bg,#f6f8fb);padding:0}.demo{max-width:${w};margin:0 auto;padding:18px}
.demo-title{font:600 12px/1.4 system-ui;color:#64748b;text-transform:uppercase;letter-spacing:.08em;margin:0 0 10px}</style>
</head><body><div class="demo"><p class="demo-title">${label}</p>${view}</div></body></html>`;

const users = snap("sec-users");
const backup = snap("sec-backup");
const company = snap("sec-company");

fs.mkdirSync(R + "preview", { recursive: true });
fs.writeFileSync(R + "preview/settings-sections.html", page(1180, "Settings — desktop: a tab list, one panel at a time (company profile)", company));
fs.writeFileSync(R + "preview/settings-phone.html", page(400, "Settings — phone: the tab list becomes a swipeable bar", company));
fs.writeFileSync(R + "preview/settings-users.html", page(1180, "Settings → Users & roles: the people, the inline role, the permission grid", users));
fs.writeFileSync(R + "preview/settings-backup.html", page(1180, "Settings → Backup & activity: JSON + CSV, upload, the activity log", backup));
console.log("wrote preview/settings-sections.html, settings-phone.html, settings-users.html, settings-backup.html");
