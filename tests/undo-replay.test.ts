// 一手戻す（src/net/undo.ts）と CPU戦リプレイの記録・復元（src/engine/frames.ts）を、実エンジンの CPU 対戦で検証する。
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createEngine } from '../src/engine/bootstrap';
import { makeReactAdapter } from '../src/engine/reactAdapter';
import { useEngineStore } from '../src/state/engineStore';
import { useNetStore } from '../src/state/netStore';
import { copyState, restoreState } from '../src/engine/stateCopy';
import { canUndo, clearUndo, markUndoPoint, undoOnce, useUndoStore } from '../src/net/undo';
import { beginCpuRecording, cpuRecordingMark, endCpuRecording, lastCpuReplay, recordCpuInput } from '../src/net/cpuRecorder';
import { createFrameRecorder, flatten, loadFrame, turnStarts, valuesAt } from '../src/engine/frames';
import { autoAnswer } from './_lockstep-helpers';

// 演出の待ち時間（アダプタの setTimeout）を無くし、描き直しは即時にする
const realTimeout = globalThis.setTimeout;
beforeAll(() => {
  (globalThis as any).setTimeout = (cb: any) => { setImmediate(cb); return 0; };
  (globalThis as any).requestAnimationFrame = (cb: any) => { cb(); return 0; };
});
afterAll(() => { globalThis.setTimeout = realTimeout; delete (globalThis as any).requestAnimationFrame; });

const tick = () => new Promise<void>((r) => setImmediate(r));
let engine: any;
const S = () => useEngineStore.getState();

function boot(seed: number, a: string, b: string, solo = false) {
  clearUndo(); endCpuRecording();
  useNetStore.getState().resetNet();
  useNetStore.getState().setSolo(solo);
  engine = createEngine({ ui: makeReactAdapter(useEngineStore), timers: 'immediate', aiOn: false });
  useEngineStore.setState({ engine, muted: true, prompt: null, pick: null, end: null, atk: null, logs: [], fxQueue: [] });
  engine.G.firstPref = 'me';
  engine.seedRng(seed);
  void engine.startGame(a, b, solo ? { cpuHuman: true } : undefined);
  if (!solo) beginCpuRecording(engine, { seed, firstPref: 'me', deckIds: { me: a, cpu: b }, deckNames: { me: a, cpu: b }, playerName: 'テスト' });
}

const seat = () => useNetStore.getState().mySeat;
const idle = () => {
  const G = engine.G;
  if (useNetStore.getState().solo && G.inGame) useNetStore.getState().setMySeat(G.active); // SoloSeat の代わり
  return G.active === seat() && G.myActable && !G.busy && !G.attackSel && !G.promptState && !G.pendingChoice && !S().prompt;
};

// 人間の入力待ちを片づけながら「何もしていない自分のターン」か決着まで進める
async function settle(max = 5000): Promise<boolean> {
  for (let i = 0; i < max; i++) {
    if (engine.G.winner) return false;
    const p: any = S().prompt;
    if (p) { p.onPick(autoAnswer(p)); await tick(); continue; }
    if (engine.G.attackSel && engine.G.active === seat()) {
      const at = engine.G.attackSel.attacker; const t = engine.legalTargets(seat(), at)[0];
      if (t) void engine.declareAttack(at, t); else engine.cancelAttackSel(); // 途中の質問はこのループが答えるので待たない
      await tick(); continue;
    }
    if (idle()) { await tick(); if (idle()) return true; }
    await tick();
  }
  throw new Error('進行が止まった');
}

type Act = { t: 'play' | 'menu' | 'endTurn'; uid?: number };
function choose(used: Set<number>): Act {
  const P = engine.G.players[seat()];
  const h = P.hand.find((c: any) => { try { return engine.handPlayable(c); } catch { return false; } });
  if (h && !used.has(h.uid)) return { t: 'play', uid: h.uid };
  const at = [P.leader, ...P.chars].find((c: any) => { try { return !used.has(c.uid) && engine.canCardAttack(c) && engine.legalTargets(seat(), c).length > 0; } catch { return false; } });
  return at ? { t: 'menu', uid: at.uid } : { t: 'endTurn' };
}
// 画面と同じ順番: 印を付ける → 記録 → 適用
async function apply(a: Act): Promise<boolean> {
  const G = engine.G;
  if (a.t !== 'endTurn') G.busy = true; // interaction.ts の runExclusive と同じ
  markUndoPoint(engine);
  recordCpuInput(a as any);
  const run = a.t === 'endTurn' ? engine.uiEndTurn(seat())
    : Promise.resolve(a.t === 'play' ? engine.tryPlayHand(engine.findCard(a.uid)) : engine.openOwnMenu(engine.findCard(a.uid))).finally(() => { G.busy = false; });
  let done = false; void Promise.resolve(run).catch(() => {}).then(() => { done = true; });
  const live = await settle();
  for (let i = 0; i < 50 && !done; i++) await tick();
  return live;
}
const full = () => engine.canonGameState() + '|' + engine.rngState();

describe('一手戻す', () => {
  beforeEach(() => { clearUndo(); });

  for (const [name, solo, a, b] of [['CPU対戦', false, 'teach', 'hancock'], ['1人回し', true, 'hancock', 'teach']] as const) {
    it(`${name}: 戻すと完全に元の状態になり、同じ操作なら同じ結果になる`, async () => {
      boot(4242, a, b, solo);
      expect(await settle()).toBe(true);
      let used = new Set<number>(), undone = 0;
      for (let step = 0; step < 60 && engine.G.turnSeq < 9; step++) { // 決着の前で止める（決着後は戻せない）
        const act = choose(used);
        const before = full(), seatBefore = seat();
        const live = await apply(act);
        if (!live) break;
        const after = full();
        if (after !== before) {
          expect(canUndo(engine)).toBe(true);
          expect(undoOnce(engine)).toBe(true);
          expect(idle()).toBe(true);
          expect(seat()).toBe(seatBefore);
          expect(full()).toBe(before);
          expect(await apply(act)).toBe(true); // 同じ操作をもう一度
          expect(full()).toBe(after);
          undone++;
        }
        if (act.t === 'endTurn') used = new Set(); else used.add(act.uid!);
      }
      expect(undone).toBeGreaterThan(10);
      // まとめて最初まで戻せる
      let n = 0; while (undoOnce(engine)) n++;
      expect(n).toBeGreaterThan(5);
      expect(useUndoStore.getState().count).toBe(0);
      expect(engine.G.turnSeq).toBe(1);
      expect(canUndo(engine)).toBe(false);
    }, 8000);
  }

  it('オンライン・観戦・リプレイ中・相手のターンでは使えない', async () => {
    boot(7, 'teach', 'hancock');
    await settle();
    await apply({ t: 'endTurn' });
    expect(canUndo(engine)).toBe(true);
    for (const set of [(v: boolean) => useNetStore.getState().setMode(v ? 'online' : 'offline'), useNetStore.getState().setSpectating, useNetStore.getState().setReplayActive]) {
      set(true); expect(canUndo(engine)).toBe(false); expect(undoOnce(engine)).toBe(false); set(false);
    }
    engine.G.active = 'cpu'; expect(canUndo(engine)).toBe(false); engine.G.active = 'me';
    engine.G.busy = true; expect(canUndo(engine)).toBe(false); engine.G.busy = false;
    expect(canUndo(engine)).toBe(true);
  }, 8000);

  it('ターン終了時の予約が指すカードは、戻した後も盤面のカードと同じもの', async () => {
    boot(7, 'teach', 'hancock');
    await settle();
    const G = engine.G, L = G.players.me.leader;
    G._pendingTurnEnd = [{ side: 'me', fx: [], self: L }];
    const s = copyState(G);
    L.rested = !L.rested;
    restoreState(G, s);
    expect(G.players.me.leader).not.toBe(L);
    expect(G._pendingTurnEnd[0].self).toBe(G.players.me.leader);
    expect(G.players.me.leader.base).toBe(L.base);
    expect(G.players.me.leader.rested).toBe(!L.rested);
  }, 8000);

  it('戻した手は記録からも消える', async () => {
    boot(99, 'teach', 'hancock');
    await settle();
    const m0 = cpuRecordingMark()!;
    await apply({ t: 'endTurn' });
    const m1 = cpuRecordingMark()!;
    expect(m1.seq).toBeGreaterThan(m0.seq);
    expect(m1.frames.frames.length).toBeGreaterThan(m0.frames.frames.length);
    undoOnce(engine);
    const m2 = cpuRecordingMark()!;
    expect(m2.seq).toBe(m0.seq);
    expect(m2.frames.frames.length).toBe(m0.frames.frames.length);
    expect(m2.frames.last).toEqual(m0.frames.last);
  }, 8000);
});

describe('CPU戦リプレイの記録と復元', () => {
  it('決着まで記録し、どの手も単独で復元できる', async () => {
    boot(31337, 'teach', 'hancock');
    let atEnd: any = null;
    const unsub = useEngineStore.subscribe((s) => { if (s.end && !atEnd) atEnd = flatten(engine.G, s.atk as any); });
    let used = new Set<number>();
    if (await settle()) for (let i = 0; i < 400; i++) {
      const act = choose(used);
      if (!(await apply(act))) break;
      if (act.t === 'endTurn') used = new Set(); else used.add(act.uid!);
    }
    unsub();
    expect(engine.G.winner).toBeTruthy();
    for (let i = 0; i < 20 && !lastCpuReplay(); i++) await tick();
    const rep = lastCpuReplay()!;
    expect(rep.winner).toBe(engine.G.winner === 'me' ? 'host' : 'guest');
    const set = JSON.parse(JSON.stringify(rep.frames)); // 保存して読み直した形
    expect(set.frames.length).toBeGreaterThan(40);
    expect(JSON.stringify(set).length).toBeLessThan(500000);

    const last = set.frames.length - 1;
    const G2: any = {};
    loadFrame(G2, set, valuesAt(set, last), engine.C);
    expect(flatten(G2, loadFrame(G2, set, valuesAt(set, last), engine.C) as any)).toEqual(atEnd); // 最後の手＝決着した瞬間の盤面
    expect(G2.players.me.leader.base).toBe(engine.C[G2.players.me.leader.no]);

    // 途中から進めても、最初から組み立てても同じ。カードの総数は51枚×2（処理中のカードを除く）
    let cur = { i: -1, values: {} as any };
    for (let i = 0; i <= last; i++) {
      cur = { i, values: valuesAt(set, i, cur.i >= 0 ? cur : undefined) };
      if (i % 7 === 0) expect(cur.values).toEqual(valuesAt(set, i));
      const atk = loadFrame(G2, set, cur.values, engine.C);
      for (const s of ['me', 'cpu']) {
        const P = G2.players[s];
        const n = 1 + (P.stage ? 1 : 0) + P.chars.length + P.hand.length + P.deck.length + P.life.length + P.trash.length;
        expect(n).toBeGreaterThanOrEqual(45); expect(n).toBeLessThanOrEqual(51); // デッキの上を見ている途中などは減る
        for (const c of [P.leader, ...P.chars]) expect(() => engine.power(c)).not.toThrow();
      }
      if (atk) expect(atk.attacker.base).toBeTruthy();
    }
    const t = turnStarts(set);
    expect(t.length).toBeGreaterThan(5);
    expect(set.frames.some((f: any) => f.l?.length)).toBe(true);
  }, 8000);

  it('ログが出た時点の盤面を1手にし、控え（mark）は後の記録で変わらない', () => {
    const card = (uid: number) => ({ uid, no: 'X-' + uid, owner: 'me', base: {}, rested: false, attachedDon: 0, buffs: [], kwGrant: [] });
    const P = (u: number) => ({ leader: card(u), stage: null, chars: [], hand: [], deck: [], life: [], trash: [], don: { active: 0, rested: 0 } });
    const G: any = { turnSeq: 1, players: { me: P(1), cpu: P(2) } };
    const L = G.players.me.leader;
    const r = createFrameRecorder(G);
    const m = r.mark();
    const text = () => r.build().frames.map((f) => (f.l || []).map((x) => x[1]).join('/'));
    // 盤面の変化は、その後に出たログの手に入る（前の手に先回りして出ない）
    L.attachedDon = 1; r.log(G, null, 'me', '<b>ナミ</b>にドン &amp; 1枚');
    L.rested = true; r.log(G, null, 'me', 'アタック');
    r.amend(G, { aSide: 'me', attacker: L, target: G.players.cpu.leader, phase: '' }); // アタックの対象表示は同じ手
    r.log(G, { aSide: 'me', attacker: L, target: G.players.cpu.leader, phase: '' }, 'me', 'パワー 1 vs 1'); // 盤面が変わらないログも同じ手
    G.turnSeq = 2; r.log(G, null, 'cpu', 'CPUのターン');
    expect(text()).toEqual(['', 'ナミにドン & 1枚', 'アタック/パワー 1 vs 1', 'CPUのターン']);
    const f = r.build().frames;
    expect(f[1].d).toEqual({ 'c:1': { attachedDon: 1 } });
    expect(f[2].d).toMatchObject({ 'c:1': { attachedDon: 1, rested: true }, atk: { a: 1, t: 2 } });
    expect(f[3].d).toEqual({ 'g:turnSeq': 2, atk: null });
    expect(turnStarts(r.build())).toEqual([0, 3]);
    r.rewind(m); G.turnSeq = 1; L.attachedDon = 0;
    r.log(G, null, 'me', '別の手');
    expect(text()).toEqual(['', '別の手']);
    expect(r.build().frames[0].d['c:1']).toBeUndefined();
  });
});
