// デッキリストの貼り付け。読み取った内容をその場で見せ、50枚そろっていれば保存、足りなければビルダーで続きを作る。
import { useMemo, useState } from 'react';
import { useEngineStore } from '../../state/engineStore';
import { parseDeckText } from '../../engine/deckText';
import { importAndSaveDeck } from '../../state/decks';
import { BanNotice } from './BanNotice';

export function DeckTextImport({ onClose, onSaved, onOpenBuilder }: {
  onClose: () => void;
  onSaved: (deck: any) => void;
  onOpenBuilder: (deck: { name: string; leader: string; list: Record<string, number> }) => void;
}) {
  const engine = useEngineStore((s) => s.engine)!;
  const C = engine.C;
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const p = useMemo(() => parseDeckText(text, C), [text, C]);

  const total = Object.values(p.list).reduce((a, b) => a + b, 0);
  const deckName = name.trim() || p.name || (p.leader ? `${C[p.leader].name}デッキ` : '');
  const errors: string[] = [];
  if (p.leader) {
    try {
      const v = engine.builderValidate({ leaderNo: p.leader, list: p.list, name: deckName });
      if (v && v.ok === false) errors.push(...((v.errors || []) as string[]));
    } catch { /* 保存時にサーバでも確かめる */ }
  }
  const read = !!p.leader || total > 0 || p.unknown.length > 0;
  const canSave = !!p.leader && !errors.length && !p.unknown.length;

  async function save() {
    if (!p.leader) return;
    setBusy(true); setErr('');
    const r = await importAndSaveDeck(engine, { name: deckName, leader: p.leader, list: p.list });
    setBusy(false);
    if (r.ok) onSaved(r.deck); else setErr(r.error || '保存に失敗しました');
  }

  return (
    <div className="ds-confirm-back" onClick={onClose}>
      <div className="ds-confirm dti-modal" onClick={(e) => e.stopPropagation()}>
        <h3>デッキリストを貼り付け</h3>
        <textarea
          className="dti-text" autoFocus value={text} onChange={(e) => setText(e.target.value)}
          placeholder={'1xOP01-001\n4xOP01-016\n4 OP01-025 カード名\nOP01-024 x4'} aria-label="デッキリスト"
        />
        {read ? (
          <div className="dti-read">
            <div>リーダー：<b>{p.leader ? `${C[p.leader].name}（${p.leader}）` : '見つかりません'}</b></div>
            <div>カード：<b>{total}</b>/50枚（{Object.keys(p.list).length}種）</div>
            {p.unknown.length ? <div className="dti-bad">カードデータに無い番号：{p.unknown.join('、')}</div> : null}
            {p.notes.map((n) => <div key={n} className="dti-bad">{n}</div>)}
            {errors.map((e) => <div key={e} className="dti-bad">{e}</div>)}
            <BanNotice deck={{ leader: p.leader, list: p.list }} />
          </div>
        ) : text.trim() ? <div className="dti-read dti-bad">カード番号が見つかりません。「4xOP01-016」のように番号と枚数を書いてください</div> : null}
        {p.leader ? <input className="bd-name dti-name" value={name} placeholder={deckName} onChange={(e) => setName(e.target.value)} aria-label="デッキ名" /> : null}
        {err ? <div className="dti-bad">{err}</div> : null}
        <div className="ds-confirm-btns dti-btns">
          <button className="dsm-pill gold" disabled={!canSave || busy} onClick={() => { void save(); }}>{busy ? '保存中…' : '保存'}</button>
          <button className="dsm-pill" disabled={!p.leader} onClick={() => onOpenBuilder({ name: deckName, leader: p.leader!, list: p.list })}>ビルダーで開く</button>
          <button className="dsm-pill" onClick={onClose}>やめる</button>
        </div>
      </div>
    </div>
  );
}
