# Hızlı kesin çözücü: highspy (HiGHS) + sezgisel başlangıç çözümü (MIP start).
#   python kesin2.py --sunucu   -> stdin: "<dosya>\t<sure>\t<virgüllü başlangıç id'leri>" ; stdout: JSON satırı
import json, sys
import numpy as np
import highspy


def model(mp):
    by = {}
    for t in mp["txs"]:
        by.setdefault(t["sender"], []).append(t)
    txs, prev = [], []
    for lst in by.values():
        lst.sort(key=lambda t: t["nonce"])
        for k, t in enumerate(lst):
            if k > 0 and t["nonce"] != lst[k - 1]["nonce"] + 1:
                break
            prev.append(len(txs) - 1 if k > 0 else -1)
            txs.append(t)
    return txs, prev


def coz(mp, limit=60, start_ids=None):
    txs, prev = model(mp)
    n = len(txs)
    if n == 0:
        return {"fee": 0, "txs": [], "optimal": True}
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    h.setOptionValue("time_limit", float(limit))
    h.setOptionValue("mip_rel_gap", 0.0)
    h.setOptionValue("mip_abs_gap", 0.5)  # ücretler tam sayı: 1'den küçük fark = optimum
    h.setOptionValue("threads", 1)
    inf = highspy.kHighsInf
    fees = np.array([float(t["fee"]) for t in txs])
    lp = highspy.HighsLp()
    lp.num_col_ = n
    lp.col_cost_ = -fees
    lp.col_lower_ = np.zeros(n)
    lp.col_upper_ = np.ones(n)
    lp.integrality_ = [highspy.HighsVarType.kInteger] * n
    rows = []  # (indices, values, lo, hi)
    rows.append((list(range(n)), [float(t["gas"]) for t in txs], -inf, float(mp["gasLimit"])))
    for i, p in enumerate(prev):
        if p >= 0:
            rows.append(([i, p], [1.0, -1.0], -inf, 0.0))
    groups = {}
    for i, t in enumerate(txs):
        if t.get("conflict"):
            groups.setdefault(t["conflict"], []).append(i)
    for g in groups.values():
        if len(g) > 1:
            rows.append((g, [1.0] * len(g), -inf, 1.0))
    starts, idx, val, lo, hi = [], [], [], [], []
    for ix, vs, l, u in rows:
        starts.append(len(idx)); idx += ix; val += vs; lo.append(l); hi.append(u)
    lp.num_row_ = len(rows)
    lp.row_lower_ = np.array(lo); lp.row_upper_ = np.array(hi)
    lp.a_matrix_.format_ = highspy.MatrixFormat.kRowwise
    lp.a_matrix_.start_ = np.array(starts + [len(idx)], dtype=np.int32)
    lp.a_matrix_.index_ = np.array(idx, dtype=np.int32)
    lp.a_matrix_.value_ = np.array(val)
    lp.a_matrix_.num_col_ = n; lp.a_matrix_.num_row_ = len(rows)
    h.passModel(lp)
    if start_ids:
        s = set(start_ids)
        sol = highspy.HighsSolution()
        sol.col_value = [1.0 if t["id"] in s else 0.0 for t in txs]
        sol.value_valid = True
        try: h.setSolution(sol)
        except Exception: pass
    h.run()
    st = h.getModelStatus()
    x = h.getSolution().col_value
    if not x:
        return {"fee": 0, "txs": [], "optimal": False}
    chosen = [txs[i] for i in range(n) if x[i] > 0.5]
    return {"fee": sum(t["fee"] for t in chosen), "txs": [t["id"] for t in chosen],
            "optimal": st == highspy.HighsModelStatus.kOptimal}


if __name__ == "__main__":
    if sys.argv[1] == "--sunucu":
        print(json.dumps({"hazir": True}), flush=True)
        for line in sys.stdin:
            line = line.rstrip("\n")
            if not line.strip():
                continue
            try:
                parts = line.split("\t")
                start = parts[2].split(",") if len(parts) > 2 and parts[2] else None
                out = coz(json.load(open(parts[0], encoding="utf-8")), float(parts[1]), start)
            except Exception as e:  # noqa
                out = {"hata": str(e)}
            print(json.dumps(out), flush=True)
    else:
        mp = json.load(open(sys.argv[1], encoding="utf-8"))
        print(json.dumps(coz(mp, 60)))
