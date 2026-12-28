// 操作音の再生。音源は public/sfx/<名前>.m4a（出どころと作り方は public/sfx/README.md）。
// 鳴らす・止めるの判断は audio.ts がする。ここは「読み込んで、出す」だけ。

export const SOUNDS = [
  'click', 'pick', 'draw', 'don', 'attach', 'summon', 'attack', 'swing', 'hit', 'guard', 'block', 'counter', 'ko',
  'trigger', 'reveal', 'turnstart', 'turnover', 'summonRare', 'summonSec', 'finish', 'win', 'lose',
] as const;

const VERSION = 2; // 音を差し替えたら上げる（ブラウザに残った古い音を使わせない）
const VOLUME = 0.8;
const KNEE = 0.7; // ここまでは何もしない

const clips = new Map<string, AudioBuffer>();
const loading = new Set<string>();
const outs = new WeakMap<BaseAudioContext, AudioNode>();

// 圧縮の都合で、ブラウザによっては頭に無音が残る。長さは全部の音で同じなので、
// 0秒ちょうどに鳴り出す click で測って全部から引く（静かに始まる音を直接測ると、出だしまで削ってしまう）
let head = 0;
function headOf(b: AudioBuffer): number {
  const d = b.getChannelData(0);
  const end = Math.min(d.length, b.sampleRate * 0.2);
  for (let i = 0; i < end; i++) if (Math.abs(d[i]) > 0.004) return Math.max(0, i / b.sampleRate - 0.002);
  return 0;
}

/** 全部の音を先に読み込んでおく。何度呼んでもよい（失敗した分だけ取り直す） */
export function loadSounds(c: BaseAudioContext) {
  for (const name of SOUNDS) {
    if (clips.has(name) || loading.has(name)) continue;
    loading.add(name);
    fetch(`/sfx/${name}.m4a?v=${VERSION}`)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
      .then((a) => c.decodeAudioData(a))
      .then((buf) => { if (name === 'click') head = headOf(buf); clips.set(name, buf); })
      .catch(() => { /* 音が出ないだけ。次の操作で取り直す */ })
      .finally(() => { loading.delete(name); });
  }
}

/** name を鳴らす。rate は速さ（＝高さ）。まだ読み込めていなければ何もしない */
export function playClip(c: BaseAudioContext, name: string, rate = 1): boolean {
  const buf = clips.get(name);
  if (!buf) return false;
  let out = outs.get(c);
  if (!out) {
    // 重なっても割れないよう、上限の手前からなめらかに丸める（入力 ±2 までを ±0.98 に収める）
    const vol = c.createGain();
    const limit = c.createWaveShaper();
    vol.gain.value = VOLUME / 2;
    limit.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = i / 1024 - 2, a = Math.abs(x);
      return a < KNEE ? x : Math.sign(x) * (KNEE + (0.98 - KNEE) * Math.tanh((a - KNEE) / (0.98 - KNEE)));
    });
    vol.connect(limit); limit.connect(c.destination);
    outs.set(c, out = vol);
  }
  const s = c.createBufferSource();
  s.buffer = buf;
  s.playbackRate.value = rate;
  s.connect(out);
  s.start(0, head);
  return true;
}
