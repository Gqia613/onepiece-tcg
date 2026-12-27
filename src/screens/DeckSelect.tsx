// 対戦セットアップ画面（/battle）— v4「固定1画面 + デッキグリッド」。
// - 画面自体はスクロールしない（グリッドが残り高さにフィットし、その枠の中だけ縦スクロール）
// - デッキ一覧は横4列のグリッド。タップしたデッキ＝現在ステップ（①あなた/②CPU）の選択（ライブ反映・決定ボタン廃止）
// - マイデッキと共有デッキはタブで切替（プリセットは出さない）
// - 下部アクションバー: おまかせ即対戦 + 対戦開始（常時同じ位置＝親指域）
// 選択状態は従来どおり engine.G.sel に持つ（start() のロジックは不変）。
// ?solo=1 で「1人回し」モード（相手ターンも自分で操作）。画面構成は同じで、ラベルと
// startGame のオプション（cpuHuman）だけが変わる。
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useEngineStore } from '../state/engineStore';
import { unlockAudio } from '../audio';
import type { Deck } from '../engine/types';
import { IMG } from '../engine/img';
import { DeckListModal } from '../components/deck/DeckListModal';
import { ArtPicker, artOptions } from '../components/deck/ArtPicker';
import { BanBadge } from '../components/deck/BanNotice';
import { Icon } from '../components/ui/Icon';
import { deleteCloudDeck, sharedToDeck, saveBuilderDeck } from '../state/decks';
import { api } from '../api/client';
import { beginCpuRecording } from '../net/cpuRecorder';
import { clearUndo } from '../net/undo';
import { useAuth } from '../state/auth';
import { useNetStore } from '../state/netStore';

type DeckCat = 'custom' | 'shared';
const CAT_LABEL: Record<DeckCat, string> = { custom: 'マイデッキ', shared: '共有デッキ' };

// オーラ（発光）用の実色。CSS変数だと box-shadow の色混合が効かない環境があるため直値。
const AURA_HEX: Record<string, string> = {
  赤: '#d2473f', 緑: '#2f9e63', 青: '#3a7fc9', 紫: '#9a57d4', 黒: '#7a8496', 黄: '#c9b03a',
};

function deckColors(d: Deck): string[] { return (d.colors || d.color || []) as string[]; }
function auraOf(d: Deck): string { return AURA_HEX[deckColors(d)[0]] || '#3ec9ff'; }

// VS ステージの片側スロット。デッキ未選択はプレースホルダ、選択済みはリーダー画像がスラムイン。
function VsSlot({ side, deck, active, oppLabel, onClick }: {
  side: 'me' | 'cpu';
  deck: Deck | undefined;
  active: boolean; // 現在このスロットのデッキを選んでいるステップか
  oppLabel: string; // 相手側スロットの呼び名（CPU対戦='CPU' / 1人回し='相手'）
  onClick: () => void;
}) {
  const label = side === 'me' ? 'あなた' : oppLabel;
  return (
    <button className={'vs-slot' + (active ? ' focus' : '')} onClick={onClick} title={label + 'のデッキを選ぶ'}>
      <div className="vs-card" style={deck ? ({ ['--aura' as any]: auraOf(deck) }) : undefined}>
        <AnimatePresence mode="popLayout">
          {deck ? (
            <motion.div
              key={deck.id}
              className="vs-art"
              style={{ backgroundImage: `url('${IMG(deck.leader)}')` }}
              initial={{ scale: 1.55, opacity: 0, rotate: side === 'me' ? -8 : 8 }}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              exit={{ scale: 0.7, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 17 }}
            />
          ) : (
            <motion.div key="empty" className="vs-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              ?
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="vs-slot-lb">
        <b>{label}</b>
        <span>{deck ? deck.name : '未選択'}</span>
      </div>
    </button>
  );
}

export default function DeckSelect() {
  const navigate = useNavigate();
  const solo = new URLSearchParams(useLocation().search).get('solo') === '1'; // 1人回し
  const oppLabel = solo ? '相手' : 'CPU';
  const engine = useEngineStore((s) => s.engine);
  useEngineStore((s) => s.version); // 再描画トリガ（値は使わないが購読）
  const [listDeck, setListDeck] = useState<Deck | null>(null); // カードリスト表示中のデッキ
  const [delDeck, setDelDeck] = useState<Deck | null>(null);   // 削除確認モーダル
  const [artDeck, setArtDeck] = useState<Deck | null>(null);   // リーダー絵柄（パラレル等）の選択モーダル
  const [step, setStep] = useState<'me' | 'cpu'>('me');        // ①あなた → ②CPU
  const [cat, setCat] = useState<DeckCat>('custom');           // グリッドの表示カテゴリ
  const [sharedList, setSharedList] = useState<Deck[]>([]);    // 友達の共有デッキ（CPUに持たせて練習できる）
  const catTouched = useRef(false);                            // ユーザーが手で切り替えたか
  const gridRef = useRef<HTMLDivElement | null>(null);         // デッキグリッド（選択中デッキを見える位置へ寄せる）

  const G = engine?.G;

  const customList: Deck[] = ((G?.customDecks || []) as Deck[]);
  const hasCustom = customList.length > 0;
  const allDecks: Deck[] = customList.concat(sharedList); // プリセット（engine.DECKS）は選択肢に出さない
  // マイデッキを先に: マイデッキが無く共有デッキだけあるなら shared タブへ（クラウド読込は非同期のため effect で追随）
  useEffect(() => {
    if (hasCustom && !catTouched.current && cat !== 'custom') setCat('custom');
    if (!hasCustom && sharedList.length && cat === 'custom') setCat('shared');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasCustom, sharedList.length]);

  // 友達の共有デッキを取得（CPUに持たせる/自分で使う練習用）
  useEffect(() => {
    let alive = true;
    const eng = useEngineStore.getState().engine;
    if (!eng) return;
    api.listSharedDecks()
      .then(({ decks }) => { if (alive) setSharedList(decks.map((d) => sharedToDeck(eng, d))); })
      .catch(() => { /* オフライン等は空のまま */ });
    return () => { alive = false; };
  }, [engine]);

  const ordered: Deck[] = cat === 'custom' ? customList : sharedList;
  // 表示カテゴリの巡回順（存在するものだけ）。トグルは次のカテゴリへ回す
  const cats: DeckCat[] = ([] as DeckCat[]).concat(hasCustom || !sharedList.length ? ['custom'] : [], sharedList.length ? ['shared'] : []);
  const catOf = (id: string): DeckCat | null =>
    customList.some((d) => d.id === id) ? 'custom'
    : sharedList.some((d) => d.id === id) ? 'shared' : null;

  const bump = () => useEngineStore.getState().bump();

  // タップしたデッキ＝現在ステップ（①あなた/②CPU）の選択（ライブ反映）
  const pickDeck = (d: Deck) => {
    if (!G || !d) return;
    if (!G.sel) G.sel = {};
    if (G.sel[step] !== d.id) { G.sel[step] = d.id; bump(); }
  };

  // 選択中のデッキがグリッドの見える位置に来るように寄せる（ステップ/カテゴリ切替時）
  const scrollSelIntoView = () => {
    const el = gridRef.current?.querySelector('.dsg-item.on') as HTMLElement | null;
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  };

  // 初期化: あなた=リストの先頭 / CPU=ランダム（両方埋めて即対戦できる状態から始める）。
  // 一覧に無いデッキ（旧プリセット・削除済み）を指す選択は外す。共有デッキは非同期で届くので件数で再評価。
  useEffect(() => {
    if (!G) return;
    if (!G.sel) G.sel = {};
    let changed = false;
    const has = (id: unknown) => allDecks.some((d) => d.id === id);
    if (G.sel.me && !has(G.sel.me)) { G.sel.me = undefined; changed = true; }
    if (G.sel.cpu && !has(G.sel.cpu)) { G.sel.cpu = undefined; changed = true; }
    const first = allDecks[0];
    if (!G.sel.me && first) { G.sel.me = first.id; changed = true; }
    if (!G.sel.cpu && allDecks.length) { G.sel.cpu = allDecks[Math.floor(Math.random() * allDecks.length)].id; changed = true; }
    if (changed) bump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, allDecks.length]);

  // ステップ切替時: そのステップで選択済みのデッキが見える位置へ寄せる。
  // 別カテゴリのデッキならタブも追随（★catの変更では発火しない＝手動のタブ切替を打ち消さない）
  useEffect(() => {
    const selId = G?.sel?.[step];
    if (!selId) return;
    if (ordered.some((d) => d.id === selId)) { scrollSelIntoView(); return; }
    const other = catOf(selId as string);
    if (other && other !== cat) setCat(other); // ↓のcat effectが位置合わせする
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // カテゴリ切替: 一覧を見て回るだけなので選択は変えない（タップで初めて選択が動く）。
  // 選択中デッキがこのカテゴリにあれば見える位置へ寄せるだけ。
  useEffect(() => {
    if (!ordered.length) return;
    scrollSelIntoView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cat, ordered.length]);

  if (!engine || !G) return null;

  if (!G.sel) G.sel = { me: undefined, cpu: undefined };
  if (!G.firstPref) G.firstPref = 'random';

  const setFirstPref = (v: 'random' | 'me' | 'cpu') => { G.firstPref = v; bump(); };

  const meDeck = allDecks.find((d) => d.id === G.sel!.me);
  const cpuDeck = allDecks.find((d) => d.id === G.sel!.cpu);
  const ready = !!(meDeck && cpuDeck);
  const active: Deck | undefined = step === 'me' ? meDeck : cpuDeck; // 下部の操作ピルは現在ステップの選択デッキに効く

  async function start() {
    if (!G!.sel!.me || !G!.sel!.cpu) return;
    unlockAudio();
    const e = engine!;
    // 進行中の対戦が残っていたら破棄してから開始（/battle へ直接来た場合の保険）
    if (e.G.inGame) { try { e.backToSelect?.(); } catch { /* ignore */ } }
    clearUndo(); // 前の対戦へは戻さない
    useEngineStore.setState({ logs: [] }); // 前の対戦のログを残さない
    // モード確定: 1人回しは両席とも人間（CPU AI を一切走らせない）＝盤面の席は手番側へ追従する。
    const net = useNetStore.getState();
    net.setSolo(solo);
    net.setMySeat('me'); // 開始時は必ず me 席から（以降 SoloSeat が手番に合わせて反転）
    // ログの席名（エンジンの sideName）。オンライン対戦の残留名を必ず上書きする。
    e.G.names = solo ? { me: 'あなた', cpu: '相手' } : null;
    // CPUの強さ段階は撤去済み＝常に「強い」(ローカル探索puct)。
    e.G.cpuMode = 'strong';
    e.G.aiOn = false;
    e.G.cpuStrength = 'strong'; // 互換
    // モバイル発熱対策: タッチ端末では puct 探索量に上限（deep 9/2/8 → 6/2/6 相当）。
    // min 適用なので既定が浅いリーダー(det3)と enel(mcts) は不変（engine/src/70-ai.js の G._puctCap）。
    e.G._puctCap = window.matchMedia('(pointer: coarse)').matches ? { det: 6, width: 6 } : null;
    // CPU戦リプレイ内部収集: シードを明示してからシャッフル（startGame）＝同コミットで再現可能にする
    const seedArr = new Uint32Array(1);
    crypto.getRandomValues(seedArr);
    const seed = (seedArr[0] >>> 0) || 1;
    e.seedRng(seed);
    const firstPref = (e.G.firstPref || 'random') as 'random' | 'me' | 'cpu';
    // 共有デッキ（友達のデッキ）が選ばれていたら、開始の瞬間だけ customDecks に登録して
    // エンジンの findDeck に解決させ、同期部（buildPlayer）が終わったら外す＝マイデッキ一覧を汚さない。
    // buildPlayer は deck オブジェクトへの参照（P.meta）を保持するため、外しても対戦中は有効。
    const temp: string[] = [];
    for (const side of ['me', 'cpu'] as const) {
      const id = e.G.sel![side] as string;
      const sd = sharedList.find((d) => d.id === id);
      if (sd && !(e.G.customDecks || []).some((x: any) => x.id === id)) {
        e.G.customDecks = e.G.customDecks || [];
        e.G.customDecks.push(sd);
        temp.push(id);
      }
    }
    // startGame は同期部で盤面を立ち上げ(inGame=true)→そのままマリガンのモーダルを出して待機する。
    // 先に /battle/play へ遷移して盤面を表示してから解決を待つ（マリガンは盤面の上に出る）。
    // ★1人回し: cpuHuman=true で cpu 席も人間として構築（CPU AI・自動マリガンが走らない）。
    //   オンライン対戦と同じ構成なので、あとは席（mySeat）を手番へ追従させるだけで両席を操作できる。
    const started = solo
      ? e.startGame(e.G.sel!.me as string, e.G.sel!.cpu as string, { cpuHuman: true })
      : e.startGame(e.G.sel!.me as string, e.G.sel!.cpu as string);
    if (temp.length) e.G.customDecks = (e.G.customDecks || []).filter((x: any) => !temp.includes(x.id));
    // デッキ名は id から引き直す（randomStart は G.sel を書き換えた直後に呼ぶ＝render時の meDeck/cpuDeck が古い）
    const nameOf = (id: unknown) => allDecks.find((d) => d.id === id)?.name || String(id);
    // リプレイ内部収集は「人間 vs CPU」の解析用。1人回しは相手もこちらの操作なので記録しない。
    if (!solo) {
      beginCpuRecording(e, {
        seed,
        firstPref,
        deckIds: { me: String(e.G.sel!.me), cpu: String(e.G.sel!.cpu) },
        deckNames: { me: nameOf(e.G.sel!.me), cpu: nameOf(e.G.sel!.cpu) },
        playerName: useAuth.getState().user?.username || '',
      });
    }
    useEngineStore.getState().bump();
    navigate('/battle/play');
    await started;
    // 常に「強い」= ローカル探索(puct)。players は startGame で生成済み（1人回しは CPU を動かさない）。
    if (!solo && e.G.players && e.G.players.cpu) e.G.players.cpu.agent = 'puct';
    useEngineStore.getState().bump();
  }

  // おまかせ: 両デッキを抽選して即対戦
  const randomStart = () => {
    if (!allDecks.length) return;
    const pick = () => allDecks[Math.floor(Math.random() * allDecks.length)].id;
    G.sel!.me = pick();
    G.sel!.cpu = pick();
    bump();
    void start();
  };

  const switchCat = (c: DeckCat) => {
    catTouched.current = true;
    if (c !== cat) setCat(c); // 位置合わせと選択の付け替えは cat effect が行う
  };
  // トグル: 存在するカテゴリを巡回（custom ⇄ shared）
  const nextCat = (): DeckCat => cats[(Math.max(0, cats.indexOf(cat)) + 1) % cats.length];

  const seg = <V extends string>(
    label: string,
    opts: Array<[V, string]>,
    cur: V,
    onPick: (v: V) => void
  ) => (
    <div className="first-pick">
      <span className="fp-label">{label}</span>
      <div className="seg">
        {opts.map(([v, t]) => (
          <button key={v} className={'seg-btn' + (cur === v ? ' on' : '')} onClick={() => onPick(v)}>
            {t}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="select-wrap ds2">
      <div className="bd-head ds2-head">
        <button className="bd-back" onClick={() => navigate('/')} aria-label="戻る" title="戻る">
          <Icon.arrowLeft size={22} />
        </button>
        <span className="bd-title">{solo ? '1人回し' : '対戦'}</span>
        <span className="bd-note">{solo ? '両方のデッキを自分で操作' : 'デッキをタップで選択'}</span>
      </div>

      {/* ===== VS ステージ: 選んだリーダー同士が向き合う ===== */}
      <div className={'vs-stage' + (ready ? ' ready' : '')}>
        <VsSlot side="me" deck={meDeck} active={step === 'me'} oppLabel={oppLabel} onClick={() => setStep('me')} />
        <div className="vs-mid">
          <div className="vs-emblem">VS</div>
          {ready ? <Icon.zap size={14} /> : null}
        </div>
        <VsSlot side="cpu" deck={cpuDeck} active={step === 'cpu'} oppLabel={oppLabel} onClick={() => setStep('cpu')} />
      </div>

      {/* 設定（先攻）— 整列グリッド */}
      <div className="ds-controls">
        {seg('先攻', [['random', 'ランダム'], ['me', 'あなた'], ['cpu', oppLabel]] as Array<['random' | 'me' | 'cpu', string]>, (G.firstPref || 'random') as 'random' | 'me' | 'cpu', setFirstPref)}
      </div>

      {/* ===== ステップタブ（アンダーライン・金＝VSステージの選択中スロットと対応） + カテゴリ切替 ===== */}
      <div className="ds-tabsrow">
        <div className="ds-step">
          <button className={'ds-step-tab' + (step === 'me' ? ' on' : '')} onClick={() => setStep('me')}>
            ① あなたのデッキ{meDeck ? <Icon.check size={13} /> : null}
          </button>
          <button className={'ds-step-tab' + (step === 'cpu' ? ' on' : '')} onClick={() => setStep('cpu')}>
            ② {oppLabel} のデッキ{cpuDeck ? <Icon.check size={13} /> : null}
          </button>
        </div>
        {cats.length > 1 ? (
          <button
            className="ds-cat-toggle"
            onClick={() => switchCat(nextCat())}
            title={`${CAT_LABEL[nextCat()]}に切り替え`}
          >
            <Icon.repeat size={13} />
            {`${CAT_LABEL[cat]} (${ordered.length})`}
          </button>
        ) : null}
      </div>

      {/* ===== リーダーグリッド（横4列・残り高さにフィットしてこの枠だけ縦スクロール・タップ=選択） ===== */}
      <div className="ds-grid" ref={gridRef}>
        {ordered.map((d) => {
          const mine = G.sel!.me === d.id;
          const foes = G.sel!.cpu === d.id;
          const on = step === 'me' ? mine : foes;
          return (
            <div
              key={d.id}
              className={'dsg-item' + (on ? ' on' : '')}
              style={{ ['--aura' as any]: auraOf(d) }}
              onClick={() => pickDeck(d)}
            >
              {d.tier ? <div className="dsc-tier">{d.tier}</div> : null}
              {mine || foes ? (
                <div className="dsg-picks">
                  {mine ? <span className="dsg-pick me">あなた</span> : null}
                  {foes ? <span className="dsg-pick cpu">{oppLabel}</span> : null}
                </div>
              ) : null}
              <div className="art" style={{ backgroundImage: `url('${IMG(d.leader)}')` }}>
                <div className="scrim" />
                <BanBadge deck={d} />
                <div className="art-nm">{d.name}</div>
              </div>
            </div>
          );
        })}
        {!ordered.length ? <div className="ds-grid-empty">{cat === 'custom' ? 'マイデッキがありません。デッキ作成から作ってください' : 'このカテゴリにデッキがありません'}</div> : null}
      </div>

      {/* 選択中デッキ（現在ステップ）の操作（説明は出さない） */}
      <div className="dsm-actions">
        {active ? <button className="dsm-pill" onClick={() => setListDeck(active)}>カードリスト</button> : null}
        {active?.list ? (
          <button
            className="dsm-pill gold"
            onClick={() => { useEngineStore.getState().setBuilderOpen(true, active); navigate('/builder'); }}
          >
            {(active as any).cloud ? '編集' : 'コピーして編集'}
          </button>
        ) : null}
        {/* マイデッキ（クラウド保存）も複製して編集できる。cloud/id を落として渡す＝ビルダーは
            上書きではなく「◯◯（コピー）」の新規保存になる。 */}
        {active?.list && (active as any).cloud ? (
          <button
            className="dsm-pill gold"
            title="このデッキを複製して編集（元のデッキは残ります）"
            onClick={() => {
              const { cloud, id, shared, ...rest } = active as any;
              useEngineStore.getState().setBuilderOpen(true, rest);
              navigate('/builder');
            }}
          >コピーして編集</button>
        ) : null}
        {active && engine.artsOf && engine.artsOf(active.leader).length ? (
          <button className="dsm-pill" title="リーダーの絵柄（パラレル等）を変える" onClick={() => setArtDeck(active)}>リーダー絵柄</button>
        ) : null}
        {active && (active as any).cloud ? (
          <button className="dsm-pill danger" onClick={() => setDelDeck(active)}>削除</button>
        ) : null}
      </div>

      {/* ===== 下部アクションバー（常に同じ位置＝親指域） ===== */}
      <div className="ds-actionbar">
        <button className="ds-random" onClick={randomStart} title="デッキを2つ抽選して即対戦">
          <Icon.zap size={15} />おまかせ
        </button>
        <button className="btn-primary ds-start" disabled={!ready} onClick={() => void start()}>
          <Icon.swords size={22} />{solo ? '1人回し開始' : '対戦開始'}
        </button>
      </div>

      {/* 削除確認（window.confirm の置き換え・他モーダルとデザイン統一） */}
      {delDeck ? (
        <div className="ds-confirm-back" onClick={() => setDelDeck(null)}>
          <div className="ds-confirm" onClick={(e) => e.stopPropagation()}>
            <h3>デッキを削除</h3>
            <p>「{delDeck.name}」を削除しますか？<br />この操作は取り消せません。</p>
            <div className="ds-confirm-btns">
              <button
                className="dsc-del"
                onClick={async () => {
                  const d = delDeck; setDelDeck(null);
                  await deleteCloudDeck(engine, d.id);
                  if (G.sel!.me === d.id) G.sel!.me = undefined;
                  if (G.sel!.cpu === d.id) G.sel!.cpu = undefined;
                  useEngineStore.getState().bump();
                }}
              >削除する</button>
              <button className="dsc-cancel" onClick={() => setDelDeck(null)}>やめる</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* リーダー絵柄の変更: マイデッキはクラウドへ上書き保存／共有デッキは今回の起動中のみ */}
      <AnimatePresence>
        {artDeck ? (
          <ArtPicker key="ds-artpick" mode="leader"
            name={(engine.C[artDeck.leader] && engine.C[artDeck.leader].name) || artDeck.leader}
            options={artOptions(engine.artBaseNo(artDeck.leader), engine.artsOf(artDeck.leader))}
            selected={artDeck.leader}
            onPick={async (no) => {
              const d = artDeck as any; setArtDeck(null);
              if (no === d.leader) return;
              if (d.cloud) {
                const r = await saveBuilderDeck(engine, { leaderNo: no, list: d.list, name: d.name }, d.id);
                if (!r.ok) { window.alert(r.error || '保存に失敗しました'); return; }
                if (r.deck) { r.deck.shared = d.shared; }
              } else {
                d.leader = no;
              }
              useEngineStore.getState().bump();
            }}
            onClose={() => setArtDeck(null)} />
        ) : null}
      </AnimatePresence>

      <DeckListModal deck={listDeck} C={engine.C || {}} onClose={() => setListDeck(null)} />
    </div>
  );
}
