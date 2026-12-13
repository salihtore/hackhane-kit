# Blok Madeni için kesin çözücü (SciPy / HiGHS MILP).
#   python kesin.py <mempool.json> [sure_sn]  ->  stdout: {"fee":..., "txs":[...], "optimal":bool}
#   python kesin.py --sunucu                  ->  stdin'den "<dosya>\t<sure>" satırları, her birine bir JSON satırı
#     (scipy'yi bir kez yükler; her blokta ~1 sn kazandırır)
import json, sys
import numpy as np
from scipy.optimize import milp, LinearConstraint, Bounds
from scipy.sparse import coo_matrix


def coz(mp, limit=60):
    by = {}
    for t in mp["txs"]:
        by.setdefault(t["sender"], []).append(t)
    txs, prev = [], []
    for lst in by.values():
        lst.sort(key=lambda t: t["nonce"])
        for k, t in enumerate(lst):
            if k > 0 and t["nonce"] != lst[k - 1]["nonce"] + 1:
                break  # boşluktan sonrası seçilemez
            prev.append(len(txs) - 1 if k > 0 else -1)
            txs.append(t)
    n = len(txs)
    if n == 0:
        return {"fee": 0, "txs": [], "optimal": True}
    groups = {}
    for i, t in enumerate(txs):
        if t.get("conflict"):
            groups.setdefault(t["conflict"], []).append(i)
    ri, ci, vals, lo, hi = [], [], [], [], []
    r = 0
    for i, t in enumerate(txs):
        ri.append(r); ci.append(i); vals.append(t["gas"])
    lo.append(-np.inf); hi.append(mp["gasLimit"]); r += 1
    for i, p in enumerate(prev):
        if p >= 0:
            ri += [r, r]; ci += [i, p]; vals += [1, -1]; lo.append(-np.inf); hi.append(0); r += 1
    for g in groups.values():
        if len(g) > 1:
            for i in g:
                ri.append(r); ci.append(i); vals.append(1)
            lo.append(-np.inf); hi.append(1); r += 1
    A = coo_matrix((vals, (ri, ci)), shape=(r, n)).tocsr()
    c = -np.array([t["fee"] for t in txs], dtype=float)
    res = milp(c, constraints=LinearConstraint(A, lo, hi), integrality=np.ones(n),
               bounds=Bounds(0, 1), options={"time_limit": limit, "mip_rel_gap": 0})
    if res.x is None:
        return {"fee": 0, "txs": [], "optimal": False}
    chosen = [txs[i] for i in range(n) if res.x[i] > 0.5]
    return {"fee": sum(t["fee"] for t in chosen), "txs": [t["id"] for t in chosen],
            "optimal": res.status == 0}


if __name__ == "__main__":
    if sys.argv[1] == "--sunucu":
        print(json.dumps({"hazir": True}), flush=True)
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                path, sure = line.split("\t")
                out = coz(json.load(open(path, encoding="utf-8")), float(sure))
            except Exception as e:  # noqa
                out = {"hata": str(e)}
            print(json.dumps(out), flush=True)
    else:
        mp = json.load(open(sys.argv[1], encoding="utf-8"))
        print(json.dumps(coz(mp, float(sys.argv[2]) if len(sys.argv) > 2 else 60)))
