// @vitest-environment happy-dom
// 相手の手札: 盤の向こう側（自分の手札の反対側）に、枚数分の裏向きの札として並ぶこと。中身は DOM に出さないこと。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createEngine } from '../src/engine/bootstrap';
import { headlessAdapter } from '../src/engine/ui-adapter';
import { useEngineStore } from '../src/state/engineStore';
import { useNetStore } from '../src/state/netStore';
import Battle from '../src/screens/Battle';

let engine: any;
const $$ = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
beforeEach(() => {
  engine = createEngine({ ui: headlessAdapter(), timers: 'immediate', aiOn: false });
  engine.startGame('lucy', 'enel');
  act(() => { useEngineStore.setState({ engine, version: 1, prompt: null, pick: null, atk: null, end: null, fxQueue: [], thinking: false }); });
});
afterEach(() => { cleanup(); useNetStore.getState().resetNet(); useEngineStore.setState({ engine: null }); });
const show = () => render(<MemoryRouter initialEntries={['/battle/play']}><Battle /></MemoryRouter>);

describe('相手の手札', () => {
  it('盤の前（画面の上側）に、枚数分の裏向きの札と枚数が出る', () => {
    show();
    const n = engine.G.players.cpu.hand.length;
    expect(n).toBeGreaterThan(0);
    expect($$('.opphand .hback')).toHaveLength(n);
    expect($$('.opphand .oh-n')[0].textContent).toBe(n + '枚');
    const order = [...document.querySelector('.felt')!.children].map((e) => e.className || e.id);
    expect(order.indexOf('opphand')).toBeLessThan(order.indexOf('tablestage'));
    expect(order.indexOf('tablestage')).toBeLessThan(order.indexOf('handzone'));
  });

  it('枚数の増減がそのまま反映される（0枚でも崩れない）', () => {
    show();
    const P = engine.G.players.cpu;
    act(() => { P.hand.push(P.deck.pop(), P.deck.pop()); useEngineStore.getState().bump(); });
    expect($$('.opphand .hback')).toHaveLength(P.hand.length);
    act(() => { P.hand = []; useEngineStore.getState().bump(); });
    expect($$('.opphand .hback')).toHaveLength(0);
    expect($$('.opphand .oh-n')[0].textContent).toBe('0枚');
  });

  it('相手の手札の中身（番号・uid・名前・画像）は DOM に出ない', () => {
    show();
    const html = $$('.opphand')[0].outerHTML;
    expect(html).not.toContain('data-uid');
    expect(html).not.toContain('data-no');
    expect(html).not.toContain('<img');
    for (const c of engine.G.players.cpu.hand) { expect(html).not.toContain(c.base.no); expect(html).not.toContain(c.base.name); }
  });

  it('席が変わると、向こう側にいる人の手札になる（オンラインのゲスト・1人回し）', () => {
    show();
    act(() => { engine.G.players.me.hand.push(engine.G.players.me.deck.pop()); useNetStore.getState().setMySeat('cpu'); });
    expect($$('.opphand .hback')).toHaveLength(engine.G.players.me.hand.length);
  });
});
