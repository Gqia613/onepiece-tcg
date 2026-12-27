// 対戦ログを画面に出すための変換。エンジンのログ（store.logs）はそのままで、見せ方だけをここで決める。
import type { Side } from './types';

export interface LogLine { cls: string; html: string }

// ログの文字は <b> だけを使う。プレイヤー名が混ざるので HTML としては解釈せず、<b> で区切った文字の並びにする
export interface LogPart { text: string; bold: boolean }
const unescape = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export function logParts(html: string): LogPart[] {
  return String(html).split(/(<b>.*?<\/b>)/).filter(Boolean)
    .map((s) => (/^<b>.*<\/b>$/.test(s) ? { text: unescape(s.slice(3, -4)), bold: true } : { text: unescape(s), bold: false }))
    .filter((p) => p.text);
}

// 本人しか見ていないカードの名前（デッキの上を見た・裏向きでライフに置いた など）。相手のログでは伏せる。
// エンジンに「見るだけ」「裏向き」のログを足したら、ここにも足す（tests/log-panel.test.tsx が漏れを検出する）
const PRIVATE: Array<[RegExp, string]> = [
  [/^(デッキ上\d+枚を確認|相手のデッキの上を確認|相手の手札を確認): .+$/, '$1'],
  [/^手札の「.*」をライフの([上下])に裏向きで加えた$/, '手札1枚をライフの$1に裏向きで加えた'],
  [/^「.*」をライフの上に加えた$/, '1枚をライフの上に加えた'],
  [/^(【トリガー】[^→]*→)「.*」を手札に$/, '$1手札に'],
];
export function hidePrivate(html: string): string {
  for (const [re, to] of PRIVATE) if (re.test(html)) return html.replace(re, to);
  return html;
}

// リプレイの記録には <b> が付いていない
export const isTurnLine = (l: LogLine): boolean => /のターン (<b>)?\(ターン\d+\)(<\/b>)?$/.test(l.html);

export interface LogRow { kind: 'turn' | 'sys' | 'act'; side: Side | null; parts: LogPart[]; first: boolean }
// viewer: 自分の席。null なら両方の情報を見せる（1人回し・リプレイ）
export function logRows(logs: LogLine[], viewer: Side | null): LogRow[] {
  let prev: string | null = null;
  return logs.map((l) => {
    const side: Side | null = l.cls === 'me' || l.cls === 'cpu' ? l.cls : null;
    const kind = isTurnLine(l) ? 'turn' : side ? 'act' : 'sys';
    const html = viewer && side && side !== viewer ? hidePrivate(l.html) : l.html;
    const first = kind === 'act' && prev !== side; // 誰の行動かを、変わったところにだけ書く
    prev = kind === 'act' ? side : null;
    return { kind, side, parts: logParts(html), first };
  });
}
