// 盤面のカード演出: 登場（立ち上がって着地）・アタックの激突・KO（真っ二つ）。
// 盤と同じ形・同じ傾きの透明な層（.fxstage）を盤に重ね、その上でカードの「写し」を動かす。
//   ・実物のカードは data-fxhide で隠すだけ。React/framer の管理にもエンジンの G にも触れない。
//   ・置き場所は offset* から出す。getBoundingClientRect は 3D で傾けたあとの値になり、層の中の座標と合わない。
//   ・動きは Web Animations、後始末はすべてタイマー（アニメの完了イベントに頼らない＝出っぱなしにならない）。
// 呼ぶのは engine/reactAdapter.ts だけ。エンジンの待ち時間は変えないので、オンラインの同期にも影響しない。

export const LAND_MS = 400;   // 登場: 現れてから盤に着くまで
export const CLASH_MS = 260;  // アタック: 動き出してから当たるまで
const RETURN_MS = 300;        // 当たってから元の場所へ戻るまで

export type Outcome = 'leader' | 'ko' | 'guard' | 'hit';
type Box = { x: number; y: number; w: number; h: number; rot: number }; // x,y はカードの中心
type Pose = { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; s?: number };

const stage = () => document.querySelector<HTMLElement>('.felt .fxstage');
const cardEl = (uid: number) => document.querySelector<HTMLElement>('.tabletop [data-uid="' + uid + '"]');
export const onBoard = (uid: number): boolean => !!cardEl(uid);
const later = (cb: () => void, ms: number) => { setTimeout(cb, ms); };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export function boardFxReady(): boolean {
  if (typeof document === 'undefined' || document.hidden) return false;
  const s = stage();
  if (!s || typeof s.animate !== 'function') return false;
  return !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}
const isDeep = (s: HTMLElement) => getComputedStyle(s).transform !== 'none'; // 3D 表示中か（低い画面では 3D を選んでいても平面）

/* ---------- 座標 ---------- */
function origin(el: HTMLElement): { x: number; y: number } {
  let x = 0, y = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) {
    const p = e.offsetParent as HTMLElement | null;
    x += e.offsetLeft + (p ? p.clientLeft : 0);
    y += e.offsetTop + (p ? p.clientTop : 0);
  }
  return { x, y };
}
function boxOf(el: HTMLElement): Box | null {
  const top = el.closest<HTMLElement>('.tabletop'); if (!top) return null;
  const a = origin(el), b = origin(top), w = el.offsetWidth, h = el.offsetHeight;
  const rot = el.classList.contains('rest') ? (el.classList.contains('flip') ? -90 : 90) : 0;
  return { x: a.x - b.x - top.clientLeft + w / 2, y: a.y - b.y - top.clientTop + h / 2, w, h, rot };
}
// どのコマも同じ並びの変形にしておく（並びが違うと途中の動きが崩れる）
const pose = ({ x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1 }: Pose) =>
  `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,${z.toFixed(1)}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz.toFixed(1)}deg) scale(${s})`;

/* ---------- 部品 ---------- */
// 実物を隠す。必ず時間で戻す（同じカードを続けて隠したときは、後の指示を優先）
const hideSeq = new WeakMap<HTMLElement, number>();
function hide(el: HTMLElement, ms: number): void {
  const n = (hideSeq.get(el) || 0) + 1;
  hideSeq.set(el, n);
  el.setAttribute('data-fxhide', '');
  later(() => { if (hideSeq.get(el) === n) show(el); }, ms);
}
function show(el: HTMLElement): void {
  hideSeq.set(el, (hideSeq.get(el) || 0) + 1);
  el.removeAttribute('data-fxhide');
}
function copyOf(el: HTMLElement, b: Box, cls = ''): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  for (const a of ['data-uid', 'data-no', 'data-fxhide', 'title']) c.removeAttribute(a); // uid を残すと実物と取り違えられる
  c.className = 'card fxcard' + (el.classList.contains('leader') ? ' leader' : '') + cls;
  c.style.cssText = `left:${b.x - b.w / 2}px;top:${b.y - b.h / 2}px;width:${b.w}px;height:${b.h}px`;
  const inner = c.firstElementChild as HTMLElement | null;
  if (inner) { inner.style.transform = 'none'; inner.style.filter = 'none'; }
  const img = c.querySelector('img'); if (img) img.decoding = 'sync';
  return c;
}
function add(s: HTMLElement, cls: string, x: number, y: number, color: string, ms: number): HTMLElement {
  const d = document.createElement('div');
  d.className = cls;
  d.style.cssText = `left:${x}px;top:${y}px`;
  d.style.setProperty('--c', color);
  s.appendChild(d);
  later(() => d.remove(), ms);
  return d;
}

const NS = 'http://www.w3.org/2000/svg';
type Pt = [number, number];
// 中心から角度 a の向きに見た、カードの縁までの距離
function edge(a: number, hw: number, hh: number): number {
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return Math.min(c > 1e-6 ? hw / c : Infinity, s > 1e-6 ? hh / s : Infinity);
}
function jag(a: number, from: number, len: number, steps: number, wild: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const r = from + (len * i) / steps, off = i === 0 ? 0 : rnd(-wild, wild) * len;
    out.push([Math.cos(a) * r - Math.sin(a) * off, Math.sin(a) * r + Math.cos(a) * off]);
  }
  return out;
}
const dOf = (p: Pt[]) => 'M' + p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L');
// 稲妻・ひび割れ: 縁（または中心の近く）から外へ、折れ線を枝分かれさせて描く
function rays(s: HTMLElement, x: number, y: number, o: { hw: number; hh: number; len: number; n: number; color: string; crack?: boolean; ms: number }): void {
  const R = Math.max(o.hw, o.hh) * 1.5 + o.len * 1.3;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'fxrays'); svg.setAttribute('viewBox', `${-R} ${-R} ${R * 2} ${R * 2}`);
  svg.setAttribute('width', String(R * 2)); svg.setAttribute('height', String(R * 2));
  svg.style.cssText = `left:${x - R}px;top:${y - R}px`;
  const start = rnd(0, Math.PI * 2);
  for (let i = 0; i < o.n; i++) {
    const a = start + ((i + rnd(-0.3, 0.3)) / o.n) * Math.PI * 2;
    const main = jag(a, edge(a, o.hw, o.hh) * 0.94, o.len * rnd(0.6, 1.15), 5, o.crack ? 0.07 : 0.14);
    const [bx, by] = main[3], ba = a + rnd(0.35, 0.8) * (Math.random() < 0.5 ? -1 : 1);
    const branch = jag(ba, 0, o.len * rnd(0.25, 0.45), 3, 0.12).map(([px, py]): Pt => [px + bx, py + by]);
    for (const [pts, w] of [[main, 1], [branch, 0.6]] as [Pt[], number][]) {
      for (const [stroke, width, op] of [[o.color, (o.crack ? 4 : 7) * w, 0.45], ['#fff', (o.crack ? 1.4 : 2.2) * w, 1]] as [string, number, number][]) {
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', dOf(pts)); p.setAttribute('pathLength', '1');
        p.setAttribute('stroke', stroke); p.setAttribute('stroke-width', width.toFixed(1)); p.setAttribute('opacity', String(op));
        svg.appendChild(p);
      }
    }
  }
  s.appendChild(svg);
  // 外へ走る → 稲妻は明滅して消える／ひびは残ってから消える
  svg.querySelectorAll('path').forEach((p) => p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: o.crack ? 130 : 90, easing: 'ease-out', fill: 'both' }));
  svg.animate({ opacity: o.crack ? [1, 1, 0] : [1, 0.35, 1, 0.25, 0.85, 0] }, { duration: o.ms, easing: 'linear', fill: 'both' });
  later(() => svg.remove(), o.ms + 40);
}
// 破片・火の粉
function bits(s: HTMLElement, x: number, y: number, n: number, reach: number, color: string, shard: boolean): void {
  for (let i = 0; i < n; i++) {
    const a = ((i + rnd(-0.35, 0.35)) / n) * Math.PI * 2, d = reach * rnd(0.55, 1.1), k = shard ? rnd(9, 20) : rnd(3, 6);
    const e = add(s, shard ? 'fxshard' : 'fxspark', x, y, color, 640);
    e.style.width = k + 'px'; e.style.height = k * (shard ? 1.7 : 1) + 'px';
    const spin = rnd(-260, 260);
    e.animate([
      { transform: pose({ z: 12, s: 1 }), opacity: 1 },
      { transform: pose({ x: Math.cos(a) * d * 0.8, y: Math.sin(a) * d * 0.8, z: reach * rnd(0.3, 0.8), rz: spin * 0.7, s: 0.9 }), opacity: 1, offset: 0.55 },
      { transform: pose({ x: Math.cos(a) * d, y: Math.sin(a) * d, z: 0, rz: spin, s: 0.4 }), opacity: 0 },
    ], { duration: rnd(420, 600), easing: 'cubic-bezier(.1,.7,.4,1)', fill: 'both' });
  }
}

/* ---------- 登場 ---------- */
// 床に広がる光はカードの色で変える
const FLOOR: Record<string, { color: string; kind: 'ripple' | 'crack' | 'bolt' }> = {
  赤: { color: '#ff7348', kind: 'crack' }, 緑: { color: '#52e08f', kind: 'ripple' }, 青: { color: '#58bdff', kind: 'ripple' },
  紫: { color: '#bd7bff', kind: 'bolt' }, 黒: { color: '#b9c6dc', kind: 'crack' }, 黄: { color: '#ffd84a', kind: 'bolt' },
};
function landing(s: HTMLElement, b: Box, color: string, kind: 'ripple' | 'crack' | 'bolt', big: boolean): void {
  const [w, h] = b.rot ? [b.h, b.w] : [b.w, b.h];
  const glow = add(s, 'fxglow', b.x - w / 2, b.y - h / 2, color, 640);
  glow.style.width = w + 'px'; glow.style.height = h + 'px';
  glow.animate({ opacity: [1, 0.9, 0] }, { duration: 620, easing: 'ease-out', fill: 'both' });
  if (kind === 'ripple') {
    for (let i = 0; i < (big ? 4 : 3); i++) {
      const r = add(s, 'fxripple', b.x - w / 2, b.y - h / 2, color, 1000);
      r.style.width = w + 'px'; r.style.height = h + 'px';
      r.animate([{ transform: 'scale(1)', opacity: 0.95 }, { transform: `scale(${(big ? 2 : 1.7) + i * 0.08})`, opacity: 0 }],
        { duration: 620, delay: i * 95, easing: 'cubic-bezier(.15,.6,.35,1)', fill: 'both' });
    }
  } else {
    rays(s, b.x, b.y, { hw: w / 2, hh: h / 2, len: h * (big ? 0.95 : 0.65), n: big ? 11 : 8, color, crack: kind === 'crack', ms: kind === 'crack' ? 900 : 620 });
  }
  bits(s, b.x, b.y, big ? 14 : 8, h * (big ? 1.15 : 0.9), color, false);
}
export function summonFx(uid: number, look: { color?: string; big: boolean }): boolean {
  const s = stage(), el = cardEl(uid), b = el && boxOf(el);
  if (!s || !el || !b) return false;
  const f = FLOOR[look.color || ''] || FLOOR['青'], deep = isDeep(s), h = b.h;
  const c = copyOf(el, b);
  c.style.opacity = '0';
  s.appendChild(c);
  hide(el, LAND_MS + 700); // 画像待ちが最長でも必ず戻る
  let started = false;
  const go = () => {
    if (started) return; started = true;
    c.style.opacity = '';
    const up: Pose = deep ? { y: -0.22 * h, z: 0.8 * h, rx: -36, ry: 5, s: 1.22 } : { y: -0.12 * h, s: look.big ? 1.34 : 1.24 };
    const hold: Pose = deep ? { ...up, y: -0.26 * h, z: 0.9 * h, ry: 0 } : { ...up, y: -0.14 * h };
    c.animate([
      { transform: pose({ ...(deep ? { y: 0.1 * h, z: 0.1 * h, rx: -14, ry: -30, s: 0.95 } : { y: 0.12 * h, s: 0.9 }), rz: b.rot }), opacity: 0, easing: 'cubic-bezier(.2,.8,.3,1)' },
      { transform: pose({ ...up, rz: b.rot }), opacity: 1, offset: 0.36, easing: 'linear' },
      { transform: pose({ ...hold, rz: b.rot }), opacity: 1, offset: 0.66, easing: 'cubic-bezier(.6,0,.95,.5)' },
      { transform: pose({ rz: b.rot }), opacity: 1 },
    ], { duration: LAND_MS, fill: 'both' });
    later(() => { show(el); c.remove(); if (s.isConnected) landing(s, b, f.color, f.kind, look.big); }, LAND_MS);
  };
  // 相手が初めて出すカードは画像がまだ無いことがある。少しだけ待つ（来なければそのまま始める）
  const img = c.querySelector('img');
  if (!img || img.complete) go();
  else { img.addEventListener('load', go, { once: true }); later(go, 280); }
  return true;
}

/* ---------- アタック ---------- */
// 宣言: 床に赤い輪（カードが浮くのは Card.tsx 側）
export function aimFx(uid: number): void {
  const s = stage(), el = cardEl(uid), b = el && boxOf(el);
  if (!s || !b) return;
  const r = add(s, 'fxring', b.x, b.y, '#ff4a3d', 760);
  r.style.width = r.style.height = b.h * 1.9 + 'px';
  r.animate([{ transform: 'translate(-50%,-50%) scale(.45)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(.95)', opacity: 1, offset: 0.35 }, { transform: 'translate(-50%,-50%) scale(1.15)', opacity: 0 }],
    { duration: 720, easing: 'ease-out', fill: 'both' });
}
function impact(s: HTMLElement, x: number, y: number, h: number, outcome: Outcome): void {
  const guard = outcome === 'guard', color = guard ? '#57b8ff' : '#ff4a3d', size = h * (guard ? 1.5 : 2.1);
  const fl = add(s, 'fxflash', x, y, color, 420);
  fl.style.width = fl.style.height = size + 'px';
  fl.animate([{ transform: 'translate(-50%,-50%) translateZ(14px) scale(.25)', opacity: 1 }, { transform: 'translate(-50%,-50%) translateZ(14px) scale(1)', opacity: 0 }], { duration: 380, easing: 'cubic-bezier(.1,.8,.3,1)', fill: 'both' });
  const ring = add(s, 'fxring', x, y, color, 520);
  ring.style.width = ring.style.height = h * 1.8 + 'px';
  ring.animate([{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1.15)', opacity: 0 }], { duration: 480, easing: 'ease-out', fill: 'both' });
  if (!guard) rays(s, x, y, { hw: h * 0.12, hh: h * 0.12, len: h * 0.95, n: 7, color, ms: 420 });
  bits(s, x, y, guard ? 7 : 10, h * 1.05, guard ? '#a8dcff' : '#ff8a70', outcome === 'ko' || outcome === 'leader');
}
export function clashFx(from: number, to: number, outcome: Outcome): boolean {
  const s = stage(), ea = cardEl(from), eb = cardEl(to);
  const a = ea && boxOf(ea), b = eb && boxOf(eb);
  if (!s || !ea || !a || !b) return false;
  const h = a.h, dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy) || 1, ux = dx / dist, uy = dy / dist;
  const go = Math.max(dist - h * 0.55, dist * 0.5), lean = ux * 14, back = outcome === 'guard' ? 0.7 : outcome === 'ko' ? 0.6 : 0.2; // KO は割れる札が見えるように離れる
  const c = copyOf(ea, a, ' charge');
  s.appendChild(c);
  const total = CLASH_MS + RETURN_MS, at = (ms: number) => ms / total;
  hide(ea, total);
  c.animate([
    { transform: pose({ z: 0.1 * h, rz: a.rot, s: 1.1 }), offset: 0, easing: 'cubic-bezier(.2,.8,.3,1)' },
    { transform: pose({ x: -ux * 0.28 * h, y: -uy * 0.28 * h, z: 0.6 * h, rx: uy * 12, rz: lean, s: 1.2 }), offset: at(100), easing: 'cubic-bezier(.6,0,.9,.5)' },
    { transform: pose({ x: ux * go, y: uy * go, z: 0.2 * h, rz: lean, s: 1.16 }), offset: at(CLASH_MS), easing: 'ease-out' },
    { transform: pose({ x: ux * (go - back * h), y: uy * (go - back * h), z: 0.35 * h, rz: lean * 0.6, s: 1.14 }), offset: at(CLASH_MS + 90), easing: 'cubic-bezier(.5,0,.3,1)' },
    { transform: pose({ rz: a.rot }), offset: 1 },
  ], { duration: total, fill: 'both' });
  later(() => c.remove(), total);
  // 通った跡
  const streak = add(s, 'fxstreak', a.x, a.y, '#ff4a3d', 460);
  streak.style.width = go + 'px';
  const ang = `rotate(${(Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1)}deg)`;
  streak.animate([{ transform: `${ang} scaleX(0)`, opacity: 0.9 }, { transform: `${ang} scaleX(1)`, opacity: 0.9, offset: 0.38 }, { transform: `${ang} scaleX(1)`, opacity: 0 }],
    { duration: 340, delay: 100, easing: 'ease-in', fill: 'both' });
  later(() => { if (s.isConnected) impact(s, b.x - ux * h * 0.2, b.y - uy * h * 0.2, h, outcome); }, CLASH_MS);
  return true;
}

/* ---------- KO ---------- */
const CUT: Pt[] = [[64, 0], [50, 27], [59, 46], [43, 67], [37, 100]]; // 割れ目（カードの幅・高さに対する％）
const poly = (p: Pt[]) => 'polygon(' + p.map(([x, y]) => `${x}% ${y}%`).join(',') + ')';
export function splitFx(uid: number): boolean {
  const s = stage(), el = cardEl(uid), b = el && boxOf(el);
  if (!s || !el || !b) return false;
  hide(el, 1300); // 盤から外れて消えるまで。同じカードがすぐ戻っても、登場の演出か時間切れで必ず見える
  const r = (b.rot * Math.PI) / 180;
  for (const side of [-1, 1]) {
    const c = copyOf(el, b);
    c.style.clipPath = poly(side < 0 ? [[0, 0], ...CUT, [0, 100]] : [...CUT, [100, 100], [100, 0]]);
    s.appendChild(c);
    const go = (d: number, z: number, turn: number, s2: number) =>
      pose({ x: Math.cos(r) * side * d * b.w, y: Math.sin(r) * side * d * b.w - z * 0.2 * b.h, z: z * b.h, rz: b.rot + side * turn, s: s2 });
    c.animate([
      { transform: go(0, 0, 0, 1), filter: 'brightness(3)', opacity: 1, easing: 'cubic-bezier(.1,.7,.3,1)' },
      { transform: go(0.24, 0.45, 9, 1.05), filter: 'brightness(1.3)', opacity: 1, offset: 0.35, easing: 'ease-in' },
      { transform: go(0.55, 0.7, 26, 0.94), filter: 'brightness(.7)', opacity: 0 },
    ], { duration: 680, fill: 'both' });
    later(() => c.remove(), 700);
  }
  bits(s, b.x, b.y, 9, b.h * 1.1, '#ff8a70', true);
  return true;
}
