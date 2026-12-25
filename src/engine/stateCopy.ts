// 対戦状態 G の複製（一手戻す用）。
// エンジンの cloneGameState は JSON 経由で、「ターン終了時に…」の予約（G._pendingTurnEnd の self）などが指す
// カードが盤面のカードと別物になる。ここでは参照関係を保ったまま複製する（同じカードは複製後も同じ1個）。
// カードの base（全カード共通データ）と player.meta（デッキ定義）は変わらないので共有する。
const SHARED = new Set(['base', 'meta']);

// 対戦の中身ではないもの（登録デッキ・画面の設定・CPUの思考メモ）。戻す時も今の値を残す。
const KEEP_LIVE = new Set([
  'customDecks', '_customSeq', 'sel', 'names', 'firstPref', 'builder', 'log', 'aiOn', 'cpuMode', 'cpuStrength',
  '_puctCap', '_lastPuctOpt', '_tab', '_sideOpen', '_hints', '_aiIntent',
]);

function copy(v: any, seen: Map<any, any>): any {
  if (v === null || typeof v !== 'object') return v;
  const hit = seen.get(v);
  if (hit) return hit;
  if (Array.isArray(v)) {
    const a: any[] = [];
    seen.set(v, a);
    for (const x of v) a.push(copy(x, seen));
    return a;
  }
  if (v instanceof Set || v instanceof Map) {
    const out: any = v instanceof Set ? new Set() : new Map();
    seen.set(v, out);
    if (v instanceof Set) for (const x of v) out.add(copy(x, seen));
    else for (const [k, x] of v) out.set(copy(k, seen), copy(x, seen));
    return out;
  }
  const o: any = {};
  seen.set(v, o);
  for (const k of Object.keys(v)) o[k] = SHARED.has(k) ? v[k] : copy(v[k], seen);
  return o;
}

export function copyState(G: any): Record<string, any> {
  const seen = new Map();
  const out: Record<string, any> = {};
  for (const k of Object.keys(G)) if (!KEEP_LIVE.has(k)) out[k] = copy(G[k], seen);
  return out;
}

// copyState の結果を G に流し込む（G 自体は同じオブジェクトのまま中身だけ替える）。
// ★渡した状態はそのまま対戦の実体になる＝同じ複製を2回使わないこと。
export function restoreState(G: any, saved: Record<string, any>): void {
  for (const k of Object.keys(G)) if (!KEEP_LIVE.has(k) && !(k in saved)) delete G[k];
  Object.assign(G, saved);
}
