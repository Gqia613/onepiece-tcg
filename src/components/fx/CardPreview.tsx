// ホバー中カードの効果プレビュー（元 #preview）。左にカード画像、右に効果の文章。ホバーしたカードの右に出す。
// store.hover を購読（専用スライス＝盤面は再描画しない）。幅<=1000 では CSS の #preview{display:none!important} で自動非表示。
import { useLayoutEffect, useRef, useState } from 'react';
import { useEngineStore } from '../../state/engineStore';
import { IMG } from '../../engine/img';

const TYPE_JA: Record<string, string> = { CHAR: 'キャラ', EVENT: 'イベント', STAGE: 'ステージ', LEADER: 'リーダー' };

interface Rect { left: number; right: number; top: number; bottom: number }
const PAD = 12, GAP = 16; // 画面の端・カードとの間隔

// 情報欄の左上の位置。カードの右（入らなければ左）に置き、必ず画面の中に収める。
// 手札のカードは、右隣の手札や「ターン終了」を隠さないよう、右上に出す。
export function placePreview(card: Rect, w: number, h: number, vw: number, vh: number, inHand: boolean): { x: number; y: number } {
  let x = card.right + GAP;
  if (x + w > vw - PAD) x = card.left - GAP - w;
  if (x < PAD) x = vw - PAD - w;
  const y = inHand ? card.top - GAP - h : card.top;
  return { x: Math.max(PAD, x), y: Math.max(PAD, Math.min(y, vh - PAD - h)) };
}

export function CardPreview() {
  const hover = useEngineStore((s) => s.hover);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: -9999, y: -9999 });
  const [imgOk, setImgOk] = useState(true);
  const lastNo = useRef<string | null>(null);

  // 文章の長さで高さが変わるので、描画される前に実際の大きさを測って置く
  useLayoutEffect(() => {
    if (!hover || !box.current) return;
    const el = document.querySelector<HTMLElement>(`.card[data-uid="${hover.uid}"]`);
    if (!el) { setPos({ x: -9999, y: -9999 }); return; }
    setPos(placePreview(el.getBoundingClientRect(), box.current.offsetWidth, box.current.offsetHeight, window.innerWidth, window.innerHeight, !!el.closest('.handzone')));
  }, [hover, imgOk]);

  if (!hover) return null;
  const b = hover.base;
  if (lastNo.current !== (hover.no || b.no)) { lastNo.current = hover.no || b.no; if (!imgOk) setImgOk(true); }

  const showPow = b.type === 'CHAR' || b.type === 'LEADER';

  return (
    <div id="preview" className="cardinfo" ref={box} style={{ left: pos.x, top: pos.y }}>
      {imgOk ? (
        <img key={hover.no || b.no} src={IMG(hover.no || b.no)} referrerPolicy="no-referrer" decoding="async" alt={b.name} onError={() => setImgOk(false)} />
      ) : null}
      <div className="ci-text">
        <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--gold-soft)' }}>{b.name}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--muted)', margin: '4px 0 2px' }}>
          <span>{TYPE_JA[b.type] || b.type}</span>
          {b.cost != null ? <span>コスト {b.cost}</span> : null}
          {showPow && b.power != null ? <span>パワー {b.power}</span> : null}
          {b.counter ? <span>カウンター {b.counter}</span> : null}
        </div>
        {b.traits && b.traits.length ? (
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>{b.traits.join(' / ')}</div>
        ) : null}
        {b.text ? (
          <div style={{ fontSize: 12, lineHeight: 1.55, color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>{b.text}</div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>（効果なし / バニラ）</div>
        )}
        {b.triggerText ? (
          <div style={{ marginTop: 5, fontSize: 11.5, lineHeight: 1.55, color: '#1a1205', background: 'linear-gradient(180deg,var(--gold-soft),var(--gold-dim))', borderRadius: 6, padding: '5px 7px', whiteSpace: 'pre-wrap' }}>
            {b.triggerText}
          </div>
        ) : null}
      </div>
    </div>
  );
}
