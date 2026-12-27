// 盤面/手札の1カード。中核コンポーネント。
// ★アニメ構造（堅牢化）:
//   外側 motion.div = 宣言的 initial/animate/exit（毎レンダーで必ず steady へ駆動＝opacity0で固まらない）
//   内側 motion.div = 一時アニメ(lunge/shake/dmg/ko)を useAnimationControls で。transformが外側と競合しない。
// transform は全て motion 管理（CSS .card.rest の rotate は使わず animate の rotate で表現）。
import { useEffect, useRef, useState } from 'react';
import { motion, useAnimationControls } from 'framer-motion';
import { useEngineStore } from '../../state/engineStore';
import { useNetStore } from '../../state/netStore';
import { resolveCardClick, atkGlow, type CardCtx } from '../../engine/interaction';
import { IMG, IMG_RAW } from '../../engine/img';
import type { Card as TCard } from '../../engine/types';

const COLOR_HEX: Record<string, string> = {
  赤: '#d2473f', 緑: '#2f9e63', 青: '#3a7fc9', 紫: '#9a57d4', 黒: '#5a6170', 黄: '#c9b03a',
};
const KW_SHORT: Record<string, string> = { blocker: 'B', rush: '速', doubleAttack: 'W', banish: 'バ', unblockable: '貫' };

export function Card({ card, ctx }: { card: TCard; ctx: CardCtx }) {
  const engine = useEngineStore((s) => s.engine)!;
  const pick = useEngineStore((s) => s.pick);
  const prompt = useEngineStore((s) => s.prompt);
  useEngineStore((s) => s.version); // 再描画トリガ
  const fxQueue = useEngineStore((s) => s.fxQueue);
  const removeFx = useEngineStore((s) => s.removeFx);
  const battleFx = useEngineStore((s) => s.battleFx);

  const fx = useAnimationControls(); // 内側の一時アニメ用
  const [imgStage, setImgStage] = useState(0); // 0=weserv,1=raw,2=fallback
  const seenAnim = useRef<Set<number>>(new Set());
  // タッチ長押し→カード詳細モーダル（H6）。長押し発火後の click は1回無視。
  const lpTimer = useRef<any>(null);
  const lpFired = useRef(false);
  const lpStart = useRef<{ x: number; y: number } | null>(null);

  const mySeat = useNetStore((s) => s.mySeat);
  const b = card.base;
  const isOppCard = card.owner !== mySeat; // 相手側=画面上段（回転・アニメの向きは席でなく上下で決める）
  const rot = card.rested ? (isOppCard ? -90 : 90) : 0;
  const showPow = b.type === 'CHAR' || b.type === 'LEADER';
  const beh = resolveCardClick(engine, pick, prompt, card, ctx);
  const glow = atkGlow(engine, card);

  // animClass 由来の一時アニメ（内側 fx へ。外側の steady とは独立）
  useEffect(() => {
    const ev = fxQueue.find((f) => f.type === 'anim' && f.uid === card.uid && !seenAnim.current.has(f.id)) as
      | { id: number; cls: string }
      | undefined;
    if (!ev) return;
    seenAnim.current.add(ev.id);
    removeFx(ev.id);
    runAnim(ev.cls);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxQueue]);

  async function runAnim(cls: string) {
    const up = isOppCard ? 1 : -1;
    try {
      if (cls.indexOf('lunge') === 0 || cls === 'attack') {
        await fx.start({ y: [0, up * 26, 0], scale: [1, 1.06, 1], transition: { duration: 0.42 } });
      } else if (cls === 'shake') {
        await fx.start({ x: [0, -5, 5, -5, 5, 0], transition: { duration: 0.4 } });
      } else if (cls === 'dmg' || cls === 'dmgflash') {
        await fx.start({ filter: ['brightness(1)', 'brightness(2.2)', 'brightness(1)'], transition: { duration: 0.5 } });
      } else if (cls === 'ko' || cls === 'koanim') {
        await fx.start({ scale: [1, 1.1, 0.9], transition: { duration: 0.3 } });
      } else if (cls === 'counterflash') {
        // カウンター発動: 青い防壁の発光（レビュー済みの内側レイヤ＝外側transformと競合しない）
        await fx.start({ filter: ['none', 'drop-shadow(0 0 14px #57c8ff) brightness(1.55) saturate(1.3)', 'none'], transition: { duration: 0.45 } });
      }
      fx.start({ x: 0, y: 0, scale: 1, filter: 'none', transition: { duration: 0.12 } });
    } catch { /* 途中でカードが画面から消えた */ }
  }

  const classes = ['card'];
  if (b.type === 'LEADER') classes.push('leader');
  if (card.rested) classes.push('rest');
  if (isOppCard && card.rested) classes.push('flip');
  if (beh.highlight) classes.push(beh.highlight === 'danger' ? 'selectable danger-sel' : beh.highlight);
  if (glow) classes.push(glow);
  if (beh.clickable) classes.push('clickable');

  const kwChips: string[] = [];
  (['blocker', 'rush', 'doubleAttack', 'banish'] as const).forEach((k) => {
    if ((b as any)[k] || (card.kwGrant || []).some((g) => g.kw === k)) kwChips.push(KW_SHORT[k]);
  });
  // 状態チップ: 相手効果による一時状態は盤面から読み取れないため明示（「バニラがアタックできない」等の混乱防止）
  if ((card as any).noAtkSeq != null) kwChips.push('攻撃不可');
  if ((card as any).negSeq != null) kwChips.push('効果無効');
  if ((card as any).frozen) kwChips.push('凍結');
  // 「レストにできない」（restImmune）＝アタックもブロックもできず、レスト効果の対象にもならない。
  // 盤面からは全く読み取れない状態なので必ず出す（OP16-032 ハンコック等）。
  // ★turnSeq境界チェック必須: restImmuneUntil はエンジンの clearNegation が失効時にnull化するが、
  //   フィールドが残っていても turnSeq>restImmuneUntil なら効果は切れている（isRestImmuneと同じ<=境界）。
  //   これを見ずに !=null だけで出すと相手エンドフェイズ後まで「レスト不可」が残留した（実バグ）。
  if ((card as any).restImmuneUntil != null && engine?.G && engine.G.turnSeq <= (card as any).restImmuneUntil) kwChips.push('レスト不可');
  // 【ブロッカー】を発動できない（denyBlocker）状態。ブロッカーなのにブロック選択に出ない理由を可視化。
  if ((card as any).noBlockSeq != null && engine?.G && (card as any).noBlockSeq === engine.G.turnSeq) kwChips.push('ブロック不可');

  const colorHex = COLOR_HEX[(b.color && b.color[0]) as string] || '#1a2c3c';
  const src = imgStage === 0 ? IMG(card.no) : imgStage === 1 ? IMG_RAW(card.no) : '';

  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0]; if (!t) return;
    lpFired.current = false; lpStart.current = { x: t.clientX, y: t.clientY };
    clearTimeout(lpTimer.current);
    lpTimer.current = setTimeout(() => {
      lpFired.current = true;
      useEngineStore.getState().setZoomCard({ no: card.no, name: card.base.name });
      if ((navigator as any).vibrate) { try { (navigator as any).vibrate(12); } catch { /* ignore */ } }
    }, 450);
  }
  function onTouchMove(e: React.TouchEvent) {
    const t = e.touches[0]; if (!t || !lpStart.current) return;
    if (Math.abs(t.clientX - lpStart.current.x) > 10 || Math.abs(t.clientY - lpStart.current.y) > 10) { clearTimeout(lpTimer.current); lpTimer.current = null; }
  }
  function onTouchEnd() { clearTimeout(lpTimer.current); lpTimer.current = null; }
  function onClick() { if (lpFired.current) { lpFired.current = false; return; } beh.onClick && beh.onClick(); }

  return (
    <motion.div
      className={classes.join(' ')}
      data-uid={card.uid}
      data-no={card.no}
      initial={{ opacity: 0, scale: 0.78, y: ctx === 'hand' ? 24 : 12, rotate: rot }}
      animate={{ opacity: 1, scale: battleFx && glow === 'atk-active' ? 1.1 : 1, y: 0, rotate: rot }} // アタック中は結果が出るまで浮かせておく
      exit={{ opacity: 0, scale: 0.5, rotate: rot + 16 }}
      transition={{ type: 'spring', stiffness: 460, damping: 32 }}
      whileHover={ctx === 'hand' ? { y: -20, scale: 1.12, zIndex: 30, transition: { duration: 0.12 } } : undefined}
      onClick={onClick}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      // ホバーで効果プレビュー（hover専用スライス更新＝Card自身は再購読しないので再描画されない）
      onMouseEnter={() => useEngineStore.getState().setHover(card)}
      onMouseLeave={() => { if (useEngineStore.getState().hover === card) useEngineStore.getState().setHover(null); }}
      title={b.name}
    >
      {/* 内側: 一時アニメ層（lunge/shake/dmg）。レイアウト・enter/exit には影響しない */}
      <motion.div animate={fx} style={{ width: '100%', height: '100%', position: 'relative' }}>
        {imgStage < 2 && (
          <img
            src={src}
            referrerPolicy="no-referrer"
            decoding="async"
            alt={b.name}
            onError={() => setImgStage((s) => s + 1)}
          />
        )}
        {imgStage === 2 && (
          <div className="fallback" style={{ ['--cc' as any]: colorHex, display: 'flex' }}>
            <div className="fb-top">
              <span className="cost">{b.cost != null ? b.cost : '-'}</span>
              {b.counter ? <span className="ctr">C{b.counter}</span> : null}
            </div>
            <div className="nm">{b.name}</div>
            <div className="typ">
              {typeJa(b.type)}
              {b.traits && b.traits.length ? ' / ' + b.traits[0] : ''}
            </div>
            {showPow && b.power != null ? <div className="pw">{b.power}</div> : null}
          </div>
        )}
        {showPow ? <div className="cnr-power">{safePow(engine, card)}</div> : null}
        {/* 盤面のコスト表示は「印刷コストと実効コストが違うときだけ」出す。
            OP17のエルバフ勢は「このキャラのコスト+12」で盤面コストが跳ね上がるが、
            盤面にはコストが出ないため『コスト12以上のキャラがいないのに条件が満たされる』ように見えていた（実対戦報告 2026-08-23）。 */}
        {ctx !== 'hand' && b.type === 'CHAR' && boardCostShift(engine, card) !== null ? (
          <div className="bcostchip" title="このキャラの現在のコスト（効果による増減込み）">{boardCostShift(engine, card)}</div>
        ) : null}
        {card.attachedDon > 0 ? <div className="donbadge">+{card.attachedDon}</div> : null}
        {kwChips.length ? (
          <div className="kw">{kwChips.map((k, i) => <span key={i}>{k}</span>)}</div>
        ) : null}
        {/* 手札カードのコストバッジ（出せる=緑発光 / コスト軽減中=◆枠）。元 cardHTML の costChip。 */}
        {ctx === 'hand' && b.cost != null ? (
          <div className={'costchip' + (beh.highlight === 'playable' ? ' ok' : '') + (safeEffCost(engine, card) < (b.cost as number) ? ' disc' : '')}>
            {safeEffCost(engine, card)}
          </div>
        ) : null}
      </motion.div>
    </motion.div>
  );
}

function typeJa(t: string) {
  return ({ CHAR: 'キャラ', EVENT: 'イベント', STAGE: 'ステージ', LEADER: 'リーダー' } as any)[t] || t;
}
function safePow(engine: any, card: TCard): number {
  try { return engine.power(card); } catch { return card.base.power || 0; }
}
// 手札コストチップ用の実効コスト（costMod 等を反映）。失敗時は素のコスト。
function safeEffCost(engine: any, card: TCard): number {
  try { const v = engine.effCost(card.owner, card); return typeof v === 'number' ? v : (card.base.cost || 0); }
  catch { return card.base.cost || 0; }
}

// 盤面の実効コスト（staticCost/addCostBuff 込み）。印刷コストと同じなら null＝バッジを出さない。
function boardCostShift(engine: any, card: TCard): number | null {
  try {
    if (typeof engine.boardCost !== 'function') return null;
    const v = engine.boardCost(card);
    if (typeof v !== 'number') return null;
    return v === (card.base.cost || 0) ? null : v;
  } catch { return null; }
}
