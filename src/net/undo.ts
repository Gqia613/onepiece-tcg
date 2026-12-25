// 一手戻す（CPU対戦と1人回しだけ。オンライン対戦・観戦・リプレイでは使えない）。
// 自分のターンの操作（手札を使う・カードのメニューを開く・ターン終了）の直前の状態を積んでおき、1つずつ戻す。
// 乱数の状態も一緒に戻す＝同じ操作をやり直せば同じ結果になる（引き直しや CPU の手の選び直しはできない）。
import { create } from 'zustand';
import { useEngineStore } from '../state/engineStore';
import { useNetStore } from '../state/netStore';
import { copyState, restoreState } from '../engine/stateCopy';
import { cpuRecordingMark, rewindCpuRecording, type RecordingMark } from './cpuRecorder';

interface UndoPoint {
  state: Record<string, any>;
  rng: number;
  hash: string; // 何も変わらなかった操作（メニューを開いて閉じただけ等）を飛ばすため
  logs: Array<{ cls: string; html: string }>;
  rec: RecordingMark | null;
}

const MAX_POINTS = 80; // 1局の自分の操作数を十分に超える数（古いものから捨てる）
let points: UndoPoint[] = [];
let engineOf: any = null;

export const useUndoStore = create<{ count: number }>(() => ({ count: 0 }));
const publish = () => useUndoStore.setState({ count: points.length });

function allowed(): boolean {
  const n = useNetStore.getState();
  return n.mode !== 'online' && !n.spectating && !n.replayActive;
}

// 対戦の開始・終了で呼ぶ
export function clearUndo(): void {
  if (!points.length && !engineOf) return;
  points = [];
  engineOf = null;
  publish();
}

// 操作を適用する直前に呼ぶ
export function markUndoPoint(engine: any): void {
  if (!allowed() || !engine?.G?.inGame || engine.G.winner) return;
  if (engineOf !== engine) { points = []; engineOf = engine; }
  const hash = String(engine.hashGameState());
  const top = points[points.length - 1];
  if (top && top.hash === hash && top.rng === engine.rngState()) return;
  const state = copyState(engine.G);
  // 操作の途中の目印は持ち越さない（戻った先は「何もしていない自分のターン」）
  state.busy = false; state.promptState = null; state.pendingChoice = null; state.attackSel = null;
  points.push({ state, rng: engine.rngState(), hash, logs: useEngineStore.getState().logs, rec: cpuRecordingMark() });
  if (points.length > MAX_POINTS) points.shift();
  publish();
}

// 今すぐ戻せるか（自分のターンで、何も処理していない時だけ）
export function canUndo(engine: any): boolean {
  if (!points.length || engineOf !== engine || !allowed()) return false;
  const G = engine.G, s = useEngineStore.getState();
  return !!G.inGame && !G.winner && G.active === useNetStore.getState().mySeat && !!G.myActable
    && !G.busy && !G.attackSel && !G.promptState && !G.pendingChoice && !s.prompt && !s.pick;
}

export function undoOnce(engine: any): boolean {
  if (!canUndo(engine)) return false;
  // 今の盤面と同じ記録は飛ばす
  const now = String(engine.hashGameState());
  let p = points.pop();
  while (p && p.hash === now && points.length) p = points.pop();
  if (!p || p.hash === now) { publish(); useEngineStore.getState().bump(); return false; }
  restoreState(engine.G, p.state);
  engine.rngState(p.rng);
  if (useNetStore.getState().solo) useNetStore.getState().setMySeat(engine.G.active); // 相手側のターンへ戻ったら席も合わせる
  useEngineStore.setState({ logs: p.logs, fxQueue: [], atk: null, trigger: null, lethal: null, thinking: false, hover: null });
  rewindCpuRecording(p.rec); // ログを戻した後（戻したログを新しい手として記録しない）
  publish();
  useEngineStore.getState().bump();
  return true;
}
