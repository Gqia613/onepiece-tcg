// 公式の禁止・制限カード（日本国内のスタンダードレギュレーション）。
// 正本: BANLIST.source のページ。改定されたらこのファイルのデータだけを書き換える（判定は checkBanlist）。
// ★このサイトでは「警告」だけに使い、保存も対戦も止めない（グループ内のデッキに禁止カードが入っていることがあるため）。
export const BANLIST = {
  effective: '2026-11-28', // 施行日
  source: 'https://www.onepiece-cardgame.com/news/restriction.html',
  // デッキに1枚も入れられない
  banned: ['OP06-047', 'OP03-040', 'OP06-086', 'ST10-001', 'OP06-116', 'OP14-020'],
  // 入れられる枚数の上限（番号→枚数）。いまは該当なし
  limited: {} as Record<string, number>,
  // 同じデッキに同時に入れられない組み合わせ（リーダーも含む）
  pairs: [
    ['OP11-040', 'OP11-067'],
    ['OP11-040', 'OP08-069'],
    ['OP07-115', 'EB04-058'],
    ['EB05-001', 'OP13-001'],
    ['EB05-001', 'OP01-002'],
  ] as Array<[string, string]>,
};

export interface BanIssue {
  kind: 'banned' | 'limited' | 'pair';
  nos: string[]; // 本体番号
  text: string;
}

interface EngineLike {
  C: Record<string, any>;
  artBaseNo?: (no: string) => string;
}

// 絵違い（パラレル _pN / 再録 _rN）は本体と同じカードとして扱う
export function baseNo(engine: EngineLike, no: string): string {
  const b = engine.artBaseNo ? engine.artBaseNo(no) : no;
  return b.replace(/_[a-z]\d+$/i, '');
}

export function isBannedCard(engine: EngineLike, no: string): boolean {
  return BANLIST.banned.includes(baseNo(engine, no));
}

export function checkBanlist(
  engine: EngineLike,
  deck: { leader?: string | null; list?: Record<string, number> } | null | undefined,
): BanIssue[] {
  if (!deck) return [];
  const count: Record<string, number> = {};
  const put = (no: string, n: number) => { const b = baseNo(engine, no); count[b] = (count[b] || 0) + n; };
  if (deck.leader) put(deck.leader, 1);
  for (const [no, n] of Object.entries(deck.list || {})) if (n > 0) put(no, n);

  const label = (no: string) => `${engine.C[no]?.name || no}（${no}）`;
  const out: BanIssue[] = [];
  for (const no of BANLIST.banned) if (count[no]) out.push({ kind: 'banned', nos: [no], text: `禁止カード：${label(no)}` });
  for (const [no, max] of Object.entries(BANLIST.limited)) {
    if ((count[no] || 0) > max) out.push({ kind: 'limited', nos: [no], text: `制限カード（${max}枚まで）：${label(no)}` });
  }
  for (const [a, b] of BANLIST.pairs) {
    if (count[a] && count[b]) out.push({ kind: 'pair', nos: [a, b], text: `同時に入れられない組み合わせ：${label(a)}と${label(b)}` });
  }
  return out;
}
