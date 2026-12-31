import { runBacktest, scan, adjusted } from './core/backtest.js';
let M; globalThis.onmessage = ({ data: { id, op, cfg, market, runs, A, B, split } }) => {
  try {
    if (op === 'market') { M = market; M.adj = Object.fromEntries(Object.entries(M.bars).map(([k, b]) => [k, adjusted(b)])); return postMessage({ id, ok: true }); }
    M.memo = undefined; if (op === 'run') return postMessage({ id, ok: true, res: runs.map((c) => runBacktest(c, M)) });
    if (op === 'scan') return postMessage({ id, ok: true, res: scan(cfg, M, A, B, split, (k, n) => k % 5 === 0 && postMessage({ id, progress: k / n })) });
  } catch (e) { postMessage({ id, ok: false, error: e.message }); }
};
