// Köprü cevabı gönder, sunucunun HAM cevabını (status + body) yaz. Kullanım: node kopru-ham.mjs <katman> <cevap> <vaka>
import fs from "node:fs";
import { loadConfig } from "./lib/hackhane.js";
const cfg = loadConfig();
const base = (/^https?:\/\//.test(cfg.sunucu) ? cfg.sunucu : "https://" + cfg.sunucu).replace(/\/$/, "");
const [katman, cevap, vaka] = process.argv.slice(2);
const res = await fetch(base + "/api/kopru/gonder", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.token }, body: JSON.stringify({ katman: Number(katman), cevap, vaka: Number(vaka) }) });
const body = await res.text();
const satir = `${new Date().toISOString()} ELLE vaka #${vaka} katman ${katman} cevap ${cevap} -> HTTP ${res.status} ${body}`;
console.log(satir); fs.appendFileSync("veri/kopru-ham.log", satir + "\n");
