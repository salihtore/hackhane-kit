// Kesin çözücü: Lagrange (çakışma çarpanları) + zincir zarfı kesirli sırt çantası sınırı ile dal-sınır.
// Kullanım: import { solve } from './bnb.mjs'; const { fee, ids } = solve(mempool);

export function solve(mp, opts = {}) {
  const timeLimit = opts.timeLimitMs ?? 5000;
  const t0 = performance.now();
  const cap0 = mp.gasLimit;

  // --- zincirler (nonce boşluğunda kes) ---
  const bySender = new Map();
  for (const t of mp.txs) {
    let a = bySender.get(t.sender);
    if (!a) bySender.set(t.sender, (a = []));
    a.push(t);
  }
  const tagId = new Map();
  const chains = []; // her biri: {txs, gas[], fee[], tag[]}
  for (const lst of bySender.values()) {
    lst.sort((a, b) => a.nonce - b.nonce);
    const c = [];
    for (let k = 0; k < lst.length; k++) {
      if (k > 0 && lst[k].nonce !== lst[k - 1].nonce + 1) break;
      c.push(lst[k]);
    }
    chains.push(c);
  }
  for (const c of chains) for (const t of c) if (t.conflict && !tagId.has(t.conflict)) tagId.set(t.conflict, tagId.size);
  const S = chains.length, T = tagId.size;
  const gas = chains.map(c => c.map(t => t.gas));
  const fee = chains.map(c => c.map(t => t.fee));
  const tag = chains.map(c => c.map(t => (t.conflict ? tagId.get(t.conflict) : -1)));
  const len = chains.map(c => c.length);
  // ön ek toplamları
  const PG = gas.map(g => { const p = [0]; for (const x of g) p.push(p[p.length - 1] + x); return p; });
  const PF = fee.map(f => { const p = [0]; for (const x of f) p.push(p[p.length - 1] + x); return p; });
  // çakışma etiketi -> (sender, pozisyon) listesi
  const tagOcc = Array.from({ length: T }, () => []);
  for (let s = 0; s < S; s++) for (let k = 0; k < len[s]; k++) if (tag[s][k] >= 0) tagOcc[tag[s][k]].push([s, k]);
  // ön ek içinde aynı etiket iki kez varsa o ön ek geçersiz: maxLen
  const selfCap = new Array(S);
  for (let s = 0; s < S; s++) {
    const seen = new Set(); let k = 0;
    for (; k < len[s]; k++) { const g = tag[s][k]; if (g >= 0) { if (seen.has(g)) break; seen.add(g); } }
    selfCap[s] = k;
  }

  // --- zarf (concave hull) segmentleri, verilen ücret dizisiyle ---
  function hullSegs(s, cap, lam) {
    // ön ek noktaları (gas, fee') ; üst zarfın artan kısmı
    const pts = [[0, 0]];
    let g = 0, f = 0;
    for (let k = 0; k < cap; k++) {
      g += gas[s][k]; f += fee[s][k] - (tag[s][k] >= 0 ? lam[tag[s][k]] : 0);
      pts.push([g, f, k + 1]);
    }
    const h = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      while (h.length >= 2) {
        const a = h[h.length - 2], b = h[h.length - 1];
        // b, a-p doğrusunun altında ya da üzerindeyse at
        if ((b[1] - a[1]) * (p[0] - a[0]) <= (p[1] - a[1]) * (b[0] - a[0])) h.pop(); else break;
      }
      h.push(p);
    }
    const segs = [];
    for (let i = 1; i < h.length; i++) {
      const dg = h[i][0] - h[i - 1][0], df = h[i][1] - h[i - 1][1];
      if (df <= 0) break;
      segs.push({ s, cap, dg, df, r: df / dg });
    }
    return segs;
  }

  // kök sınırı (tüm zincirler açık) + kesirli çözümden alt gradyan
  function rootBound(lam, wantX) {
    const all = [];
    for (let s = 0; s < S; s++) for (const sg of hullSegs(s, selfCap[s], lam)) all.push(sg);
    all.sort((a, b) => b.r - a.r);
    let rem = cap0, val = 0;
    const take = new Float64Array(S * 0 + 1); // yer tutucu
    const frac = []; // [segment, oran]
    for (const sg of all) {
      if (rem <= 0) break;
      if (sg.dg <= rem) { rem -= sg.dg; val += sg.df; frac.push([sg, 1]); }
      else { const a = rem / sg.dg; val += sg.df * a; rem = 0; frac.push([sg, a]); }
    }
    for (let c = 0; c < T; c++) val += lam[c];
    if (!wantX) return val;
    // x_i: zincirdeki kümülatif gaz üzerinden
    const usedGas = new Float64Array(S);
    for (const [sg, a] of frac) usedGas[sg.s] += sg.dg * a;
    const sub = new Float64Array(T).fill(1);
    for (let s = 0; s < S; s++) {
      let g = usedGas[s];
      for (let k = 0; k < selfCap[s] && g > 1e-9; k++) {
        const x = Math.min(1, g / gas[s][k]); g -= gas[s][k];
        if (tag[s][k] >= 0) sub[tag[s][k]] -= x;
      }
    }
    return [val, sub];
  }

  // --- açgözlü başlangıç çözümü ---
  let best = -1, bestLen = null, foundAt = 0;
  const onImprove = opts.onImprove;
  function report() { foundAt = performance.now() - t0; if (onImprove) { const ids = []; for (let s = 0; s < S; s++) for (let k = 0; k < bestLen[s]; k++) ids.push(chains[s][k].id); onImprove(best, ids, foundAt); } }
  function greedy(lam) {
    const segs = [];
    for (let s = 0; s < S; s++) for (const sg of hullSegs(s, selfCap[s], lam)) segs.push(sg);
    segs.sort((a, b) => b.r - a.r);
    const L = new Int32Array(S), used = new Uint8Array(T);
    let rem = cap0;
    // segmentleri sırayla: zincir şu an segment başındaysa ve sığıyorsa al
    const pos = new Int32Array(S);
    for (const sg of segs) {
      const s = sg.s;
      // segmentin bittiği uzunluk
      let k = pos[s], g = 0;
      const end = (() => { let gg = 0, kk = pos[s]; while (kk < selfCap[s] && gg < sg.dg) { gg += gas[s][kk]; kk++; } return kk; })();
      if (end === pos[s]) continue;
      let ok = PG[s][end] - PG[s][pos[s]] <= rem;
      for (let j = pos[s]; ok && j < end; j++) if (tag[s][j] >= 0 && used[tag[s][j]]) ok = false;
      if (!ok) { pos[s] = 1e9; continue; } // bu zinciri kapat
      for (let j = pos[s]; j < end; j++) if (tag[s][j] >= 0) used[tag[s][j]] = 1;
      rem -= PG[s][end] - PG[s][pos[s]]; pos[s] = end; L[s] = end;
    }
    // kalan kapasiteyle tek tek uzat
    let improved = true;
    while (improved) {
      improved = false; let bs = -1, bf = 0;
      for (let s = 0; s < S; s++) {
        const k = L[s]; if (k >= selfCap[s] || pos[s] === 1e9) continue;
        if (gas[s][k] > rem || (tag[s][k] >= 0 && used[tag[s][k]])) continue;
        if (fee[s][k] > bf) { bf = fee[s][k]; bs = s; }
      }
      if (bs >= 0) { const k = L[bs]; if (tag[bs][k] >= 0) used[tag[bs][k]] = 1; rem -= gas[bs][k]; L[bs]++; improved = true; }
    }
    let v = 0; for (let s = 0; s < S; s++) v += PF[s][L[s]];
    if (v > best) { best = v; bestLen = Array.from(L); report(); }
  }

  // --- Lagrange çarpanlarını alt gradyanla optimize et ---
  let lam = new Float64Array(T);
  greedy(lam);
  let bestLam = lam.slice(), bestUB = Infinity;
  let mu = 2;
  for (let it = 0; it < (opts.subgradIters ?? 150); it++) {
    const [ub, sub] = rootBound(lam, true);
    if (ub < bestUB - 1e-6) { bestUB = ub; bestLam = lam.slice(); } else mu *= 0.93;
    let nrm = 0; for (let c = 0; c < T; c++) { const g = (lam[c] <= 0 && sub[c] > 0) ? 0 : sub[c]; nrm += g * g; }
    if (nrm < 1e-12) break;
    const step = mu * (ub - best) / nrm;
    for (let c = 0; c < T; c++) lam[c] = Math.max(0, lam[c] - step * sub[c]);
    if (it % 10 === 9) greedy(lam);
    if (Math.floor(bestUB + 1e-6) <= best) break;
  }
  lam = bestLam;
  greedy(lam);
  const rootUB = bestUB;

  // --- (sender, cap) zarf segmentlerinin global sıralı listesi ---
  const entries = [];
  for (let s = 0; s < S; s++) for (let cp = 0; cp <= selfCap[s]; cp++) for (const sg of hullSegs(s, cp, lam)) entries.push(sg);
  entries.sort((a, b) => b.r - a.r);
  const E = entries.length;
  const eS = new Int32Array(E), eC = new Int32Array(E), eG = new Float64Array(E), eF = new Float64Array(E);
  entries.forEach((e, i) => { eS[i] = e.s; eC[i] = e.cap; eG[i] = e.dg; eF[i] = e.df; });

  // --- dallanma sırası: kök LP'de kesirli / çakışmalı göndericiler önce ---
  const order = [...Array(S).keys()];
  const nTag = tag.map(a => a.filter(x => x >= 0).length);
  // kritik oran: kökte kapasiteyi dolduran son segmentin oranı
  let rStar = 0; { let r = cap0; for (let i = 0; i < E && r > 0; i++) { if (eC[i] !== selfCap[eS[i]]) continue; r -= eG[i]; rStar = eF[i] / eG[i]; } }
  const score = new Float64Array(S).fill(1e18);
  for (let i = 0; i < E; i++) { if (eC[i] > selfCap[eS[i]]) continue; const d = Math.abs(eF[i] / eG[i] - rStar) / rStar; if (d < score[eS[i]]) score[eS[i]] = d; }
  const mode = opts.order ?? process.env.ORD ?? 'tag';
  if (mode === 'tag') order.sort((a, b) => nTag[b] - nTag[a] || PF[b][selfCap[b]] - PF[a][selfCap[a]]);
  else if (mode === 'tagcrit') order.sort((a, b) => nTag[b] - nTag[a] || score[a] - score[b]);
  else if (mode === 'cs') order.sort((a, b) => (nTag[a] ? 0 : 1) - (nTag[b] ? 0 : 1) || score[a] - score[b]);
  else order.sort((a, b) => score[a] - score[b]);
  const rank = new Int32Array(S); order.forEach((s, i) => (rank[s] = i));

  const cap = Int32Array.from(selfCap);
  const used = new Int32Array(T); // kullanım sayacı
  const L = new Int32Array(S);
  let nodes = 0, timedOut = false;

  function bound(d, rem, fixedFee) {
    // açık göndericiler: rank >= d
    let val = fixedFee, r = rem;
    for (let i = 0; i < E && r > 0; i++) {
      const s = eS[i];
      if (rank[s] < d || eC[i] !== cap[s]) continue;
      if (eG[i] <= r) { r -= eG[i]; val += eF[i]; } else { val += eF[i] * (r / eG[i]); r = 0; }
    }
    // canlı etiketler için λ
    for (let c = 0; c < T; c++) {
      if (used[c] || lam[c] === 0) continue;
      for (const [s, k] of tagOcc[c]) if (rank[s] >= d && k < cap[s]) { val += lam[c]; break; }
    }
    return val;
  }

  function dfs(d, rem, fixedFee) {
    if ((++nodes & 1023) === 0 && performance.now() - t0 > timeLimit) timedOut = true;
    if (timedOut) return;
    if (d === S) {
      if (fixedFee > best) { best = fixedFee; bestLen = Array.from(L); report(); }
      return;
    }
    const s = order[d];
    const kids = [];
    const maxK = cap[s];
    for (let k = maxK; k >= 0; k--) {
      if (PG[s][k] > rem) continue;
      // etiketleri uygula, sınırı hesapla, geri al
      const log = applyTags(s, k, d);
      L[s] = k;
      const b = bound(d + 1, rem - PG[s][k], fixedFee + PF[s][k]);
      undo(log);
      if (Math.floor(b + 1e-6) > best) kids.push([b, k]);
    }
    kids.sort((a, b) => b[0] - a[0]);
    for (const [b, k] of kids) {
      if (Math.floor(b + 1e-6) <= best) break;
      const log = applyTags(s, k, d);
      L[s] = k;
      dfs(d + 1, rem - PG[s][k], fixedFee + PF[s][k]);
      undo(log);
      if (timedOut) return;
    }
    L[s] = 0;
  }

  function applyTags(s, k, d) {
    const log = [];
    for (let j = 0; j < k; j++) {
      const c = tag[s][j]; if (c < 0) continue;
      used[c]++; log.push(-1 - c);
      for (const [s2, p] of tagOcc[c]) {
        if (s2 === s || rank[s2] <= d) continue;
        if (p < cap[s2]) { log.push(s2, cap[s2]); cap[s2] = p; }
      }
    }
    return log;
  }
  function undo(log) {
    for (let i = log.length - 1; i >= 0; ) {
      const v = log[i];
      if (v < 0) { used[-1 - v]--; i--; }
      else { cap[log[i - 1]] = v; i -= 2; } // [s2, eskiCap] çifti: log[i-1]=s2, log[i]=eskiCap
    }
  }

  dfs(0, cap0, 0);

  const ids = [];
  for (let s = 0; s < S; s++) for (let k = 0; k < bestLen[s]; k++) ids.push(chains[s][k].id);
  return { fee: best, ids, optimal: !timedOut, nodes, rootUB, foundAt, ms: performance.now() - t0 };
}