// @vitest-environment happy-dom
// 盤面の 2D/3D 切り替え: 見た目のクラスだけが変わり、盤面の中身・エンジンの状態は変わらないこと。設定はアカウントに保存できること。
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
