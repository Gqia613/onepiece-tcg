// CPU戦リプレイの再生。記録した盤面（engine/frames.ts）を順に G へ入れて表示するだけで、対戦の処理は動かさない
// ＝どの手へもすぐ移れる。操作は netStore.replayActive で止める（オンライン対戦のリプレイと同じ）。
import { create } from 'zustand';
import { useEngineStore } from '../state/engineStore';
import { useNetStore } from '../state/netStore';
import { loadFrame, turnStarts, valuesAt } from '../engine/frames';
import { clearUndo } from './undo';
import type { CpuReplay } from './cpuRecorder';

interface FrameReplayState {
  active: boolean;
  playing: boolean;
  speed: 1 | 2 | 4;
  idx: number;
  total: number;
  text: string;       // 今の手のログ
  textSide: string;
  turn: number;       // 何ターン目か
  result: string;     // 最後の手だけに出す結果
  exitTo: string;     // 終了したときに戻る画面
}
const EMPTY: FrameReplayState = { active: false, playing: false, speed: 1, idx: 0, total: 0, text: '', textSide: '', turn: 0, result: '', exitTo: '/stats' };
export const useFrameReplay = create<FrameReplayState>(() => EMPTY);

const STEP_MS = 1400; // 1倍速で1手を見せる時間
let data: CpuReplay | null = null;
let starts: number[] = [];
let cur: { i: number; values: Record<string, any> } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };

function show(i: number): void {
  const engine = useEngineStore.getState().engine;
  if (!data || !engine) return;
  const total = data.frames.frames.length;
  const idx = Math.max(0, Math.min(total - 1, i));
  cur = { i: idx, values: valuesAt(data.frames, idx, cur ?? undefined) };
  const atk = loadFrame(engine.G, data.frames, cur.values, engine.C);
  const logs = data.frames.frames[idx].l || [];
  const last = idx === total - 1;
  const w = data.winner;
  // ログ欄には、いま見せている手までの分を出す
  const shown = data.frames.frames.slice(0, idx + 1).flatMap((f) => (f.l || []).map(([cls, html]) => ({ cls, html })));
  useEngineStore.setState({ atk: atk as any, hover: null, fxQueue: [], trigger: null, lethal: null, logs: shown });
  useFrameReplay.setState({
    idx,
    text: logs.map((l) => l[1]).join('　'),
    textSide: logs[0]?.[0] || '',
    turn: Number(engine.G.turnDisp || engine.G.turnSeq) || 0,
    result: last ? (w === 'host' || w === 'guest' ? `${data.names[w]}の勝ち${data.reason ? `（${data.reason}）` : ''}` : '引き分け') : '',
    ...(last ? { playing: false } : {}),
  });
  useEngineStore.getState().bump();
}

function schedule(): void {
  stopTimer();
  const s = useFrameReplay.getState();
  if (!s.active || !s.playing) return;
  timer = setTimeout(() => { show(useFrameReplay.getState().idx + 1); schedule(); }, STEP_MS / s.speed);
}

export function startFrameReplay(d: CpuReplay, exitTo = '/stats'): void {
  stopTimer();
  clearUndo();
  const es = useEngineStore.getState(), net = useNetStore.getState();
  try { es.engine?.backToSelect?.(); } catch { /* ignore */ }
  es.setEnd(null);
  net.setSolo(false); // 1人回しの席追従を止める
  net.setReplayActive(true);
  net.setNames({ me: d.names.host || 'あなた', cpu: d.names.guest || 'CPU' });
  net.setMySeat('me');
  data = d;
  cur = null;
  starts = turnStarts(d.frames);
  useFrameReplay.setState({ ...EMPTY, active: true, playing: true, total: d.frames.frames.length, exitTo });
  show(0);
  schedule();
}

// 1手ずつ・ターンごと・つまみでの移動は、再生を止めて動かす
export function frameSeek(i: number): void { useFrameReplay.setState({ playing: false }); stopTimer(); show(i); }
export const frameStep = (n: 1 | -1): void => frameSeek(useFrameReplay.getState().idx + n);
export function frameTurn(dir: 1 | -1): void {
  const { idx, total } = useFrameReplay.getState();
  const to = dir > 0 ? starts.find((s) => s > idx) ?? total - 1 : [...starts].reverse().find((s) => s < idx) ?? 0;
  frameSeek(to);
}
export function framePlay(): void {
  const s = useFrameReplay.getState();
  if (!s.active) return;
  if (!s.playing && s.idx >= s.total - 1) show(0); // 最後まで見たら最初から
  useFrameReplay.setState({ playing: !s.playing });
  schedule();
}
export function frameSpeed(speed: 1 | 2 | 4): void { useFrameReplay.setState({ speed }); schedule(); }
// 上下の席を入れ替える（相手の手札を見る）
export function frameFlip(): void {
  const net = useNetStore.getState();
  net.setMySeat(net.mySeat === 'me' ? 'cpu' : 'me');
  useEngineStore.getState().bump();
}

export function stopFrameReplay(): void {
  if (!useFrameReplay.getState().active) return;
  stopTimer();
  data = null; cur = null; starts = [];
  useFrameReplay.setState(EMPTY);
  const net = useNetStore.getState(), es = useEngineStore.getState();
  net.setReplayActive(false);
  net.setNames(null);
  net.setMySeat('me');
  es.setAtk(null);
  useEngineStore.setState({ logs: [] });
  try { es.engine?.backToSelect?.(); } catch { /* ignore */ }
  es.setEnd(null);
  es.bump();
}
