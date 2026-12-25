// CPU戦リプレイの記録と復元。盤面の「1手ごとの差分」を並べたもの（frames）を扱う。
// ★CPU の手を計算し直さない＝前後どちらへも即座に動かせて、アプリの版が変わっても同じ内容を見られる。
//
// 形: cards = 席ごとの {uid: カード番号}（開始時に1回） / frames[i] = { d: 変わった項目だけ, l: その手のログ }
// 項目のキー: g:X = G の値 / me:X・cpu:X = プレイヤーの値 / me:z:X = 置き場のカード（uidの並び）
//             c:UID = そのカードの状態（既定と違うものだけ） / atk = アタック中の2枚
type Side = 'me' | 'cpu';
const SIDES: Side[] = ['me', 'cpu'];
const ZONES = ['chars', 'hand', 'deck', 'life', 'trash'] as const;

export type FrameLog = [side: string, text: string];
export interface Frame { d: Record<string, any>; l?: FrameLog[] }
export interface FrameSet { v: 1; cards: Record<Side, Record<string, string>>; frames: Frame[] }
export type Flat = Record<string, string>; // キー → 値のJSON

// 盤面の表示に要らないもの（設定・画面・思考メモ・処理途中の関数）
const SKIP_G = new Set([
  'players', 'customDecks', '_customSeq', 'sel', 'names', 'firstPref', 'builder', 'log', 'aiOn', 'cpuMode', 'cpuStrength',
  'pendingChoice', 'promptState', 'attackSel', 'busy', 'myActable', 'inGame',
  '_hints', '_aiIntent', '_lastCpuSummary', '_planOverride', '_tab', '_sideOpen', '_sim', '_noChain', '_beliefOn',
  '_puctCap', '_lastPuctOpt', '_pendingReacts', '_fxDepth', '_drainingReacts', '_cpuLogStart', '_proxyUp', '_lastClaudeAt',
  '_lineExec', '_linePick', '_linePickR', '_lineAvoid', '_lineRec', '_lineExp', '_shape', '_evVar', '_pubHand', '_predicting',
]);
const SKIP_P = new Set(['leader', 'stage', 'meta', 'deckId', 'agent', ...ZONES]);
const SKIP_C = new Set(['uid', 'no', 'base']);

const isCard = (v: any) => !!v && typeof v === 'object' && typeof v.uid === 'number' && 'base' in v;
const ref = (_k: string, v: any) => (isCard(v) ? { $c: v.uid } : v);

function toJson(v: any): string | undefined {
  if (v === undefined || typeof v === 'function') return undefined;
  try { return JSON.stringify(v, ref); } catch { return undefined; }
}

function isDefault(k: string, v: any): boolean {
  if (v === undefined || v === null || v === false || v === 0) return true;
  return (k === 'buffs' || k === 'kwGrant') && Array.isArray(v) && !v.length;
}

// 席ごとの全カード（開始直後に1回だけ呼ぶ）
export function cardTable(G: any): FrameSet['cards'] {
  const out: FrameSet['cards'] = { me: {}, cpu: {} };
  for (const s of SIDES) {
    const P = G.players[s];
    for (const c of [P.leader, P.stage, ...ZONES.flatMap((z) => P[z] || [])]) if (c) out[s][c.uid] = c.no;
  }
  return out;
}

export function flatten(G: any, atk?: { aSide: Side; attacker: any; target: any; phase: string } | null): Flat {
  const f: Flat = {};
  const put = (k: string, v: any) => { const j = v === null ? undefined : toJson(v); if (j !== undefined) f[k] = j; }; // null は「項目なし」と同じ
  for (const k of Object.keys(G)) if (!SKIP_G.has(k)) put('g:' + k, G[k]);
  for (const s of SIDES) {
    const P = G.players[s];
    for (const k of Object.keys(P)) if (!SKIP_P.has(k)) put(`${s}:${k}`, P[k]);
    const cards: any[] = [P.leader, P.stage].filter(Boolean);
    put(`${s}:z:leader`, P.leader?.uid ?? null);
    put(`${s}:z:stage`, P.stage?.uid ?? null);
    for (const z of ZONES) { const a = (P[z] || []).filter(Boolean); put(`${s}:z:${z}`, a.map((c: any) => c.uid)); cards.push(...a); }
    for (const c of cards) {
      const dyn: Record<string, any> = {};
      for (const k of Object.keys(c)) if (!SKIP_C.has(k) && !isDefault(k, c[k]) && !(k === 'owner' && c[k] === s)) dyn[k] = c[k];
      if (Object.keys(dyn).length) put('c:' + c.uid, dyn);
    }
  }
  if (atk?.attacker && atk.target) put('atk', { a: atk.attacker.uid, t: atk.target.uid, s: atk.aSide, p: atk.phase });
  return f;
}

// prev → next で変わった項目（消えた項目は null）。何も変わらなければ null
export function diffFlat(prev: Flat, next: Flat): Record<string, string | null> | null {
  const d: Record<string, string | null> = {};
  let n = 0;
  for (const k in next) if (next[k] !== prev[k]) { d[k] = next[k]; n++; }
  for (const k in prev) if (!(k in next)) { d[k] = null; n++; }
  return n ? d : null;
}

/* ---------- 記録 ---------- */
interface RawFrame { d: Record<string, string | null>; l: FrameLog[] }
export interface RecorderMark { frames: RawFrame[]; last: Flat }

const plainText = (html: string) => String(html).replace(/<[^>]*>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();

export function createFrameRecorder(G: any) {
  const cards = cardTable(G);
  let last: Flat = flatten(G);
  let frames: RawFrame[] = [{ d: last, l: [] }]; // 0番目＝開始時の盤面
  // 直前の手に足す。作り直すのは mark が持つ配列を壊さないため
  const amend = (d: RawFrame['d'], l: FrameLog[]) => {
    const p = frames[frames.length - 1];
    frames[frames.length - 1] = { d: { ...p.d, ...d }, l: [...p.l, ...l] };
  };
  return {
    // エンジンは「盤面を変える → ログを出す」の順で動く＝ログが出た時点の盤面がその手の結果になる。
    // 盤面が変わらないログ（「パワー 5000 vs 5000」など）は直前の手の続きとして付ける
    log(g: any, atk: any, side: string, html: string) {
      const t = plainText(html);
      if (!t) return;
      const next = flatten(g, atk);
      const d = diffFlat(last, next);
      if (!d && frames.length > 1 && frames[frames.length - 1].l.length < 3) amend({}, [[side, t]]);
      else frames.push({ d: d || {}, l: [[side, t]] });
      last = next;
    },
    // ログの後の変化を直前の手に入れる（アタックの対象表示と、決着した盤面）。ほかの変化は次のログの手に入る
    amend(g: any, atk?: any) {
      const next = flatten(g, atk);
      const d = diffFlat(last, next);
      if (d) amend(d, []);
      last = next;
    },
    mark(): RecorderMark { return { frames: frames.slice(), last }; },
    rewind(m: RecorderMark) { frames = m.frames.slice(); last = m.last; },
    build(): FrameSet {
      return {
        v: 1, cards,
        frames: frames.map((f) => {
          const d: Record<string, any> = {};
          for (const k in f.d) d[k] = f.d[k] === null ? null : JSON.parse(f.d[k] as string);
          return f.l.length ? { d, l: f.l } : { d };
        }),
      };
    },
  };
}
export type FrameRecorder = ReturnType<typeof createFrameRecorder>;

/* ---------- 復元 ---------- */
// i 番目の手までの差分を重ねた項目一覧
export function valuesAt(set: FrameSet, i: number, from?: { i: number; values: Record<string, any> }): Record<string, any> {
  const start = from && from.i <= i ? from.i + 1 : 0;
  const v: Record<string, any> = start ? { ...from!.values } : {};
  for (let n = start; n <= i && n < set.frames.length; n++) {
    const d = set.frames[n].d;
    for (const k in d) if (d[k] === null) delete v[k]; else v[k] = d[k];
  }
  return v;
}

const loadedKeys = new WeakMap<object, string[]>();

// 項目一覧から盤面を組み立てて G に入れる。戻り値はアタック中の2枚（なければ null）
export function loadFrame(G: any, set: FrameSet, values: Record<string, any>, C: Record<string, any>): { aSide: Side; attacker: any; target: any; phase: string } | null {
  const byUid: Record<string, any> = {};
  const fix = (v: any): any => {
    if (!v || typeof v !== 'object') return v;
    if (typeof v.$c === 'number') return byUid[v.$c] || null;
    if (Array.isArray(v)) return v.map(fix);
    const o: any = {};
    for (const k in v) o[k] = fix(v[k]);
    return o;
  };
  for (const s of SIDES) for (const [uid, no] of Object.entries(set.cards[s])) {
    byUid[uid] = {
      uid: Number(uid), no, owner: s,
      base: C[no] || { no, name: no, type: 'CHAR', color: [], cost: 1, power: 1000, traits: [] }, // データから消えた番号でも表示は続ける
      attachedDon: 0, rested: false, summonedTurn: 0, buffs: [], kwGrant: [], frozen: false,
    };
  }
  for (const k in values) if (k.startsWith('c:') && byUid[k.slice(2)]) Object.assign(byUid[k.slice(2)], fix(values[k]));

  const players: any = {};
  for (const s of SIDES) {
    const P: any = { id: s, don: { active: 0, rested: 0 }, donMax: 10, meta: {} };
    for (const k in values) if (k.startsWith(s + ':') && !k.startsWith(s + ':z:')) P[k.slice(s.length + 1)] = fix(values[k]);
    P.leader = byUid[values[`${s}:z:leader`]] || null;
    P.stage = byUid[values[`${s}:z:stage`]] || null;
    for (const z of ZONES) P[z] = (values[`${s}:z:${z}`] || []).map((u: number) => byUid[u]).filter(Boolean);
    players[s] = P;
  }

  for (const k of loadedKeys.get(G) || []) delete G[k];
  const keys: string[] = [];
  for (const k in values) if (k.startsWith('g:')) { G[k.slice(2)] = fix(values[k]); keys.push(k.slice(2)); }
  loadedKeys.set(G, keys);
  Object.assign(G, { players, inGame: true, busy: false, myActable: false, attackSel: null, pendingChoice: null, promptState: null });

  const a = values.atk;
  return a && byUid[a.a] && byUid[a.t] ? { aSide: a.s, attacker: byUid[a.a], target: byUid[a.t], phase: a.p } : null;
}

// ターンが変わる手の番号（ターン送り用）
export function turnStarts(set: FrameSet): number[] {
  const out: number[] = [];
  set.frames.forEach((f, i) => { if (i === 0 || (f.d['g:turnSeq'] !== undefined && f.d['g:turnSeq'] !== null)) out.push(i); });
  return out;
}
