// @vitest-environment happy-dom
// デッキ選択: 上の枠（あなた/CPU）を選ぶと光り、一覧でタップしたデッキがその枠に入る。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createEngine } from '../src/engine/bootstrap';
import { headlessAdapter } from '../src/engine/ui-adapter';
import { useEngineStore } from '../src/state/engineStore';
import DeckSelect from '../src/screens/DeckSelect';

let engine: any;
const open = (url: string) => render(<MemoryRouter initialEntries={[url]}><DeckSelect /></MemoryRouter>);
const slot = (i: number) => document.querySelectorAll<HTMLButtonElement>('.vs-slot')[i];
const deck = (i: number) => document.querySelectorAll<HTMLElement>('.dsg-item')[i];
const nameIn = (i: number) => slot(i).querySelector('.vs-slot-lb span')!.textContent;

beforeEach(() => {
  engine = createEngine({ ui: headlessAdapter(), timers: 'immediate', aiOn: false });
  engine.G.customDecks = engine.DECKS.slice(0, 5).map((d: any, i: number) => ({ ...d, id: 'd' + i, name: 'デッキ' + i }));
  engine.G.sel = { me: 'd0', cpu: 'd1' };
  act(() => { useEngineStore.setState({ engine, version: 1 }); });
});
afterEach(cleanup);

describe.each([['CPU対戦', '/battle', 'CPU'], ['1人回し', '/battle?solo=1', '相手']])('デッキ選択（%s）', (_n, url, opp) => {
  it('「あなたのデッキ／相手のデッキ」のタブは無い', () => {
    open(url);
    expect(document.querySelector('.ds-step')).toBeNull();
    expect([...document.querySelectorAll('button')].some((b) => /[①②]/.test(b.textContent || ''))).toBe(false);
    expect(slot(0).textContent).toContain('あなた');
    expect(slot(1).textContent).toContain(opp);
  });

  it('枠を選ぶと光り、次にタップしたデッキがその枠にだけ入る', () => {
    open(url);
    expect(slot(0).className).toContain('focus'); // 最初は「あなた」の枠
    fireEvent.click(slot(1));
    expect(slot(1).className).toContain('focus');
    expect(slot(0).className).not.toContain('focus');
    fireEvent.click(deck(3));
    expect(engine.G.sel).toMatchObject({ me: 'd0', cpu: 'd3' });
    expect(slot(1).className).toContain('focus'); // 選び直せるよう枠はそのまま
    fireEvent.click(slot(0));
    fireEvent.click(deck(2));
    expect(engine.G.sel).toMatchObject({ me: 'd2', cpu: 'd3' });
    expect(nameIn(0)).toBe('デッキ2');
  });
});
