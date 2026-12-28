# CLAUDE.md

このリポジトリで Claude Code が作業するための指示書（プロジェクトメモリ）。応答は日本語・簡潔に。

---

## 0. 構成（2026-07 web/ 単一化）

ワンピースカードゲーム（OPCG）**対戦シミュレーター**。**リポジトリのルート＝web アプリ**（React 18 + Vite + Cloudflare Pages/Functions + D1）。
バニラのエンジン一式は **`engine/` サブフォルダ**に集約（旧バニラ静的画面 `index.html`+`css/` は削除済み）。

```
/ (ルート = web アプリ)
  index.html            # web エントリ（Vite）
  src/                  # ★React アプリ
    screens/            # Home / Login / DeckSelect / Decks(マイデッキ) / DeckBuilder / Battle
    components/         # battle/*・fx/*・deck/*
    engine/             # エンジンの React 連携（bootstrap / reactAdapter / ui-adapter / types / img / interaction / rarity）
      raw/              # ★engine/ からの同梱コピー（scripts/sync-engine.mjs が生成・手編集しない）
    state/ api/ audio.ts styles.css battle.css
  functions/api/        # Cloudflare Pages Functions: auth・me・logout・decks・ai（Claude プロキシ）・match/token（オンライン対戦）・_middleware
  realtime/             # ★オンライン対戦の独立Worker（MatchRoom Durable Object＝入力のseq採番・中継・記録のみ。別デプロイ単位: cd realtime && npx wrangler deploy）
  src/net/              # オンライン対戦のクライアント側（protocol / dispatch=ロックステップ / matchClient=WS / onlineGame=進行制御）
  public/bgm/           # BGM mp3（battle/casual/adventure/wafu。src/audio.ts と対・ビルドで dist/bgm/ へ）
  scripts/              # sync-engine.mjs（engine/ 原本 → src/engine/raw/ へ verbatim 同期）・gen-rarity.mjs
  tests/                # web(vitest) テスト
  package.json vite.config.ts tsconfig.json wrangler.toml schema.sql DEPLOY.md

  engine/               # ★バニラ OPCG エンジン + AI 学習（CommonJS・Node のみ・ビルド不要・UI なし）
    CLAUDE.md           # ★エンジン/AI/カード効果の詳細ルール（エンジンを触る前に必ず読む）
```

**要点**: web アプリは `engine/` のエンジンを `scripts/sync-engine.mjs` で `src/engine/raw/` へ同梱コピーして動く（web は自己完結・ビルド/起動にルートの `engine/` は不要）。

---

## 1. よく使うコマンド

```bash
# ── web アプリ（ルートで実行）──
npm run dev        # Vite 開発サーバ
npm run build      # tsc -b && vite build
npm test           # vitest（全テスト）
npm run pages:dev  # Cloudflare Pages Functions 込みで起動（/api を使う場合）

# ── エンジン改修を web に反映 ──
node scripts/sync-engine.mjs   # engine/ 原本 → src/engine/raw/

# ── バニラエンジン + AI（engine/ で実行）──
cd engine && node tests/test.js              # 全自動検証（10ステップ）
cd engine && node tools/measure-matchup.js   # AI マッチアップ測定

# ── D1（マイグレーションfile方式ではなく、冪等な schema.sql を再適用する方式）──
npm run d1:local   # ローカル D1 へ schema.sql 適用
npm run d1:remote  # 本番 D1 へ schema.sql 適用
```

---

## 2. デプロイ・本番環境（詳細は DEPLOY.md）

- 本番: **https://opcg-sim.pages.dev**（Cloudflare Pages・プロジェクト名 `opcg-sim`）
- **main へ push しても本番には反映されない**（2026-12-27 に確認。GitHub 側で動くのは GitHub Pages だけ）。本番への反映は手動で `npm run build && npx wrangler pages deploy dist --project-name opcg-sim`（ログイン切れなら本人が `npx wrangler login`）。反映後は本番の `assets/index-*.js` が `dist/index.html` と同じか確かめる
- D1 テーブル: users / decks / ai_usage / login_attempts（`schema.sql`。database_id は `wrangler.toml`）
- シークレット/バインディング: `DB`(D1)・`JWT_SECRET`・`INVITE_CODE`（招待コード登録ゲート。**未設定だと新規登録が閉じる**）・`ANTHROPIC_API_KEY`/`ANTHROPIC_VERSION`・`AICACHE`(KV)。ローカルは `.dev.vars`
- AI プロキシ（functions/api/ai.js）には日次上限 `DAILY_LIMIT=1000` がある

---

## 3. 作業のルール

- **カード効果・エンジン・AI を触るときは必ず `engine/CLAUDE.md` を読む**（公式カードリストでの効果照合、ドン状態モデル、fx スキーマ、AI の現在地と測定の掟、系統バグの型が全てそこにある）。
- **エンジン（`engine/src` 等）を変更したら**: ① `cd engine && node tests/test.js` を緑にする ② `node scripts/sync-engine.mjs` で web へ同梱コピーを更新 ③ web の `npm test` / `npm run build` を通す。
- **web を変更したら**: `npm run build` と `npm test` を通す。React コンポーネント（screens/components）と CSS（`src/styles.css`＝静的シェル / `src/battle.css`＝盤面・デッキ選択・演出）を編集。
- `src/engine/raw/` は手編集せず sync で更新する。
- **localStorage/sessionStorage を使わない**。状態は engine の `G` / web の zustand ストアに持つ。
- **1人回し（`/battle?solo=1`）**: CPU戦と同じ画面のまま、相手ターンも自分で操作するモード。実体は `startGame({cpuHuman:true})`（両席とも人間）＋ `netStore.solo` で **mySeat を手番側の席へ自動追従**（`components/battle/SoloSeat.tsx`）。**mySeat がオフラインでも動く**ので、席を跨ぐ表示（ラベル/勝敗）は `solo ? 'me' : mySeat` の固定席で出す。
- **一手戻す**（CPU戦・1人回しだけ）: 人間の入力の直前に `markUndoPoint(engine)`（`src/net/undo.ts`）で盤面と乱数を控える。人間の入力を増やしたら、`recordCpuInput` の直前に同じ呼び出しを足す。
- **CPU戦のリプレイ**: `src/engine/frames.ts` が、ログが1つ出るごとに盤面の差分を記録する（エンジンが「盤面を変える → ログを出す」の順で動く前提。新しい効果もこの順で書く）。再生は記録を並べるだけで、エンジンは動かさない（`src/net/frameReplay.ts`）。G に画面と関係ない値を足したら `SKIP_G` に入れる。
- **盤面の3D表示**（メニューの「盤面: 2D／3D」・アカウントに保存）: 見た目だけで、CSS は `src/extras.css` の「3D 表示」。傾けるのは `.tabletop` だけ。`.felt` を傾けると、`.felt` 基準で座標を出している演出（攻撃線・ドロー等）がずれる。盤面のカードに影を足すときは `box-shadow` を直接上書きせず `--elev-1` を変える（選択や攻撃の光が消えるため）。縦長で高さ480px未満の画面だけは2Dで出す。
- **スマホ横向きの対戦画面**（横長で高さ480px未満）: `src/landscape.css` にまとめてある（全体が1つのメディアクエリの中・読み込みは最後）。左の帯＝ターン表示と時計／中央＝盤と手札／右の帯＝メニューと操作ボタン。盤は1人2段で、`.side` の `grid-template-areas` を差し替えているだけなので、盤に置く部品を増やしたらこちらの並びにも足す。選択画面は右寄せの板。上のバーは `display: contents` で消しているので、バーに物を足すと横向きでは流れの中に出てしまう点に注意。
- **カード演出**（登場の着地・アタックの激突・KOの両断。メニューの「カード演出 ON／OFF」・アカウントに保存）: `src/components/fx/boardFx.ts`。盤と同じ傾きの透明な層 `.fxstage` でカードの写しを動かし、実物は `data-fxhide` で隠すだけ（必ず時間で戻す）。呼ぶのは `reactAdapter.ts` だけで、**エンジンの待ち時間は変えない**。突進は「パワー X vs Y」のログを合図に、次に来る結果のフック（dmg／shake／GUARD）で出し分けるので、そのログの形を変えるときは `flog` の正規表現も直す（`tests/board-fx.test.tsx` が気づく）。`.tabletop` の大きさや傾きを変えるときは `.fxstage` も同じ規則に入れておく。
- **操作音**: `public/sfx/<名前>.m4a`（計算で作った音に CC0 の録音を重ねたもの。出どころは同じ場所の README、作り方は `scripts/sfx/`）。読み込みと再生は `src/sfx.ts`、鳴らす・止めるの判断と、重い一撃の間だけBGMを下げる処理は `src/audio.ts` の `playSfx`。音を足すときは `SOUNDS` とファイルの両方に入れ、差し替えたら `VERSION` を上げる（`tests/audio-mute.test.ts` が突き合わせる）。利用条件のわからない音は入れない。
- **対戦ログ**（盤面の右・横幅1000px以下では出さない）: `src/components/battle/LogPanel.tsx`。見せ方は `src/engine/logView.ts` で決め、相手だけが知っているカード名（デッキの上を見た・裏向きでライフに置いた など）は `PRIVATE` で伏せる。エンジンに「見るだけ」「裏向き」のログを足したら `PRIVATE` にも足す。ログは名前が混ざるので HTML として描画しない（`dangerouslySetInnerHTML` 禁止）。
- **禁止・制限カード**: `src/engine/banlist.ts` に手で写している。公式の改定のたびに更新する（警告だけで、保存や対戦は止めない）。
- **オンライン対戦（ロックステップ）を壊さないための不変条件**: ①ゲーム結果に効く乱数は必ず `rng()`（Math.random は演出専用） ②人間/CPU の分岐は `isCPU` のみ ③エンジンのプロンプトには `side`（決定者の席）を付ける ④UI専用の確認は `local:true` ⑤G に非対称なフィールドを足すときは `hashGameState` の `_HASH_SKIP`（engine/src/70-ai.js）を確認。回帰は `tests/lockstep.test.ts`（2エンジン並走のhash一致）が検出する。
- PM・実験の一次資料は **`engine/docs/pm/`**（experiments.md＝実験台帳・current-status.md）と **`engine/docs/ai-design.md`**。ルート直下の `docs/` は web UI 仕様（phase3-ui-spec.md 等）。
- 応答は日本語・簡潔。
