# Sınırdan 3 sn önce ve 3 sn sonra /proc'tan süreç CPU sürelerini okur; aradaki farkla
# sınır penceresinde hangi sürecin ne kadar CPU harcadığını veri/sinir-cpu.log'a yazar.
# Cron ile :29 ve :59'da başlatılır; kendisi bekler. Okuma anları sınırın ±3 sn'si (pencere dışı).
import os, time, datetime

HZ = os.sysconf("SC_CLK_TCK")

def anlik():
    out = {}
    for p in os.listdir("/proc"):
        if not p.isdigit():
            continue
        try:
            with open(f"/proc/{p}/stat") as f:
                st = f.read()
            with open(f"/proc/{p}/cmdline") as f:
                cmd = f.read().replace("\0", " ").strip()[:70]
            rest = st[st.rindex(")") + 2:].split()
            out[p] = (int(rest[11]) + int(rest[12]), cmd or st[st.index("(") + 1:st.rindex(")")])
        except Exception:
            pass
    return out

now = time.time()
dk = 30 * 60
sinir = (int(now) // dk + 1) * dk
time.sleep(max(0, sinir - 3 - time.time()))
a = anlik()
time.sleep(max(0, sinir + 3 - time.time()))
b = anlik()
satirlar = []
for p, (t, cmd) in b.items():
    d = t - a.get(p, (0, ""))[0]
    if d > 0:
        satirlar.append((d * 1000 // HZ, p, cmd, "YENİ" if p not in a else ""))
satirlar.sort(reverse=True)
ts = datetime.datetime.utcfromtimestamp(sinir).strftime("%H:%M:%S")
with open("/root/hackhane/veri/sinir-cpu.log", "a") as f:
    f.write(f"== sınır {ts} UTC: -3..+3 sn penceresinde CPU harcayan süreçler (ms)\n")
    for ms, p, cmd, y in satirlar[:15]:
        f.write(f"  {ms:6d} ms  pid {p:>6} {y:4} {cmd}\n")
