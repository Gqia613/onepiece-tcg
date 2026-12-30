// 対戦画面（盤面のみ）。元 render()（src/40-ui-render.js:417-433）の #board>.felt 構造を忠実再現。
// 演出オーバーレイ群は App 側（#screen の外＝body相当）にマウントする（クリップ防止）。
import { useEffect, useLayoutEffect } from 'react';
import { useEngineStore } from '../state/engineStore';
import { useNetStore } from '../state/netStore';
import { Side } from '../components/battle/Side';
import { Hand } from '../components/battle/Hand';
import { OppHand } from '../components/battle/OppHand';
import { Controls } from '../components/battle/Controls';
import { LogPanel } from '../components/battle/LogPanel';
import { FrameReplayBar } from '../components/battle/FrameReplayBar';
import { clearTableTurn, playTableTurn, prepareTableTurn } from '../components/fx/tableTurn';

export default function Battle() {
  const engine = useEngineStore((s) => s.engine);
  const pick = useEngineStore((s) => s.pick);
  const mySeat = useNetStore((s) => s.mySeat);
  const view3d = useEngineStore((s) => s.view3d);
  useEngineStore((s) => s.version); // 再描画トリガ

  // 1人回しで手番が移ったら、テーブルを回して上下を入れ替える（席が変わる直前に写しを取り、入れ替わった直後に回し始める）
  useEffect(() => {
    const off = useNetStore.subscribe((s, p) => {
      if (s.solo && p.solo && s.mySeat !== p.mySeat && useEngineStore.getState().battleFx) prepareTableTurn(); // メニューの「カード演出」OFF なら回さない
    });
    return () => { off(); clearTableTurn(); };
  }, []);
  useLayoutEffect(() => { playTableTurn(); }, [mySeat]);

  if (!engine) return null;
  const G = engine.G;
  const oppSeat = mySeat === 'me' ? 'cpu' : 'me';

  // 自席の選択中だけ盤面を減光（相手の選択中は通常表示のまま観戦）
  const myPick = pick && (!pick.side || pick.side === mySeat) ? pick : null;
  const pinch = !!(G.inGame && !G.winner && G.players?.[mySeat]?.life && G.players[mySeat].life.length <= 1);
  const feltCls =
    'felt' +
    (view3d ? ' v3d' : '') + // 斜めから見たテーブル表示（見た目だけ。CSS は extras.css）
    (myPick ? ' picking' : '') +
    (G.attackSel ? ' selecting' : '') +
    (pinch ? ' pinch' : '') + // 残ライフ1以下＝画面縁が赤く明滅（緊張の可視化）
    (myPick && myPick.uids && myPick.uids.size >= 4 ? ' many-sel' : '');

  return (
    <div id="board">
      <div className={feltCls}>
        <OppHand key={oppSeat} side={oppSeat} />
        {/* 3D 表示で傾けるのはこの板だけ。.felt を傾けると、.felt 基準で座標を出している演出（攻撃線・ドロー等）がずれる */}
        <div className="tablestage">
          <div className="tabletop">
            {/* key=席。上下が入れ替わるときに中身を作り直さず、そのまま移す（カードの登場・退場の動きが出ないように） */}
            <Side key={oppSeat} side={oppSeat} />
            <div className="midline"><span className="vs">VS</span></div>
            <Side key={mySeat} side={mySeat} />
          </div>
          <div className="fxstage" aria-hidden="true" />{/* カード演出の層（components/fx/boardFx.ts が中身を出し入れする） */}
        </div>
        <Hand />
        <Controls />
        <FrameReplayBar />
      </div>
      <LogPanel />
    </div>
  );
}
