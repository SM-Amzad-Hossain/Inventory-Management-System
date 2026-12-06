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
win.__db = {
  from: (t) => table(t === "app_settings" ? [SETTINGS] : t === "shop_settings" ? [{ id:1, shop_name:"Acme Shop", is_open:true }] : []),
  rpc: (fn) => fn === "my_role" ? Promise.resolve({ data:"admin", error:null }) : Promise.resolve({ data:[], error:null }),
  auth: { getSession: () => Promise.resolve({ data:{ session:{ user:{ id:"u1", email:"amzad@acme.example" } } }, error:null }) }
};
win.eval([
  read("config.js"), read("assets/i18n.js"), read("assets/core.js"), read("assets/shell.js"),
  "Settings.save = () => Promise.resolve({});",
  "Shell.boot = async function () { Shell.session = { user:{ id:'u1', email:'amzad@acme.example' } }; Shell.render(); return Shell.session; };",
  "Shell.render = function () { const v = document.createElement('div'); v.id='view'; document.body.appendChild(v); return v; };",
  "Shell.view = function () { return document.getElementById('view'); };",
  "requirePermission = async () => true; logout = () => {};",
  read("settings.html").match(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/)[1]
].join("\n;\n"));

for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 20));
const view = win.document.getElementById("view").innerHTML;

const page = (w, label) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Settings sections</title>
<link rel="stylesheet" href="../assets/app.css">
<style>body{background:var(--bg,#f6f8fb);padding:0}.demo{max-width:${w};margin:0 auto;padding:18px}
.demo-title{font:600 12px/1.4 system-ui;color:#64748b;text-transform:uppercase;letter-spacing:.08em;margin:0 0 10px}</style>
</head><body><div class="demo"><p class="demo-title">${label}</p>${view}</div></body></html>`;

fs.mkdirSync(R + "preview", { recursive: true });
fs.writeFileSync(R + "preview/settings-sections.html", page(1180, "Settings — desktop: a rail of sections, one card per topic"));
fs.writeFileSync(R + "preview/settings-phone.html", page(400, "Settings — phone: the rail becomes a swipeable bar"));
console.log("wrote preview/settings-sections.html and settings-phone.html");
