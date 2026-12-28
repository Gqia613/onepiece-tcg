import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from './state/auth';
import { useEngineStore } from './state/engineStore';
import { setAudioMuted, unlockAudio, startBgm, stopBgm, setBgmEnabled, setBgmVolume as applyBgmVolume, playSfx } from './audio';
import Login from './screens/Login';
import Home from './screens/Home';
import Decks from './screens/Decks';
import DeckSelect from './screens/DeckSelect';
import DeckBuilder from './screens/DeckBuilder';
import Battle from './screens/Battle';
import OnlineLobby from './screens/OnlineLobby';
import Stats from './screens/Stats';
import ProxyPrint from './screens/ProxyPrint';
import { useNetStore } from './state/netStore';
import { forfeitOnline } from './net/onlineGame';
import { leaveSpectate } from './net/spectate';
import { stopReplay } from './net/replay';
import { seatLabel } from './state/netStore';
import { Prompt } from './components/fx/Prompt';
import { FxLayer } from './components/fx/FxLayer';
import { AtkAnnounce } from './components/fx/AtkAnnounce';
import { TriggerReveal } from './components/fx/TriggerReveal';
import { Toast } from './components/fx/Toast';
import { Banner } from './components/fx/Banner';
import { Thinking } from './components/fx/Thinking';
import { EndScreen } from './components/fx/EndScreen';
import { CardPreview } from './components/fx/CardPreview';
import { AIIntent } from './components/fx/AIIntent';
import { CardZoomOverlay } from './components/fx/CardZoomOverlay';
import { TrashModal } from './components/fx/TrashModal';
import { NetOverlay } from './components/fx/NetOverlay';
import { TimeBar } from './components/fx/TimeBar';
import { EmoteLayer } from './components/fx/EmoteLayer';
import { NetSideEffects } from './components/fx/NetSideEffects';
import { FrameReplayGuard } from './components/battle/FrameReplayBar';
import { useFrameReplay } from './net/frameReplay';
import { ReplayBar } from './components/fx/ReplayBar';
import { LethalCutIn } from './components/fx/LethalCutIn';
import { SummonCutIn } from './components/fx/SummonCutIn';
import { SoloSeat } from './components/battle/SoloSeat';
import { CardReveal } from './components/fx/CardReveal';
import { Icon } from './components/ui/Icon';
import { loadCloudDecks } from './state/decks';
import { LOGO_WHITE } from './engine/img';
import { api } from './api/client';

// 設定（効果音/BGM）のアカウント永続化。全フィールドを送る＝上書きで race に強い。
// 変更は「操作ハンドラ」からのみ呼ぶ（ロード時の setter 直接適用では呼ばない＝保存し返さない）。
function persistSettings() {
  const s = useEngineStore.getState();
  api.saveSettings({ muted: s.muted, bgmOn: s.bgmOn, bgmVolume: s.bgmVolume, bgmTrack: s.bgmTrack, view3d: s.view3d, battleFx: s.battleFx }).catch(() => { /* オフライン等は無視 */ });
}
let _saveTimer: ReturnType<typeof setTimeout> | null = null;
function persistSettingsDebounced() {
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(persistSettings, 450); // 音量スライダーの連続変化をまとめる
}

const hamItem: CSSProperties = {
  textAlign: 'left', padding: '9px 11px', borderRadius: 7, border: 'none', cursor: 'pointer',
  background: 'transparent', color: 'var(--ink)', fontSize: 13.5,
  display: 'flex', alignItems: 'center', gap: 8,
};

// ── 対戦BGM（public/bgm/*.mp3 を静的配信で参照）──
type BgmTrack = 'random' | 'adventure' | 'battle' | 'casual' | 'wafu';
const BGM_SRC: Record<string, string> = {
  adventure: '/bgm/adventure.mp3',
  battle: '/bgm/battle.mp3',
  casual: '/bgm/casual.mp3',
  wafu: '/bgm/wafu.mp3',
};
const BGM_KEYS = ['adventure', 'battle', 'casual', 'wafu'] as const;
// track→実ファイル。random は対戦開始（や試聴）ごとに4曲から抽選。
function resolveBgmSrc(t: BgmTrack): string {
  const key = t === 'random' ? BGM_KEYS[Math.floor(Math.random() * BGM_KEYS.length)] : t;
  return BGM_SRC[key] || BGM_SRC.adventure;
}

// ターンピル＋フェイズステッパー（元 setPhase）。リフレッシュ→ドロー→ドン→メイン→エンドの現在地を点灯。
const PHASE_STEPS = ['リフレッシュ', 'ドロー', 'ドン', 'メイン', 'エンド'];
function TurnPill({ engine }: { engine: any }) {
  const G = engine.G;
  const mySeat = useNetStore((s) => s.mySeat);
  const spectating = useNetStore((s) => s.spectating);
  const solo = useNetStore((s) => s.solo);
  const active: 'me' | 'cpu' | undefined = G.active;
  // 1人回しは mySeat が手番ごとに反転する＝ラベルは席固定（me='あなた'側 / cpu='相手'側）で出す
  const lblSeat = solo ? 'me' : mySeat;
  const mine = active === lblSeat;
  const cur = PHASE_STEPS.indexOf(G.phase);
  return (
    <div className={'turnpill' + (active ? (mine ? ' mine' : ' opp') : '')}>
      <span className="phase-tag">{G.phase || 'SETUP'}</span>
      <span className="tp-steps">
        {PHASE_STEPS.map((p, i) => (
          <i key={i} className={i === cur ? 'on' : cur >= 0 && i < cur ? 'done' : ''} title={p} />
        ))}
      </span>
      <span className="tp-turn">TURN <b>{G.turnDisp ?? G.turnSeq ?? ''}</b></span>
      {G.firstPlayer ? (
        <span
          className="tp-first"
          title="この対戦の先攻/後攻"
          style={{ fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 999, border: '1px solid var(--surface-edge)', color: G.firstPlayer === lblSeat ? 'var(--self-accent)' : 'var(--opp-accent)' }}
        >
          {spectating ? `先攻: ${seatLabel(G.firstPlayer)}` : `あなた${G.firstPlayer === lblSeat ? '先攻' : '後攻'}`}
        </span>
      ) : null}
      <span
        id="whoTurn"
        style={{ color: active ? (mine ? 'var(--self-accent)' : 'var(--opp-accent)') : 'var(--muted)', fontWeight: 700 }}
      >
        {active ? (spectating ? `${seatLabel(active)}の番` : mine ? 'あなたの番' : '相手の番') : ''}
      </span>
    </div>
  );
}

// ログイン後のアプリ本体（トップバー＋ルーティング＋演出オーバーレイ）。
// ルート: / = ホーム / /decks = デッキ管理 / /builder = デッキ作成 / /battle = 対戦セットアップ / /battle/play = 盤面
function Shell({ username, logout }: { username: string; logout: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const engine = useEngineStore((s) => s.engine);
  const muted = useEngineStore((s) => s.muted);
  const setMuted = useEngineStore((s) => s.setMuted);
  const bgmOn = useEngineStore((s) => s.bgmOn);
  const setBgmOn = useEngineStore((s) => s.setBgmOn);
  const bgmVolume = useEngineStore((s) => s.bgmVolume);
  const setBgmVolume = useEngineStore((s) => s.setBgmVolume);
  const bgmTrack = useEngineStore((s) => s.bgmTrack);
  const view3d = useEngineStore((s) => s.view3d);
  const battleFx = useEngineStore((s) => s.battleFx);
  const setBgmTrack = useEngineStore((s) => s.setBgmTrack);
  const end = useEngineStore((s) => s.end);
  const version = useEngineStore((s) => s.version); // 盤面状態の購読（inGame 判定）
  const netMode = useNetStore((s) => s.mode); // /battle/play 離脱時の戻り先（online→ロビー）
  const replayActive = useNetStore((s) => s.replayActive);
  const bgmActiveRef = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // 画面遷移したらハンバーガーを閉じる
  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  // ①最初の操作でオーディオをアンロック（従来は対戦開始まで全SE無音だった）。
  //   毎回の操作でも呼ぶ＝AudioContextが suspended になっていれば resume して自己修復
  //   （BGMを止めた後にSEが無音になる問題の保険。unlockAudio は idempotent）。
  // ②UIボタン共通の控えめクリック音（ゲームフィール: 全操作に音の手応え。ピッチは±5%自動変化）
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock);
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || !t.closest) return;
      if (t.closest('.actable, .playable, .targetable, .opt-card')) playSfx('pick'); // 使えるカード
      else if (t.closest('button')) playSfx('click');
    };
    window.addEventListener('click', onClick);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('click', onClick); };
  }, []);

  // BGMのライフサイクル。曲の指定は「盤面にいるか」で決め、鳴らすかどうかは setBgmEnabled が決める。
  //   ★BGM OFF（や勝敗表示中）は要素ごと停止する＝バックグラウンドで音が漏れない。
  //   SEのオーディオセッションは無音キープアライブ（audio.ts startKeepAlive）が維持するので、
  //   BGMを止めてもSEは死なない。
  // random は開始時に1回だけ抽選（version bump では再抽選しない＝ref ガードで多重startを防止）。
  useEffect(() => {
    const eng = useEngineStore.getState().engine;
    const onBattle = !!eng?.G.inGame && location.pathname === '/battle/play';
    setBgmEnabled(bgmOn && !end); // OFF/勝敗中は要素ごと停止（セッションは keepAlive が維持）
    if (onBattle && !bgmActiveRef.current) {
      bgmActiveRef.current = true;
      startBgm(resolveBgmSrc(bgmTrack));
    } else if (!onBattle && bgmActiveRef.current) {
      bgmActiveRef.current = false;
      stopBgm({ fade: true });
    }
    // bgmTrack は依存に含めない：曲変更は changeTrack が(盤面中のみ)startBgm で反映する。
  }, [location.pathname, end, bgmOn, version]);

  // 音量スライダー→再生中BGMへ即時反映
  useEffect(() => { applyBgmVolume(bgmVolume); }, [bgmVolume]);

  if (!engine) return <div className="center-wrap"><div className="loading">エンジン初期化中…</div></div>;

  const inGame = !!engine.G.inGame;
  const inPlay = inGame && location.pathname === '/battle/play'; // 盤面表示中のみHUDを出す

  function toggleMute() {
    const m = !muted;
    setMuted(m);
    setAudioMuted(m);
    persistSettings(); // アカウントごとに保存＝リロードしても維持
  }

  function toggleBgm() {
    const on = !bgmOn;
    setBgmOn(on);
    // OFF は要素ごと停止（gain=0のまま鳴らし続けると、iOSのバックグラウンドで生音が漏れる）。
    //   ONに戻したときは setBgmEnabled が現在の曲を鳴らし直す。
    setBgmEnabled(on && !end);
    persistSettings();
  }

  // 曲を切替え。ゲームプレイ画面(盤面)で再生中のときだけ即差し替え＝その場で試聴。
  // 盤面外では設定を保存するだけで音は鳴らさない（BGMはゲームプレイ画面限定）。
  function changeTrack(t: BgmTrack) {
    setBgmTrack(t);
    if (bgmOn && inPlay) {
      unlockAudio();
      bgmActiveRef.current = true;
      startBgm(resolveBgmSrc(t));
    }
    persistSettings();
  }

  // 対戦を破棄してデッキ選択へ戻る（ハンバーガーの中断ボタン）。
  // オンライン対戦中は「投了」として相手に勝ちを渡す（盤面に留まり結果を見る）。
  function abandonBattle() {
    const net = useNetStore.getState();
    if (net.replayActive) {
      setMenuOpen(false);
      const fr = useFrameReplay.getState();
      navigate(fr.active ? fr.exitTo : '/online'); // 遷移するだけ。停止と後片付けは ReplayBar / FrameReplayGuard の不変条件エフェクトが担う
      return;
    }
    if (net.spectating) {
      leaveSpectate();
      setMenuOpen(false);
      navigate('/online');
      return;
    }
    if (net.mode === 'online') {
      if (engine!.G.inGame && !engine!.G.winner) forfeitOnline();
      setMenuOpen(false);
      return;
    }
    engine!.backToSelect?.();
    const s = useEngineStore.getState();
    s.setEnd(null);
    s.bump();
    setMenuOpen(false);
    navigate(net.solo ? '/battle?solo=1' : '/battle'); // 1人回しはモードを保ったままデッキ選択へ
  }

  const go = (to: string) => { setMenuOpen(false); navigate(to); };

  return (
    <div className="appshell">
      <div className={'topbar' + (inPlay ? ' inplay' : '')}>
        <div
          className="logo"
          role="button"
          title="ホームへ"
          style={{ cursor: inPlay ? 'default' : 'pointer' }}
          onClick={() => { if (!inPlay) navigate('/'); }}
        >
          <img className="logo-img" src={LOGO_WHITE} referrerPolicy="no-referrer" alt="ONE PIECE CARD GAME" />
          <small>SIM</small>
        </div>
        <div className="spacer" />
        {inPlay ? <TurnPill engine={engine} /> : null}
        <div className="spacer" />
        {/* ハンバーガー: ナビ/効果音/中断/ログアウト を集約（ヘッダー混雑解消） */}
        <button className="tbtn" aria-label="メニュー" onClick={() => setMenuOpen((o) => !o)} style={{ display: 'inline-flex', alignItems: 'center' }}><Icon.menu size={18} /></button>
      </div>
      {menuOpen ? (
        <>
          <div onClick={() => setMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 70 }} />
          <div className="menu-sheet" style={{
            position: 'fixed', top: 52, right: 8, zIndex: 71, minWidth: 180, padding: 6,
            background: 'linear-gradient(180deg, var(--ocean-800), var(--ocean-850))',
            border: '1px solid var(--gold-dim)', borderRadius: 10, boxShadow: '0 14px 36px #000b',
            display: 'flex', flexDirection: 'column', gap: 2,
          }}>
            <div style={{ padding: '6px 10px', fontSize: 12, color: 'var(--muted)', borderBottom: '1px solid var(--line)', marginBottom: 2 }}>
              {username}
            </div>
            <button className="ham-item" style={hamItem} onClick={() => go('/')}>
              <Icon.home size={15} />ホーム
            </button>
            <button className="ham-item" style={hamItem} onClick={() => go(inGame ? '/battle/play' : '/battle')}>
              <Icon.swords size={15} />{inGame ? '対戦に戻る' : '対戦'}
            </button>
            <button className="ham-item" style={hamItem} onClick={() => go('/decks')}>
              <Icon.layers size={15} />マイデッキ
            </button>
            <button className="ham-item" style={hamItem} onClick={() => go('/stats')}>
              <Icon.award size={15} />戦績
            </button>
            <button className="ham-item" style={hamItem} onClick={() => go('/proxy')}>
              <Icon.printer size={15} />プロキシ印刷
            </button>
            <button className="ham-item" style={hamItem} aria-pressed={view3d} onClick={() => { useEngineStore.getState().setView3d(!view3d); persistSettings(); }}>
              <Icon.table size={15} />盤面: {view3d ? '3D' : '2D'}
            </button>
            <button className="ham-item" style={hamItem} aria-pressed={battleFx} onClick={() => { useEngineStore.getState().setBattleFx(!battleFx); persistSettings(); }}>
              <Icon.zap size={15} />カード演出 {battleFx ? 'ON' : 'OFF'}
            </button>
            <button className="ham-item" style={hamItem} onClick={() => { toggleMute(); }}>
              {muted ? <><Icon.volumeMute size={15} />効果音 OFF</> : <><Icon.volume size={15} />効果音 ON</>}
            </button>
            <button className="ham-item" style={hamItem} onClick={() => { toggleBgm(); }}>
              {bgmOn ? <><Icon.music size={15} />BGM ON</> : <><Icon.musicMute size={15} />BGM OFF</>}
            </button>
            {bgmOn ? (
              <>
                <div style={{ ...hamItem, cursor: 'default' }}>
                  <Icon.volume size={15} />
                  <input
                    type="range" min={0} max={1} step={0.05} value={bgmVolume}
                    onChange={(e) => { setBgmVolume(Number(e.target.value)); persistSettingsDebounced(); }}
                    aria-label="BGM音量"
                    style={{ flex: 1, accentColor: 'var(--gold-soft)' }}
                  />
                </div>
                <div style={{ ...hamItem, cursor: 'default' }}>
                  <Icon.disc size={15} />
                  <select
                    value={bgmTrack}
                    onChange={(e) => changeTrack(e.target.value as BgmTrack)}
                    aria-label="BGM曲"
                    style={{ flex: 1, background: 'var(--ocean-850)', color: 'var(--ink)', border: '1px solid var(--gold-dim)', borderRadius: 6, padding: '3px 6px', fontSize: 12.5 }}
                  >
                    <option value="random">ランダム</option>
                    <option value="adventure">冒険活劇</option>
                    <option value="battle">緊迫バトル</option>
                    <option value="casual">軽快カジュアル</option>
                    <option value="wafu">和風/シリアス</option>
                  </select>
                </div>
                <div style={{ padding: '2px 11px 4px', fontSize: 10.5, color: 'var(--muted)', lineHeight: 1.4 }}>
                  Music: Kevin MacLeod (incompetech.com) — CC BY 4.0
                </div>
              </>
            ) : null}
            {inGame ? (
              <button className="ham-item" style={hamItem} onClick={abandonBattle}>
                <Icon.flag size={15} />{useNetStore.getState().spectating ? '観戦を終える' : useNetStore.getState().mode === 'online' ? '投了する' : '対戦を中断'}
              </button>
            ) : null}
            {/* iOS の「ホーム画面に追加」で起動するとSafariのリロードボタンが無い＝
                アプリ内に再読み込み導線が必要。盤面はメモリのみなので対戦中は確認を挟む。 */}
            <button className="ham-item" style={hamItem} onClick={() => {
              if (inGame && !window.confirm('再読み込みすると進行中の対戦は失われます。続けますか？')) return;
              setMenuOpen(false);
              window.location.reload();
            }}>
              <Icon.rotateCcw size={15} />再読み込み
            </button>
            <button className="ham-item" style={hamItem} onClick={() => { setMenuOpen(false); logout(); }}>
              <Icon.logout size={15} />ログアウト
            </button>
          </div>
        </>
      ) : null}

      {/* 元 #screen（topbar下を占有・内部スクロール）。各ルートの画面がこの中で動く */}
      <div id="screen">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/decks" element={<Decks />} />
          <Route path="/builder" element={<DeckBuilder />} />
          <Route path="/battle" element={<DeckSelect />} />
          <Route path="/online" element={<OnlineLobby />} />
          <Route path="/stats" element={<Stats />} />
          <Route path="/proxy" element={<ProxyPrint />} />
          {/* 盤面が無い時の戻り先: オンライン中・リプレイはロビー（CPU対戦のデッキ選択に飛ばさない） */}
          <Route path="/battle/play" element={inGame || replayActive ? <Battle /> : <Navigate to={netMode === 'online' ? '/online' : '/battle'} replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>

      {/* 演出オーバーレイ（#screen の外＝body相当。position:fixed で全画面。クリップされない） */}
      <SoloSeat />
      <Prompt />
      <FxLayer />
      <AtkAnnounce />
      <TriggerReveal />
      <LethalCutIn />
      <SummonCutIn />
      <CardReveal />
      <Toast />
      <Banner />
      <Thinking />
      <EndScreen />
      <CardPreview />
      <AIIntent />
      <CardZoomOverlay />
      <TrashModal />
      <NetOverlay />
      <TimeBar />
      <EmoteLayer />
      <NetSideEffects />
      <ReplayBar />
      <FrameReplayGuard />
    </div>
  );
}

export default function App() {
  const { user, status, refresh, logout } = useAuth();
  const engine = useEngineStore((s) => s.engine);
  const initEngine = useEngineStore((s) => s.initEngine);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { if (user && !engine) initEngine(); }, [user, engine, initEngine]);
  // ログイン後、アカウントに保存された効果音/BGM設定を読み込んで適用（リロードしても維持）。
  // setter を直接呼ぶ＝操作ハンドラを経由しないので保存し返さない（ループ防止）。
  useEffect(() => {
    if (!user) return;
    let alive = true;
    api.getSettings().then(({ settings }) => {
      if (!alive || !settings) return;
      const st = useEngineStore.getState();
      st.setMuted(!!settings.muted); setAudioMuted(!!settings.muted);
      st.setBgmOn(!!settings.bgmOn);
      if (typeof settings.bgmVolume === 'number') st.setBgmVolume(settings.bgmVolume);
      if (settings.bgmTrack) st.setBgmTrack(settings.bgmTrack as any);
      st.setView3d(!!settings.view3d);
      st.setBattleFx(settings.battleFx !== false);
    }).catch(() => { /* 未ログイン/オフライン等は既定値のまま */ });
    return () => { alive = false; };
  }, [user]);
  // ログイン後、クラウド保存のデッキを読み込んで customDecks に反映
  useEffect(() => {
    if (!user || !engine) return;
    loadCloudDecks(engine).then(() => useEngineStore.getState().bump()).catch(() => {});
  }, [user, engine]);

  if (status === 'loading') {
    return <div className="center-wrap"><div className="loading">読み込み中…</div></div>;
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/*" element={user ? <Shell username={user.username} logout={logout} /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}
