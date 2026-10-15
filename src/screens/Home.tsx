// ホーム（タイトル/ハブ画面）。ログイン後の玄関口として BATTLE / MY DECKS / BUILDER への導線を
// 「メニュー自体をカード（縦長パネル＋漢字ウォーターマーク＋ホロ光沢）」として並べる。
// 並び順: CPU対戦 → 1人回し → オンライン対戦 → マイデッキ → デッキ作成 → プロキシ印刷 → 戦績
// （デッキ系＝マイデッキとデッキ作成を隣接させ、参照系の戦績を最後に置く）。
// タイトルは公式「ONE PIECE CARD GAME」ロゴ（白）＋背後にリーダーカード実物が浮遊する演出。
// 視覚言語は battle.css の "ABYSS NEON"（deep ocean × gold）に従い、CSS は styles.css の .home-* が所有。
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../state/auth';
import { useEngineStore } from '../state/engineStore';
import { Icon } from '../components/ui/Icon';
import { IMG, LOGO_WHITE } from '../engine/img';

export default function Home() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const engine = useEngineStore((s) => s.engine);
  useEngineStore((s) => s.version); // inGame / customDecks の購読
  const G = engine?.G;
  const inGame = !!G?.inGame;
  const myDecks = (G?.customDecks || []).length;
  const presets = (engine?.DECKS || []).length;

  const openBuilder = () => {
    useEngineStore.getState().setBuilderOpen(true); // 新規作成（編集元なし）
    navigate('/builder');
  };

  return (
    <div className="home-wrap">
      {/* 進行中の対戦があれば最優先の導線を出す */}
      {inGame ? (
        <button className="home-resume" onClick={() => navigate('/battle/play')}>
          <Icon.swords size={15} />
          対戦が進行中です — <b>タップで盤面に戻る</b>
        </button>
      ) : null}

      <div className="home-hero">
        {/* 背後に浮遊するリーダーカード（実カードアート＝カードゲーム感の演出） */}
        <div className="home-floats" aria-hidden="true">
          {((engine?.DECKS || []) as any[]).slice(0, 5).map((d, i) => (
            <img
              key={d.id || i}
              className={'hfc hfc' + i}
              src={IMG(d.leader)}
              referrerPolicy="no-referrer"
              decoding="async"
              alt=""
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
            />
          ))}
        </div>
        <img className="home-logo" src={LOGO_WHITE} referrerPolicy="no-referrer" alt="ONE PIECE CARD GAME" />
        <div className="home-tagline">GRAND LINE SIMULATOR</div>
      </div>

      <nav className="home-menu" aria-label="メインメニュー">
        <button className="home-card hc-battle" onClick={() => navigate(inGame ? '/battle/play' : '/battle')}>
          <img className="hc-chara" aria-hidden="true" src={IMG('ST01-001')} referrerPolicy="no-referrer" decoding="async" alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="hc-icon"><Icon.swords size={28} /></span>
          <span className="hc-en">{inGame ? '対戦に戻る' : 'CPU対戦'}</span>
          <span className="hc-desc">デッキを選んで出航。先読みで手を選ぶCPUと対戦。</span>
          <span className="hc-go"><Icon.chevronRight size={16} /></span>
        </button>

        {/* 1人回し: 相手のターンも自分で操作する（CPU は動かない）。デッキ選択・盤面は CPU 対戦と同じ */}
        <button className="home-card hc-solo" onClick={() => navigate('/battle?solo=1')}>
          <img className="hc-chara" aria-hidden="true" src={IMG('OP01-016')} referrerPolicy="no-referrer" decoding="async" alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="hc-icon"><Icon.repeat size={28} /></span>
          <span className="hc-en">1人回し</span>
          <span className="hc-desc">両方のデッキを自分で操作して回す。手札の確認・練習用。</span>
          <span className="hc-go"><Icon.chevronRight size={16} /></span>
        </button>

        <button className="home-card hc-online" onClick={() => navigate('/online')}>
          <img className="hc-chara" aria-hidden="true" src={IMG('OP01-002')} referrerPolicy="no-referrer" decoding="async" alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="hc-icon"><Icon.globe size={28} /></span>
          <span className="hc-en">オンライン対戦</span>
          <span className="hc-desc">部屋コードを共有してフレンドと対戦（ベータ）。</span>
          <span className="hc-go"><Icon.chevronRight size={16} /></span>
        </button>

        <button className="home-card hc-decks" onClick={() => navigate('/decks')}>
          <img className="hc-chara" aria-hidden="true" src={IMG('OP01-025')} referrerPolicy="no-referrer" decoding="async" alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="hc-icon"><Icon.layers size={28} /></span>
          <span className="hc-en">マイデッキ</span>
          <span className="hc-desc">保存済みデッキの閲覧・編集・削除、JSONのインポート。</span>
          <span className="hc-go"><Icon.chevronRight size={16} /></span>
        </button>

        <button className="home-card hc-builder" onClick={openBuilder}>
          <img className="hc-chara" aria-hidden="true" src={IMG('OP01-013')} referrerPolicy="no-referrer" decoding="async" alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="hc-icon"><Icon.tool size={28} /></span>
          <span className="hc-en">デッキ作成</span>
          <span className="hc-desc">全カードプールから50枚を構築してクラウドに保存。</span>
          <span className="hc-go"><Icon.chevronRight size={16} /></span>
        </button>

        <button className="home-card hc-proxy" onClick={() => navigate('/proxy')}>
          <img className="hc-chara" aria-hidden="true" src={IMG('OP01-120')} referrerPolicy="no-referrer" decoding="async" alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="hc-icon"><Icon.printer size={28} /></span>
          <span className="hc-en">プロキシ印刷</span>
          <span className="hc-desc">デッキや検索したカードを等倍PDFにしてコンビニ印刷。</span>
          <span className="hc-go"><Icon.chevronRight size={16} /></span>
        </button>

        <button className="home-card hc-stats" onClick={() => navigate('/stats')}>
          <img className="hc-chara" aria-hidden="true" src={IMG('OP02-001')} referrerPolicy="no-referrer" decoding="async" alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="hc-icon"><Icon.award size={28} /></span>
          <span className="hc-en">戦績</span>
          <span className="hc-desc">グループ内のリーダーTier表・相性表・リプレイ再生。</span>
          <span className="hc-go"><Icon.chevronRight size={16} /></span>
        </button>
      </nav>

      <div className="home-foot">
        <span className="hf-chip"><Icon.disc size={12} />{user?.username ?? ''}</span>
        <span className="hf-chip"><Icon.layers size={12} />マイデッキ {myDecks}</span>
        <span className="hf-chip"><Icon.shield size={12} />プリセット {presets}</span>
      </div>
    </div>
  );
}
