#!/bin/bash
# Her :00/:30 sonrası köprü dosyalarını yeniden indirip son vaka klasörüyle karşılaştırır.
cd /root/hackhane || exit 1
D=/root/kontrol/$(date -u +%H%M); mkdir -p $D
node -e "import(\"./lib/hackhane.js\").then(async ({hackhane})=>{ const fs=await import(\"fs\"); const k=await hackhane.kopru(); fs.writeFileSync(\"$D/vaka\", String(k.vaka)); for (const f of k.dosyalar) fs.writeFileSync(\"$D/\"+f, await hackhane.kopruFile(f)); })" 2>>veri/dosya-kontrol.log
V=$(cat $D/vaka 2>/dev/null); S=veri/kopru-vaka-$V
for f in kilit.csv basim.csv b-zinciri-transferler.csv; do
  a=$(md5sum < $D/$f 2>/dev/null | cut -c1-12); b=$(md5sum < $S/$f 2>/dev/null | cut -c1-12)
  [ "$a" = "$b" ] && d=AYNI || d=DEĞİŞTİ
  echo "$(date -u +%T) vaka #$V $f: $d (yeni $a satır $(wc -l < $D/$f), kayıtlı $b)" >> veri/dosya-kontrol.log
done
