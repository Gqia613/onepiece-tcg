// @vitest-environment happy-dom
// 1人回しの手番交代で、テーブルが回って上下が入れ替わること。
// 回っている間も実物の盤面だけが uid を持ち（写しと取り違えない）、終わったら写しとクラスが残らないこと。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createEngine } from '../src/engine/bootstrap';
import { headlessAdapter } from '../src/engine/ui-adapter';
import { useEngineStore } from '../src/state/engineStore';
import { useNetStore } from '../src/state/netStore';
import { SoloSeat } from '../src/components/battle/SoloSeat';
import { TURN_MS, tableTurnLeft } from '../src/components/fx/tableTurn';
import Battle from '../src/screens/Battle';

let engine: any;
const $$ = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const show = () => render(<MemoryRouter initialEntries={['/battle/play']}><SoloSeat /><Battle /></MemoryRouter>);
const passTo = (seat: 'me' | 'cpu') => act(() => { engine.G.active = seat; useEngineStore.getState().bump(); });
const seatOfTop = () => Number($$('.tabletop:not(.turnout) .side.opp .leader')[0].dataset.uid) === engine.G.players.me.leader.uid ? 'me' : 'cpu';

beforeEach(() => {
  engine = createEngine({ ui: headlessAdapter(), timers: 'immediate', aiOn: false });
  engine.startGame('lucy', 'enel', { cpuHuman: true });
  engine.G.inGame = true; engine.G.active = 'me';
  for (const s of ['me', 'cpu']) { // キャラを2枚ずつ置く
    const P = engine.G.players[s];
    for (let i = 0; i < 2; i++) P.chars.push(P.deck.splice(P.deck.findIndex((c: any) => c.base.type === 'CHAR'), 1)[0]);
  }
  act(() => {
    useNetStore.getState().resetNet();
    useNetStore.getState().setSolo(true);
    useEngineStore.setState({ engine, version: 1, prompt: null, pick: null, atk: null, end: null, fxQueue: [], thinking: false, battleFx: true });
  });
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); cleanup(); useNetStore.getState().resetNet(); useEngineStore.setState({ engine: null, battleFx: true }); });

describe('1人回しのテーブル回転', () => {
  it('手番が移ると前の盤面の写しを重ねて回し、終わったら片付ける', () => {
    show();
    expect($$('.turnout,.turnin,.turning')).toHaveLength(0); // 始めの表示では回らない
    passTo('cpu');
    expect(seatOfTop()).toBe('me');
    expect($$('.tablestage.turning')).toHaveLength(1);
    expect($$('.tabletop.turnin')).toHaveLength(1);
    expect($$('.tabletop.turnout')).toHaveLength(1);
    expect($$('.handzone.turnout')).toHaveLength(1);
    expect($$('#myhand')).toHaveLength(1);
    expect($$('.opphand.turnout')).toHaveLength(1); // 相手の手札も入れ替わる
    expect($$('.opphand:not(.turnout) .hback')).toHaveLength(engine.G.players.me.hand.length);
    expect(tableTurnLeft()).toBeGreaterThan(0);
    act(() => { vi.advanceTimersByTime(TURN_MS + 10); });
    expect($$('.turnout,.turnin,.turning')).toHaveLength(0);
    expect(tableTurnLeft()).toBe(0);
  });

  it('写しは uid を持たず、盤面のカードは作り直さない（退場・登場の動きが混ざらない）', () => {
    show();
    const uid = engine.G.players.me.chars[0].uid;
    const el = $$(`.tabletop [data-uid="${uid}"]`)[0];
    passTo('cpu');
    expect($$('.turnout [data-uid]')).toHaveLength(0);
    const now = $$(`.tabletop [data-uid="${uid}"]`);
    expect(now).toHaveLength(1);
    expect(now[0]).toBe(el);
    expect(now[0].closest('.side')!.classList.contains('opp')).toBe(true);
    // 手札は次の席の分だけ
    expect($$('#myhand [data-uid]').map((e) => Number(e.dataset.uid)).sort()).toEqual(engine.G.players.cpu.hand.map((c: any) => c.uid).sort());
  });

  it('回っている途中でまた手番が移っても、写しは1組だけ', () => {
    show();
    passTo('cpu');
    act(() => { vi.advanceTimersByTime(300); });
    passTo('me');
    expect($$('.tabletop.turnout')).toHaveLength(1);
    expect($$('.handzone.turnout')).toHaveLength(1);
    expect(seatOfTop()).toBe('cpu');
    act(() => { vi.advanceTimersByTime(TURN_MS + 10); });
    expect($$('.turnout,.turnin,.turning')).toHaveLength(0);
  });

  it('「カード演出」OFF のときと、1人回し以外では回さない', () => {
    show();
    act(() => { useEngineStore.getState().setBattleFx(false); });
    passTo('cpu');
    expect(seatOfTop()).toBe('me');
    expect($$('.turnout,.turnin,.turning')).toHaveLength(0);
    act(() => { useEngineStore.getState().setBattleFx(true); useNetStore.getState().setSolo(false); });
    act(() => { useNetStore.getState().setMySeat('me'); }); // 観戦・リプレイの視点切り替えなど
    expect(seatOfTop()).toBe('cpu');
    expect($$('.turnout,.turnin,.turning')).toHaveLength(0);
  });
});
