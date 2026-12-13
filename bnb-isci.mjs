// bnb.mjs'yi ayrı iş parçacığında çalıştırır: uzun (3000 ms) çözüm ana döngüyü ve gönderimleri bloklamasın.
import { parentPort } from 'node:worker_threads';
import { solve } from './bnb.mjs';

parentPort.on('message', ({ id, mp, ms }) => {
  try {
    const r = solve(mp, { timeLimitMs: ms });
    parentPort.postMessage({ id, fee: r.fee, ids: r.ids, optimal: r.optimal, ms: r.ms, nodes: r.nodes });
  } catch (e) {
    parentPort.postMessage({ id, hata: e.message });
  }
});
