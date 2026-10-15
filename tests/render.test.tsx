// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render as rtlRender, cleanup, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { createEngine } from '../src/engine/bootstrap';
import { headlessAdapter } from '../src/engine/ui-adapter';
import { useEngineStore } from '../src/state/engineStore';
import Battle from '../src/screens/Battle';
import DeckSelect from '../src/screens/DeckSelect';
import { Prompt } from '../src/components/fx/Prompt';
import { AtkAnnounce } from '../src/components/fx/AtkAnnounce';
import { EndScreen } from '../src/components/fx/EndScreen';
import { CardZoomOverlay } from '../src/components/fx/CardZoomOverlay';
import { TrashModal } from '../src/components/fx/TrashModal';

// 画面/オーバーレイはルーター配下で動く（useNavigate）ため MemoryRouter で包む。
// Prompt/AtkAnnounce 等の対戦オーバーレイは /battle/play でのみ描画されるため、そのルートを初期値にする。
const render = (ui: ReactElement) => rtlRender(<MemoryRouter initialEntries={['/battle/play']}>{ui}</MemoryRouter>);

// headless でゲームを「自分が操作可能になる静止点」まで進め、その engine を store に入れて描画する。
let engine: any;

beforeAll(async () => {
  engine = createEngine({ ui: headlessAdapter(), timers: 'immediate', aiOn: false });
  const G = engine.G;
  G.players = {};
  G.winner = null;
  G.inGame = false;
  engine.startGame('lucy', 'enel');
  // 自分の操作可能ターン（盤面が育った静止点）か決着まで進める
  let it = 0;
  while (it < 200000) {
    await new Promise<void>((r) => setImmediate(r));
    it++;
    if (G.winner) break;
    if (G.active === 'me' && G.myActable && !G.busy) break;
  }
  // store に流し込む（React版 adapter ではなく既存 engine をそのまま購読）
  act(() => {
    useEngineStore.setState({ engine, version: 1, prompt: null, pick: null, atk: null, end: null, fxQueue: [], thinking: false });
  });
});

afterEach(() => {
  // store のオーバーレイ状態を初期化（テスト間の干渉防止）
  act(() => {
    useEngineStore.setState({ prompt: null, pick: null, atk: null, end: null, fxQueue: [], thinking: false });
  });
  cleanup();
});

describe('Battle renders a populated game state', () => {
  it('mounts the board structure without crashing', () => {
    render(<Battle />);
    expect(document.querySelector('#board')).toBeTruthy();
    expect(document.querySelector('.felt')).toBeTruthy();
    expect(document.querySelector('.side.me')).toBeTruthy();
    expect(document.querySelector('.side.opp')).toBeTruthy();
    expect(document.querySelector('.lifestack')).toBeTruthy();
    expect(document.querySelector('.handzone')).toBeTruthy();
    // リーダーは必ず2枚以上存在
    expect(document.querySelectorAll('.card.leader').length).toBeGreaterThanOrEqual(2);
  });

  it('shows the Prompt overlay when store.prompt is set', () => {
    render(<Prompt />); // オーバーレイは App 直下（#screen外）にマウントされる
    act(() => {
      useEngineStore.getState().setPrompt({
        id: 1, title: 'テスト選択', text: '選んで', cls: '',
        opts: [{ t: '実行', v: 'a', primary: true }, { t: 'やめる', v: 'b', ghost: true }],
        onPick: () => {},
      } as any);
    });
    expect(document.querySelector('#promptHost')).toBeTruthy();
    expect(document.body.textContent).toContain('テスト選択');
    expect(document.body.textContent).toContain('実行');
  });

  it('renders prompt text as HTML (not escaped) — カウンター等の<b>色付き', () => {
    render(<Prompt />);
    act(() => {
      useEngineStore.getState().setPrompt({
        id: 2, cls: 'defense', title: '🛡 カウンター — あなたの防御',
        text: '「敵」P5000 ⚔ 防御側 P3000　<b style="color:var(--danger-glow)">あと +3000 必要</b>',
        opts: [{ t: 'カウンター終了', v: '__done', primary: true }],
        onPick: () => {},
      } as any);
    });
    // <b> が要素として描画される（生タグ文字列にならない）
    const b = document.querySelector('.prompt p b');
    expect(b).toBeTruthy();
    expect(b!.textContent).toContain('あと +3000 必要');
    // リテラルの "<b" がテキストとして出ていないこと
    expect(document.body.textContent).not.toContain('<b');
  });

  it('shows AtkAnnounce when store.atk is set', () => {
    const me = engine.G.players.me;
    const cpu = engine.G.players.cpu;
    render(<AtkAnnounce />);
    act(() => {
      useEngineStore.getState().setAtk({ aSide: 'me', attacker: me.leader, target: cpu.leader, phase: 'declare' } as any);
    });
    // クラッシュせず、攻撃側/防御側の画像が出る
    expect(document.querySelectorAll('img').length).toBeGreaterThan(0);
  });

  it('shows CardZoomOverlay (long-press / tap) with the card image', () => {
    render(<CardZoomOverlay />);
    const leader = engine.G.players.me.leader;
    act(() => { useEngineStore.getState().setZoomCard({ no: leader.no, name: leader.base.name }); });
    // 拡大画像オーバーレイが出て、カード画像（公式画像URL）が表示される
    expect(document.querySelector('.card-zoom-back')).toBeTruthy();
    const img = document.querySelector('.card-zoom-back img') as HTMLImageElement | null;
    expect(img).toBeTruthy();
    expect(img!.src).toContain('onepiece-cardgame.com');
  });

  it('shows TrashModal grid for a side', () => {
    render(<TrashModal />);
    // トラッシュに1枚積む
    const me = engine.G.players.me;
    const c = me.deck[0] || me.hand[0] || me.leader;
    act(() => { me.trash.push(c); useEngineStore.getState().setTrashModal('me'); });
    expect(document.querySelector('.trash-modal-grid') || document.body.textContent?.includes('トラッシュ')).toBeTruthy();
    expect(document.body.textContent).toMatch(/トラッシュ/);
  });

  it('shows EndScreen with a replay button when end is set', () => {
    render(<EndScreen />);
    act(() => {
      useEngineStore.getState().setEnd({ win: true } as any);
    });
    expect(document.body.textContent).toMatch(/もう一度|VICTORY|勝/);
  });
});

describe('DeckSelect renders', () => {
  it('プリセットデッキは出さない（マイデッキが無ければグリッドは空）', () => {
    const saved = engine.G.customDecks;
    act(() => { engine.G.inGame = false; engine.G.customDecks = []; engine.G.sel = {}; useEngineStore.setState({ version: useEngineStore.getState().version + 1 }); });
    render(<DeckSelect />);
    expect(document.querySelectorAll('.dsg-item').length).toBe(0);
    expect(document.body.textContent).not.toContain('プリセット');
    cleanup();
    engine.G.customDecks = saved;
  });

  it('lists decks and a start button without crashing', () => {
    // 対戦前状態に（組み込みデッキをマイデッキとして持たせる）
    act(() => { engine.G.inGame = false; engine.G.customDecks = engine.DECKS.map((d: any) => ({ ...d })); useEngineStore.setState({ version: useEngineStore.getState().version + 1 }); });
    render(<DeckSelect />);
    // v4: 組み込みデッキが横4列のグリッド(.dsg-item)に並ぶ（リーダー画像は背景画像=.art）
    expect(document.querySelectorAll('.ds-grid').length).toBe(1);
    expect(document.querySelectorAll('.dsg-item').length).toBeGreaterThan(2);
    expect(document.querySelectorAll('.art').length).toBeGreaterThan(2);
    expect(document.body.textContent).toMatch(/BATTLE START|開始|スタート/i);
  });

  it('リーダー絵柄（パラレル）を選ぶとデッキ画像が絵柄番号に変わる', async () => {
    act(() => { engine.G.inGame = false; useEngineStore.setState({ version: useEngineStore.getState().version + 1 }); });
    engine.G.customDecks = engine.DECKS.map((x: any) => ({ ...x }));
    const d = engine.G.customDecks.find((x: any) => engine.artsOf(x.leader).length);
    expect(d).toBeTruthy();
    const orig = d.leader;
    act(() => { engine.G.sel = { me: d.id, cpu: undefined }; useEngineStore.setState({ version: useEngineStore.getState().version + 1 }); });
    render(<DeckSelect />);
    const pill = [...document.querySelectorAll('.dsm-pill')].find((b) => b.textContent === 'リーダー絵柄') as HTMLButtonElement;
    expect(pill).toBeTruthy();
    act(() => { fireEvent.click(pill); });
    const items = document.querySelectorAll('.art-pick-item');
    expect(items.length).toBeGreaterThanOrEqual(2);
    const v = engine.artsOf(orig)[0][0];
    await act(async () => { fireEvent.click(items[1].querySelector('button') as HTMLButtonElement); });
    expect(d.leader).toBe(v);
    expect([...document.querySelectorAll('.art')].some((el) => (el as HTMLElement).style.backgroundImage.includes(v))).toBe(true);
    d.leader = orig; // 他テストへ持ち越さない
  });
});
