// @vitest-environment happy-dom
// 「OFFなのに鳴る／バックグラウンドで再生され続ける」の回帰テスト。
// audio.ts はモジュール内シングルトン状態なので、ケースごとに resetModules + 動的 import する。
import { readdirSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

type Log = string[];
let log: Log = [];
let fetched: string[] = [];
let down = false; // 音源が取れない状態

const param = () => ({ value: 0, setValueAtTime() { /* noop */ }, exponentialRampToValueAtTime() { /* noop */ }, cancelScheduledValues() { /* noop */ }, setTargetAtTime(v: number) { log.push('duck' + v); } });
class FakeNode {
  connect() { return this as any; }
  disconnect() { /* noop */ }
}
class FakeAudioCtx {
  state = 'running';
  currentTime = 0;
  destination = new FakeNode();
  sampleRate = 100;
  createGain() { return Object.assign(new FakeNode(), { gain: param() }) as any; }
  createWaveShaper() { return Object.assign(new FakeNode(), { curve: null }) as any; }
  decodeAudioData() { return Promise.resolve({ sampleRate: 100, getChannelData: () => new Float32Array(20).fill(0.5), clip: true } as any); }
  createOscillator() {
    log.push('osc');
    return Object.assign(new FakeNode(), {
      type: 'sine', frequency: param(),
      start() { /* noop */ }, stop() { /* noop */ },
    }) as any;
  }
  createBuffer(_ch: number, n: number) { return { getChannelData: () => new Float32Array(n) } as any; }
  createBufferSource() {
    // 無音のキープアライブと、操作音の再生を区別して記録する
    const n = Object.assign(new FakeNode(), { buffer: null as any, loop: false, playbackRate: param(), start() { log.push(n.buffer?.clip ? 'sfx' : 'keepalive'); }, stop() { /* noop */ } });
    return n as any;
  }
  createMediaElementSource() { return new FakeNode() as any; }
  resume() { this.state = 'running'; log.push('resume'); return Promise.resolve(); }
  suspend() { this.state = 'suspended'; log.push('suspend'); return Promise.resolve(); }
  close() { return Promise.resolve(); }
}
class FakeAudio {
  paused = true; src = ''; loop = false; preload = ''; volume = 1; currentTime = 0;
  play() { this.paused = false; log.push('play'); return Promise.resolve(); }
  pause() { this.paused = true; log.push('pause'); }
  removeAttribute() { /* noop */ }
  load() { /* noop */ }
}

beforeEach(() => {
  log = [];
  vi.resetModules();
  vi.useFakeTimers();
  (globalThis as any).AudioContext = FakeAudioCtx;
  (globalThis as any).Audio = FakeAudio;
  fetched = [];
  vi.stubGlobal('fetch', vi.fn((u: string) => { fetched.push(u); return Promise.resolve({ ok: !down, status: down ? 503 : 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }); }));
  down = false;
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }; // 読み込みの完了を待つ

const load = () => import('../src/audio');

describe('audio: OFF のときは鳴らさない／セッションを持たない', () => {
  it('BGM ON なら盤面入場で再生する', async () => {
    const a = await load();
    a.unlockAudio();
    a.startBgm('/bgm/battle.mp3');
    expect(log).toContain('play');
  });

  it('BGM OFF では startBgm しても再生しない（曲だけ覚える）', async () => {
    const a = await load();
    a.unlockAudio();
    a.setBgmEnabled(false);
    a.startBgm('/bgm/battle.mp3');
    expect(log).not.toContain('play');
    // ON に戻したらその曲が鳴り出す
    a.setBgmEnabled(true);
    expect(log).toContain('play');
  });

  it('再生中に BGM を OFF にしたら要素ごと止める（gain0で鳴らし続けない）', async () => {
    const a = await load();
    a.unlockAudio();
    a.startBgm('/bgm/battle.mp3');
    log = [];
    a.setBgmEnabled(false);
    expect(log).toContain('pause');
  });

  it('効果音もBGMもOFFなら AudioContext ごと停止する（無音キープアライブも止める）', async () => {
    const a = await load();
    a.unlockAudio();
    expect(log).toContain('keepalive'); // 通常はセッション維持のため無音ループを鳴らす
    a.setBgmEnabled(false);
    a.setAudioMuted(true);
    expect(log).toContain('suspend');
    // 全OFF中は次のユーザー操作でもセッションを起こさない
    log = [];
    a.unlockAudio();
    expect(log).not.toContain('resume');
    expect(log).not.toContain('keepalive');
  });

  it('効果音は OFF・非表示中は鳴らさない（復帰時の一斉発音を防ぐ）', async () => {
    const a = await load();
    a.unlockAudio();
    await settle();
    a.playSfx('click');
    expect(log).toContain('sfx');

    log = [];
    a.setAudioMuted(true);
    a.playSfx('click');
    expect(log).not.toContain('sfx');

    log = [];
    a.setAudioMuted(false);
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    a.playSfx('click');
    expect(log).not.toContain('sfx');
  });

  it('効果音が OFF の間は音源を読み込まない。ON にしたら読み込む', async () => {
    const a = await load();
    a.setAudioMuted(true);
    a.unlockAudio();
    expect(fetched).toEqual([]);
    a.setAudioMuted(false);
    expect(fetched.length).toBeGreaterThan(15);
  });

  it('音源が取れなくても止まらず、次の操作で取り直す', async () => {
    const a = await load();
    down = true;
    a.unlockAudio();
    await settle();
    expect(() => a.playSfx('hit')).not.toThrow();
    expect(log).not.toContain('sfx');
    down = false;
    a.unlockAudio();
    await settle();
    a.playSfx('ko');
    expect(log).toContain('sfx');
    const n = fetched.length;
    a.unlockAudio(); // 読み込み済みなら取り直さない
    expect(fetched.length).toBe(n);
  });

  it('同じ音が同時に重なったら1回だけ鳴らす（全体にドンを配る効果など）', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const a = await load();
    a.unlockAudio();
    await settle();
    const count = () => log.filter((x) => x === 'sfx').length;
    a.playSfx('don');
    a.playSfx('don');
    expect(count()).toBe(1);
    clock.mockReturnValue(1060);
    a.playSfx('don');
    expect(count()).toBe(2);
    clock.mockRestore();
  });

  it('重い一撃のときだけBGMを一瞬下げて、元に戻す', async () => {
    const a = await load();
    a.unlockAudio();
    await settle();
    a.playSfx('click');
    expect(log.filter((x) => x.startsWith('duck'))).toEqual([]);
    a.playSfx('hit');
    expect(log.filter((x) => x.startsWith('duck'))).toEqual(['duck0.35', 'duck1']);
  });

  it('コードが鳴らそうとする音は、すべて音源がそろっている', async () => {
    const { SOUNDS } = await import('../src/sfx');
    const src = import.meta.glob(['../src/**/*.{ts,tsx}', '../src/engine/raw/*.js'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const used = new Set<string>();
    for (const t of Object.values(src)) for (const m of t.matchAll(/(?:playSfx|\bsfx)\(([^()]*)\)/g)) for (const q of m[1].matchAll(/(?<!=== )'([a-zA-Z]+)'/g)) used.add(q[1]);
    expect(used.size).toBeGreaterThan(15);
    expect([...used].filter((n) => !(SOUNDS as readonly string[]).includes(n))).toEqual([]);
    const files = readdirSync('public/sfx').filter((f) => f.endsWith('.m4a')).map((f) => f.slice(0, -4)).sort();
    expect(files).toEqual([...SOUNDS].sort());
  });
});
