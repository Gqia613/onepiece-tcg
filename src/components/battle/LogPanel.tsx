// 盤面の右側の対戦ログ（横幅 1000px 以下では出さない。元 sidePanelHTML の「ログ」タブにあたる）。
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEngineStore } from '../../state/engineStore';
import { useNetStore } from '../../state/netStore';
import { logRows } from '../../engine/logView';

export function LogPanel() {
  const logs = useEngineStore((s) => s.logs);
  const mySeat = useNetStore((s) => s.mySeat);
  const solo = useNetStore((s) => s.solo);
  const replay = useNetStore((s) => s.replayActive);
  const names = useNetStore((s) => s.names);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true); // 一番下を見ている間だけ、新しい行を追いかける
  const [behind, setBehind] = useState(false);

  const rows = useMemo(() => logRows(logs, solo || replay ? null : mySeat), [logs, solo, replay, mySeat]);
  const mine = solo ? 'me' : mySeat; // 1人回しは席が毎ターン入れ替わるので、色と名前は固定する
  const who = (side: 'me' | 'cpu') => names?.[side] || (side === mine ? 'あなた' : solo ? '相手' : 'CPU');

  const toEnd = () => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; stick.current = true; setBehind(false); };
  useLayoutEffect(() => {
    const b = box.current;
    // 全部が収まる長さに戻ったとき（新しい対戦・リプレイで前の手へ移動）も、また追いかける
    if (b && (stick.current || b.scrollHeight - b.clientHeight < 32)) toEnd();
  }, [rows]);
  const onScroll = () => {
    const b = box.current; if (!b) return;
    stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 32;
    setBehind(!stick.current);
  };

  return (
    <section className="logpanel" aria-label="対戦ログ">
      <h2>対戦ログ</h2>
      <div className="lp-box" ref={box} onScroll={onScroll} tabIndex={0}>
        {rows.length === 0 ? <p className="lp-empty">まだ記録がありません</p> : null}
        {rows.map((r, i) => {
          const side = r.side ? (r.side === mine ? ' me' : ' cpu') : '';
          const body = r.parts.map((p, n) => (p.bold ? <b key={n}>{p.text}</b> : p.text));
          if (r.kind === 'turn') return <div key={i} className={'lp-turn' + side}>{body}</div>;
          return (
            <div key={i} className={'logline' + (r.side ? side : ' sys')}>
              {r.first ? <span className="lp-who">{who(r.side!)}</span> : null}{body}
            </div>
          );
        })}
      </div>
      {behind ? <button className="lp-latest" onClick={toEnd}>最新へ</button> : null}
    </section>
  );
}
