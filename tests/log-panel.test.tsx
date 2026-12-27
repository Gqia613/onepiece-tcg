// @vitest-environment happy-dom
// 対戦ログ: 相手だけが知っているカード名を出さないこと、名前を HTML として扱わないこと、対戦ごと・手ごとに正しい範囲が出ること。
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { hidePrivate, logRows } from '../src/engine/logView';
import { useEngineStore } from '../src/state/engineStore';
import { useNetStore } from '../src/state/netStore';
import { LogPanel } from '../src/components/battle/LogPanel';

const set = (logs: Array<[string, string]>) => act(() => { useEngineStore.setState({ logs: logs.map(([cls, html]) => ({ cls, html })) }); });
afterEach(() => { cleanup(); act(() => { useEngineStore.setState({ logs: [] }); const n = useNetStore.getState(); n.setMySeat('me'); n.setSolo(false); n.setReplayActive(false); n.setNames(null); }); });
const text = () => document.querySelector('.lp-box')!.textContent || '';

describe('相手の非公開情報', () => {
  // エンジンのソースにあるログの文面を集め、「見るだけ」「裏向き」に当たるものが伏せられるかを全部見る
  const src = ['10-engine-core', '20-targeting-fx', '30-flow-battle'].map((f) => readFileSync(`engine/src/${f}.js`, 'utf8')).join('\n');
  const lines = [...src.matchAll(/flog\([^,`]+, `((?:[^`\\]|\\.)*)`\)/g)].map((m) => m[1].replace(/\$\{((?:[^{}])*)\}/g, (_, e: string) => {
    const alt = e.match(/\?\s*'[^']*'\s*:\s*'([^']*)'\s*$/); // 裏向き側（表向きでない側）の文面にする
    return alt ? alt[1] : /base\.name/.test(e) ? 'SECRET' : '3';
  }));
  const isPrivate = (t: string) => /確認: /.test(t) || /^手札の.*裏向き/.test(t) || /^「[^」]*」をライフの上に加えた$/.test(t) || /^【トリガー】.*→「/.test(t);

  it('エンジンのログの文面を読み取れている', () => {
    expect(lines.length).toBeGreaterThan(150);
    expect(lines.filter((t) => isPrivate(t) && t.includes('SECRET')).length).toBeGreaterThanOrEqual(6);
  });
  it.each(lines.filter((t) => isPrivate(t) && t.includes('SECRET')))('伏せる: %s', (t) => { expect(hidePrivate(t)).not.toContain('SECRET'); });
  it('公開されている情報は伏せない', () => {
    for (const t of ['「ルフィ」が登場', 'デッキの上を公開: ゾロ', '手札2枚を捨てた: ナミ、ロビン', '「ナミ」を手札に', '【カポネ】「ロー」をライフの上に裏向きで加えた', '「ロー」をライフの上に表向きで加えた']) expect(hidePrivate(t)).toBe(t);
  });
  it('自分の分は見え、相手の分は伏せる。1人回しとリプレイでは両方見える', () => {
    render(<LogPanel />);
    set([['me', 'デッキ上3枚を確認: ルフィ、ゾロ'], ['cpu', 'デッキ上5枚を確認: エネル、万雷']]);
    expect(text()).toContain('ルフィ、ゾロ'); expect(text()).not.toContain('エネル'); expect(text()).toContain('デッキ上5枚を確認');
    act(() => useNetStore.getState().setMySeat('cpu')); // オンラインのゲスト
    expect(text()).not.toContain('ルフィ'); expect(text()).toContain('エネル、万雷');
    act(() => useNetStore.getState().setSolo(true));
    expect(text()).toContain('ルフィ'); expect(text()).toContain('エネル');
    act(() => { useNetStore.getState().setSolo(false); useNetStore.getState().setReplayActive(true); });
    expect(text()).toContain('ルフィ'); expect(text()).toContain('エネル');
  });
});

describe('表示', () => {
  it('ターンの見出しと、誰の行動か（変わったところだけ）が出る', () => {
    render(<LogPanel />);
    set([['sys', '先攻は <b>CPU</b>'], ['cpu', 'CPUのターン <b>(ターン1)</b>'], ['cpu', '「プリン」が登場'], ['cpu', '1ドロー'], ['me', 'ライフ1枚を手札に'], ['me', 'あなたのターン (ターン2)']]);
    expect([...document.querySelectorAll('.lp-turn')].map((e) => e.textContent)).toEqual(['CPUのターン (ターン1)', 'あなたのターン (ターン2)']);
    expect([...document.querySelectorAll('.lp-who')].map((e) => e.textContent)).toEqual(['CPU', 'あなた']);
    expect(document.querySelectorAll('.logline.sys').length).toBe(1);
  });
  it('プレイヤー名の中のタグを HTML として扱わない', () => {
    render(<LogPanel />);
    set([['me', '<img src=x onerror=alert(1)>太郎のターン <b>(ターン1)</b>']]);
    expect(document.querySelector('.lp-box img')).toBeNull();
    expect(text()).toContain('太郎のターン');
  });
  it('オンラインのゲスト（cpu 席）では、自分の行が自分の色になる', () => {
    expect(logRows([{ cls: 'cpu', html: '1ドロー' }], 'cpu')[0].side).toBe('cpu');
    act(() => { const n = useNetStore.getState(); n.setMySeat('cpu'); n.setNames({ me: 'ホスト', cpu: 'ゲスト' }); });
    render(<LogPanel />); set([['cpu', '1ドロー']]);
    expect(document.querySelector('.logline.me .lp-who')!.textContent).toBe('ゲスト');
  });
});
