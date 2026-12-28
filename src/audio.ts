// 音の管理（鳴らす・止める・消音・BGM）。操作音の読み込みと再生は sfx.ts。
// 最初のユーザー操作で unlockAudio()。
import { loadSounds, playClip } from './sfx';

let ctx: AudioContext | null = null;
let muted = false;
let unlocked = false;

function ac(): AudioContext | null {
  if (!ctx) {
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      ctx = AC ? new AC() : null;
    } catch {
      ctx = null;
    }
  }
  return ctx;
}

// ピッチ固定で鳴らすジングル系（音楽的なフレーズはデチューンしない）
const STABLE = new Set(['reveal', 'win', 'lose', 'turnstart', 'turnover', 'summonRare', 'summonSec', 'finish']);

// ★iOSキープアライブ: 無音バッファをループで鳴らし続け、AudioContextの
//   オーディオセッションを常にアクティブに保つ。iOSは resume() がユーザー操作
//   なしでは効かないため「落とさない」ことが唯一確実。BGM停止でもSEが死なない。
let keepAlive: AudioBufferSourceNode | null = null;
function startKeepAlive() {
  const c = ac();
  if (!c || keepAlive) return;
  try {
    const buf = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * 0.5)), c.sampleRate); // 0.5秒の無音
    keepAlive = c.createBufferSource();
    keepAlive.buffer = buf;
    keepAlive.loop = true;
    keepAlive.connect(c.destination);
    keepAlive.start(0);
  } catch { keepAlive = null; }
}

function stopKeepAlive() {
  if (!keepAlive) return;
  try { keepAlive.stop(); } catch { /* ignore */ }
  try { keepAlive.disconnect(); } catch { /* ignore */ }
  keepAlive = null;
}

// 効果音もBGMも OFF なら「鳴らすものが何も無い」＝オーディオセッション自体を手放す。
// （無音キープアライブを鳴らし続けると iOS では再生中扱いのままになり、他アプリの音を
//   ダッキングしたり“バックグラウンドで再生されている”ように見える）。
function allSilent() { return muted && !bgmEnabled; }
function syncSession() {
  const c = ctx;
  if (!c) return;
  if (allSilent()) {
    stopKeepAlive();
    if (c.state === 'running') { try { c.suspend(); } catch { /* ignore */ } }
  } else if (unlocked) {
    if (c.state !== 'running') { try { c.resume(); } catch { /* ignore */ } }
    startKeepAlive();
  }
}

export function unlockAudio() {
  unlocked = true;
  // 全OFF中はセッションを起こさない（AudioContextも作らない）。ONに戻した時に作り直す。
  if (allSilent()) return;
  const c = ac();
  if (c && c.state !== 'running') { try { c.resume(); } catch { /* ignore */ } }
  ensureBgmEl(); // 最初のユーザー操作でBGM要素も準備（自動再生アンロック）
  routeBgm();    // BGMをAudioContextのグラフに接続（SEとセッション統合＝BGM停止でSEが死なない）
  startKeepAlive(); // 無音音源でセッションを常時アクティブに保つ
  if (c && !muted) loadSounds(c);
}

const lastAt: Record<string, number> = {}; // 音ごとに、最後に鳴らした時刻
export function playSfx(name: string) {
  if (!unlocked || muted) return;
  // タブ/アプリが非表示の間は鳴らさない。suspend中の AudioContext に積むと、
  // 復帰時に currentTime が動き出した瞬間まとめて発音される（＝バックグラウンド再生に聞こえる）。
  if (typeof document !== 'undefined' && document.hidden) return;
  // suspended/interrupted なら復帰を試みる（保険。iOSでは操作なしだと効かないことがあるため
  //   本命は startKeepAlive によるセッション維持）。
  const c = ac();
  if (c && c.state !== 'running') { try { c.resume(); } catch { /* ignore */ } }
  if (!c) return;
  // 効果で何枚にも同時に起きたときは、1回分だけ鳴らす
  const now = performance.now();
  if (now - (lastAt[name] ?? -Infinity) < 40) return;
  lastAt[name] = now;
  // 同じ音の連打が機械的に聞こえないよう、高さを毎回少し変える（±5%）
  try { if (playClip(c, name, STABLE.has(name) ? 1 : 0.95 + Math.random() * 0.1)) duckBgm(c, name); } catch { /* ignore */ }
}

// ハプティクス（対応端末のみ・非対応/拒否は無視）。演出のクライマックスで短く使う。
export function buzz(pattern: number | number[]) {
  try { (navigator as any).vibrate?.(pattern); } catch { /* ignore */ }
}

export function setAudioMuted(m: boolean) {
  const was = muted;
  muted = m;
  if (was === m) return;
  if (!m) unlockAudio();  // OFF→ON はユーザー操作中＝ここで resume できる
  else syncSession();     // 全OFFになったならセッションごと停止
}
export function isAudioMuted() { return muted; }

// ── BGM（ループ音源）──
// ★重要（iOS対策）: HTMLAudioElement を pause するとオーディオ出力セッションが切れ、
//   別チャンネルの WebAudio(SE) まで無音になる端末がある。これを避けるため BGM も
//   同じ AudioContext のグラフ（MediaElementSource → gain → destination）に通し、
//   SE と1つの出力へ統合する（セッション共有＝BGM停止でも SE は生き続ける）。
//   音量も gain で制御（iOS は el.volume を無視するため BGM音量調整もこれで有効化）。
let bgmEl: HTMLAudioElement | null = null;
let bgmSource: MediaElementAudioSourceNode | null = null;
let bgmGain: GainNode | null = null;
let bgmDuck: GainNode | null = null; // 重い一撃の間だけBGMを下げる（bgmGain の後段）
let bgmVol = 0.4;          // 目標音量（0..1）
let bgmEnabled = true;     // 可聴(true)/消音(false)。★要素は止めず gain で制御（iOSでpauseするとSEが死ぬため）
let curSrc = '';           // 再生中/指定中の src
let fadeTimer: number | null = null;

function ensureBgmEl(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!bgmEl) {
    bgmEl = new Audio();
    bgmEl.loop = true;
    bgmEl.preload = 'auto';
    bgmEl.volume = 1; // 実音量は gain（無ければフォールバックで el.volume）で制御
  }
  return bgmEl;
}

// BGM を AudioContext のグラフに接続（1回だけ）。context/element が揃った後に呼ぶ。
// 非対応/失敗時は bgmGain=null のまま＝el.volume フォールバックで動く。
function routeBgm() {
  const c = ac();
  const el = ensureBgmEl();
  if (!c || !el || bgmSource) return;
  try {
    bgmSource = c.createMediaElementSource(el); // 同一オリジンの /bgm/*.mp3 ＝汚染なし
    bgmGain = c.createGain();
    bgmGain.gain.value = 0; // 開始は無音（startBgm でフェードイン）
    bgmSource.connect(bgmGain);
    bgmDuck = c.createGain();
    bgmGain.connect(bgmDuck);
    bgmDuck.connect(c.destination);
    el.volume = 1;
  } catch { bgmSource = null; bgmGain = null; bgmDuck = null; }
}

// 重い一撃の瞬間だけBGMを引っこめて、当たりを目立たせる。[下げる先, 一撃までの秒数]
const DUCK: Record<string, [number, number]> = {
  hit: [0.35, 0], ko: [0.35, 0], finish: [0.2, 0], guard: [0.5, 0], reveal: [0.4, 0.4], summonRare: [0.5, 0.4], summonSec: [0.35, 0.4],
};
function duckBgm(c: AudioContext, name: string) {
  const d = DUCK[name];
  if (!d || !bgmDuck) return;
  const at = c.currentTime + d[1];
  bgmDuck.gain.cancelScheduledValues(at);
  bgmDuck.gain.setTargetAtTime(d[0], at, 0.015);
  bgmDuck.gain.setTargetAtTime(1, at + 0.35, 0.25);
}

// 現在音量取得 / 適用（gain 優先・無ければ el.volume）
function bgmLevel(): number {
  if (bgmGain) return bgmGain.gain.value;
  return bgmEl ? bgmEl.volume : 0;
}
function applyBgmLevel(v: number) {
  const x = Math.max(0, Math.min(1, v));
  if (bgmGain) { try { bgmGain.gain.value = x; } catch { /* ignore */ } }
  else if (bgmEl) { try { bgmEl.volume = x; } catch { /* ignore */ } }
}

function clearFade() {
  if (fadeTimer != null) { clearInterval(fadeTimer); fadeTimer = null; }
}

// 音量を target まで ms かけて段階変化。完了時 onDone。
function fadeTo(target: number, ms: number, onDone?: () => void) {
  if (!bgmEl) return;
  clearFade();
  const from = bgmLevel();
  const steps = Math.max(1, Math.round(ms / 40));
  let i = 0;
  fadeTimer = window.setInterval(() => {
    i++;
    applyBgmLevel(from + (target - from) * (i / steps));
    if (i >= steps) { clearFade(); if (onDone) onDone(); }
  }, 40);
}

// 指定srcのBGMを再生（要素は盤面中ずっと再生し続ける＝セッション維持）。
// 可聴かどうかは bgmEnabled（gain）で制御。同じ曲を再生中なら何もしない。
export function startBgm(src: string) {
  const el = ensureBgmEl();
  if (!el) return;
  hiddenPaused = false; // 明示的な再生開始＝非表示時の自動pause状態を破棄
  routeBgm(); // AudioContext のグラフへ接続（unlock 後。SE とセッション統合）
  if (curSrc === src && !el.paused) { fadeTo(bgmEnabled ? bgmVol : 0, 400); return; }
  curSrc = src;
  // ★BGM OFF のときは再生しない（曲だけ覚えておき、ONにした瞬間に setBgmEnabled が鳴らす）。
  //   以前は「セッション維持のため無音で鳴らし続ける」実装だったが、バックグラウンドで
  //   音が漏れる原因になっていた。セッション維持は keepAlive(無音ループ)が担う。
  if (!bgmEnabled) {
    clearFade();
    applyBgmLevel(0);
    try { el.src = src; el.pause(); } catch { /* ignore */ }
    return;
  }
  try {
    el.src = src;
    applyBgmLevel(0);
    const p = el.play();
    if (p && typeof (p as Promise<void>).catch === 'function') {
      (p as Promise<void>).catch(() => { /* 自動再生拒否は無視（次のユーザー操作で再試行） */ });
    }
    fadeTo(bgmEnabled ? bgmVol : 0, 800); // OFFなら無音のまま再生（要素は動かしてセッション維持）
  } catch { /* ignore */ }
}

// BGMの可聴/消音を切り替える。
// ★OFF は gain を絞るだけでなく要素も止める。gain=0 で鳴らし続けると、iOS でバックグラウンドに
//   回った時に AudioContext が interrupted になり MediaElementSource を迂回して“生音”が漏れる
//   ことがあるため（OFFなのに鳴る、の主因）。SEのオーディオセッションは keepAlive(無音ループ)
//   が維持するので、要素を止めても SE は死なない。
export function setBgmEnabled(on: boolean) {
  const was = bgmEnabled;
  bgmEnabled = on;
  const el = bgmEl;
  if (!on) {
    clearFade();
    applyBgmLevel(0);
    if (el) { try { el.pause(); } catch { /* ignore */ } }
    syncSession(); // SEも切ってあるなら AudioContext ごと止める
    return;
  }
  if (was !== on) syncSession(); // OFF→ON: セッションを起こし直す
  if (!el || !curSrc) return;    // 盤面外＝鳴らす対象なし（次の startBgm で鳴る）
  if (el.paused) {
    applyBgmLevel(0);
    try {
      const p = el.play();
      if (p && typeof (p as Promise<void>).catch === 'function') {
        (p as Promise<void>).catch(() => { /* 自動再生拒否は無視（次のユーザー操作で復帰） */ });
      }
    } catch { /* ignore */ }
  }
  clearFade();
  fadeTo(bgmVol, 500);
}

// BGM停止。fade:true でフェードアウトしてから pause。
// ★element の pause だけ（context は running のまま）＝SE は影響を受けない。
export function stopBgm(opts?: { fade?: boolean }) {
  const el = bgmEl;
  curSrc = '';
  hiddenPaused = false;
  if (!el) return;
  if (opts && opts.fade) {
    fadeTo(0, 600, () => { try { el.pause(); el.currentTime = 0; } catch { /* ignore */ } });
  } else {
    clearFade();
    try { el.pause(); el.currentTime = 0; } catch { /* ignore */ }
    applyBgmLevel(0);
  }
}

// BGM音量（0..1）を設定。再生中は即時反映（進行中フェードは打ち切り）。
export function setBgmVolume(v: number) {
  bgmVol = Math.max(0, Math.min(1, v));
  const el = bgmEl;
  if (el && curSrc && !el.paused && bgmEnabled) { clearFade(); applyBgmLevel(bgmVol); } // 消音中は反映しない（無音を保つ）
}

export function getBgmVolume() { return bgmVol; }

// ── ページライフサイクル（iOSバックグラウンド再生対策）──
// iOSは再生中の <audio loop> をメディアセッションとして扱い、タブを閉じたり Safari を
// バックグラウンドへ回しても再生が続くことがある（しかも背景で AudioContext が
// interrupted になると MediaElementSource を迂回して gain 消音まで無効になり生音が漏れる）。
// 対策: 非表示になったら要素を pause＋context を suspend（keepAlive も止まる）、
// 表示復帰で自動再開。ページ破棄（pagehide で bfcache 非対象）ならセッションごと完全解放。
let hiddenPaused = false; // 非表示時に自動pauseした（＝表示復帰時だけ自動再開する）

function onPageHidden() {
  const el = bgmEl;
  if (el && !el.paused) {
    if (curSrc) hiddenPaused = true; // 停止フェード中(curSrc='')は復帰時も再開しない
    clearFade();
    try { el.pause(); } catch { /* ignore */ }
    if (!curSrc) applyBgmLevel(0); // stopBgm のフェードを即完了扱いに
  }
  if (ctx && ctx.state === 'running') { try { ctx.suspend(); } catch { /* ignore */ } }
}

function onPageVisible() {
  if (unlocked && !allSilent() && ctx && ctx.state !== 'running') { try { ctx.resume(); } catch { /* ignore */ } }
  if (!hiddenPaused) return;
  hiddenPaused = false;
  const el = bgmEl;
  if (el && curSrc && bgmEnabled) {
    applyBgmLevel(bgmEnabled ? bgmVol : 0); // フェード打ち切りの中途音量を確定値へ
    try {
      const p = el.play();
      if (p && typeof (p as Promise<void>).catch === 'function') {
        (p as Promise<void>).catch(() => { /* 拒否時は次のユーザー操作の startBgm 系で復帰 */ });
      }
    } catch { /* ignore */ }
  }
}

// タブ/ページ破棄時: メディア要素を解放し AudioContext を close してオーディオ
// セッションを OS へ確実に返す（pause だけだと iOS で再生が残る報告があるため）。
function teardownAudio() {
  hiddenPaused = false;
  curSrc = '';
  clearFade();
  const el = bgmEl;
  if (el) { try { el.pause(); el.removeAttribute('src'); el.load(); } catch { /* ignore */ } }
  stopKeepAlive();
  if (ctx) { try { (ctx.close() as Promise<void>)?.catch?.(() => { /* ignore */ }); } catch { /* ignore */ } }
  ctx = null; bgmSource = null; bgmGain = null; bgmDuck = null; // 万一 bfcache 復帰したら次の unlock で再構築
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onPageHidden();
    else onPageVisible();
  });
  // iOS は unload/beforeunload が不発なことがあり pagehide が本命。persisted=false（bfcache
  // に入らない＝破棄）なら完全解放、true なら pause のみ（pageshow で再開できる状態を残す）。
  window.addEventListener('pagehide', (e: PageTransitionEvent) => {
    onPageHidden();
    if (!e.persisted) teardownAudio();
  });
  window.addEventListener('pageshow', onPageVisible); // bfcache 復帰
}
