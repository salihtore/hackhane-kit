# 4. katman aday motoru (KARA PARA 2.0). Kullanım: python3 aday.py <vaka_klasörü>
# Kirli basım = kilitteki from'dan farklı alıcıya basım + kilitsiz basım (1. katmanda kabul edilen tanım).
# Oranlı izleme: gönderen bakiyesindeki kirli pay transfer oranında taşınır.
import csv, sys, collections
from datetime import datetime

D = sys.argv[1]
def p(s): return datetime.fromisoformat(s.strip().replace("Z", "+00:00")).timestamp()
L = lambda s: s.strip().lower()
K = list(csv.DictReader(open(f"{D}/kilit.csv")))
B = list(csv.DictReader(open(f"{D}/basim.csv")))
X = list(csv.DictReader(open(f"{D}/b-zinciri-transferler.csv")))
kfrom = {L(k["transfer_id"]): L(k.get("from", "")) for k in K}
kirli = {i for i, b in enumerate(B) if L(b["transfer_id"]) not in kfrom or L(b["to"]) != kfrom[L(b["transfer_id"])]}

C = collections.Counter
dogrudan = C()                      # kirli basımın doğrudan alıcısı (zincirin başı)
for i in kirli: dogrudan[L(B[i]["to"])] += int(B[i]["amount"])
inflow = C(); snd = collections.defaultdict(set)
for x in X:
    f, t = L(x["from"]), L(x["to"])
    if f != t: inflow[t] += int(x["amount"]); snd[t].add(f)
sink_m = inflow.most_common(1)[0][0]
sink_n = max(snd, key=lambda a: len(snd[a]))
sink = sink_m

ev = sorted([(p(b["timestamp"]), 0, i) for i, b in enumerate(B)] + [(p(x["timestamp"]), 1, i) for i, x in enumerate(X)])
bal = collections.defaultdict(float); tp = collections.defaultdict(float)
kirli_alinan = C(); kirli_gonderilen = C(); dogrudan_cikis = C(); tepe = C()
sinke_top = C(); sinke_kirli = C(); kirli_kaynak = collections.defaultdict(set)
for ts, k, i in ev:
    if k == 0:
        b = B[i]; a = int(b["amount"]); to = L(b["to"])
        bal[to] += a
        if i in kirli: tp[to] += a; kirli_alinan[to] += a
        tepe[to] = max(tepe[to], tp[to])
        continue
    x = X[i]; f, t, a = L(x["from"]), L(x["to"]), int(x["amount"])
    if f == t: continue
    bb, tf = bal[f], tp[f]
    mv = tf * min(1, a / bb) if bb > 0 else 0
    bal[f] -= a; bal[t] += a; tp[f] -= mv; tp[t] += mv
    if f in dogrudan: dogrudan_cikis[f] += a
    if mv > 0:
        kirli_alinan[t] += mv; kirli_gonderilen[f] += mv; kirli_kaynak[t].add(f)
    tepe[t] = max(tepe[t], tp[t])
    if t == sink: sinke_top[f] += a; sinke_kirli[f] += mv

tok = lambda v: f"{v / 1e6:.6f}"
def yaz(baslik, c, n=3):
    print(f"{baslik}:")
    for a, v in c.most_common(n): print(f"    {a}  {tok(v) if isinstance(v, (int, float)) else v}")

print(f"kirli basım {len(kirli)} · borsa(sink) en çok gelen {sink_m} ({tok(inflow[sink_m])}) · en çok farklı gönderen {sink_n} ({len(snd[sink_n])})" + (" · AYNI" if sink_m == sink_n else " · FARKLI"))
yaz("A) zincirin başı: kirli basımın doğrudan alıcıları (alınan kirli)", dogrudan)
yaz("B) zincirin başı: doğrudan alıcılar, DIŞARI gönderilen toplam", dogrudan_cikis)
yaz("C) en çok kirli ALAN (basım+transfer, oranlı)", C({a: v for a, v in kirli_alinan.items() if a != sink}))
yaz("D) en çok kirli BİRİKTİREN ara hub (son kirli bakiye, borsa hariç)", C({a: v for a, v in tp.items() if a != sink and v > 0}))
yaz("E) kirli bakiye TEPESİ (anlık en yüksek, borsa hariç)", C({a: v for a, v in tepe.items() if a != sink and v > 0}))
yaz("F) borsaya en çok TOPLAM aktaran (vaka #8'de kabul edilen yorum)", sinke_top)
yaz("G) borsaya en çok KİRLİ aktaran (oranlı)", C({a: v for a, v in sinke_kirli.items() if v > 0}))
yaz("H) en çok kirli GÖNDEREN (oranlı)", kirli_gonderilen)
print("I) en çok FARKLI kirli cüzdandan para alan (borsa hariç):")
for a, s in sorted(((a, s) for a, s in kirli_kaynak.items() if a != sink), key=lambda z: -len(z[1]))[:3]: print(f"    {a}  {len(s)} cüzdan")
