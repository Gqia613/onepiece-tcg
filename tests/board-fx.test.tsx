// @vitest-environment happy-dom
// カード演出（登場・アタック・KO）: 実エンジンでアタックを起こし、結果ごとに合った演出が出ること。
// ON/OFF で対戦の状態が変わらないこと。隠した実物のカードが必ず戻り、演出の部品が残らないこと。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createEngine } from '../src/engine/bootstrap';
import { headlessAdapter } from '../src/engine/ui-adapter';
import { makeReactAdapter } from '../src/engine/reactAdapter';
import { useEngineStore } from '../src/state/engineStore';
import Battle from '../src/screens/Battle';

vi.setConfig({ testTimeout: 20000 }); // 実際の待ち時間で動かすので1件に数秒かかる
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const VISUAL = ['render', 'log', 'flog', 'floatOn', 'animClass', 'spawnAt', 'shakeScreen', 'showAtkAnnounce', 'clearAtkAnnounce', 'sfx'] as const;
let engine: any;
let pushed: any[] = [];
let seen: string[] = []; // 演出の層に足された部品のクラス

// 演出の層と、そこへ足された部品にだけ Web Animations があることにする（happy-dom には無い）。
// Element.prototype に足すと framer もそれを使おうとして壊れる
const giveAnimate = (stage: any) => {
  const noop = () => ({});
  stage.animate = noop;
  const append = stage.appendChild.bind(stage);
  stage.appendChild = (n: any) => { for (const e of [n, ...n.querySelectorAll('*')]) e.animate = noop; seen.push(n.getAttribute('class') || ''); return append(n); };
};
const until = async (ok: () => boolean) => { for (let i = 0; i < 300 && !ok(); i++) await wait(20); };

async function setup(fx: boolean, timers: 'real' | 'immediate' = 'real') {
  const real: any = makeReactAdapter(useEngineStore as any);
  const ui: any = { ...headlessAdapter() };
  for (const k of VISUAL) ui[k] = real[k];
  engine = createEngine({ ui, timers, aiOn: false });
  engine.seedRng?.(7);
  void engine.startGame('lucy', 'enel', { cpuHuman: true });
  const G = engine.G;
  await until(() => G.inGame && G.myActable && !G.busy);
  for (const s of ['me', 'cpu']) { G.players[s].hand = []; G.players[s].chars = []; G.players[s].leader.rested = false; }
  pushed = []; seen = [];
  const push = useEngineStore.getState().pushFx;
  act(() => {
    useEngineStore.setState({
      engine, version: 1, prompt: null, pick: null, atk: null, end: null, fxQueue: [], logs: [], muted: true, battleFx: fx,
      pushFx: (e: any) => { pushed.push(e); push(e); },
    });
  });
  render(<MemoryRouter initialEntries={['/battle/play']}><Battle /></MemoryRouter>);
  giveAnimate(document.querySelector('.fxstage'));
  return G;
}
const addChar = async (side: 'me' | 'cpu', power: number, rested = false) => {
  const c = engine.inst(Object.values<any>(engine.C).find((b) => b.type === 'CHAR' && !b.fx && b.power === power).no, side);
  c.owner = side; c.rested = rested; c.summonedTurn = 0;
  engine.G.players[side].chars.push(c);
  await act(async () => { useEngineStore.getState().bump(); });
  return c;
};
const attack = async (a: any, t: any) => { await act(async () => { await engine.declareAttack(a, t); await wait(20); }); };
const texts = () => pushed.filter((f) => f.type === 'float').map((f) => f.text);
const hidden = () => document.querySelectorAll('[data-fxhide]').length;
const settle = async () => { await act(async () => { await wait(1500); }); };

let orig: any;
beforeEach(() => { orig = useEngineStore.getState().pushFx; });
afterEach(() => { act(() => { useEngineStore.setState({ pushFx: orig, battleFx: true, fxQueue: [], muted: false }); }); cleanup(); });

describe('アタックの演出', () => {
  it('リーダーに命中: 突進して「−1 LIFE」。実物は戻り、部品は残らない', async () => {
    const G = await setup(true);
    await attack(G.players.me.leader, G.players.cpu.leader);
    expect(seen.some((c) => c.includes('charge'))).toBe(true);
    expect(document.querySelectorAll('.fxstage [data-uid]').length).toBe(0); // 写しに uid が残ると、攻撃線や数字の位置が実物とずれる
    await settle();
    expect(texts()).toContain('−1 LIFE');
    expect(hidden()).toBe(0);
    expect(document.querySelector('.fxstage')!.children.length).toBe(0);
  });

  it('KO: 突進のあと2つに割れて「K.O.!」', async () => {
    const G = await setup(true);
    const t = await addChar('cpu', 3000, true);
    await attack(G.players.me.leader, t);
    expect(seen.some((c) => c.includes('charge'))).toBe(true);
    expect(G.players.cpu.chars.length).toBe(0);
    await settle();
    expect(texts()).toContain('K.O.!');
    expect(seen.filter((c) => c.includes('fxcard')).length).toBe(3); // 突進する札＋割れた2枚
    expect(document.querySelector('.fxstage')!.children.length).toBe(0);
    expect(hidden()).toBe(0);
  });

  it('防いだとき: 突進して跳ね返る（割れない・ライフも減らない）', async () => {
    const G = await setup(true);
    const a = await addChar('me', 3000);
    const life = G.players.cpu.life.length;
    await attack(a, G.players.cpu.leader);
    expect(seen.some((c) => c.includes('charge'))).toBe(true);
    await settle();
    expect(texts()).toContain('GUARD');
    expect(texts()).not.toContain('−1 LIFE');
    expect(G.players.cpu.life.length).toBe(life);
    expect(seen.some((c) => c === 'fxshard')).toBe(false);
  });

  it('効果による KO（アタックではない）は、突進せずに割れる', async () => {
    await setup(true);
    const t = await addChar('cpu', 3000);
    await act(async () => { const p = engine.koCard(t, 'effect'); await p; await wait(10); });
    expect(seen.filter((c) => c.includes('fxcard')).length).toBe(2);
    expect(seen.some((c) => c.includes('charge'))).toBe(false);
    expect(texts()).toContain('K.O.!');
  });
});

describe('登場の演出', () => {
  it('盤面に出たカードを隠して写しを着地させ、終わったら実物に戻す', async () => {
    const G = await setup(true);
    const c = engine.inst(Object.values<any>(engine.C).find((b) => b.type === 'CHAR' && !b.fx && b.color[0] === '黄').no, 'me');
    // act の中では画面への反映が最後まで持ち越されるので、ここは act を使わない
    const env = globalThis as any; env.IS_REACT_ACT_ENVIRONMENT = false;
    const p = engine.summon('me', c, true); await wait(150);
    expect(hidden()).toBe(1);
    await p; await wait(1200);
    env.IS_REACT_ACT_ENVIRONMENT = true;
    expect(G.players.me.chars.length).toBe(1);
    expect(seen.some((x) => x.includes('fxcard'))).toBe(true);
    expect(seen).toContain('fxglow');
    expect(hidden()).toBe(0);
    expect(document.querySelector('.fxstage')!.children.length).toBe(0);
  });
});

describe('カード演出 OFF', () => {
  it('演出の層は使わず、以前の動きのまま', async () => {
    const G = await setup(false);
    await attack(G.players.me.leader, G.players.cpu.leader);
    await wait(50);
    expect(seen).toEqual([]);
    expect(hidden()).toBe(0);
    expect(texts()).toContain('-1');
    expect(pushed.some((f) => f.type === 'anim' && f.cls.startsWith('lunge'))).toBe(true);
  });

  it('ON と OFF で対戦の状態は同じ', async () => {
    const run = async (fx: boolean) => {
      const G = await setup(fx, 'immediate');
      const t = await addChar('cpu', 3000, true);
      await attack(G.players.me.leader, t);
      const c = await addChar('me', 6000);
      await attack(c, G.players.cpu.leader);
      const h = JSON.stringify([G.players.cpu.life.length, G.players.cpu.hand.length, G.players.cpu.trash.map((x: any) => x.no), G.players.me.chars.map((x: any) => [x.no, x.rested]), G.winner]);
      cleanup();
      return h;
    };
    expect(await run(true)).toBe(await run(false));
  });
});
