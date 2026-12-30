// 相手の手札。自分の手札（Hand）と向かい合うように、盤の向こう側＝画面の上端中央に裏向きで並べる。
// 中身は見せない。カードの番号や uid も DOM に出さない（枚数だけがわかる）。
import type { CSSProperties } from 'react';
import { motion } from 'framer-motion';
import { useEngineStore } from '../../state/engineStore';
import type { Side } from '../../engine/types';

export function OppHand({ side }: { side: Side }) {
  const engine = useEngineStore((s) => s.engine);
  useEngineStore((s) => s.version); // 再描画トリガ
  if (!engine) return null;
  const hand = (engine.G.players?.[side]?.hand ?? []) as any[];
  const n = hand.length;

  return (
    // --gaps=札と札の間の数。枚数が増えたら重なりを深くして、幅を一定に収める（extras.css）
    <div className="opphand" style={{ '--gaps': Math.max(1, n - 1) } as CSSProperties} title={`相手の手札 ${n}枚`}>
      {hand.map((c, i) => (
        <motion.div
          key={c?.uid ?? `h${i}`}
          className="hback"
          initial={{ opacity: 0, y: -24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 460, damping: 32 }}
        />
      ))}
      <span className="oh-n">{n}枚</span>
    </div>
  );
}
