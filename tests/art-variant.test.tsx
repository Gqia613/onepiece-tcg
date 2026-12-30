// @vitest-environment happy-dom
// 絵違い（パラレル _pN / 別イラスト _rN）の表示。デッキに入れた絵柄は、盤面だけでなく
// カード選択モーダル・確認モーダル・発動演出・アタック表示でも同じ絵で出す。
// ★C[絵柄番号] は本体へのエイリアス＝card.base.no は常に本体の番号。画像には card.no を使う（base.no を渡すと通常版の絵になる）。
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AtkAnnounce } from '../src/components/fx/AtkAnnounce';
import { resolveCardClick } from '../src/engine/interaction';
import { useEngineStore } from '../src/state/engineStore';
import { useNetStore } from '../src/state/netStore';
import e20 from '../src/engine/raw/20-targeting-fx.js?raw';
import e30 from '../src/engine/raw/30-flow-battle.js?raw';
import e50 from '../src/engine/raw/50-input-cpu-ai.js?raw';

// 演出の待ち時間を即時化（solo-engine.test.ts と同じ）
let realST: any;
beforeAll(() => { realST = globalThis.setTimeout; (globalThis as any).setTimeout = (cb: any) => { (globalThis as any).setImmediate(cb); return 0 as any; }; });
afterAll(() => { (globalThis as any).setTimeout = realST; });
beforeEach(() => { useNetStore.setState({ mode: 'cpu', mySeat: 'me' } as any); });
afterEach(() => { cleanup(); useEngineStore.setState({ prompt: null, pick: null, trigger: null, atk: null, fxQueue: [] }); });

const tick = () => new Promise<void>((r) => (globalThis as any).setImmediate(r));

// プリセットデッキのカードを、絵違いがあるものは全部その絵柄に差し替えて登録する
function altDeck(engine: any, src: any, id: string) {
  const alt = (no: string) => { const a = engine.artsOf(no); return a.length ? a[a.length - 1][0] : no; };
  const list: Record<string, number> = {};
  for (const [no, n] of Object.entries(src.list)) list[alt(no)] = (list[alt(no)] || 0) + (n as number);
  engine.G.customDecks.push({ ...src, id, leader: alt(src.leader), list });
}

describe('絵違いカードの表示', () => {
  it('1局を通して、選択モーダル・発動演出・トリガー公開に出る番号はデッキに入れた絵柄のまま', async () => {
    const seen = { opt: 0, counter: 0, reveal: 0, altOpt: 0 };
    const wrong = new Set<string>();
    for (const [i, [a, b]] of [[0, 1], [2, 3], [4, 5]].entries()) {
      const engine = useEngineStore.getState().initEngine();
      const G = engine.G;
      altDeck(engine, engine.DECKS[a], 'alt-a'); altDeck(engine, engine.DECKS[b], 'alt-b');
      const used = new Set<string>();
      for (const id of ['alt-a', 'alt-b']) { const d = engine.findDeck(id); used.add(d.leader); Object.keys(d.list).forEach((n) => used.add(n)); }
      const check = (where: string, no?: string) => { if (no && !used.has(no)) wrong.add(where + ' ' + no); };

      let answered = -1, busy = false; const fxSeen = new Set<number>();
      const unsub = useEngineStore.subscribe((s) => {
        for (const f of s.fxQueue as any[]) if (!fxSeen.has(f.id)) { fxSeen.add(f.id); if (f.no) { seen.reveal++; check('演出 ' + (f.label || f.type), f.no); } }
        if (s.trigger) check('トリガー公開', s.trigger.no);
        const p = s.prompt as any;
        if (!p || p.id === answered || busy) return;
        answered = p.id;
        const t = p.title || '';
        for (const o of p.opts || []) if (o.card) {
          seen.opt++; if (t.includes('カウンター')) seen.counter++;
          if (/_[pr]\d+$/.test(o.card.no)) seen.altOpt++;
          check('選択 ' + t, o.card.no);
        }
        if (p.reveal) check('公開 ' + t, p.reveal.no);
        (globalThis as any).setImmediate(() => {
          const cur = useEngineStore.getState().prompt as any;
          if (!cur || cur.id !== p.id) return;
          const o = (cur.opts || []).filter((x: any) => !x.disabled);
          const first = o.find((x: any) => x.card) || o.find((x: any) => x.primary) || o[0]; // カードが選べるときは必ず選ぶ（カウンターも切る）
          busy = false;
          cur.onPick?.(t.includes('マリガン') ? false : first?.v);
        });
      });
      engine.seedRng(1000 + i);
      await engine.startGame('alt-a', 'alt-b', { cpuHuman: true });
      for (let turn = 0; turn < 24 && !G.winner; turn++) {
        for (let w = 0; w < 400 && !(G.myActable && !G.busy) && !G.winner; w++) await tick();
        if (G.winner) break;
        const side = G.active, P = G.players[side];
        for (let k = 0; k < 12 && !G.winner; k++) {
          const c = P.hand.find((x: any) => engine.handPlayable(x)); if (!c) break;
          await engine.tryPlayHand(c);
        }
        for (let k = 0; k < 8 && !G.winner && engine.canAttackThisTurn(side); k++) {
          const at = [P.leader, ...P.chars].find((x: any) => engine.canCardAttack(x)); if (!at) break;
          const tg = engine.legalTargets(side); if (!tg.length) break;
          await engine.declareAttack(at, tg[0]);
        }
        if (G.winner) break;
        engine.uiEndTurn(side);
        for (let w = 0; w < 400 && G.active === side && !G.winner; w++) await tick();
      }
      unsub();
      useEngineStore.setState({ prompt: null, fxQueue: [], trigger: null });
    }
    expect([...wrong]).toEqual([]);
    // 空振り（何も表示されずに通る）を防ぐ
    expect(seen.counter).toBeGreaterThan(20);
    expect(seen.altOpt).toBeGreaterThan(50);
    expect(seen.reveal).toBeGreaterThan(5);
  }, 60000);

  it('エンジンは表示用の番号に本体の番号（base.no）を渡さない', () => {
    // 1局では通らない効果もまとめて見る。判定に使う base.no は対象外
    const bad: string[] = [];
    for (const [name, src] of [['20', e20], ['30', e30], ['50', e50]] as const) {
      for (const m of src.matchAll(/(?:card: ?\{ ?no: ?|reveal: ?\{ ?no: ?|cardReveal\([^,]+, ?|(?:fxNote|showFxNote)\([^;]*?, ?)\w+\.base\.no\b|cardReveal\([^,]+, ?b\.no\b/g)) bad.push(name + ': ' + m[0].slice(-60));
    }
    expect(bad).toEqual([]);
  });

  it('対象選択（humanPick）・トリガー公開・アタック表示・登場確認も絵柄の番号を使う', async () => {
    const engine = useEngineStore.getState().initEngine();
    const G = engine.G;
    const base = Object.keys(engine.C).find((no) => engine.C[no].type === 'CHAR' && engine.artsOf(no).length && (engine.C[no].cost || 0) <= 3)!;
    const alt = engine.artsOf(base)[0][0];
    altDeck(engine, engine.DECKS[0], 'alt-a');
    engine.seedRng(7);
    const started = engine.startGame('alt-a', 'alt-a', { cpuHuman: true });
    for (let w = 0; w < 200 && !G.myActable; w++) { await tick(); const p = useEngineStore.getState().prompt as any; if (p) p.onPick(false); }
    await started;
    const card = engine.inst(alt, G.active);
    expect(card.base.no).toBe(base); // 前提: 本体番号と絵柄番号は別

    void engine.humanPick([card], 'テスト', true);
    expect((useEngineStore.getState().prompt as any).opts[0].card.no).toBe(alt);
    (useEngineStore.getState().prompt as any).onPick('__skip');

    const { makeReactAdapter } = await import('../src/engine/reactAdapter');
    const ui = makeReactAdapter(useEngineStore as any, { mySeat: () => 'me' });
    void ui.triggerReveal!('me', card);
    expect(useEngineStore.getState().trigger?.no).toBe(alt);
    act(() => { useEngineStore.setState({ trigger: null, prompt: null, atk: { aSide: 'me', attacker: card, target: engine.inst(alt, 'cpu'), phase: 'declare' } as any }); });
    render(<MemoryRouter initialEntries={['/battle/play']}><AtkAnnounce /></MemoryRouter>);
    const imgs = [...document.querySelectorAll('.aa-from img, .aa-to img')].map((x) => x.getAttribute('src') || '');
    expect(imgs.length).toBe(2);
    for (const s of imgs) expect(s).toContain(`/${alt}.png`);
    act(() => { useEngineStore.setState({ atk: null }); });

    // 手札を出すときの確認モーダル
    const P = G.players[G.active];
    useNetStore.setState({ mySeat: G.active } as any);
    P.hand = [card]; P.don.active = 10; G.myActable = true; G.busy = false; G.promptState = null; G.pendingChoice = null;
    resolveCardClick(engine, null, null, card, 'hand').onClick?.();
    await tick();
    expect((useEngineStore.getState().prompt as any)?.text || '').toContain(`/${alt}.png`);
  });
});
