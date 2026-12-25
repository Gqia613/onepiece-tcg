// 試し引き: デッキを切って最初の手札5枚を引き、引き直しと1枚ずつのドローを試す。
// 対戦と同じ順番（手札5枚→ライフ→山札）で上から配る。対戦エンジンの状態は使わない。
import { useState } from 'react';
import { motion } from 'framer-motion';
import { useEngineStore } from '../../state/engineStore';
import { IMG } from '../../engine/img';
import { ZoomView } from './CardZoom';

export function shuffledDeck(list: Record<string, number>, rnd: () => number = Math.random): string[] {
  const a = Object.entries(list).flatMap(([no, n]) => Array.from({ length: Math.max(0, n) }, () => no));
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function TestDraw({ deck, onClose }: {
  deck: { name?: string; leader: string; list: Record<string, number> };
  onClose: () => void;
}) {
  const engine = useEngineStore((s) => s.engine);
  const [run, setRun] = useState(() => ({ n: 0, order: shuffledDeck(deck.list) }));
  const [drawn, setDrawn] = useState(0);
  const [showLife, setShowLife] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  if (!engine) return null;
  const C = engine.C;
  const lifeN = Number(C[deck.leader]?.life) || 0;
  const hand = run.order.slice(0, 5);
  const life = run.order.slice(5, 5 + lifeN);
  const rest = run.order.slice(5 + lifeN);
  const draws = rest.slice(0, drawn);

  const redo = () => { setRun((r) => ({ n: r.n + 1, order: shuffledDeck(deck.list) })); setDrawn(0); setShowLife(false); };
  const cards = (nos: string[], key: string) => (
    <div className="td-cards">
      {nos.map((no, i) => (
        <motion.button
          key={`${run.n}-${key}-${i}`} type="button" className="td-card" title={C[no]?.name || no}
          initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, delay: key === 'h' ? i * 0.05 : 0 }}
          onClick={() => setZoom(no)}
        >
          <span>{C[no]?.name || no}</span>
          <img src={IMG(no)} alt={C[no]?.name || no} referrerPolicy="no-referrer" decoding="async"
            onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
        </motion.button>
      ))}
    </div>
  );

  return (
    <div className="modal-back show" style={{ position: 'fixed', display: 'flex', zIndex: 130 }} onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="modal td-modal" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="閉じる">×</button>
        <h2>試し引き</h2>
        <div className="td-label">最初の手札（{hand.length}枚）</div>
        {cards(hand, 'h')}
        <div className="td-label">引いたカード（{draws.length}枚）　山札 残り{rest.length - draws.length}枚</div>
        {draws.length ? cards(draws, 'd') : <div className="td-empty">「1枚引く」でここに並びます</div>}
        {showLife ? <><div className="td-label">ライフ（{life.length}枚・左が上）</div>{cards(life, 'l')}</> : null}
        <div className="dsm-actions td-actions">
          <button className="dsm-pill gold" disabled={drawn >= rest.length} onClick={() => setDrawn((n) => n + 1)}>1枚引く</button>
          <button className="dsm-pill" onClick={redo}>引き直す</button>
          {life.length ? <button className="dsm-pill" onClick={() => setShowLife((v) => !v)}>{showLife ? 'ライフを隠す' : 'ライフを見る'}</button> : null}
        </div>
      </div>
      {zoom ? <ZoomView no={zoom} name={C[zoom]?.name || zoom} onClose={() => setZoom(null)} /> : null}
    </div>
  );
}
