// 1人回しの手番交代: テーブルを180度回して、相手の席の側に回り込んだように見せる。
// 席（mySeat）が変わる直前の盤面と手札の「写し」を残し、前の盤面（写し）と次の盤面（実物）を重ねて同じ向きに回す。
// 途中で写しから実物へ入れ替えるので、最初の1コマは前の盤面、最後の1コマは次の盤面とぴったり一致する。
//   ・動きは extras.css の「テーブルの回転」。ここは写しの出し入れとクラスの付け外しだけ
//   ・エンジンの待ち時間には触れない。ターン開始の処理（約0.8秒）の間に回し終える
//   ・後始末はタイマー（アニメの完了イベントに頼らない）
export const TURN_MS = 900;

let ghosts: HTMLElement[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let endAt = 0;
let armed = false; // 写しを取って、まだ回していない

const q = (s: string) => document.querySelector<HTMLElement>(s);
const board = () => q('.tablestage > .tabletop:not(.turnout)');
// 手札は盤と一緒に回さず、前の人の分が引っ込んで次の人の分が出てくる（上端=相手の手札も同じ）
const hands = () => ['.handzone', '.opphand'].map((c) => q(`.felt > ${c}:not(.turnout)`)).filter((e): e is HTMLElement => !!e);

// 回転が終わるまでの残り時間（盤面の位置を測る演出は、これが過ぎてから出す）
export const tableTurnLeft = (): number => Math.max(0, endAt - Date.now());

function copyOf(el: HTMLElement): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  c.classList.remove('turnin');
  c.classList.add('turnout');
  c.setAttribute('aria-hidden', 'true');
  c.removeAttribute('id');
  c.querySelectorAll('[data-uid],[data-no],[title]').forEach((e) => { // uid を残すと実物と取り違えられる
    for (const a of ['data-uid', 'data-no', 'title']) e.removeAttribute(a);
  });
  c.querySelectorAll('img').forEach((i) => { i.decoding = 'sync'; });
  return c;
}

export function clearTableTurn(): void {
  if (timer) clearTimeout(timer);
  timer = null; endAt = 0; armed = false;
  ghosts.forEach((g) => g.remove());
  ghosts = [];
  if (typeof document === 'undefined') return;
  q('.tablestage')?.classList.remove('turning');
  board()?.classList.remove('turnin');
  hands().forEach((h) => h.classList.remove('turnin'));
}

// 席が変わる直前（画面はまだ前の席のまま）に呼ぶ
export function prepareTableTurn(): void {
  clearTableTurn();
  if (typeof document === 'undefined' || document.hidden) return;
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const b = board();
  if (!b) return;
  // 実物の後ろに置く＝querySelector は必ず実物を先に見つける
  const bc = copyOf(b);
  b.after(bc);
  ghosts.push(bc);
  armed = true;
  for (const h of hands()) {
    const hc = copyOf(h);
    Object.assign(hc.style, { left: h.offsetLeft + 'px', top: h.offsetTop + 'px', width: h.offsetWidth + 'px', height: h.offsetHeight + 'px' }); // 元の style（--gaps）は残す
    h.after(hc);
    hc.scrollLeft = h.scrollLeft;
    ghosts.push(hc);
  }
}

// 次の席の画面に変わった直後（描画される前）に呼ぶ
export function playTableTurn(): void {
  if (!armed) return;
  armed = false;
  const st = q('.tablestage');
  st?.style.setProperty('--turn', TURN_MS + 'ms');
  st?.classList.add('turning');
  board()?.classList.add('turnin');
  hands().forEach((h) => h.classList.add('turnin'));
  endAt = Date.now() + TURN_MS;
  timer = setTimeout(clearTableTurn, TURN_MS);
}
