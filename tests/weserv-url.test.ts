// 画像変換サービス（weserv）は「回転(ro)」と「切り抜き(cx/cy/cw/ch)」の適用順が保証されない。
// 両方を1つのURLに書くと、別の場所が切り抜かれる（ライフの裏面が文字だけの画像になった不具合）。
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(css|tsx?|js)$/.test(e.name) ? [join(dir, e.name)] : [],
  );

describe('weserv の画像URL', () => {
  it('回転と切り抜きを同じURLに書かない', () => {
    const urls = files('src').flatMap((f) =>
      (readFileSync(f, 'utf8').match(/https:\/\/images\.weserv\.nl\/[^"'`\s)]*/g) || []).map((u) => ({ f, u })),
    );
    expect(urls.length).toBeGreaterThan(5);
    expect(urls.filter(({ u }) => /[?&]ro=/.test(u) && /[?&]c[xywh]=/.test(u))).toEqual([]);
  });
});
