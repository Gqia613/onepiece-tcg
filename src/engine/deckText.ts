// デッキリストのテキスト取り込みと書き出し。
// 対応: 「4xOP01-016」「4 OP01-016 カード名」「OP01-016 x4」「カード名 (OP01-016) ×4」「OP01-016 4枚」、
//       1行に並べて書いたもの、番号だけを枚数ぶん並べたもの、このサイトのJSON。
// リーダーはカードの種類で見分ける（位置や枚数は問わない）。

export interface ParsedDeck {
  leader: string | null;
  list: Record<string, number>;
  name: string;
  unknown: string[]; // カードデータに無い番号
  notes: string[];   // 取り込み時に直したこと
}

const ID = /(?:(?:OP|EB|ST)\d{2}|PRB\d{2}|P)-\d{3}(?:_[A-Z]\d+)?/gi;

// 番号らしいのに上の形に合わないもの（打ち間違いの OP1-016 など）。黙って落とさず「無い番号」として見せる
const ODD_ID = /(?:^|[^A-Z0-9]|\d\s*x\s*)([A-Z]{1,4}\d{0,3}-\d{2,4})(?!\d)/i;

const clampCount = (s: string | undefined): number | null => {
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
};

// 1行を「番号と枚数」に分ける
function readLine(line: string): Array<[string, number]> {
  const hits = [...line.matchAll(ID)];
  if (!hits.length) return [];
  if (hits.length === 1) {
    const no = hits[0][0];
    const before = line.slice(0, hits[0].index);
    const after = line.slice(hits[0].index! + no.length);
    const n =
      clampCount(/(\d{1,2})\s*[x×*]\s*[^\d]*$/i.exec(before)?.[1]) ??   // 4xOP01-016
      clampCount(/^[^\dx×*]*[x×*]\s*(\d{1,2})(?!\d)/i.exec(after)?.[1]) ?? // OP01-016 x4 / (OP01-016) ×4
      clampCount(/(\d{1,2})\s*枚/.exec(after)?.[1]) ??                   // OP01-016 4枚
      clampCount(/^\s*[-・*]?\s*(\d{1,2})\s+/.exec(before)?.[1]) ??      // 4 OP01-016 / 4 カード名 (OP01-016)
      clampCount(/[\s,\t:：)）](\d{1,2})\s*$/.exec(after)?.[1]) ??       // OP01-016,4 / OP01-016 カード名 4
      1;
    return [[no, n]];
  }
  // 1行に複数: 番号の直前に枚数がある書き方か、直後にある書き方かを、先頭の番号で決める
  const lead = /\d{1,2}\s*[x×*]?\s*$/i.test(line.slice(0, hits[0].index));
  return hits.map((h, i) => {
    const prevEnd = i ? hits[i - 1].index! + hits[i - 1][0].length : 0;
    const nextStart = i + 1 < hits.length ? hits[i + 1].index! : line.length;
    const m = lead
      ? /(\d{1,2})\s*[x×*]?\s*$/i.exec(line.slice(prevEnd, h.index))
      : /^\s*[x×*:：]?\s*(\d{1,2})(?!\d)/i.exec(line.slice(h.index! + h[0].length, nextStart));
    return [h[0], clampCount(m?.[1]) ?? 1];
  });
}

export function parseDeckText(raw: string, C: Record<string, any>): ParsedDeck {
  const out: ParsedDeck = { leader: null, list: {}, name: '', unknown: [], notes: [] };
  const text = (raw || '').normalize('NFKC'); // 全角の数字・英字・×を半角に寄せる
  const items: Array<[string, number]> = [];

  let json: any = null;
  if (/^\s*\{/.test(text)) { try { json = JSON.parse(text); } catch { json = null; } }
  if (json && json.leader && json.list && typeof json.list === 'object') {
    out.name = typeof json.name === 'string' ? json.name.trim() : '';
    items.push([String(json.leader), 1]);
    for (const [no, n] of Object.entries(json.list)) { const c = clampCount(String(n)); if (c) items.push([no, c]); }
  } else {
    for (const line of text.split(/\r?\n/)) {
      const got = readLine(line);
      if (got.length) { items.push(...got); continue; }
      const nm = /^\s*(?:#+|デッキ名\s*[::]|(?:deck\s*)?name\s*[::])\s*(.+?)\s*$/i.exec(line);
      if (nm) { if (!out.name) out.name = nm[1]; continue; }
      const odd = ODD_ID.exec(line)?.[1].toUpperCase();
      if (odd && !out.unknown.includes(odd)) out.unknown.push(odd);
    }
  }

  const leaders: string[] = [];
  for (const [rawNo, n] of items) {
    // 「_p1」などの末尾は小文字で登録されている
    let no = rawNo.toUpperCase().replace(/_([A-Z])(\d+)$/, (_m, a: string, b: string) => '_' + a.toLowerCase() + b);
    if (!C[no]) {
      const base = no.replace(/_[a-z]\d+$/, '');
      if (base !== no && C[base]) no = base; // 知らない絵柄は通常の絵柄にする
      else { if (!out.unknown.includes(no)) out.unknown.push(no); continue; }
    }
    if (C[no].leader || C[no].type === 'LEADER') { if (!leaders.includes(no)) leaders.push(no); continue; }
    out.list[no] = (out.list[no] || 0) + n;
  }
  out.leader = leaders[0] || null;
  if (leaders.length > 1) out.notes.push(`リーダーが${leaders.length}枚あります。最初の ${leaders[0]} を使います`);
  out.name = out.name.slice(0, 40);
  return out;
}

// 書き出し: ほかのサイトでも読める「1xリーダー番号」「4xカード番号」の形。絵違いは通常の番号にまとめる
export function deckToText(
  deck: { leader: string; list: Record<string, number> },
  C: Record<string, any>,
  toBase: (no: string) => string,
): string {
  const sum: Record<string, number> = {};
  for (const [no, n] of Object.entries(deck.list)) if (n > 0) { const b = toBase(no); sum[b] = (sum[b] || 0) + n; }
  const type: Record<string, number> = { CHAR: 0, EVENT: 1, STAGE: 2 };
  const rows = Object.entries(sum).sort(([a], [b]) =>
    (type[C[a]?.type] ?? 9) - (type[C[b]?.type] ?? 9) || (C[a]?.cost || 0) - (C[b]?.cost || 0) || a.localeCompare(b));
  return [`1x${toBase(deck.leader)}`, ...rows.map(([no, n]) => `${n}x${no}`)].join('\n');
}
