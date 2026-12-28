// @vitest-environment happy-dom
// 盤面の 2D/3D 切り替え: 見た目のクラスだけが変わり、盤面の中身・エンジンの状態は変わらないこと。設定はアカウントに保存できること。
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createEngine } from '../src/engine/bootstrap';
import { headlessAdapter } from '../src/engine/ui-adapter';
import { useEngineStore } from '../src/state/engineStore';
import Battle from '../src/screens/Battle';
// @ts-ignore 型定義の無い Pages Functions（JS）
import { onRequestGet, onRequestPut } from '../functions/api/settings.js';

let engine: any;
beforeAll(() => {
  engine = createEngine({ ui: headlessAdapter(), timers: 'immediate', aiOn: false });
  engine.startGame('lucy', 'enel');
  act(() => { useEngineStore.setState({ engine, version: 1, prompt: null, pick: null, atk: null, end: null, fxQueue: [], thinking: false }); });
});
afterEach(() => { act(() => { useEngineStore.getState().setView3d(false); }); cleanup(); });

const uids = () => [...document.querySelectorAll('[data-uid]')].map((e) => e.getAttribute('data-uid'));

describe('盤面の 2D/3D 切り替え', () => {
  it('最初は 2D。切り替えても盤面のカードとエンジンの状態は変わらない', () => {
    render(<MemoryRouter initialEntries={['/battle/play']}><Battle /></MemoryRouter>);
    const felt = document.querySelector('.felt')!;
    expect(felt.classList.contains('v3d')).toBe(false);
    const before = uids(); const seq = engine.G.turnSeq;
    act(() => { useEngineStore.getState().setView3d(true); });
    expect(felt.classList.contains('v3d')).toBe(true);
    expect(uids()).toEqual(before);
    expect(engine.G.turnSeq).toBe(seq);
    act(() => { useEngineStore.getState().setView3d(false); });
    expect(felt.classList.contains('v3d')).toBe(false);
  });

  it('傾ける板に入るのは両者の盤面だけ（手札・操作ボタン・演出の基準になる .felt は傾けない）', () => {
    render(<MemoryRouter initialEntries={['/battle/play']}><Battle /></MemoryRouter>);
    const top = document.querySelector('.tabletop')!;
    expect(top.querySelectorAll('.side').length).toBe(2);
    expect(top.querySelector('#myhand')).toBeNull();
    expect(top.querySelector('.controls')).toBeNull();
  });
});

// 横向きの配置は CSS だけで決めている。盤に置く部品が増えたのに並びへ足し忘れると、その部品だけ盤の外へ押し出される
describe('スマホ横向きの配置（landscape.css）', () => {
  const css = readFileSync(resolve(__dirname, '../src/landscape.css'), 'utf8');
  const base = readFileSync(resolve(__dirname, '../src/battle.css'), 'utf8');
  const areas = (side: string) => new Set([...css.match(new RegExp('\\.side\\.' + side + ' \\{[^}]*grid-template-areas: ([^;]*);'))![1].matchAll(/[a-z]+/g)].map((m) => m[0]));
  const areaOf = (cls: string) => base.match(new RegExp('\\.' + cls + ' \\{\\s*grid-area: ([a-z]+)'))![1];

  it('盤に出ている部品は、自分側も相手側もすべて並びに入っている', () => {
    render(<MemoryRouter initialEntries={['/battle/play']}><Battle /></MemoryRouter>);
    for (const side of ['me', 'opp']) {
      const used = [...document.querySelectorAll('.side.' + side + ' > *')].map((e) => areaOf([...e.classList].find((c) => c.startsWith('ga-'))!));
      expect(used.length).toBeGreaterThanOrEqual(7);
      expect(used.filter((a) => !areas(side).has(a))).toEqual([]);
    }
  });

  it('縦持ちやPCに影響しないよう、すべての指定が横長・低い画面の条件の中にある', () => {
    const open = css.indexOf('@media (orientation: landscape) and (max-height: 479.98px) {');
    let depth = 0, end = -1;
    for (let i = css.indexOf('{', open); i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) { end = i; break; } }
    const outside = (css.slice(0, open) + css.slice(end + 1)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes promptInSide \{(?:[^{}]*\{[^{}]*\})*\s*\}/, '').trim();
    expect(outside).toBe('');
  });
});

describe('設定の保存', () => {
  const db = () => {
    let data: string | null = null;
    return { prepare: (sql: string) => ({ bind: (...a: any[]) => ({
      first: async () => (data ? { data } : null),
      run: async () => { if (sql.startsWith('INSERT')) data = a[1]; },
    }) }) };
  };
  const ctx = (DB: any, body?: any) => ({ env: { DB }, data: { user: { id: 1 } }, request: { json: async () => body } });

  it('未保存なら 2D、保存すると 3D のまま読み出せる。以前の保存（項目なし）も 2D として読める', async () => {
    const DB = db();
    expect((await (await onRequestGet(ctx(DB))).json()).settings.view3d).toBe(false);
    const base = { muted: false, bgmOn: true, bgmVolume: 0.4, bgmTrack: 'battle' };
    await onRequestPut(ctx(DB, { ...base, view3d: true }));
    const s = (await (await onRequestGet(ctx(DB))).json()).settings;
    expect(s).toEqual({ ...base, view3d: true, battleFx: true });
    await onRequestPut(ctx(DB, base));
    expect((await (await onRequestGet(ctx(DB))).json()).settings.view3d).toBe(false);
  });
});
