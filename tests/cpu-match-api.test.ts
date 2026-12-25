// CPU対戦の履歴とリプレイの読み出し（functions/api/match/cpu.js）。自分の対戦だけを返すこと。
import { describe, it, expect } from 'vitest';
import { onRequestGet } from '../functions/api/match/cpu.js';

const row = (id: number, uid: string, replay: any) => ({ id, uid, winner: 'host', reason: 'ライフ0', replay: JSON.stringify(replay) });
const rows = [
  row(1, 'u1', { names: { host: 'a', guest: 'b' }, inputs: [], frames: { v: 1, cards: {}, frames: [] } }),
  row(2, 'u1', { names: {}, inputs: [] }), // 盤面の記録が無い古い対戦
  row(3, 'u2', { names: {}, frames: { v: 1, cards: {}, frames: [] } }),
];
const env = {
  DB: {
    prepare: (sql: string) => ({
      bind: (...a: any[]) => ({
        all: async () => ({ results: rows.filter((r) => r.uid === a[0]).map((r) => ({ id: r.id })) }),
        first: async () => { expect(sql).toContain('uid = ?2'); return rows.find((r) => r.id === a[0] && r.uid === a[1]) || null; },
      }),
    }),
  },
};
const get = (q: string, user: any = { id: 'u1' }) => onRequestGet({ request: new Request('http://x/api/match/cpu' + q), data: { user }, env } as any);

describe('GET /api/match/cpu', () => {
  it('ログインしていなければ 401', async () => { expect((await get('', null)).status).toBe(401); });
  it('一覧は自分の対戦だけ', async () => {
    expect((await (await get('')).json()).matches.map((m: any) => m.id)).toEqual([1, 2]);
  });
  it('再生用の本体: 盤面の記録がある自分の対戦だけ', async () => {
    const ok = await (await get('?id=1')).json();
    expect(ok.frames.v).toBe(1);
    expect(ok.inputs).toBeUndefined();
    expect((await get('?id=2')).status).toBe(404);
    expect((await get('?id=3')).status).toBe(404);
    expect((await get('?id=abc')).status).toBe(400);
  });
});
