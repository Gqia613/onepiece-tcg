// CPU戦リプレイの操作欄（盤面の下、ふだん「ターン終了」がある場所に出す）。
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useNetStore } from '../../state/netStore';
import { frameFlip, framePlay, frameSeek, frameSpeed, frameStep, frameTurn, stopFrameReplay, useFrameReplay } from '../../net/frameReplay';
import { Icon } from '../ui/Icon';

export function FrameReplayBar() {
  const navigate = useNavigate();
  const st = useFrameReplay();
  const names = useNetStore((s) => s.names);
  const mySeat = useNetStore((s) => s.mySeat);
  if (!st.active) return null;
  const side = st.textSide === 'me' || st.textSide === 'cpu' ? st.textSide : null;
  const opp = names ? names[mySeat === 'me' ? 'cpu' : 'me'] : '相手';
  return (
    <div className="framebar">
      <div className="fb-text" title={st.text}>
        <b>{st.turn}ターン目</b>
        {st.result ? <span className="fb-result">{st.result}</span> : <span>{side && names ? `${names[side]}：` : ''}{st.text}</span>}
      </div>
      <input type="range" className="fb-slider" min={0} max={Math.max(0, st.total - 1)} value={st.idx} aria-label="再生位置"
        aria-valuetext={`${st.idx + 1}手目`} onChange={(e) => frameSeek(Number(e.target.value))} />
      <div className="fb-btns">
        <button title="前のターンへ" aria-label="前のターンへ" onClick={() => frameTurn(-1)}><Icon.skipForward size={14} style={{ transform: 'scaleX(-1)' }} /></button>
        <button title="1手戻る" aria-label="1手戻る" disabled={st.idx <= 0} onClick={() => frameStep(-1)}><Icon.chevronLeft size={16} /></button>
        <button className="main" title={st.playing ? '一時停止' : '再生'} aria-label={st.playing ? '一時停止' : '再生'} onClick={framePlay}>
          {st.playing ? <Icon.pause size={15} /> : <Icon.play size={15} />}
        </button>
        <button title="1手進む" aria-label="1手進む" disabled={st.idx >= st.total - 1} onClick={() => frameStep(1)}><Icon.chevronRight size={16} /></button>
        <button title="次のターンへ" aria-label="次のターンへ" onClick={() => frameTurn(1)}><Icon.skipForward size={14} /></button>
        <span className="fb-count">{st.idx + 1}/{st.total}</span>
        <button title="再生速度" aria-label={`再生速度 ${st.speed}倍`} onClick={() => frameSpeed(st.speed === 1 ? 2 : st.speed === 2 ? 4 : 1)}>{st.speed}倍</button>
        <button title={`${opp}の側から見る（手札も見えます）`} aria-label="視点を入れ替える" onClick={frameFlip}><Icon.repeat size={14} /></button>
        <button className="quit" title="リプレイを終了" aria-label="リプレイを終了" onClick={() => navigate(st.exitTo)}><Icon.x size={15} /></button>
      </div>
    </div>
  );
}

// 盤面以外の画面へ移ったら再生を終える（メニューや戻るボタンからの離脱も含む）
export function FrameReplayGuard() {
  const active = useFrameReplay((s) => s.active);
  const onPlay = useLocation().pathname === '/battle/play';
  const seen = useRef(false); // 開始直後の「まだ盤面へ移っていない」間は止めない
  useEffect(() => {
    if (!active) { seen.current = false; return; }
    if (onPlay) { seen.current = true; return; }
    if (seen.current) stopFrameReplay();
  }, [active, onPlay]);
  return null;
}
