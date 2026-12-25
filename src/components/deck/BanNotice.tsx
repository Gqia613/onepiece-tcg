// 禁止・制限カードの注意書き（保存や対戦は止めない）。判定は engine/banlist.ts。
import { useEngineStore } from '../../state/engineStore';
import { BANLIST, checkBanlist } from '../../engine/banlist';
import type { Deck } from '../../engine/types';

const [Y, M, D] = BANLIST.effective.split('-').map(Number);

export function BanNotice({ deck, title }: {
  deck: { leader?: string | null; list?: Record<string, number> } | null | undefined;
  title?: string; // 誰のデッキか（対戦前の画面で2つ並ぶとき）
}) {
  const engine = useEngineStore((s) => s.engine);
  if (!engine || !deck) return null;
  const issues = checkBanlist(engine, deck);
  if (!issues.length) return null;
  return (
    <div className="ban-notice" role="note">
      <b>{title ? `${title}：` : ''}公式大会では使えない構築です</b>
      {issues.map((i) => <span key={i.text}>{i.text}</span>)}
      <a href={BANLIST.source} target="_blank" rel="noreferrer">公式の禁止・制限カード（{Y}年{M}月{D}日から）</a>
    </div>
  );
}

// デッキのタイルに重ねる小さな印
export function BanBadge({ deck }: { deck: Deck }) {
  const engine = useEngineStore((s) => s.engine);
  if (!engine) return null;
  const issues = checkBanlist(engine, deck);
  if (!issues.length) return null;
  return <div className="ban-badge" title={issues.map((i) => i.text).join('\n')}>{issues.some((i) => i.kind === 'banned') ? '禁止' : '制限'}</div>;
}
