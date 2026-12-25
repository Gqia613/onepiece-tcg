// 禁止・制限カードの判定、デッキリストの貼り付け、試し引きの並べ替え。
import { describe, it, expect } from 'vitest';
import { makeClient } from './_lockstep-helpers';
import { BANLIST, checkBanlist, isBannedCard } from '../src/engine/banlist';
import { parseDeckText, deckToText } from '../src/engine/deckText';
import { shuffledDeck } from '../src/components/deck/TestDraw';

const engine = makeClient('me', null).engine as any;
const C = engine.C;

describe('禁止・制限カード', () => {
  it('リストの番号はすべてカードデータにある', () => {
    for (const no of [...BANLIST.banned, ...Object.keys(BANLIST.limited), ...BANLIST.pairs.flat()]) expect(C[no], no).toBeTruthy();
  });
  it('禁止カードはリーダーでもデッキでも見つける', () => {
    expect(checkBanlist(engine, { leader: 'OP14-020', list: {} }).map((i) => i.kind)).toEqual(['banned']);
    expect(checkBanlist(engine, { leader: 'OP01-001', list: { 'OP03-040': 1 } })).toHaveLength(1);
    expect(checkBanlist(engine, { leader: 'OP01-001', list: { 'OP01-016': 4 } })).toEqual([]);
  });
  it('絵違いも本体と同じ扱い', () => {
    const art = engine.artsOf('OP14-020')[0]?.[0];
    expect(art).toBeTruthy();
    expect(isBannedCard(engine, art)).toBe(true);
    expect(checkBanlist(engine, { leader: art, list: {} })[0].text).toContain('ミホーク');
  });
  it('組み合わせは両方そろった時だけ', () => {
    expect(checkBanlist(engine, { leader: 'OP11-040', list: { 'OP11-067': 2 } }).map((i) => i.kind)).toEqual(['pair']);
    expect(checkBanlist(engine, { leader: 'OP11-040', list: {} })).toEqual([]);
    expect(checkBanlist(engine, { leader: 'OP01-001', list: { 'OP11-067': 2 } })).toEqual([]);
    expect(checkBanlist(engine, { leader: 'OP01-001', list: { 'OP11-067': 0, 'OP06-047': 0 } })).toEqual([]);
  });
});

describe('デッキリストの読み取り', () => {
  const want = { 'OP01-016': 4, 'OP01-025': 3, 'P-001': 2 };
  const same = (text: string) => {
    const r = parseDeckText(text, C);
    expect(r.unknown).toEqual([]);
    expect(r.leader).toBe('OP01-001');
    expect(r.list).toEqual(want);
  };
  it('よくある書き方をどれも同じに読む', () => {
    same('1xOP01-001\n4xOP01-016\n3xOP01-025\n2xP-001');
    same('1 OP01-001 ゾロ\n4 OP01-016 ナミ\n3 OP01-025 ゾロ\n2 P-001 ルフィ');
    same('OP01-001 x1\nOP01-016 x4\nOP01-025 ×3\nP-001 *2');
    same('リーダー\nロロノア・ゾロ (OP01-001)\nキャラ（9）\nナミ (OP01-016) x4\nロロノア・ゾロ（OP01-025）×３\nルフィ（P-001） 2枚');
    same('OP01-001,1\nOP01-016,4\nOP01-025,3\nP-001,2');
    same('op01-001\n４ｘＯＰ０１－０１６'.replace('－', '-') + '\n3x op01-025\n2x p-001');
    same('4 Nami OP01-016\n3 Zoro (OP01-025)\n2 Luffy P-001\n1 Zoro OP01-001');
  });
  it('1行に並んだ書き方・番号の繰り返し・JSON', () => {
    same('1xOP01-001 4xOP01-016 3xOP01-025 2xP-001');
    same('OP01-001x1, OP01-016x4, OP01-025x3, P-001x2');
    same(['OP01-001', ...Array(4).fill('OP01-016'), ...Array(3).fill('OP01-025'), 'P-001', 'P-001'].join('\n'));
    same(['OP01-001', ...Array(4).fill('OP01-016'), ...Array(3).fill('OP01-025'), 'P-001', 'P-001'].join(' '));
    same(JSON.stringify({ name: 'x', leader: 'OP01-001', list: want }, null, 2));
  });
  it('名前・知らない番号・リーダー2枚', () => {
    const r = parseDeckText('# 赤ゾロ\n1xOP01-001\n1xOP01-002\n4xOP99-001\n4xOP01-016_p99', C);
    expect(r.name).toBe('赤ゾロ');
    expect(r.leader).toBe('OP01-001');
    expect(r.notes).toHaveLength(1);
    expect(r.unknown).toEqual(['OP99-001']);
    // 打ち間違いや知らない記号の番号も、黙って落とさない
    expect(parseDeckText('4xZZ99-999\n10xOP1-016\n4 OP001-016 ナミ\nデッキ名: AB-123', C)).toMatchObject({ list: {}, name: 'AB-123', unknown: ['ZZ99-999', 'OP1-016', 'OP001-016'] });
    expect(r.list).toEqual({ 'OP01-016': 4 });
    expect(parseDeckText('こんにちは', C)).toMatchObject({ leader: null, list: {}, unknown: [] });
  });
  it('書き出したものを読み直すと同じになる（全プリセット）', () => {
    for (const d of engine.DECKS) {
      const toBase = (no: string) => engine.artBaseNo(no).replace(/_[a-z]\d+$/, '');
      const r = parseDeckText(deckToText(d, C, toBase), C);
      const list: Record<string, number> = {};
      for (const [no, n] of Object.entries(d.list as Record<string, number>)) list[toBase(no)] = (list[toBase(no)] || 0) + n;
      expect(r.leader).toBe(toBase(d.leader));
      expect(r.list).toEqual(list);
    }
  });
});

it('試し引き: 枚数と中身は変わらず、順番だけ変わる', () => {
  const list = { a: 4, b: 3, c: 0 };
  let s = 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const d = shuffledDeck(list, rnd);
  expect([...d].sort()).toEqual(['a', 'a', 'a', 'a', 'b', 'b', 'b']);
  expect(shuffledDeck(list, rnd).join()).not.toBe(d.join());
});
