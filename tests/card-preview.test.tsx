// ホバーしたカードの情報欄: カードの右に出し、画面の下や右の端でも全体が画面内に収まること。
import { describe, it, expect } from 'vitest';
import { placePreview } from '../src/components/fx/CardPreview';

const VW = 1440, VH = 812, W = 490, H = 420;
const card = (left: number, top: number, w = 80, h = 112) => ({ left, top, right: left + w, bottom: top + h });
const inside = (p: { x: number; y: number }) => p.x >= 0 && p.y >= 0 && p.x + W <= VW && p.y + H <= VH;

describe('カード情報の置き場所', () => {
  it('盤面のカードは、すぐ右に出す', () => {
    const c = card(400, 150), p = placePreview(c, W, H, VW, VH, false);
    expect(p.x).toBeGreaterThan(c.right);
    expect(p.x - c.right).toBeLessThan(30);
    expect(p.y).toBe(c.top);
  });
  it('画面の下のほうのカードでも、下がはみ出さない', () => {
    const c = card(300, 640), p = placePreview(c, W, H, VW, VH, false);
    expect(p.x).toBeGreaterThan(c.right);
    expect(inside(p)).toBe(true);
  });
  it('手札は右上に出して、右隣の手札を隠さない', () => {
    const c = card(500, 670), p = placePreview(c, W, H, VW, VH, true);
    expect(p.x).toBeGreaterThan(c.right);
    expect(p.y + H).toBeLessThan(c.top);
    expect(inside(p)).toBe(true);
  });
  it('右に入らないときは左に出し、カードに重ねない', () => {
    const c = card(1200, 300), p = placePreview(c, W, H, VW, VH, false);
    expect(p.x + W).toBeLessThan(c.left);
    expect(inside(p)).toBe(true);
  });
  it('画面の高さが足りないときは、上端をそろえて文章の始めから見えるようにする', () => {
    expect(placePreview(card(300, 300), W, 900, VW, 600, false).y).toBeGreaterThanOrEqual(0);
  });
});
