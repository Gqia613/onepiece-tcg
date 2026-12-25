// CPU戦リプレイの再生操作（src/net/frameReplay.ts）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEngine } from '../src/engine/bootstrap';
import { makeReactAdapter } from '../src/engine/reactAdapter';
import { createFrameRecorder } from '../src/engine/frames';
import { useEngineStore } from '../src/state/engineStore';
import { useNetStore } from '../src/state/netStore';
import { frameFlip, framePlay, frameSeek, frameSpeed, frameStep, frameTurn, startFrameReplay, stopFrameReplay, useFrameReplay } from '../src/net/frameReplay';

let engine: any;
const st = () => useFrameReplay.getState();

// 5手の短い記録（3ターン）を作る
function sample() {
  const card = (uid: number, no: string, owner: string) => ({ uid, no, owner, base: engine.C[no], attachedDon: 0, rested: false, summonedTurn: 0, buffs: [], kwGrant: [], frozen: false });
  const P = (o: string, u: number, L: string): any => ({ id: o, isCPU: o === 'cpu', leader: card(u, L, o), stage: null, chars: [], hand: [card(u + 1, 'OP01-016', o)], deck: [], life: [], trash: [], don: { active: 0, rested: 0 }, donMax: 10 });
  const G: any = { active: 'me', turnSeq: 1, turnDisp: 1, winner: null, players: { me: P('me', 1, 'OP01-001'), cpu: P('cpu', 11, 'OP11-041') } };
  const r = createFrameRecorder(G);
  const step = (side: string, text: string, fn: () => void) => { fn(); r.log(G, null, side, text); };
  step('me', '「ナミ」を登場', () => { G.players.me.chars.push(G.players.me.hand.pop()); });
  step('cpu', 'ターン2', () => { G.active = 'cpu'; G.turnSeq = G.turnDisp = 2; });
  step('me', 'ターン3', () => { G.active = 'me'; G.turnSeq = G.turnDisp = 3; });
  step('me', 'アタック', () => { G.players.me.leader.rested = true; G.winner = 'me'; });
  return { names: { host: 'みかた', guest: '黒(CPU)' }, frames: JSON.parse(JSON.stringify(r.build())), winner: 'host' as const, reason: 'ライフ0' };
}

beforeEach(() => {
  vi.useFakeTimers();
  engine = createEngine({ ui: makeReactAdapter(useEngineStore), timers: 'real', aiOn: false });
  useEngineStore.setState({ engine, muted: true });
  useNetStore.getState().resetNet();
});
afterEach(() => { stopFrameReplay(); vi.useRealTimers(); });

describe('CPU戦リプレイの再生', () => {
  it('自動で1手ずつ進み、最後で止まって結果を出す', () => {
    startFrameReplay(sample());
    expect(useNetStore.getState().replayActive).toBe(true);
    expect(st()).toMatchObject({ active: true, playing: true, idx: 0, total: 5, turn: 1 });
    vi.advanceTimersByTime(1400);
    expect(st()).toMatchObject({ idx: 1, text: '「ナミ」を登場', result: '' });
    expect(engine.G.players.me.chars.map((c: any) => c.no)).toEqual(['OP01-016']);
    frameSpeed(4);
    vi.advanceTimersByTime(1400);
    expect(st()).toMatchObject({ idx: 4, playing: false, result: 'みかたの勝ち（ライフ0）' });
    vi.advanceTimersByTime(5000);
    expect(st().idx).toBe(4);
    framePlay(); // 最後から再生＝最初に戻る
    expect(st()).toMatchObject({ idx: 0, playing: true });
  });
  it('1手戻る・ターン送り・つまみは止めて動き、範囲の外へは出ない', () => {
    startFrameReplay(sample());
    frameSeek(3);
    expect(st()).toMatchObject({ idx: 3, playing: false, turn: 3 });
    vi.advanceTimersByTime(5000);
    expect(st().idx).toBe(3);
    frameStep(-1); expect(st().idx).toBe(2);
    frameTurn(-1); expect(st()).toMatchObject({ idx: 0, turn: 1 });
    expect(engine.G.players.me.chars).toHaveLength(0); // 登場の前に戻っている
    expect(engine.G.players.me.hand).toHaveLength(1);
    frameStep(-1); expect(st().idx).toBe(0);
    frameTurn(1); expect(st().idx).toBe(2);
    frameTurn(1); expect(st().idx).toBe(3);
    frameTurn(1); expect(st().idx).toBe(4);
    frameStep(1); expect(st().idx).toBe(4);
    frameSeek(999); expect(st().idx).toBe(4);
  });
  it('視点の入れ替えと、終了後の後片付け', () => {
    startFrameReplay(sample(), '/battle');
    expect(st().exitTo).toBe('/battle');
    frameFlip(); expect(useNetStore.getState().mySeat).toBe('cpu');
    stopFrameReplay();
    expect(useNetStore.getState()).toMatchObject({ replayActive: false, mySeat: 'me', names: null });
    expect(st().active).toBe(false);
    expect(engine.G.inGame).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(st().idx).toBe(0);
  });
});
