// オンライン対戦ロビー。部屋を作る（コード発行）/ コードで参加 → 部屋設定（ホスト）→
// デッキ選択 + 準備完了 → 対戦開始。下部に戦績（リプレイ再生つき）。
// 招待リンク（/online?room=CODE）で直接入室できる。
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useEngineStore } from '../state/engineStore';
import { useNetStore } from '../state/netStore';
import { hostRoom, joinRoom, sendReady, sendConfig, leaveOnline } from '../net/onlineGame';
import { spectateRoom, leaveSpectate } from '../net/spectate';
import { startReplay } from '../net/replay';
import { seatOf, type DeckPayload, type RoomConfig } from '../net/protocol';
import { IMG } from '../engine/img';
import { Icon } from '../components/ui/Icon';
import { BanNotice } from '../components/deck/BanNotice';
import { DeckGrid } from '../components/deck/DeckGrid';

const panel: React.CSSProperties = {
  background: 'linear-gradient(180deg, var(--ocean-800), var(--ocean-850))',
  border: '1px solid var(--surface-edge)', borderRadius: 12, padding: 16, // 重い金枠→控えめな枠（CPU画面と統一）
  display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 520, width: '100%',
};
const selStyle: React.CSSProperties = {
  background: 'var(--ocean-850)', color: 'var(--ink)', border: '1px solid var(--surface-edge)',
  borderRadius: 8, padding: '7px 9px', fontSize: 13,
};

const CLOCK_LABEL: Record<string, string> = {
  none: '時間制限なし',
  official30: '公式風: 対戦全体30分（時間切れは両者敗北）',
  per: '持ち時間制: 各プレイヤーの残り時間を消費（切れ負け）',
  perTurn: 'スピード: 持ち時間 + 1手の制限時間（切れ負け）',
};
const FIRST_LABEL: Record<string, string> = {
  random: 'ランダム', host: 'ホスト先攻', guest: 'ゲスト先攻', alt: '交互（リマッチで入替）',
};

interface MatchRow {
  id: number; code: string; game_no: number;
  host_uid: number; guest_uid: number; host_name: string; guest_name: string;
  host_leader: string; guest_leader: string; winner: 'host' | 'guest' | 'draw';
  reason: string | null; turns: number | null; created_at: string;
}

function configSummary(c: RoomConfig): string {
  const parts: string[] = [];
  if (c.clock.mode === 'none') parts.push('時間制限なし');
  else if (c.clock.mode === 'official30') parts.push('全体30分');
  else if (c.clock.mode === 'per') parts.push(`各${c.clock.perMin ?? 30}分`);
  else parts.push(`各${c.clock.perMin ?? 30}分＋1手${c.clock.turnSec ?? 90}秒`);
  parts.push('先攻: ' + FIRST_LABEL[c.firstTurn]);
  return parts.join(' ／ ');
}

export default function OnlineLobby() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const engine = useEngineStore((s) => s.engine);
  useEngineStore((s) => s.version);
  const mode = useNetStore((s) => s.mode);
  const phase = useNetStore((s) => s.phase);
  const roomCode = useNetStore((s) => s.roomCode);
  const players = useNetStore((s) => s.players);
  const conn = useNetStore((s) => s.conn);
  const mySeat = useNetStore((s) => s.mySeat);
  const config = useNetStore((s) => s.config);
  const verMismatch = useNetStore((s) => s.verMismatch);
  const spectating = useNetStore((s) => s.spectating);
  const obsCount = useNetStore((s) => s.obsCount);
  const lobbyEpoch = useNetStore((s) => s.lobbyEpoch);   // 「部屋に戻る」で++。ローカルstateを初期化するトリガ
  const lastResult = useNetStore((s) => s.lastResult);   // 直前の対戦結果（部屋に戻ったとき表示）
  const myDeckId = useNetStore((s) => s.myDeckId);       // 直近で ready したデッキ（既定選択に使う）

  const [joinCode, setJoinCode] = useState('');
  const [deckId, setDeckId] = useState('');
  const [busy, setBusy] = useState(false);
  const [readySent, setReadySent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [history, setHistory] = useState<MatchRow[] | null>(null);
  const [myUid, setMyUid] = useState<number | null>(null);
  const [replayLoading, setReplayLoading] = useState<number | null>(null);
  const [showConfig, setShowConfig] = useState(false); // 対戦設定モーダル（ホスト）

  // 対戦が始まったら盤面へ
  useEffect(() => {
    if (mode === 'online' && phase === 'playing') navigate('/battle/play');
  }, [mode, phase, navigate]);

  // 招待リンク（/online?room=CODE）からの自動入室
  useEffect(() => {
    const room = (params.get('room') || '').trim().toUpperCase();
    if (!room || mode === 'online') return;
    setJoinCode(room);
    setErr(null); setBusy(true);
    joinRoom(room).catch(() => setErr('入室に失敗しました')).finally(() => setBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 戦績の取得（入場時と対戦終了で更新）
  useEffect(() => {
    let alive = true;
    fetch('/api/me', { credentials: 'same-origin' })
      .then((r) => r.json()).then((j) => { if (alive && j?.user?.id) setMyUid(j.user.id); }).catch(() => {});
    fetch('/api/match/history', { credentials: 'same-origin' })
      .then((r) => r.json()).then((j) => { if (alive) setHistory(j.matches || []); }).catch(() => { if (alive) setHistory([]); });
    return () => { alive = false; };
  }, [phase]);

  const decks = useMemo(() => {
    const custom = ((engine?.G?.customDecks || []) as any[]).filter((d) => d.id !== 'net-host' && d.id !== 'net-guest');
    const presets = ((engine?.DECKS || []) as any[]);
    return { custom, presets };
  }, [engine, phase, mode]);

  /* 「部屋に戻る」で戻ってきたとき（lobbyEpoch が進む）: 楽観表示の readySent を必ず落とす
     （DO 側も ready を解除している＝落とさないと「準備完了」のまま固まる）。
     あわせて前局のデッキを既定選択にして 1タップで再開できるようにする。
     ★削除済みのデッキだと選択が当たらず「準備完了」が押せなくなるので、実在するときだけ復元する。
     ★フックなので早期 return より前に置く。 */
  useEffect(() => {
    if (!lobbyEpoch) return;
    setReadySent(false);
    setDeckId((cur) => {
      if (cur) return cur;
      if (!myDeckId) return '';
      const exists = decks.custom.some((d) => d.id === myDeckId) || decks.presets.some((d) => d.id === myDeckId);
      return exists ? myDeckId : '';
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lobbyEpoch]);

  if (!engine) return null;

  const findDeck = (id: string): any =>
    decks.custom.find((d) => d.id === id) || decks.presets.find((d) => d.id === id) || null;
  const selected = deckId ? findDeck(deckId) : null;
  const isHost = mySeat === 'me';

  const doHost = async () => {
    setErr(null); setBusy(true);
    try { await hostRoom(); setReadySent(false); }
    catch (e: any) { setErr(e?.message === 'realtime_unconfigured' ? 'オンライン対戦は現在利用できません（サーバ未設定）' : '部屋の作成に失敗しました'); }
    finally { setBusy(false); }
  };
  const doJoin = async () => {
    if (!joinCode.trim()) return;
    setErr(null); setBusy(true);
    try { await joinRoom(joinCode); setReadySent(false); }
    catch (e: any) { setErr(e?.message === 'realtime_unconfigured' ? 'オンライン対戦は現在利用できません（サーバ未設定）' : '入室に失敗しました'); }
    finally { setBusy(false); }
  };
  // 観戦: 席を取らずに部屋へ接続（対戦中なら即盤面へ・ロビーなら開始待ち）
  const doSpectate = async () => {
    if (!joinCode.trim()) return;
    setErr(null); setBusy(true);
    try { await spectateRoom(joinCode); }
    catch (e: any) { setErr(e?.message === 'realtime_unconfigured' ? 'オンライン対戦は現在利用できません（サーバ未設定）' : '観戦の開始に失敗しました'); }
    finally { setBusy(false); }
  };
  const doReady = () => {
    const d = selected;
    if (!d || !d.leader || !d.list) return;
    const payload: DeckPayload = { leader: d.leader, list: d.list, name: d.name || 'デッキ' };
    sendReady(payload);
    useNetStore.getState().setMyDeckId(d.id); // 次に部屋へ戻ったときの既定選択
    setReadySent(true);
  };
  const doLeave = () => {
    leaveOnline();
    setReadySent(false);
    setDeckId('');
    navigate('/');
  };
  // 戻る: 部屋にいるなら必ず退室してから帰る（WS・部屋の席を残さない＝相手が待ち続けるのを防ぐ）。
  // 入口画面（mode!=='online'）で doLeave を通すと leaveOnline→engine.backToSelect() で
  // 進行中の CPU 対戦の盤面まで破棄されるため、mode で分ける。観戦中は観戦の後片付けだけ行う。
  const goBack = () => {
    if (spectating) { leaveSpectate(); navigate('/'); return; }
    if (mode === 'online') doLeave(); else navigate('/');
  };
  const copy = async (kind: 'code' | 'link') => {
    if (!roomCode) return;
    const text = kind === 'code' ? roomCode : `${location.origin}/online?room=${roomCode}`;
    try { await navigator.clipboard.writeText(text); setCopied(kind); setTimeout(() => setCopied(null), 1500); } catch { /* ignore */ }
  };
  const updateConfig = (patch: Partial<RoomConfig> | { clock: Partial<RoomConfig['clock']> }) => {
    const next: RoomConfig = {
      clock: { ...config.clock, ...((patch as any).clock || {}) },
      firstTurn: (patch as any).firstTurn ?? config.firstTurn,
    };
    useNetStore.getState().setConfig(next); // 楽観反映（DOがサニタイズして再配布）
    sendConfig(next);
  };
  const playReplay = async (row: MatchRow) => {
    setReplayLoading(row.id);
    try {
      const r = await fetch('/api/match/replay?id=' + row.id, { credentials: 'same-origin' });
      if (!r.ok) { setErr('リプレイを取得できませんでした'); return; }
      const j = await r.json();
      if (!j?.replay?.inputs) { setErr('この対戦のリプレイは保存されていません'); return; }
      startReplay(j.replay, j.viewerSeat === 'guest' ? 'guest' : 'host');
      navigate('/battle/play');
    } catch { setErr('リプレイを取得できませんでした'); }
    finally { setReplayLoading(null); }
  };

  const inLobby = mode === 'online' && phase === 'lobby' && !spectating;

  return (
    <div className={'online-wrap' + (inLobby ? ' fit' : '')}>
      {/* 他画面（DeckSelect/Decks/DeckBuilder）と同じヘッダー流儀。以前は h2 直書きで戻る導線が無く、
          ハンバーガーメニューからしかホームへ帰れなかった。 */}
      <div className="bd-head" style={{ width: '100%', maxWidth: 560 }}>
        <button className="bd-back" onClick={goBack} aria-label="戻る" title="戻る">
          <Icon.arrowLeft size={22} />
        </button>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon.globe size={20} />オンライン対戦
        </h1>
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
        部屋コードを共有して、フレンドと1対1で対戦できます
      </div>
      {err ? <div style={{ color: 'var(--danger-glow)', fontSize: 13 }}>{err}</div> : null}
      {verMismatch ? (
        <div style={{ ...panel, borderColor: 'var(--danger-glow,#ff6a4d)', maxWidth: 520 }}>
          <b style={{ color: 'var(--danger-glow,#ff6a4d)' }}>⚠ アプリの版が相手と異なります</b>
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
            オンライン対戦は両者が同じ版である必要があります。両方の端末でページを再読み込みしてから、もう一度「準備完了」を押してください。
          </div>
          <button className="phasebtn go" onClick={() => location.reload()}>再読み込みする</button>
        </div>
      ) : null}

      {spectating ? (
        // 観戦待機（部屋がロビー中）。対戦が始まると /battle/play へ自動遷移する
        <div style={panel}>
          <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon.eye size={15} />観戦中 — 部屋 {roomCode}</b>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
            {players.map((p) => (
              <span key={p.seat} style={{ opacity: p.connected ? 1 : 0.45 }}>
                {p.seat === 'host' ? '👑' : '⚔'} {p.name}
                <b style={{ color: p.ready ? 'var(--good, #48c98a)' : 'var(--muted)', fontWeight: 700, fontSize: 11.5, marginLeft: 6 }}>
                  {p.ready ? '✔ 準備完了' : p.connected ? '選択中…' : '切断中'}
                </b>
              </span>
            ))}
            {players.length < 2 ? <span style={{ color: 'var(--muted)' }}>対戦者の入室を待っています…</span> : null}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
            対戦が始まると自動で盤面に切り替わります{obsCount > 1 ? `（観戦 ${obsCount}人）` : ''}
          </div>
          <button className="or-leave" style={{ alignSelf: 'flex-start' }} onClick={() => { leaveSpectate(); }}>観戦をやめる</button>
        </div>
      ) : !inLobby ? (
        <>
          <div style={panel}>
            <b>部屋を作る</b>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>6桁のコードが発行されます。コードか招待リンクを相手に伝えて入室してもらいましょう。</div>
            <button className="phasebtn go" disabled={busy} onClick={() => { void doHost(); }}>部屋を作る</button>
          </div>
          <div style={panel}>
            <b>コードで参加</b>
            <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="例: ABC234"
                maxLength={8}
                style={{
                  flex: '1 1 auto', minWidth: 0, // ★min-width:0＝狭幅で入力欄が縮み、行がはみ出さない
                  padding: '10px 12px', borderRadius: 8, border: '1px solid var(--surface-edge)',
                  background: 'var(--ocean-850)', color: 'var(--ink)', fontSize: 18, letterSpacing: 3, textTransform: 'uppercase',
                }}
              />
              <button className="phasebtn go" style={{ flex: '0 0 auto' }} disabled={busy || joinCode.trim().length < 4} onClick={() => { void doJoin(); }}>参加</button>
              <button className="phasebtn" style={{ flex: '0 0 auto' }} disabled={busy || joinCode.trim().length < 4} onClick={() => { void doSpectate(); }} title="席を取らずに対戦を見る">観戦</button>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>「観戦」は対戦の席を取らずに、友達の対戦をリアルタイムで見られます（途中からでもOK）</div>
          </div>
        </>
      ) : (
        <div className="online-room">
          {/* 部屋コード + 招待（1行・コンパクト） */}
          <div className="or-code">
            <span className="or-code-label">部屋コード</span>
            <span className="or-code-val">{roomCode}</span>
            <button className="or-copy" onClick={() => { void copy('code'); }}>{copied === 'code' ? '✓ コピー' : 'コード'}</button>
            <button className="or-copy" onClick={() => { void copy('link'); }}>{copied === 'link' ? '✓ コピー' : '招待リンク'}</button>
            <span className="or-conn">{conn === 'ok' ? '接続中' : conn === 'reconnecting' ? '再接続中…' : '接続待ち…'}・{isHost ? 'ホスト' : 'ゲスト'}{obsCount > 0 ? `・観戦${obsCount}` : ''}</span>
          </div>

          {/* プレイヤー状況 + 対戦設定（要約1行・ホストは設定ボタンでモーダル） */}
          <div className="or-meta">
            <div className="or-players">
              {players.map((p) => (
                <span key={p.seat} className="or-player" style={{ opacity: p.connected ? 1 : 0.45 }}>
                  {p.seat === 'host' ? '👑' : '⚔'} {p.name}{seatOf(p.seat) === mySeat ? '（あなた）' : ''}
                  <b style={{ color: p.ready ? 'var(--good, #48c98a)' : 'var(--muted)', fontWeight: 700, fontSize: 11.5 }}>
                    {p.ready ? '✔ 準備完了' : p.connected ? '選択中…' : '切断中'}
                  </b>
                </span>
              ))}
              {players.length < 2 ? <span className="or-waiting">相手の入室を待っています…</span> : null}
              {/* 「部屋に戻る」で戻ったとき: 前局の結果を残す（勝敗が分からなくなるのを防ぐ） */}
              {lastResult ? (
                <span className="or-waiting" style={{ opacity: 0.9 }}>
                  前局: {lastResult.winner === 'draw' ? '引き分け'
                    : seatOf(lastResult.winner) === mySeat ? 'あなたの勝ち' : '相手の勝ち'}
                  （{lastResult.reason}・{lastResult.turns}ターン）
                </span>
              ) : null}
            </div>
            <div className="or-config">
              <span>⏱ {configSummary(config)}</span>
              {isHost && !readySent ? (
                <button className="or-cfg-btn" onClick={() => setShowConfig(true)}>設定</button>
              ) : null}
            </div>
          </div>

          {/* デッキ選択（中心・残り高さに伸縮＝スクロール不要） */}
          <div className="room-deck or-deck">
            {readySent ? (
              <div className="or-deck-done">
                {selected ? (
                  <img src={IMG(selected.leader)} referrerPolicy="no-referrer" alt="" style={{ width: 52, borderRadius: 6, border: '1px solid var(--surface-edge)' }}
                    onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                ) : null}
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>{selected?.name || 'デッキ'}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--good, #48c98a)' }}>✔ 準備完了 — 相手を待っています…</div>
                </div>
              </div>
            ) : (
              // CPU対戦と同じリーダーグリッドで選ぶ（横4列・タップ＝選択）
              <div className="deckpick-embed">
                <DeckGrid
                  customList={decks.custom}
                  presetList={decks.presets}
                  selectedId={deckId}
                  onSelect={(d) => setDeckId(d.id)}
                />
              </div>
            )}
          </div>

          {!readySent ? <BanNotice deck={selected} /> : null}

          {/* 下部アクションバー（親指域・常に見える） */}
          <div className="or-actions">
            <button className="or-leave" onClick={doLeave}>退室</button>
            {!readySent ? (
              <button className="btn-primary or-ready" disabled={!selected} onClick={doReady}>準備完了</button>
            ) : (
              <button className="phasebtn or-ready" disabled>✔ 準備完了</button>
            )}
          </div>
        </div>
      )}

      {/* 対戦設定モーダル（ホスト） */}
      {showConfig ? (
        <div className="ds-confirm-back" onClick={() => setShowConfig(false)}>
          <div className="ds-confirm or-cfg-modal" onClick={(e) => e.stopPropagation()}>
            <h3>対戦設定</h3>
            <label className="or-cfg-row">
              <span>持ち時間</span>
              <select style={selStyle} value={config.clock.mode} disabled={readySent}
                onChange={(e) => updateConfig({ clock: { mode: e.target.value as any } })}>
                {Object.entries(CLOCK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {(config.clock.mode === 'per' || config.clock.mode === 'perTurn') ? (
              <label className="or-cfg-row">
                <span>各プレイヤー</span>
                <select style={selStyle} value={config.clock.perMin ?? 30} disabled={readySent}
                  onChange={(e) => updateConfig({ clock: { perMin: Number(e.target.value) } })}>
                  {[10, 15, 20, 25, 30, 40, 60].map((m) => <option key={m} value={m}>{m}分</option>)}
                </select>
              </label>
            ) : null}
            {config.clock.mode === 'perTurn' ? (
              <label className="or-cfg-row">
                <span>1手の制限</span>
                <select style={selStyle} value={config.clock.turnSec ?? 90} disabled={readySent}
                  onChange={(e) => updateConfig({ clock: { turnSec: Number(e.target.value) } })}>
                  {[30, 60, 90, 120, 180].map((s) => <option key={s} value={s}>{s}秒</option>)}
                </select>
              </label>
            ) : null}
            <label className="or-cfg-row">
              <span>先攻</span>
              <select style={selStyle} value={config.firstTurn} disabled={readySent}
                onChange={(e) => updateConfig({ firstTurn: e.target.value as any })}>
                {Object.entries(FIRST_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <button className="dsc-cancel" style={{ marginTop: 6 }} onClick={() => setShowConfig(false)}>閉じる</button>
          </div>
        </div>
      ) : null}

      {/* 戦績（リプレイ再生）— 入室前の入口画面のみ表示。部屋内(デッキ選択中)・観戦待機中は非表示にして
          セットアップをファーストビューで完結させる（戦績閲覧は対戦準備の導線ではないため） */}
      {!inLobby && !spectating ? (
      <div style={{ ...panel, gap: 6 }}>
        <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon.layers size={15} />オンライン戦績</b>
        {history === null ? (
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>読み込み中…</div>
        ) : history.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>まだ対戦記録がありません（対戦が終わるとここに記録されます）</div>
        ) : (
          history.map((m) => {
            const iAmHost = myUid != null && m.host_uid === myUid;
            const oppName = iAmHost ? m.guest_name : m.host_name;
            const myLeader = iAmHost ? m.host_leader : m.guest_leader;
            const oppLeader = iAmHost ? m.guest_leader : m.host_leader;
            const outcome = m.winner === 'draw' ? 'draw' : (m.winner === 'host') === iAmHost ? 'win' : 'lose';
            const badge = outcome === 'win' ? { t: '勝ち', c: 'var(--good,#48c98a)' } : outcome === 'lose' ? { t: '負け', c: 'var(--danger-glow,#ff6a4d)' } : { t: '引分', c: 'var(--muted)' };
            return (
              <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <span style={{ fontSize: 11.5, fontWeight: 800, color: badge.c, width: 30 }}>{badge.t}</span>
                <img src={IMG(myLeader)} referrerPolicy="no-referrer" alt="" style={{ width: 26, borderRadius: 3 }} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>vs</span>
                <img src={IMG(oppLeader)} referrerPolicy="no-referrer" alt="" style={{ width: 26, borderRadius: 3 }} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                <span style={{ flex: 1, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {oppName}<span style={{ color: 'var(--muted)', fontSize: 11 }}>（{m.turns ? `${m.turns}T` : ''}{m.reason ? '・' + m.reason : ''}）</span>
                </span>
                <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{(m.created_at || '').slice(5, 16).replace('T', ' ')}</span>
                <button className="phasebtn ghost" style={{ padding: '3px 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }} disabled={replayLoading === m.id}
                  onClick={() => { void playReplay(m); }}>
                  {replayLoading === m.id ? '…' : <><Icon.play size={11} />リプレイ</>}
                </button>
              </div>
            );
          })
        )}
      </div>
      ) : null}
    </div>
  );
}
