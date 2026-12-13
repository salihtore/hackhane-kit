// Bekçi: madenci ve köprü döngüsünü çalıştırır, çökerlerse yeniden başlatır,
// kazı boyunca Windows'un uykuya geçmesini engeller. Kazı bitince kendini kapatır.
//   node bekci.mjs        (genelde gizli pencereyle, oturumdan bağımsız başlatılır)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hackhane } from './lib/hackhane.js';

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
fs.mkdirSync('veri', { recursive: true });
const LOG = 'veri/bekci.log';
const log = (m) => fs.appendFileSync(LOG, `${new Date().toLocaleTimeString('tr-TR')} ${m}\n`);
fs.writeFileSync('veri/bekci.pid', String(process.pid));

let bitis = Date.now() + 8 * 3600e3;
try { const s = await hackhane.state(); bitis = s.endAt + 10 * 60e3 - (s.now - Date.now()); } catch (e) { log('state alınamadı: ' + e.message); }
log(`bekçi başladı (pid ${process.pid}), kapanış ${new Date(bitis).toLocaleTimeString('tr-TR')}`);

const children = new Map();
let kapaniyor = false;
function calistir(ad, args, logFile) {
  const out = fs.openSync(logFile, 'a');
  const p = spawn(process.execPath, args, { stdio: ['ignore', out, out], windowsHide: true });
  children.set(ad, p);
  log(`${ad} başladı (pid ${p.pid})`);
  p.on('exit', (code) => {
    fs.closeSync(out);
    children.delete(ad);
    if (kapaniyor) return;
    if (code === 0 && Date.now() > bitis - 15 * 60e3) { log(`${ad} kazı sonunda kapandı`); return; }
    log(`${ad} kapandı (kod ${code}), 2 sn sonra yeniden başlatılıyor`);
    setTimeout(() => calistir(ad, args, logFile), 2000);
  });
}
// veri/rol.txt: "madenci", "kopru" ya da yok/"ikisi". Aynı token iki makinede: her iş yalnız bir yerde.
let rol = 'ikisi';
try { rol = fs.readFileSync('veri/rol.txt', 'utf8').trim() || 'ikisi'; } catch {}
log(`rol: ${rol}`);
if (rol === 'ikisi' || rol === 'madenci') calistir('madenci', ['madenci.mjs'], 'veri/madenci.log');
if (rol === 'ikisi' || rol === 'kopru') calistir('kopru', ['kopru-otomatik.mjs'], 'veri/kopru.log');

// Uyku engelleme: ES_CONTINUOUS | ES_SYSTEM_REQUIRED (ekran kapanabilir, sistem uyumaz).
const ps = `Add-Type -Name P -Namespace W -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; while ($true) { [W.P]::SetThreadExecutionState([uint32]2147483649) | Out-Null; Start-Sleep -Seconds 30 }`;
let uyanik = { kill() {} };
if (process.platform === 'win32') {
  uyanik = spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { stdio: 'ignore', windowsHide: true });
  uyanik.on('error', () => {});
  log(`uyku engelleyici başladı (pid ${uyanik.pid})`);
}

function kapat(neden) {
  if (kapaniyor) return; kapaniyor = true;
  log(`bekçi kapanıyor: ${neden}`);
  for (const p of children.values()) p.kill();
  uyanik.kill();
  try { fs.unlinkSync('veri/bekci.pid'); } catch {}
  setTimeout(() => process.exit(0), 1000);
}
process.on('SIGINT', () => kapat('SIGINT'));
process.on('SIGTERM', () => kapat('SIGTERM'));
setInterval(() => {
  if (Date.now() > bitis) kapat('kazı bitti');
  else if (children.size === 0 && Date.now() > bitis - 15 * 60e3) kapat('çocuklar bitti');
}, 30000);
