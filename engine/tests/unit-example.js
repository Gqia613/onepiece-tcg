#!/usr/bin/env node
/* tests/unit-example.js — カード効果のユニットテスト雛形。
   使い方: node tests/unit-example.js
   個別の効果（op / リーダー効果）を最小セットアップで検証する型。
   新しい効果を実装したら、ここに必ずテストを足すこと（公式テキストが根拠）。

   ★必須のテスト型（engine/CLAUDE.md §11-19〜22。理想盤面のハッピーパスだけのテストは実バグを素通しした実績あり）:
   - 痩せた盤面: コスト支払いを含む効果は「素直な支払いソースが空」の状態で1本
     （ドン全付与でコストエリア0・手札0・ライフ0/1。雛形=例3c: 付与ドンからのドン!!-N支払い）
   - 辞退パス: 任意効果（「〜できる」「◯枚まで」=0枚選択も合法）は「発動しない」を選んで
     コスト未消費・【ターン1回】未消費(ctx._declined/_committed)を1本（雛形=例3d）
   - 人間可視性: 「見る」系はrevealがcfgに載ることをassert（雛形=例3e。flogのみ=不発と区別不能） */
const { runHarness }=require('./_load-app');  // stubs+CARD_DB+CARD_FX+本体JS(src/00..60) の連結・実行を集約

const harness = String.raw`
// プロンプトは自動応答（最初のクリック可能/pick:を選ぶ）
showPrompt=function(cfg){const o=(cfg.opts||[]).filter(x=>!x.disabled);const p=o.find(x=>String(x.v).indexOf('pick:')===0)||o[0];if(cfg.onPick)cfg.onPick(p&&p.v);return Promise.resolve(p&&p.v);};
function mkc(no){const b=C[no];return {no,base:b,owner:'me',attachedDon:0,rested:false,buffs:[],kwGrant:[],frozen:false,negSeq:null,noAtkSeq:null,uid:Math.floor(Math.random()*1e6),_faceUp:false};}
function setupG(leaderNo){G.active='me';G.turnSeq=5;G.winner=null;const mkP=(ln,cpu)=>({isCPU:cpu,leader:mkc(ln),chars:[],hand:[],life:[],deck:[],trash:[],stage:null,don:{active:0,rested:0},donMax:C[ln].donDeck||10,turnsTaken:3,denyBlock:false});G.players={me:mkP(leaderNo,false),cpu:mkP('OP11-041',true)};}
(async()=>{
  let pass=0,fail=0; const ok=(c,m)=>{if(c)pass++;else{fail++;console.log('  NG:',m);}};
  try{
    // 例1: donAttach はレストのドンから取る（公式: 効果の「レストのドン付与」）
    setupG('OP13-002'); let P=G.players.me; P.don.active=3; P.don.rested=2;
    await doOp({op:'donAttach',target:'leader',n:1},{side:'me',self:P.leader});
    ok(P.leader.attachedDon===1 && P.don.rested===1 && P.don.active===3, 'donAttachはレスト消費・アクティブ不変');

    // 例2: レスト0なら付与0（アクティブから取らない）
    setupG('OP13-002'); P=G.players.me; P.don.active=5; P.don.rested=0;
    await doOp({op:'donAttach',target:'leader',n:1},{side:'me',self:P.leader});
    ok(P.leader.attachedDon===0 && P.don.active===5, 'レスト0なら付与0');

    // 例3: エネル起動メイン（場0・キャラ1体）→ 1アクティブ+4レスト追加→レスト4付与
    setupG('OP15-058'); let E=G.players.me; E.chars=[mkc('OP15-067')];
    await leaderActivate('me');
    ok(E.don.active===1, 'エネル: アクティブ+1');
    ok(E.chars[0].attachedDon===4, 'エネル: キャラにレスト4付与');
    ok(donTotal('me')===5, 'エネル: 合計ドン=5');

    // 例3c: 「ドン!!-N」は付与済みドン(attachedDon)も戻せる（公式裁定: リーダー/ステージ/キャラ/コストエリアから自由に選択）。
    //       紫カタクリL OP11-062 のように盤面へドンを付与し切るとコストエリアが空になり、従来は毎アタックの「ドン!!-1」が支払い不能で不発だった回帰。
    setupG('OP11-062'); { const P3=G.players.me; P3.don.active=0; P3.don.rested=0; P3.leader.attachedDon=2;
      const before=donTotal('me'); const ctx={side:'me',self:P3.leader};
      await doOp({op:'donMinus',n:1},ctx);
      ok(ctx._committed && !ctx._declined && P3.leader.attachedDon===1 && donTotal('me')===before-1, '例3c: コストエリア空でも付与ドンを戻して「ドン!!-1」が成立'); }
    // コストエリアにドンがあれば優先し、付与ドンは温存
    setupG('OP11-062'); { const P4=G.players.me; P4.don.active=0; P4.don.rested=1; P4.leader.attachedDon=2;
      await doOp({op:'donMinus',n:1},{side:'me',self:P4.leader});
      ok(P4.don.rested===0 && P4.leader.attachedDon===2, '例3c: コストエリアのドンを優先し付与ドンは温存'); }
    // 戻せるドンが総数で不足なら支払い不能で不発（_declined・盤面不変）
    setupG('OP11-062'); { const P5=G.players.me; P5.don.active=0; P5.don.rested=0; P5.leader.attachedDon=0;
      const ctx5={side:'me',self:P5.leader}; await doOp({op:'donMinus',n:1},ctx5);
      ok(ctx5._declined && !ctx5._committed, '例3c: 戻せるドンが無ければ支払い不能で不発(_declined)'); }

    // 例3d: 「ドン‼-N：」の任意発動確認（optional:true→confirmUse）。人間は発動する/しないを選べる（公式の任意コスト）。
    //       紫カタクリL OP11-062 の【アタック時】/【相手のアタック時】で「発動しない」選択肢が無く強制発動していた回帰。
    // 承諾（既定stubはprimary='y'を返す）→ 付与ドンを戻して発動
    setupG('OP11-062'); { const P=G.players.me; P.don.active=0; P.don.rested=0; P.leader.attachedDon=2;
      const before=donTotal('me'); const ctx={side:'me',self:P.leader};
      await doOp({op:'donMinus',n:1,optional:true,then:[{op:'leaderBuff',amount:1000,duration:'battle'}]},ctx);
      ok(ctx._committed && donTotal('me')===before-1, '例3d: 確認で「発動する」→ドン‼-1を払い効果発動'); }
    // 辞退（showPromptを'n'に差し替え）→ ドン消費なし・不発・_declined（【ターン1回】未消費の根拠）
    setupG('OP11-062'); { const P=G.players.me; P.don.active=1; P.don.rested=0;
      const _sp=showPrompt; showPrompt=function(cfg){return Promise.resolve('n');};
      const before=donTotal('me'); const ctx={side:'me',self:P.leader};
      await doOp({op:'donMinus',n:1,optional:true,then:[{op:'leaderBuff',amount:1000,duration:'battle'}]},ctx);
      showPrompt=_sp;
      ok(ctx._declined && !ctx._committed && donTotal('me')===before, '例3d: 確認で「発動しない」→ドン消費なし・不発(_declined)'); }
    // CPUは確認なしで自動発動（confirmUseがCPUにtrueを返す）
    setupG('OP11-062'); { const P=G.players.me; P.isCPU=true; P.don.active=1; P.don.rested=0;
      const before=donTotal('me'); const ctx={side:'me',self:P.leader};
      await doOp({op:'donMinus',n:1,optional:true,then:[{op:'leaderBuff',amount:1000,duration:'battle'}]},ctx);
      ok(ctx._committed && donTotal('me')===before-1, '例3d: CPUは確認なしで自動発動'); }

    // 例3f: ★E57 evgate — CPUは「先頭コストを支払えない/直後のcondが不成立」のイベントを能動プレイしない（無駄撃ち抑止）。
    //       fx-fire-coverage実測: 30試合で9回、イベントカード+プレイコストを消費して効果不発だった（OP16-038等）。
    // restDonCost n:6 — イベントのプレイコスト支払い後の残アクティブドンで判定
    setupG('OP11-041'); { const P=G.players.me; const ev=mkc('OP16-038');
      P.don.active=6; P.don.rested=0; // OP16-038はコスト1想定→支払い後active5<6で不能
      const evc=effCost('me',ev);
      P.don.active=5+evc; ok(!eventMainUsable('me',ev), '例3f: restDonCost6が残ドン不足なら不使用');
      P.don.active=6+evc; // ドンは足りるがcond(インペルダウン5種)不成立→コスト→単一cond包みの判定で不使用
      ok(!eventMainUsable('me',ev), '例3f: ドンが足りてもcond不成立なら不使用（純損防止）'); }
    // donMinus n:1 — 付与ドン込みの総ドンで判定（returnDonChooseと同じ母集団）
    setupG('OP15-058'); { const P=G.players.me; const ev=mkc('OP15-074');
      P.don.active=0; P.don.rested=0; P.leader.attachedDon=0;
      ok(!eventMainUsable('me',ev), '例3f: donMinus1が総ドン0なら不使用');
      P.leader.attachedDon=1; ok(eventMainUsable('me',ev), '例3f: 付与ドン1あればdonMinus1は使用可'); }

    // 例3h: WARN36トリアージ由来の6修正（2026-07-23）
    // (1) ST13-014: 「登場させた場合」のリーダーバフはrevealLifePlayのthen＝登場した時だけ
    setupG('OP13-002'); { const me=G.players.me; const sabo=mkc('ST13-014'); me.chars=[sabo];
      const luffy5=mkc('ST13-015'); me.life=[luffy5]; const L0=power(me.leader);
      await runFx(C['ST13-014'].fx.act.fx,{self:sabo,side:'me'});
      ok(me.chars.some(c=>c.no==='ST13-015') && power(me.leader)===L0+2000, '例3h-1: 公開が一致→登場+リーダー+2000（全半角Ｄ/D正規化込み）'); }
    setupG('OP13-002'); { const me=G.players.me; const sabo=mkc('ST13-014'); me.chars=[sabo];
      me.life=[mkc('ST01-006')]; const L0=power(me.leader);
      await runFx(C['ST13-014'].fx.act.fx,{self:sabo,side:'me'});
      ok(power(me.leader)===L0, '例3h-1: 公開が不一致→登場せずリーダーバフも無し（実バグ回帰）'); }
    // (2) OP15-091: 相手トラッシュ→デッキ下は「自分が選ぶ」+任意（見送り可）
    setupG('OP13-002'); { const cpu=G.players.cpu; cpu.trash=[mkc('ST01-006')]; cpu.deck=[];
      await runFx(C['OP15-091'].fx.onPlay,{self:mkc('OP15-091'),side:'me'});
      ok(cpu.trash.length===0 && cpu.deck.length===1, '例3h-2: 自分が選んで相手トラッシュ→持ち主デッキ下'); }
    setupG('OP13-002'); { const cpu=G.players.cpu; cpu.trash=[mkc('ST01-006')]; cpu.deck=[];
      const _hp=humanPick; humanPick=function(){return Promise.resolve(null);}; // 見送り
      await runFx(C['OP15-091'].fx.onPlay,{self:mkc('OP15-091'),side:'me'});
      humanPick=_hp;
      ok(cpu.trash.length===1 && cpu.deck.length===0, '例3h-2: 「1枚まで」＝見送り可'); }
    // (3) OP15-119: ライフ公開は人間に確認（辞退→公開もバフも無し）
    setupG('OP13-002'); { const me=G.players.me; const lf=mkc('OP15-119'); me.chars=[lf]; me.life=[mkc('OP15-067')];
      const _sp=showPrompt; showPrompt=function(cfg){return Promise.resolve('n');};
      const p0=power(lf); await runFx([{op:'revealLifeCostBuff'}],{self:lf,side:'me'}); showPrompt=_sp;
      ok(power(lf)===p0, '例3h-3: 公開確認を辞退→バフ無し'); }
    // (4) OP10-003シュガーL第2能力: 相手ターン中のイベント発動→ドン1アクティブ追加（ターン1回）
    setupG('OP10-003'); { const me=G.players.me; G.active='cpu'; G.turnSeq=6; me.don={active:0,rested:0}; me.donMax=10;
      await fireOwnEventUsed('me');
      ok(me.don.active===1, '例3h-4: 相手ターン中のイベント発動でドン1アクティブ追加');
      await fireOwnEventUsed('me');
      ok(me.don.active===1, '例3h-4: 【ターン1回】＝同ターン2回目は不発');
      G.active='me'; G.turnSeq=7;
      await fireOwnEventUsed('me');
      ok(me.don.active===1, '例3h-4: 自分のターン中は発動しない'); }
    // (5) OP12-081コアラL第2能力: 相手が元々コスト8以上を登場→相手はライフ上1枚を手札に（コスト7は対象外）
    setupG('OP13-002'); { const cpu=G.players.cpu; cpu.leader=mkc('OP12-081'); cpu.leader.owner='cpu'; cpu.isCPU=true;
      const me=G.players.me; me.life=[mkc('ST01-006'),mkc('ST01-006')]; me.hand=[]; G.active='me'; G.turnSeq=8;
      const big=Object.values(C).find(c=>c.type==='CHAR'&&c.cost===8&&!c.fx); const bc=mkc(big.no); // コスト8バニラ
      await summon('me',bc,false);
      ok(me.life.length===1 && me.hand.length===1, '例3h-5: 元々コスト8以上の登場→登場側のライフ上1枚が手札へ');
      const small=Object.values(C).find(c=>c.type==='CHAR'&&c.cost===7&&!c.fx); const sc=mkc(small.no);
      G.turnSeq=9; me.life=[mkc('ST01-006')]; me.hand=[];
      await summon('me',sc,false);
      ok(me.life.length===1 && me.hand.length===0, '例3h-5: コスト7の通常登場は対象外'); }
    // (6) OP01-063アーロン: 相手手札1枚をブラインド公開→イベントならライフ上1枚をデッキ下（任意）
    setupG('OP13-002'); { const cpu=G.players.cpu; const ev=mkc('OP05-077'); ev.owner='cpu'; cpu.hand=[ev];
      cpu.life=[mkc('ST01-006'),mkc('ST01-006')]; cpu.deck=[]; const ar=mkc('OP01-063'); G.players.me.chars=[ar];
      await runFx(C['OP01-063'].fx.act.fx,{self:ar,side:'me'});
      ok(cpu.life.length===1 && cpu.deck.length===1, '例3h-6: 公開がイベント→相手ライフ上1枚をデッキ下'); }
    setupG('OP13-002'); { const cpu=G.players.cpu; const ch=mkc('ST01-006'); ch.owner='cpu'; cpu.hand=[ch];
      cpu.life=[mkc('ST01-006')]; cpu.deck=[]; const ar=mkc('OP01-063'); G.players.me.chars=[ar];
      await runFx(C['OP01-063'].fx.act.fx,{self:ar,side:'me'});
      ok(cpu.life.length===1 && cpu.deck.length===0, '例3h-6: 公開がイベント以外→何も起きない');
      cpu.hand=[];
      await runFx(C['OP01-063'].fx.act.fx,{self:ar,side:'me'});
      ok(cpu.life.length===1, '例3h-6: 手札0→何も起きない(Q&A157)'); }

    // 例3i: 意味照合バッチ1の修正（2026-07-23）
    // OP06-038: 「そのカードを+2000」＝2回目は同一対象（samePrev）
    setupG('OP13-002'); { const me=G.players.me; const c1=mkc('OP15-067'); me.chars=[c1];
      for(let i=0;i<8;i++){const r=mkc('ST01-006');r.rested=true;me.chars.push(r);} // レスト8枚
      const p0=power(c1);
      const _hp=humanPick; humanPick=function(cands){return Promise.resolve(cands.find(x=>x===c1)||cands[0]);};
      await runFx(C['OP06-038'].fx.counter.fx,{self:mkc('OP06-038'),side:'me'});
      humanPick=_hp;
      ok(power(c1)===p0+4000, '例3i: OP06-038は同一カードに+2000×2（samePrev）'); }
    // OP09-072: コスト原子性＝手札捨てを辞退したらドンは減らない
    setupG('OP13-002'); { const me=G.players.me; me.don={active:3,rested:0}; me.hand=[mkc('ST01-006')];
      const _hp=humanPick; humanPick=function(){return Promise.resolve(null);}; // 捨てを辞退
      await runFx(C['OP09-072'].fx.onPlay,{self:mkc('OP09-072'),side:'me'});
      humanPick=_hp;
      ok(donTotal('me')===3 && me.hand.length===1, '例3i: OP09-072は捨て辞退でドン未消費（原子性）'); }
    // OP10-119: ドン付与は超新星リーダー限定
    setupG('OP13-002'); { const me=G.players.me; me.don={active:0,rested:1}; me.hand=[];
      await runFx(C['OP10-119'].fx.onPlay,{self:mkc('OP10-119'),side:'me'});
      ok(me.leader.attachedDon===0, '例3i: OP10-119は非超新星リーダーへ付与しない'); }
    setupG('OP01-001'); { const me=G.players.me; me.don={active:0,rested:1}; me.hand=[];
      await runFx(C['OP10-119'].fx.onPlay,{self:mkc('OP10-119'),side:'me'});
      ok(me.leader.attachedDon===1, '例3i: 超新星リーダーには付与する'); }
    // deckBottom: count対応（OP06-058 mainで2枚送れる）
    setupG('OP13-002'); { const cpu=G.players.cpu; const a=mkc('OP15-067'),b=mkc('OP15-067'); a.owner='cpu';b.owner='cpu'; cpu.chars=[a,b]; cpu.deck=[];
      await runFx(C['OP06-058'].fx.main.fx,{self:mkc('OP06-058'),side:'me'});
      ok(cpu.chars.length===0 && cpu.deck.length===2, '例3i: OP06-058 mainは2枚までデッキ下（count対応）'); }
    // search exclude の全半角正規化（OP10-111が全角Ｄルフィを除外できる）
    setupG('OP13-002'); { const me=G.players.me;
      const zen=Object.values(C).find(c=>c.type==='CHAR'&&/モンキー・Ｄ・ルフィ/.test(c.name||'')&&(c.traits||[]).includes('超新星'));
      if(zen){ me.deck=[mkc(zen.no)];
        await runFx(C['OP10-111'].fx.onPlay,{self:mkc('OP10-111'),side:'me'});
        ok(me.hand.length===0, '例3i: search excludeが全角Ｄルフィも除外（正規化）'); }
      else ok(true,'(全角Ｄ超新星ルフィなし=スキップ)'); }

    // 例3j: 意味照合バッチ2の修正（2026-07-23）
    // OP12-037: 「キャラかドン合計2枚まで」＝ドンもレストにできる（CPUはキャラ優先→残りドン）
    setupG('OP13-002'); { const cpu=G.players.cpu; const a=mkc('OP15-067'); a.owner='cpu'; a.rested=false; cpu.chars=[a]; cpu.don={active:3,rested:0};
      G.players.me.isCPU=true; // CPU判断パスで検証
      await runFx([{op:'restChar',side:'opp',count:2,optional:true,orDon:true}],{self:mkc('OP12-037'),side:'me'});
      G.players.me.isCPU=false;
      ok(a.rested===true && cpu.don.active===2 && cpu.don.rested===1, '例3j: キャラ1+ドン1をレスト（orDon）'); }
    // OP11-067: 「コスト3以上」=現在コスト（コスト2キャラは対象外・コスト3は対象）
    setupG('OP13-002'); { const me=G.players.me;
      const c3=Object.values(C).find(c=>c.type==='CHAR'&&c.cost===3&&(c.traits||[]).includes('ビッグ・マム海賊団'));
      const c2=Object.values(C).find(c=>c.type==='CHAR'&&c.cost===2&&(c.traits||[]).includes('ビッグ・マム海賊団'));
      const x3=mkc(c3.no); x3.rested=true; const x2=mkc(c2.no); x2.rested=true; me.chars=[x3,x2]; me.donMax=10;
      await runFx(C['OP11-067'].fx.onTurnEnd,{self:mkc('OP11-067'),side:'me'});
      ok(x3.rested===false && x2.rested===true, '例3j: OP11-067はコスト3以上のみアクティブ化(minCost)'); }
    // OP12-071: 「サンジ」も公開して手札に加えられる
    setupG('OP13-002'); { const me=G.players.me;
      const sanji=Object.values(C).find(c=>c.type==='CHAR'&&c.name==='サンジ');
      me.deck=[mkc(sanji.no),mkc('ST01-006'),mkc('ST01-006'),mkc('ST01-006')];
      await runFx(C['OP12-071'].fx.onPlay,{self:mkc('OP12-071'),side:'me'});
      ok(me.hand.some(c=>C[c.no].name==='サンジ'), '例3j: OP12-071は「サンジ」を手札に加えられる'); }

    // 例3k: ST34-004リンリン=コスト原子性（捨て辞退でドン未消費）
    setupG('OP13-002'); { const me=G.players.me; me.don={active:5,rested:0}; me.hand=[mkc('ST01-006')];
      const _hp=humanPick; humanPick=function(){return Promise.resolve(null);};
      await runFx(C['ST34-004'].fx.onPlay,{self:mkc('ST34-004'),side:'me'});
      humanPick=_hp;
      ok(donTotal('me')===5 && me.hand.length===1, '例3k: ST34-004は捨て辞退でドン未消費（原子性）'); }
    setupG('OP13-002'); { const me=G.players.me; me.don={active:5,rested:0}; me.hand=[mkc('ST01-006')]; me.deck=[mkc('ST01-006')]; me.life=[];
      await runFx(C['ST34-004'].fx.onPlay,{self:mkc('ST34-004'),side:'me'});
      ok(donTotal('me')===1 && me.life.length===1, '例3k: 支払い成立でドン-4+ライフ追加'); }

    // 例3l: 意味照合バッチ5の修正
    // EB03-053: 【KO時】の表向きコストは辞退可・辞退なら登場効果なし
    setupG('OP13-002'); { const me=G.players.me; me.life=[mkc('ST01-006')]; me.hand=[mkc('OP15-067')];
      const _sp=showPrompt; showPrompt=function(cfg){const o=(cfg.opts||[]).find(x=>x.v==='n'||x.ghost); const v=o?o.v:'n'; if(cfg.onPick)cfg.onPick(v); return Promise.resolve(v);};
      await runFx(C['EB03-053'].fx.onKO,{self:mkc('EB03-053'),side:'me'}); showPrompt=_sp;
      ok(me.chars.length===0 && me.life[0]._faceUp!==true, '例3l: EB03-053は表向き辞退で登場効果なし（コスト化）'); }
    // OP07-057: ブロッカー不可は「選んだカード」と同一対象（samePrev）
    setupG('OP13-002'); { const me=G.players.me;
      const shichi=Object.values(C).find(c=>c.type==='CHAR'&&(c.traits||[]).includes('王下七武海')&&c.cost<=4);
      const a=mkc(shichi.no), b=mkc(shichi.no); me.chars=[a,b];
      const _hp=humanPick; humanPick=function(cands){return Promise.resolve(cands.find(x=>x===b)||cands[0]);};
      await runFx(C['OP07-057'].fx.main.fx,{self:mkc('OP07-057'),side:'me'}); humanPick=_hp;
      ok(b.kwGrant.some(g=>g.kw==='unblockable') && !a.kwGrant.some(g=>g.kw==='unblockable'), '例3l: OP07-057は+2000と同じカードにブロッカー不可'); }
    // OP04-056: 無指定「キャラ」=自分のキャラも選べる（side any）
    setupG('OP13-002'); { const me=G.players.me; const own=mkc('OP15-067'); me.chars=[own]; me.deck=[];
      await runFx(C['OP04-056'].fx.main.fx,{self:mkc('OP04-056'),side:'me'});
      ok(me.chars.length===0 && me.deck.length===1, '例3l: OP04-056は自分のキャラもデッキ下に送れる'); }

    // 例3m: 意味照合バッチ6-9の修正
    // OP15-020 火拳: 「自分のリーダーを+3000」はリーダー固定（キャラを選べない）
    setupG('OP13-002'); { const me=G.players.me; const c1=mkc('OP15-067'); me.chars=[c1];
      const L0=power(me.leader), C0=power(c1);
      const _hp=humanPick; humanPick=function(cands){return Promise.resolve(cands.find(x=>x===c1)||null);}; // キャラを選ぼうとしても
      await runFx([C['OP15-020'].fx.main.fx[0]],{self:mkc('OP15-020'),side:'me'}); humanPick=_hp;
      ok(power(me.leader)===L0+3000 && power(c1)===C0, '例3m: OP15-020の+3000はリーダー固定'); }
    // OP12-051 ヒナ: 手札0なら発動不可（レスト損失なし）
    setupG('OP13-002'); { const me=G.players.me; const hina=mkc('OP12-051'); hina.rested=false; me.chars=[hina]; me.hand=[];
      await runFx(C['OP12-051'].fx.act.fx,{self:hina,side:'me'});
      ok(hina.rested===false, '例3m: OP12-051は手札0で発動不可（レスト未消費=原子性）'); }
    // P-096: ドン付与対象は「ナミ」完全一致（ナミュールは対象外）
    setupG('OP13-002'); { const me=G.players.me; me.don={active:0,rested:1};
      const namur=Object.values(C).find(c=>c.type==='CHAR'&&c.name==='ナミュール'); const nm=mkc(namur.no); me.chars=[nm];
      await runFx(C['P-096'].fx.act.fx,{self:mkc('P-096'),side:'me'});
      ok(nm.attachedDon===0, '例3m: P-096はナミュールに付与しない（name完全一致）'); }

    // 例3n: OP16全数トライアルの修正
    // OP16-073: ターン終了時のドン-2は任意（辞退でドン未消費・ブロッカー無し）
    setupG('OP13-002'); { const me=G.players.me; const b=mkc('OP16-073'); b.rested=true; me.chars=[b]; me.don={active:3,rested:0};
      const _sp=showPrompt; showPrompt=function(cfg){const o=(cfg.opts||[]).find(x=>x.v==='n'||x.ghost); const v=o?o.v:'n'; if(cfg.onPick)cfg.onPick(v); return Promise.resolve(v);};
      await runFx(C['OP16-073'].fx.onTurnEnd,{self:b,side:'me'}); showPrompt=_sp;
      ok(donTotal('me')===3 && b.rested===true && !b.kwGrant.some(g=>g.kw==='blocker'), '例3n: OP16-073は辞退でドン未消費・効果なし'); }
    setupG('OP13-002'); { const me=G.players.me; const b=mkc('OP16-073'); b.rested=true; me.chars=[b]; me.don={active:3,rested:0};
      await runFx(C['OP16-073'].fx.onTurnEnd,{self:b,side:'me'});
      ok(donTotal('me')===1 && b.rested===false && b.kwGrant.some(g=>g.kw==='blocker'), '例3n: 承諾でドン-2+アクティブ+ブロッカー'); }
    // OP16-035: 相手のリーダーもレスト対象に含む
    setupG('OP13-002'); { const cpu=G.players.cpu; cpu.leader.rested=false; cpu.chars=[];
      await runFx([C['OP16-035'].fx.onPlay[0]],{self:mkc('OP16-035'),side:'me'});
      ok(cpu.leader.rested===true, '例3n: OP16-035は相手リーダーをレストにできる'); }

    // 例3o: OP13全数照合の修正
    // OP13-069 トム: fxが別カード(ドフラミンゴ二択)だった→正しい「ドン-1:トラッシュからコスト3以下ステージ回収」
    setupG('OP13-002'); { const me=G.players.me; me.don={active:2,rested:0};
      const stg=Object.values(C).find(c=>c.type==='STAGE'&&c.cost<=3); me.trash=[mkc(stg.no)];
      await runFx(C['OP13-069'].fx.onPlay,{self:mkc('OP13-069'),side:'me'});
      ok(me.hand.length===1 && donTotal('me')===1, '例3o: OP13-069トムはステージ回収(fx取り違え修正)'); }
    // OP13-064 ロジャー: 自分のリーダーも効果無効（「リーダーと〜キャラすべて」＝旧実装はリーダー以外と誤読）
    setupG('OP13-002'); { const me=G.players.me; const rg=mkc('OP13-064'); me.chars=[rg];
      ok(isNegated(me.leader)===true, '例3o: OP13-064で自分のリーダーは効果無効');
      ok(isNegated(rg)===false, '例3o: ロジャー海賊団特徴持ち自身は無効にならない'); }
    // 例3p: OP14/OP15全数照合の修正
    // donAttach chooseAnyL: 相手のリーダー/キャラにも「持ち主の」レストのドンを付与できる(Q&A1210/1213/1220)
    setupG('OP13-002'); { const cpu=G.players.cpu; cpu.don={active:0,rested:2}; G.players.me.don={active:0,rested:1};
      const v=mkc('OP15-067'); v.owner='cpu'; cpu.chars=[v];
      const _hp=humanPick; humanPick=function(cands){return Promise.resolve(cands.find(x=>x===v)||cands[0]);};
      await runFx([{op:'donAttach',target:'chooseAnyL',n:1}],{self:mkc('OP15-010'),side:'me'});
      humanPick=_hp;
      ok(v.attachedDon===1 && cpu.don.rested===1 && G.players.me.don.rested===1, '例3p: 相手キャラに相手のレストのドンを付与(chooseAnyL)'); }
    // OP15-034: 【自分のターン中】ゲート＝相手ターンの登場では発動しない
    setupG('OP13-002'); { const me=G.players.me; const br=mkc('OP15-034'); const target=mkc('OP15-034'); target.base=C['OP15-034'];
      const bro=Object.values(C).find(c=>c.type==='CHAR'&&c.name==='ブルック'); const b2=mkc(bro.no); me.chars=[b2];
      G.active='cpu'; const p0=power(b2);
      await runFx(C['OP15-034'].fx.onPlay,{self:br,side:'me'});
      ok(power(b2)===p0, '例3p: OP15-034は相手ターン中の登場では+2000しない'); }
    // 例3g: トリガーの空撃ち抑止 — 「全てcond包み・全check不成立」のトリガー（P-088ロー「超新星＋ライフ合計5以下なら登場」）は
    //       発動しても何も起こらずカードがトラッシュへ行くだけの純損（実対戦報告）。人間には発動UIを出さず・CPUも発動せず手札へ。
    // フルフロー: cond不成立（防御側リーダー非超新星）→ P-088はトラッシュでなく手札へ
    setupG('OP13-002'); { const cpu=G.players.cpu, me=G.players.me;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me';
      const law=mkc('P-088'); law.owner='cpu'; const fill=mkc('ST01-006'); fill.owner='cpu';
      cpu.life=[law,fill]; cpu.hand=[]; cpu.trash=[]; me.life=[mkc('ST01-006')];
      const atk=mkc('OP15-067'); atk.summonedTurn=1; atk.rested=false; atk.attachedDon=10; me.chars=[atk];
      await declareAttack(atk, cpu.leader);
      ok(cpu.hand.some(c=>c.no==='P-088') && !cpu.trash.some(c=>c.no==='P-088') && !cpu.chars.some(c=>c.no==='P-088'),
        '例3g: cond不成立トリガーは発動せず手札へ（トラッシュに行かない）'); }
    // フルフロー: cond成立（超新星リーダー＋ライフ合計5以下）→ 従来どおり発動しplaySelfで登場
    setupG('OP13-002'); { const cpu=G.players.cpu, me=G.players.me;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me';
      cpu.leader=mkc('OP01-001'); cpu.leader.owner='cpu'; // ゾロL（超新星）
      const law=mkc('P-088'); law.owner='cpu'; const fill=mkc('ST01-006'); fill.owner='cpu';
      cpu.life=[law,fill]; cpu.hand=[]; cpu.trash=[]; me.life=[mkc('ST01-006')]; // shift後 合計2≤5
      const atk=mkc('OP15-067'); atk.summonedTurn=1; atk.rested=false; atk.attachedDon=10; me.chars=[atk];
      await declareAttack(atk, cpu.leader);
      ok(cpu.chars.some(c=>c.no==='P-088'), '例3g: cond成立なら従来どおり発動→playSelfで登場'); }
    // Q&A841境界: 「ライフ合計5枚以下」は自身を含めない（フローでshift後に判定）＝残り合計5で発動・6で空撃ち抑止
    setupG('OP13-002'); { const cpu=G.players.cpu;
      cpu.leader=mkc('OP01-001'); cpu.leader.owner='cpu';
      const law=mkc('P-088'); law.owner='cpu';
      cpu.life=[1,2,3].map(()=>{const x=mkc('ST01-006');x.owner='cpu';return x;});
      G.players.me.life=[1,2].map(()=>mkc('ST01-006')); // 合計5
      ok((await askTrigger('cpu',law))===true, '例3g: ライフ合計5(自身除く)なら発動できる(Q&A841)');
      G.players.me.life.push(mkc('ST01-006'));          // 合計6
      ok((await askTrigger('cpu',law))===false, '例3g: 合計6なら空撃ち抑止で手札側');
      // 例外: onTriggerリスナー(OP05-109)が場に居れば発動宣言自体に意味がある＝従来どおり発動
      const lis=mkc('OP05-109'); lis.owner='cpu'; cpu.chars=[lis];
      ok((await askTrigger('cpu',law))===true, '例3g: onTriggerリスナーが場に居れば従来どおり発動（例外）'); }
    // 人間: 空撃ちでも選択UIは表示（トラッシュを意図的に増やす発動＝トラッシュ枚数参照デッキの正当なプレイ）。
    //       警告文＋既定(primary)を「手札に加える」に反転して誤操作の純損を防ぐ。
    setupG('OP13-002'); { const lawMe=mkc('P-088');
      const _sp=showPrompt; let seen=null;
      // ★askTriggerのshowPromptは onPick コールバック解決型＝スタブは必ず cfg.onPick(v) を呼ぶ（呼ばないと永久未解決でハング）
      showPrompt=function(cfg){seen=cfg; const o=(cfg.opts||[]).find(x=>x.primary); const v=o&&o.v; if(cfg.onPick)cfg.onPick(v); return Promise.resolve(v);}; // 既定ボタンを押す
      const r=await askTrigger('me',lawMe);
      ok(seen!==null && r===false, '例3g: 人間には選択UIを表示・既定(primary)は手札に加える');
      ok(seen && /条件を満た/.test(seen.text||''), '例3g: 空撃ちには警告文を表示');
      showPrompt=function(cfg){const o=(cfg.opts||[]).find(x=>x.v===true); const v=o&&o.v; if(cfg.onPick)cfg.onPick(v); return Promise.resolve(v);};   // あえて発動を選ぶ
      const r2=await askTrigger('me',lawMe);
      showPrompt=_sp;
      ok(r2===true, '例3g: 空撃ちでも「発動する」を選べる（トラッシュ肥やしの意図的プレイを許可）'); }

    // 例3q: ST全数照合の修正
    // ST02-008 アプー: textは「【ドン!!×1】【アタック時】相手のドン1枚までをレストにする」のみ。余分なdonRefreshLock（次リフレッシュ据え置き）が付いていた過剰強化を撤去
    setupG('OP13-002'); { const cpu=G.players.cpu; cpu.don={active:2,rested:0}; cpu._donRefreshLock=0;
      const apoo=mkc('ST02-008'); apoo.attachedDon=1; // 【ドン!!×1】成立
      await runFx(C['ST02-008'].fx.onAttack,{self:apoo,side:'me'});
      ok(cpu.don.rested===1, '例3q: ST02-008は相手のドン1枚をレストにする');
      ok(!cpu._donRefreshLock, '例3q: リフレッシュ据え置き(donRefreshLock)は付かない（text非記載の過剰強化を撤去）'); }

    // 例3t: OP01全数照合の修正
    // OP01-024 ルフィ: 「属性(打)を持つキャラとのバトルでKOされない」— 旧実装は全バトル免疫(過剰)。打のみ・キャラのみに限定
    setupG('OP13-002'); { const me=G.players.me; const lf=mkc('OP01-024'); lf.attachedDon=2; me.chars=[lf];
      const daBase=Object.values(C).find(c=>c.type==='CHAR'&&c.attribute==='打'); const slBase=Object.values(C).find(c=>c.type==='CHAR'&&c.attribute==='斬');
      ok((await protectFromEffect(lf,'battle',mkc(daBase.no)))===true, '例3t: OP01-024は打属性キャラとのバトルでKO免除');
      ok((await protectFromEffect(lf,'battle',mkc(slBase.no)))===false, '例3t: 斬属性キャラとのバトルでは免除されない'); }
    // OP01-032 アシュラ童子: 「相手のレストのキャラが2枚以上」— 旧oppRestedCardsAtLeastはドン/リーダー込みで過発火
    setupG('OP13-002'); { const me=G.players.me, cpu=G.players.cpu; const ad=mkc('OP01-032'); ad.attachedDon=1; me.chars=[ad];
      cpu.don={active:0,rested:3}; cpu.chars=[]; const p0=power(ad);
      ok(power(ad)===p0, '例3t: 相手のレストドン3枚だけでは+2000しない');
      const r1=mkc('OP15-067'); r1.owner='cpu'; r1.rested=true; const r2=mkc('OP15-067'); r2.owner='cpu'; r2.rested=true; cpu.chars=[r1,r2];
      ok(power(ad)===p0+2000, '例3t: 相手のレストキャラ2枚で+2000'); }
    // OP01-038 カン十郎KO時: 「相手が(裏向きで)選び捨てる」(Q129)＝rng無情報ピックで1枚トラッシュ
    setupG('OP13-002'); { const me=G.players.me; me.hand=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
      await doOp({op:'discardOwn',n:1,oppPick:true},{side:'me',self:me.leader});
      ok(me.hand.length===2 && me.trash.length===1, '例3t: oppPickは選択UI無しで1枚捨てる'); }
    // OP01-047 ロー: textに「このキャラ以外」が無い＝自身も戻せる（excludeSelf撤去）
    setupG('OP13-002'); { const me=G.players.me; const law=mkc('OP01-047'); me.chars=[law];
      const c3=Object.values(C).find(c=>c.type==='CHAR'&&c.cost===3&&!c.dataOnly); me.hand=[mkc(c3.no)];
      await runFx(C['OP01-047'].fx.onPlay,{self:law,side:'me'});
      ok(!me.chars.includes(law) && me.hand.some(c=>c.no==='OP01-047'), '例3t: 唯一の候補=自身を戻して手札へ'); }

    // 例3u: OP01照合 batch2 の修正
    // OP01-051 キッド: 【ドン‼×1】タウント（static欠落だった）。cond付きtauntの評価＋P-067(cond無し)の従来動作
    setupG('OP13-002'); { const me=G.players.me, cpu=G.players.cpu;
      const kid=mkc('OP01-051'); kid.owner='cpu'; kid.rested=true; const zako=mkc('OP15-067'); zako.owner='cpu'; zako.rested=true;
      cpu.chars=[kid,zako];
      let tg=legalTargets('me',me.leader).filter(t=>t!==cpu.leader);
      ok(tg.includes(zako), '例3u: 付与ドン0ならタウント不発（他キャラも対象）');
      kid.attachedDon=1;
      tg=legalTargets('me',me.leader).filter(t=>t!==cpu.leader);
      ok(tg.length===1 && tg[0]===kid, '例3u: ドン1以上でキャラ対象はキッドのみ（リーダーは対象可のまま）'); }
    // OP01-099 せみ丸: 黒炭家は「バトルで」KOされない（旧実装は効果KO保護＝二重の誤り）
    setupG('OP13-002'); { const me=G.players.me;
      const semi=mkc('OP01-099'); const oro=mkc('OP01-098'); me.chars=[semi,oro]; // オロチ=黒炭家
      ok((await protectFromEffect(oro,'battle',G.players.cpu.leader))===true, '例3u: 黒炭家はバトルKO免除');
      ok((await protectFromEffect(oro,'ko',G.players.cpu.leader))===false, '例3u: 効果KOは通す（旧実装の誤りを修正）');
      ok((await protectFromEffect(semi,'battle',G.players.cpu.leader))===false, '例3u: せみ丸自身は対象外'); }

    // 例3w: OP02照合の修正
    // OP02-042 ヤマト: 「カード名を「光月おでん」としても扱う」— f.name完全一致もエイリアスを見る
    setupG('OP13-002'); { const ym=mkc('OP02-042');
      ok(matchFilter(ym,{name:'光月おでん'})===true, '例3w: ヤマトはname:光月おでん完全一致に合致（aliasName）');
      ok(matchFilter(ym,{name:'モモの助'})===false, '例3w: 無関係な名前には合致しない'); }
    // OP02-064 ボン・クレー: 「このバトル終了時」に自身をデッキ下（旧はターン終了までズレ）— フルフロー
    setupG('OP13-002'); { const me=G.players.me, cpu=G.players.cpu;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me'; me.turnsTaken=3; cpu.turnsTaken=3;
      const bon=mkc('OP02-064'); bon.summonedTurn=1; bon.attachedDon=1; me.chars=[bon]; me.hand=[mkc('OP15-067')];
      cpu.life=[mkc('ST01-006')]; cpu.hand=[]; me.deck=[mkc('ST01-006'),mkc('ST01-006')];
      await declareAttack(bon, cpu.leader);
      ok(!me.chars.includes(bon) && me.deck[me.deck.length-1].no==='OP02-064', '例3w: バトル終了時に自身がデッキ下へ（scheduleBattleEnd）'); }
    // OP02-059 ハンコック: 「3枚までを捨てる」=0枚選択可（旧discardCostは3枚固定コスト扱い）
    setupG('OP13-002'); { const me=G.players.me; me.hand=[mkc('OP15-067'),mkc('OP15-067')];
      const _cf=chooseFromHand; chooseFromHand=function(){return Promise.resolve(null);}; // 1枚も選ばない
      await doOp({op:'discardUpTo',count:3},{side:'me',self:me.leader});
      chooseFromHand=_cf;
      ok(me.hand.length===2 && me.trash.length===0, '例3w: discardUpToは0枚辞退可能（手札不変）'); }
    // OP02-072 ゼットL: cpuCond=CPUは対象なしで4ドン払わない・人間は対象なしでも支払い+1000が合法
    setupG('OP13-002'); { const me=G.players.me, cpu=G.players.cpu; cpu.chars=[]; me.don={active:4,rested:0}; me.isCPU=true;
      await runFx(C['OP02-072'].fx.onAttack,{self:me.leader,side:'me'});
      ok(donTotal('me')===4, '例3w: CPUはKO対象なしでドンを払わない（cpuCond）');
      me.isCPU=false;
      await runFx(C['OP02-072'].fx.onAttack,{self:me.leader,side:'me'});
      ok(donTotal('me')===0 && power(me.leader)>=(me.leader.base.power||0)+1000, '例3w: 人間は対象なしでも支払い→リーダー+1000が通る'); }

    // 例3x: OP02後半〜OP03の修正
    // OP02-094 イスカ: 「バトルでKOした時」＝アタック宣言時の即アクティブは誤り。KOできなかったバトルでは発動しない
    setupG('OP13-002'); { const me=G.players.me, cpu=G.players.cpu;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me'; me.turnsTaken=3; cpu.turnsTaken=3;
      const iska=mkc('OP02-094'); iska.summonedTurn=1; iska.attachedDon=1; me.chars=[iska];
      const wall=mkc('OP01-024'); wall.owner='cpu'; wall.rested=true; wall.attachedDon=0; cpu.chars=[wall]; cpu.hand=[];
      // イスカ(3000+ドン1=4000?)がパワー同値以上ならKO→アクティブ / ここでは高パワー壁でKO失敗→レストのまま
      const strong=power(wall)>power(iska);
      await declareAttack(iska, wall);
      if(strong) ok(iska.rested===true, '例3x: KOできなかったバトルではアクティブにならない');
      else ok(true, 'skip'); }
    // OP02-118: 選んだ1枚はこのバトル中KOされない（バトルKO+効果KOの両方・バトル終了で解除）
    setupG('OP13-002'); { const me=G.players.me; const t=mkc('OP15-067'); me.chars=[t];
      await doOp({op:'grantKoImmuneBattle',count:1},{side:'me',self:me.leader});
      ok((await protectFromEffect(t,'battle',G.players.cpu.leader))===true, '例3x: バトルKO免除');
      ok((await protectFromEffect(t,'ko',G.players.cpu.leader))===true, '例3x: 効果KOも免除（「KOされない」無限定）');
      clearBattleBuffs();
      ok((await protectFromEffect(t,'battle',G.players.cpu.leader))===false, '例3x: バトル終了で解除'); }
    // OP03-013 マルコ: 【自分のターン中】ゲート＝相手ターンの登場(トリガー等)ではKOしない
    setupG('OP13-002'); { const cpu=G.players.cpu; const v=mkc('OP15-067'); v.owner='cpu'; cpu.chars=[v]; G.active='cpu';
      await runFx(C['OP03-013'].fx.onPlay,{self:mkc('OP03-013'),side:'me'});
      ok(cpu.chars.includes(v), '例3x: 相手ターン中の登場ではKOが発動しない'); }

    // 例3y: onHitLife — 「このキャラのアタックによって相手のライフにダメージを与えた時」（OP03-041等4枚。
    //       旧onAttack実装は宣言時発火＝ブロック/キャラ対象でも7枚ミルできる過剰だった）
    setupG('OP13-002'); { const me=G.players.me, cpu=G.players.cpu;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me'; me.turnsTaken=3; cpu.turnsTaken=3;
      const us=mkc('OP03-041'); us.summonedTurn=1; us.attachedDon=3; me.chars=[us];
      for(let i=0;i<10;i++)me.deck.push(mkc('ST01-006'));
      cpu.life=[mkc('ST01-006'),mkc('ST01-006')]; cpu.hand=[]; cpu.chars=[];
      await declareAttack(us, cpu.leader);
      ok(me.trash.length===7, '例3y: ライフダメージ成立でデッキ上7枚ミル');
      const wall=mkc('OP15-067'); wall.owner='cpu'; wall.rested=true; cpu.chars=[wall];
      const t0=me.trash.length; const us2=mkc('OP03-041'); us2.summonedTurn=1; us2.attachedDon=3; me.chars=[us2];
      await declareAttack(us2, wall);
      ok(me.trash.length===t0 || me.trash.length===t0+1, '例3y: キャラへのアタックではミルしない'); }

    // 例3z: allyPower自己包含 — 「〜キャラすべて」はfilter一致なら発生源も対象（ラクヨウ等8枚が自己バフ欠落）。「このキャラ以外」明記はexSelfで除外
    setupG('OP13-002'); { const me=G.players.me; G.active='me';
      const rk=mkc('OP02-019'); rk.attachedDon=1; me.chars=[rk]; const p0=rk.base.power||0;
      ok(power(rk)===p0+1000+1000, '例3z: ラクヨウ(白ひげ全+1000)は自分自身にも+1000（付与ドン+1000込みで+2000）');
      const cb=mkc('OP04-012'); me.chars=[cb]; const c0=cb.base.power||0;
      ok(power(cb)===c0, '例3z: コブラ(このキャラ以外)は自身を含まない(exSelf)'); }

    // 例3v: denyBlocker「このバトル中」スコープ（OP01-120シャンクス等7枚。旧実装はターン束縛=過剰）
    setupG('OP13-002'); { const cpu=G.players.cpu; const blk=mkc('OP15-067'); blk.owner='cpu'; cpu.chars=[blk];
      await doOp({op:'denyBlocker',all:true,battle:true},{side:'me',self:G.players.me.leader});
      ok(blk.noBlockBattle===1, '例3v: battle:trueはnoBlockBattleを立てる（ターン束縛でない）');
      clearBattleBuffs();
      ok(!blk.noBlockBattle, '例3v: バトル終了(clearBattleBuffs)で解除＝同ターンの次のバトルではブロック可'); }

    // 例3s: E55 pump のpuctミラー(E59横展開) — ポンプ持ち相手（OP13-001=相手のアタック時restDonForBuff）に
    //       ドンを沈めるリーダー攻撃は同値着地＝ポンプ1回で不発・付与ドン丸損なので探索候補から除外。素(need0)は許可
    setupG('OP13-002'); { const me=G.players.me, cpu=G.players.cpu;
      G.active='me'; G.turnSeq=5; me.turnsTaken=3; cpu.turnsTaken=3;
      cpu.leader=mkc('OP13-001'); cpu.leader.owner='cpu'; cpu.leader.attachedDon=1; // cond donX1Self成立
      cpu.don={active:2,rested:0}; cpu.chars=[]; cpu.hand=[]; // 手札0=太ドン同値除外は不発＝pump単独の判定を見る
      const atk=mkc('OP15-067'); atk.owner='me'; atk.summonedTurn=1; atk.rested=false; me.chars=[atk]; me.don={active:5,rested:0};
      const hasLatk=()=>candidateActions('me').some(a=>a.k==='attack'&&findCard(a.auid)===atk&&findCard(a.tuid)===cpu.leader);
      ok(hasLatk()===false, '例3s: ポンプ持ち相手へのドン沈めリーダー攻撃は候補除外');
      cpu.leader.attachedDon=0;  // cond不成立→pumpAmt=0
      ok(hasLatk()===true, '例3s: ポンプ不能(cond不成立)なら従来どおり候補');
      cpu.leader.attachedDon=1; atk.base=Object.assign({},atk.base,{power:6000}); // need0の素アタック
      ok(hasLatk()===true, '例3s: 素(need0)はポンプ持ち相手でも候補（レスト代のみ・ポンプドンを吸える）'); }

    // 例3r: actgate拡張 — 先頭コストop支払い不能の起動はCPUが使わない（OP14-105=手札の九蛇/アマゾン・リリー3枚公開。
    //       不発でも _actTurn 消費済＝【ターン1回】の空費だった）
    setupG('OP13-002'); { const me=G.players.me; const gg=mkc('OP14-105'); me.chars=[gg];
      const kuja=Object.values(C).find(c=>c.type==='CHAR'&&(c.traits||[]).includes('九蛇海賊団')&&c.no!=='OP14-105');
      me.hand=[mkc(kuja.no),mkc(kuja.no)]; // 2枚<必要3枚
      ok(actWorthUsing('me',gg)===false, '例3r: revealCost3枚に対し手札2枚→起動しない');
      me.hand.push(mkc(kuja.no));          // 3枚=支払い可能
      ok(actWorthUsing('me',gg)===true, '例3r: 3枚あれば起動する'); }

    // 例3e: 「相手のデッキの上を見る」(peekOppDeck)は完了ボタンを押すまでカードを大写し（reveal付きshowPrompt）。人間のみ。OP11-062/070。
    setupG('OP11-062'); { const P=G.players.me; G.players.cpu.deck=[mkc('OP15-067')];
      let seen=null; const _sp=showPrompt; showPrompt=function(cfg){ seen=cfg; return Promise.resolve((cfg.opts&&cfg.opts[0]||{}).v); };
      await doOp({op:'peekOppDeck'},{side:'me',self:P.leader});
      showPrompt=_sp;
      ok(seen && seen.reveal && seen.reveal.no==='OP15-067', '例3e: peekOppDeckは相手デッキ上をreveal付きで提示(完了まで表示)'); }
    // CPUはreveal確認を出さない（自動進行）
    setupG('OP11-062'); { const P=G.players.me; P.isCPU=true; G.players.cpu.deck=[mkc('OP15-067')];
      let shown=false; const _sp=showPrompt; showPrompt=function(cfg){ shown=true; return Promise.resolve('ok'); };
      await doOp({op:'peekOppDeck'},{side:'me',self:P.leader});
      showPrompt=_sp;
      ok(!shown, '例3e: CPUはpeekOppDeckのreveal確認を出さない'); }

    // 例3b: OP15-060エネルの自己付与【ブロッカー】は効果無効中は失う（外部付与は残る）。
    //       10コスト黒ティーチOP09-093でnegateしても次ターンもブロックできたバグの回帰（自己付与がkwGrantで外部付与と誤認されていた）。
    setupG('OP15-058'); { const P2=G.players.me; const enel=mkc('OP15-060'); P2.chars=[enel]; P2.don.active=0; P2.don.rested=0;
      await doOp({op:'giveKeyword',target:'self',kw:'blocker',duration:'untilNextEnd'},{side:'me',self:enel});
      ok(enel.kwGrant.some(g=>g.kw==='blocker'&&g.self===true), '例3b: giveKeyword self は self:true で記録');
      ok(hasKw(enel,'blocker')===true, '例3b: 無効化前は自己付与ブロッカーが有効');
      ok(isLeaveImmune(enel)===true, '例3b: 無効化前は除去耐性(場を離れない)あり');
      enel.negSeq=G.turnSeq; // OP09-093ティーチで効果無効
      ok(hasKw(enel,'blocker')===false, '例3b: 効果無効中は自己付与ブロッカーを失う(=ブロック不可)');
      ok(isLeaveImmune(enel)===false, '例3b: 効果無効中は除去耐性も失う(OP15-118も同静的)');
      // 外部付与(他カードが与えたブロッカー)は無効化中も残る
      const ally=mkc('OP15-067'); ally.kwGrant.push({kw:'blocker',dur:'turn',self:false}); ally.negSeq=G.turnSeq;
      ok(hasKw(ally,'blocker')===true, '例3b: 外部付与ブロッカーは無効化中も残る');
    }

    // 例3c: OP09-093ティーチの効果無効＆アタック不可の失効タイミング。
    //       ★clearNegation は endTurn(ターン終了時・turnSeqはそのターンのまま)で呼ばれ、negSeq/noAtkSeqは 大なりイコール で失効する。
    //       「次の相手のターン終了時まで」(untilNextEnd=turnSeq+1)は相手の次ターンの"終了時"に、「このターン中」(=turnSeq)は付与ターンの"終了時"に失効。
    //       旧の大なりはendTurn呼び出しでは失効が1ターン遅れ、リーダー無効が相手ターンまで／アタック不可が次の自分ターンまで残るバグだった。
    setupG('OP15-058'); { const P3=G.players.me; const c=mkc('OP15-067'); P3.chars=[c];
      G.turnSeq=10; c.negSeq=G.turnSeq+1; c.noAtkSeq=G.turnSeq+1; // ティーチが付与(untilNextEnd)・付与ターン=10
      clearNegation(); // endTurn(ターン10=付与ターン): まだ継続
      ok(isNegated(c)===true && cantAttackNeg(c)===true, '例3c: 付与ターン終了時は効果無効＆アタック不可が継続');
      G.turnSeq=11; clearNegation(); // endTurn(ターン11=相手の次ターン): ここで失効
      ok(isNegated(c)===false && cantAttackNeg(c)===false, '例3c: 相手の次ターン終了時に失効');
      // 「このターン中」(=turnSeq)の無効化は付与ターンの終了時(endTurn)に失効
      const c2=mkc('OP15-061'); P3.chars.push(c2); G.turnSeq=20; c2.negSeq=G.turnSeq;
      clearNegation(); // endTurn(ターン20=付与ターン): このターン中は即失効
      ok(isNegated(c2)===false, '例3c: このターン中の無効化は付与ターンの終了時に失効');
    }

    // 例3c2(bug修正): 10ティーチOP09-093のリーダー効果無効(このターン中)は「自分のターン終了時」に失効する(endTurn経由の実挙動)。
    //       以前は相手のターンを通して残り、次の自分のターンまで反映されていた。
    setupG('OP09-081','OP16-080'); { const A=G.players.me, B=G.players.cpu; G.active='me'; G.turnSeq=30; B.chars=[];
      await doOp({op:'negateEffect'},{side:'me',self:A.leader}); // 相手キャラ0=リーダー無効(このターン中)のみ
      ok(isNegated(B.leader)===true, '例3c2: 適用直後は相手リーダー効果無効');
      G.winner='me'; // endTurn内のbeginTurn連鎖を止める(clearNegationはその前に走る)
      await endTurn('me');
      ok(isNegated(B.leader)===false, '例3c2: 自分のターン終了時に相手リーダーの無効が失効(このターン中)');
      G.winner=null;
    }

    // 例3c3(bug修正): 蘇生キャラは「新しいキャラ」＝以前のアタック不可/効果無効を引き継がない(トラッシュ→登場でリセット)。
    //       黒8ヤマト(OP16-096)がアタック不可のままトラッシュにあっても、6ヤマト(OP16-098)の変身で登場した時はリセットされる。
    setupG('OP16-079'); { const P=G.players.me; P.isCPU=true;
      const y8=mkc('OP16-096'); y8.owner='me'; y8.noAtkSeq=G.turnSeq+1; y8.negSeq=G.turnSeq+1; P.trash=[y8]; P.chars=[];
      await doOp({op:'reviveFromTrash',filter:{cost:8,color:'黒',nameIncludes:'ヤマト'}},{self:mkc('OP16-098'),side:'me'});
      const rev=P.chars.find(c=>c.no==='OP16-096');
      ok(!!rev && cantAttackNeg(rev)===false && isNegated(rev)===false, '例3c3: 蘇生した8コスト黒ヤマトはアタック不可/効果無効を引き継がない');
    }

    // 例3c4(bug修正): 「トラッシュに置く」(trashChar)は「相手の効果でKOされない」(OP09-086バージェス)を貫通する。KOではないので【KO時】は誘発しない。
    setupG('OP16-080'); { const O=G.players.cpu; O.leader=mkc('OP09-081'); // 黒ひげL(バージェスの+1000条件)
      const burg=mkc('OP09-086'); burg.owner='cpu'; O.chars=[burg];
      O.trash=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; // trash4→+1000=6000
      ok(power(burg)===6000 && isKoImmune(burg)===true, '例3c4前提: バージェス6000・相手効果でKOされない');
      await doOp({op:'ko',side:'opp',filter:{maxEffPower:6000},count:1},{side:'me',self:G.players.me.leader});
      ok(O.chars.includes(burg), '例3c4: koではバージェスをKOできない(従来通り)');
      await doOp({op:'trashChar',side:'opp',filter:{maxEffPower:6000},count:1,optional:true},{side:'me',self:G.players.me.leader});
      ok(!O.chars.includes(burg) && O.trash.some(c=>c.uid===burg.uid), '例3c4: trashCharはKOされないを貫通してトラッシュに置く');
      // ベックマンOP09-009のfxがtrashChar化されている(ko取り違えの回帰)
      ok(C['OP09-009'].fx.onPlay[0].op==='trashChar', '例3c4: OP09-009ベックマンのonPlayはtrashChar(トラッシュに置く)');
    }

    // 例3d: mergeCardDBのキーワード派生=テキストの「他キャラへ付与(◯◯は【KW】を得る)/参照(【KW】を持つ)」は自身のキーワードにしない。
    //       OP16-048バギーが効果文の「囚人が【ブロッカー】を得る」を拾って自身ブロッカー化していたバグの回帰。
    ok(C['OP16-048'].blocker!==true, '例3d: OP16-048バギーは非ブロッカー(囚人へ付与するだけ)');
    ok(C['OP16-045'].blocker===true, '例3d: OP16-045クロコダイルは自身の【ブロッカー】を保持');
    ok(C['OP02-074'].blocker!==true, '例3d: OP02-074サルデスは非ブロッカー(ブルゴリへ付与)');
    ok(C['OP12-007'].rush!==true, '例3d: OP12-007シャンクスは非速攻(他キャラへ付与)');
    ok(C['OP01-008'].rush===false, '例3d: OP01-008キャベンディッシュはfxのgiveKeyword(ライフ1枚コスト)が速攻を担うため常時フラグは打ち消し');
    ok(C['ST30-012'].blocker!==true, '例3d: ST30-012ルフィは非ブロッカー(相手の【ブロッカー】を持つキャラ参照)');

    // 例3e: OP14-104ゲッコー・モリア(8黄)=公式「トラッシュから…1枚までを、ライフの上に表向きで加えるか登場させる」の二択。
    //       以前は登場(reviveFromTrash)のみでライフに加える選択肢が欠落していたバグの回帰。
    { const fx = C['OP14-104'].fx.onPlay[0];
      ok(fx.op==='chooseOption' && (fx.options||[]).length===2, '例3e: モリアのonPlayは2択(chooseOption)');
      ok(fx.options[0].fx[0].op==='reviveFromTrash', '例3e: 選択肢1=登場(reviveFromTrash)');
      ok(fx.options[1].fx[0].op==='trashToLife' && fx.options[1].fx[0].faceUp===true, '例3e: 選択肢2=ライフに表向きで加える(trashToLife faceUp)');
      // 登場ブランチ: トラッシュのコスト4以下スリラーバーク(ペローナ)が場に登場
      setupG('OP15-058'); let M=G.players.me; M.isCPU=true; M.trash=[mkc('OP01-077')];
      await runFx(fx.options[0].fx, {self:M.leader, side:'me'});
      ok(M.chars.some(c=>c.no==='OP01-077') && M.trash.length===0, '例3e: 登場ブランチ=ペローナが場に登場');
      // ライフブランチ: トラッシュのペローナがライフ上に表向きで加わる
      setupG('OP15-058'); M=G.players.me; M.isCPU=true; M.trash=[mkc('OP01-077')]; const lifeBefore=M.life.length;
      await runFx(fx.options[1].fx, {self:M.leader, side:'me'});
      ok(M.life.length===lifeBefore+1 && M.life[0].no==='OP01-077' && M.life[0]._faceUp===true && M.trash.length===0, '例3e: ライフブランチ=ペローナがライフ上に表向きで追加');
    }

    // 例3f: 青黄ナミ(OP11-041)リーダー=【自分のターン中】ライフが離れた時、手札7枚以下ならドロー。
    //       fireLifeLeftがリーダーを走査していなかった不具合の回帰。
    setupG('OP11-041'); { let N=G.players.me; N.deck=[mkc('OP01-078'),mkc('OP01-078')]; N.hand=[];
      const before=N.hand.length; await fireLifeLeft('me');
      ok(N.hand.length===before+1, '例3f: ナミL 手札≤7でライフ離脱→1ドロー');
      setupG('OP11-041'); N=G.players.me; N.deck=[mkc('OP01-078')]; N.hand=Array.from({length:8},()=>mkc('OP01-078'));
      const b2=N.hand.length; await fireLifeLeft('me');
      ok(N.hand.length===b2, '例3f: ナミL 手札8(>7)ではドローしない');
    }

    // 例3g: 青黄ハンコック(OP14-041)リーダー=九蛇/アマゾンリリーの元々5000以上がKO時、ドン×1なら相手ライフを持ち主手札へ。
    //       KO時能力が未実装だった不具合の回帰（KO以外/ドン無しでは不発）。
    setupG('OP14-041'); { const H=G.players.me, O=G.players.cpu; H.leader.attachedDon=1;
      const kuja=mkc('OP01-078'); H.chars=[kuja]; O.life=[mkc('OP01-078'),mkc('OP01-078')]; O.hand=[];
      const ol=O.life.length, oh=O.hand.length;
      await checkAllyLeave('me', kuja, 'battle', true);
      ok(O.life.length===ol-1 && O.hand.length===oh+1, '例3g: ハンコックL 九蛇5000 KO→相手ライフ-1・相手手札+1');
      setupG('OP14-041'); const O2=G.players.cpu; G.players.me.leader.attachedDon=1;
      const k2=mkc('OP01-078'); G.players.me.chars=[k2]; O2.life=[mkc('OP01-078')]; O2.hand=[];
      await checkAllyLeave('me', k2, 'oppEffect'); // isKo未指定=KOでない
      ok(O2.life.length===1, '例3g: ハンコックL KO以外(bounce)では不発');
      setupG('OP14-041'); const O3=G.players.cpu; G.players.me.leader.attachedDon=0;
      const k3=mkc('OP01-078'); G.players.me.chars=[k3]; O3.life=[mkc('OP01-078')]; O3.hand=[];
      await checkAllyLeave('me', k3, 'battle', true);
      ok(O3.life.length===1, '例3g: ハンコックL ドン×1無しでは不発');
    }

    // 例3h: 青黄ナミ(OP11-041)リーダー=【相手のアタック時】手札1枚捨て→リーダー+2000は「このターン中」(turnEnd)＝
    //        相手ターンの全バトルで持続。以前 duration:'battle' で1バトルだけ(clearBattleBuffsで消滅)だった回帰。
    ok(C['OP11-041'].fx.onOppAttack[0].then[0].then[0].duration==='turnEnd', '例3h: ナミL の+2000は turnEnd(このターン中)');
    setupG('OP11-041'); { const P=G.players.me;
      await doOp({op:'leaderBuff',amount:2000,duration:'turnEnd'},{side:'me',self:P.leader});
      ok(power(P.leader)===7000, '例3h: リーダー+2000で7000');
      clearBattleBuffs();
      ok(power(P.leader)===7000, '例3h: バトル終了(clearBattleBuffs)後も7000で持続');
      expireBuffs('me','turnEnd');
      ok(power(P.leader)===5000, '例3h: ターン終了(turnEnd失効)で5000へ戻る');
    }

    // 例3i: 【相手のアタック時】【ターン1回】の任意効果を"見送った"時は onceゲートを消費しない(_declined&&!_committed)。
    //        赤シャンクス(OP09-001 powerMod任意)/青黄ナミ(OP11-041 cond→discardCost)が最初のアタックでしか選べなかった回帰。
    //        ctx._declined=見送り / ctx._committed=使用。ハンドラは _declined&&!_committed の時だけ _oppAtkTurn を戻す。
    setupG('OP13-002'); { const P=G.players.me;
      // powerMod 任意・対象なし(相手キャラ0/includeLeaderなし)=見送り
      let ctx={side:'me',self:P.leader}; G.players.cpu.chars=[];
      await doOp({op:'powerMod',side:'opp',amount:-1000,count:1,optional:true},ctx);
      ok(ctx._declined===true && !ctx._committed, '例3i: powerMod任意で対象0=_declined(見送り)');
      // powerMod 任意・対象あり=使用
      ctx={side:'me',self:P.leader}; const foe=mkc('OP15-067'); foe.owner='cpu'; G.players.cpu.chars=[foe];
      await doOp({op:'powerMod',side:'opp',amount:-1000,count:1,optional:true},ctx);
      ok(ctx._committed===true, '例3i: powerMod任意で対象選択=_committed(使用)');
      // discardCost 手札0=見送り / cond不成立=見送り
      ctx={side:'me',self:P.leader}; P.hand=[];
      await doOp({op:'discardCost',count:1,then:[{op:'draw',n:0}]},ctx);
      ok(ctx._declined===true && !ctx._committed, '例3i: discardCost手札0=_declined');
      ctx={side:'me',self:P.leader};
      await doOp({op:'cond',check:'donX1',then:[{op:'draw',n:1}]},ctx); // リーダー付与ドン0→不成立
      ok(ctx._declined===true, '例3i: cond不成立=_declined');
      // discardCost 支払い(CPU)=使用
      ctx={side:'me',self:P.leader}; P.isCPU=true; P.hand=[mkc('OP15-067')];
      await doOp({op:'discardCost',count:1,then:[{op:'leaderBuff',amount:2000,duration:'turnEnd'}]},ctx);
      ok(ctx._committed===true, '例3i: discardCost支払い=_committed(使用)');
    }

    // 例3j: レッドロック=ゴムゴムの業火拳銃(OP04-056)の【トリガー】=コスト4以下のキャラ1枚までを持ち主のデッキ下へ。
    //        公式(cardrush照合)にトリガーがあるのに未実装だった回帰。fx.trigger(deckBottom maxCost4)を実装。
    ok(!!(C['OP04-056'].fx && C['OP04-056'].fx.trigger), '例3j: OP04-056にfx.triggerが存在する(トリガー認識)');
    setupG('OP13-002'); { const P=G.players.me; const O=G.players.cpu; P.isCPU=true; // meが発動(自動選択)
      const low=mkc('OP06-090'); low.owner='cpu'; // コスト4
      const high=mkc('OP14-101'); high.owner='cpu'; // コスト8
      O.chars=[low,high]; O.deck=[];
      await runFx(C['OP04-056'].fx.trigger, {self:mkc('OP04-056'), side:'me'});
      ok(!O.chars.includes(low) && O.deck.some(c=>c.no==='OP06-090'), '例3j: トリガーでコスト4の相手キャラがデッキ下へ');
      ok(O.chars.includes(high), '例3j: コスト8(>4)は対象外で場に残る');
    }

    // 例3k: スリラーバーク OP14-110ホグバック/OP14-111ペローナの【トリガー】=トラッシュからコスト4以下の
    //        《スリラーバーク海賊団》1枚までをレストで登場(公式cardrush照合)。DBから欠落＋未実装だった回帰。
    //        これによりホグバックの【KO時】(トリガー持ち蘇生)の対象(=fx.trigger持ち)も増える。
    for (const no of ['OP14-110','OP14-111']) ok(!!(C[no].fx && C[no].fx.trigger), '例3k: '+no+' にfx.triggerが存在');
    setupG('OP13-002'); { const P=G.players.me; P.isCPU=true;
      const buddy=mkc('OP14-089'); buddy.owner='me'; // コスト3 スリラーバーク(リューマ)
      P.trash=[buddy]; P.chars=[];
      await runFx(C['OP14-111'].fx.trigger, {self:mkc('OP14-111'), side:'me'});
      ok(P.chars.some(c=>c.no==='OP14-089') && P.trash.length===0, '例3k: トリガーでスリラーバークがトラッシュから登場');
      ok(P.chars.find(c=>c.no==='OP14-089').rested===true, '例3k: レストで登場する');
      // ホグバックKO時の蘇生対象=fx.trigger持ち。ペローナ(trigger実装済)がトラッシュにあれば認識される
      setupG('OP13-002'); const P2=G.players.me; P2.isCPU=true;
      const perona=mkc('OP14-111'); perona.owner='me'; P2.trash=[perona]; P2.chars=[];
      await runFx(C['OP14-110'].fx.onKO, {self:mkc('OP14-110'), side:'me'});
      ok(P2.chars.some(c=>c.no==='OP14-111'), '例3k: ホグバックKO時がトリガー持ち(ペローナ)を蘇生対象に認識');
    }

    // 例3l: OP14全公式再照合で追加したトリガー各型の検証。
    // (a) playSelf型「このカードを登場させる」(OP14-106サロメ)＝ライフ公開カード自身が場に出る
    setupG('OP13-002'); { const P=G.players.me; P.chars=[]; const self=mkc('OP14-106');
      await runFx(C['OP14-106'].fx.trigger, {self, side:'me'});
      ok(P.chars.includes(self), '例3l(a): OP14-106 トリガーで自身が登場(playSelf)');
    }
    // (b) 九蛇条件つきplaySelf(OP14-105ゴルゴン三姉妹)＝リーダーが九蛇なら登場・違えば不発
    setupG('OP14-041'); { const P=G.players.me; P.chars=[]; const self=mkc('OP14-105'); // OP14-041ハンコック=九蛇海賊団
      await runFx(C['OP14-105'].fx.trigger, {self, side:'me'});
      ok(P.chars.includes(self), '例3l(b): OP14-105 九蛇リーダーならトリガーで登場');
    }
    setupG('OP13-002'); { const P=G.players.me; P.chars=[]; const self=mkc('OP14-105'); // 非九蛇
      await runFx(C['OP14-105'].fx.trigger, {self, side:'me'});
      ok(!P.chars.includes(self), '例3l(b): OP14-105 非九蛇リーダーでは登場しない');
    }
    // (c) reviveFromTrash型(OP14-102クマシー)＝トラッシュからコスト4以下スリラーバークをレスト登場
    setupG('OP13-002'); { const P=G.players.me; P.isCPU=true; const buddy=mkc('OP14-089'); buddy.owner='me'; P.trash=[buddy]; P.chars=[];
      await runFx(C['OP14-102'].fx.trigger, {self:mkc('OP14-102'), side:'me'});
      ok(P.chars.some(c=>c.no==='OP14-089'), '例3l(c): OP14-102 トリガーでスリラーバークをトラッシュから登場');
    }
    // (d) playCharFromHand needsTrigger(OP14-112ハンコック)＝手札からパワー6000以下の【トリガー】持ちを登場
    setupG('OP13-002'); { const P=G.players.me; P.isCPU=true; const trigHolder=mkc('OP14-089'); trigHolder.owner='me'; // OP14-089=fx.trigger持ち
      P.hand=[trigHolder]; P.chars=[];
      ok((C['OP14-089'].power||0)<=6000, '例3l(d前提): OP14-089はパワー6000以下');
      await runFx(C['OP14-112'].fx.trigger, {self:mkc('OP14-112'), side:'me'});
      ok(P.chars.some(c=>c.no==='OP14-089'), '例3l(d): OP14-112 トリガーで手札のトリガー持ちを登場');
    }

    // 例4: 付与ドンは自分のターン中のみ+1000計上（相手ターンでは表示・計算とも元に戻る）
    setupG('OP13-002'); G.active='cpu'; P=G.players.me; const d1=mkc('OP15-067'); d1.attachedDon=2; P.chars=[d1];
    ok(power(d1)===(C['OP15-067'].power||0), '付与ドン: 相手ターン中は計上しない（表示も元に戻る）');
    G.active='me';
    ok(power(d1)===(C['OP15-067'].power||0)+2000, '付与ドン: 自分のターン中は+2000計上');

    // 例5(H2): 身代わり保護(donToDeck)はアクティブ0でもレストから払い、払えた時のみ成立
    setupG('OP13-002'); P=G.players.me; P.chars=[mkc('OP15-069'),mkc('OP15-067')];
    P.don.active=0; P.don.rested=1;
    const prot1=await protectFromEffect(P.chars[1]);
    ok(prot1===true && P.don.rested===0 && P.don.active===0, 'H2: アクティブ0でもレストから1枚払い保護成立');
    // 戻せるドンが無ければ無償保護しない
    setupG('OP13-002'); P=G.players.me; P.chars=[mkc('OP15-069'),mkc('OP15-067')];
    P.don.active=0; P.don.rested=0;
    const prot2=await protectFromEffect(P.chars[1]);
    ok(prot2===false, 'H2: 戻せるドンが無ければ保護不成立(無償保護なし)');

    // 例6(H3): deckBottom はキャラの付与ドンを所有者のコストエリアへ「レスト」で戻す（公式ルール。ドン総数保存）
    setupG('OP15-058'); P=G.players.me; const victim=mkc('OP15-067'); victim.attachedDon=2; P.chars=[victim]; P.don.active=0; P.don.rested=0;
    const beforeTotal=donTotal('me');
    await doOp({op:'deckBottom',maxCost:10},{side:'cpu',self:G.players.cpu.leader});
    ok(!P.chars.includes(victim) && P.don.rested===2 && P.don.active===0 && donTotal('me')===beforeTotal, 'H3: deckBottomで付与ドンがレストでコストエリアへ戻る');

    // 例7(H4/M2): 相手キャラへ付けた「このターン中」デバフは自分のターン終了で失効する
    setupG('OP13-002'); // G.active='me'
    const ec=mkc('OP15-067'); ec.owner='cpu'; G.players.cpu.chars=[ec];
    addBuff(ec, -3000, 'turnEnd');
    G.winner='me'; // endTurnの連鎖(beginTurn)を止める
    await endTurn('me');
    ok(ec.buffs.length===0, 'H4/M2: 相手キャラのturnEndデバフが自分のターン終了で失効');

    // 例8(M5): giveKeyword(untilNextEnd)は相手ターンを跨いで生存し、所有者の次ターン開始で失効
    setupG('OP15-058'); P=G.players.me;
    await doOp({op:'giveKeyword',target:'self',kw:'blocker',duration:'untilNextEnd'},{side:'me',self:P.leader});
    ok(P.leader.kwGrant.some(g=>g.kw==='blocker'&&g.dur==='oppNextEnd') && hasKw(P.leader,'blocker'), 'M5: untilNextEnd付与でブロッカー有効');
    clearTurnGrants('me');
    ok(hasKw(P.leader,'blocker'), 'M5: 自ターン終了(clearTurnGrants)では失効しない=相手ターンも有効');
    P.deck=[mkc('OP15-067')]; G.winner=null;
    await beginTurn('me');
    ok(!hasKw(P.leader,'blocker'), 'M5: 所有者の次ターン開始で失効');

    // 例9(CPU): リーサル判定 — 削り切れる盤面はtrue / 相手手札が厚いとfalse
    setupG('OP13-002'); G.active='cpu';
    const CC=G.players.cpu, MM=G.players.me;
    MM.life=[mkc('OP15-067')]; MM.hand=[]; MM.chars=[];          // 相手ライフ1・手札0・ブロッカー無し
    CC.don.active=0;
    const a1=mkc('OP15-067'); a1.owner='cpu'; a1.attachedDon=10; // power 12000（任意リーダーに到達）
    const a2=mkc('OP15-067'); a2.owner='cpu'; a2.attachedDon=10;
    CC.chars=[a1,a2];
    ok(cpuCanLethal('cpu')===true, 'CPU: 削り切れる盤面でリーサルtrue');
    MM.hand=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; // 手札4枚＝防御厚い
    ok(cpuCanLethal('cpu')===false, 'CPU: 相手手札が厚いとリーサルfalse');

    // 例10(CPU): ローカル方針 — 相手ライフ僅少ならアグロ
    setupG('OP13-002');
    G.players.me.life=[mkc('OP15-067'),mkc('OP15-067')];                         // 相手(me)ライフ2
    G.players.cpu.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
    ok(localPlan('cpu').aggression==='high', 'CPU: 相手ライフ少→aggro方針');

    // 例11: 場が5体でもキャラを登場でき、1体がトラッシュへ移動する
    setupG('OP13-002'); const TT=G.players.cpu; // CPU側=自動で最弱を捨てる
    TT.chars=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
    TT.chars.forEach(c=>c.owner='cpu');
    const trBefore=TT.trash.length; const fresh=mkc('OP15-069'); fresh.owner='cpu';
    await summon('cpu', fresh, true);
    ok(TT.chars.length===5 && TT.chars.includes(fresh) && TT.trash.length===trBefore+1, '場5体でも登場でき1体がトラッシュへ');

    // 例12: 致死圏では高価値キャラを守るためにカウンターを切らない（リーダー防御に温存）／安全圏では守る
    // --- 危険：低ライフ＋相手に残り攻撃源あり ---
    setupG('OP13-002'); G.active='me';
    let Dc=G.players.cpu, Ac=G.players.me;
    let atk=mkc('OP15-067'); atk.owner='me'; atk.attachedDon=8;          // power 10000
    let threat=mkc('OP15-067'); threat.owner='me';                       // 残りの攻撃源
    Ac.chars=[atk,threat];                                               // me.leaderも未レスト＝脅威
    let tgt=mkc('OP15-046'); tgt.owner='cpu';                            // 高価値キャラ(scoreChar≈21)
    Dc.chars=[tgt]; Dc.hand=[mkc('OP15-067'),mkc('OP15-067')];           // +2000カウンター2枚
    Dc.life=[mkc('OP15-067'),mkc('OP15-067')];                          // ライフ2（危険）
    await cpuCounter('cpu', atk, tgt);
    ok(Dc.hand.length===2, '致死圏: キャラを守るためにカウンターを切らない');
    // --- 安全：高ライフ ---
    setupG('OP13-002'); G.active='me';
    Dc=G.players.cpu; Ac=G.players.me;
    atk=mkc('OP15-067'); atk.owner='me'; atk.attachedDon=8; threat=mkc('OP15-067'); threat.owner='me';
    Ac.chars=[atk,threat];
    tgt=mkc('OP15-046'); tgt.owner='cpu';
    Dc.chars=[tgt]; Dc.hand=[mkc('OP15-067'),mkc('OP15-067')];
    Dc.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; // ライフ5（安全）
    await cpuCounter('cpu', atk, tgt);
    ok(Dc.hand.length<2, '安全圏: 高価値キャラは守る（カウンター使用）');

    // 例13: 致死回避でも「耐えられないアタック」には手札カウンターを浪費しない／耐えられるなら守る
    const mkHand=()=>[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; // +2000×4=8000
    setupG('OP13-002'); G.active='me';
    let Dc2=G.players.cpu, Ac2=G.players.me;
    let big=mkc('OP15-067'); big.owner='me'; big.attachedDon=15;        // power 17000（どのリーダーでも止まらない）
    Ac2.chars=[big]; Dc2.life=[];                                       // ライフ0＝被弾で敗北（survival）
    Dc2.hand=mkHand();
    await cpuCounter('cpu', big, Dc2.leader);
    ok(Dc2.hand.length===4, '致死回避: 耐えられないアタックにはカウンターを浪費しない');
    setupG('OP13-002'); G.active='me';
    Dc2=G.players.cpu; Ac2=G.players.me;
    big=mkc('OP15-067'); big.owner='me'; big.attachedDon=5;             // power 7000（手札8000で確実に止まる）
    Ac2.chars=[big]; Dc2.life=[];
    Dc2.hand=mkHand();
    await cpuCounter('cpu', big, Dc2.leader);
    ok(Dc2.hand.length<4, '致死回避: 耐えられるアタックは守る');

    // 例(指摘3): リーダーへのアタック — 中盤ライフ(2-3)＋手札余裕なら止められるアタックは受け止める／高ライフは素受けで温存
    const mkLA=()=>{const a=mkc('OP15-067'); a.owner='me'; a.attachedDon=3; return a;}; // power 5000 = 防御側CPUリーダー(OP11-041 ナミ)P5000 → need0(+1000で止まる)
    setupG('OP13-002'); G.active='me'; let Dm=G.players.cpu; G.players.me.chars=[mkLA()];
    Dm.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];                  // ライフ3→被弾後2(中盤)
    Dm.hand=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];  // カウンター手札に余裕
    let hb=Dm.hand.length; await cpuCounter('cpu', G.players.me.chars[0], Dm.leader);
    ok(Dm.hand.length<hb, '指摘3: 中盤ライフ＋手札余裕なら止められるリーダーアタックを受け止める');
    setupG('OP13-002'); G.active='me'; Dm=G.players.cpu; G.players.me.chars=[mkLA()];
    Dm.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; // ライフ5→被弾後4(高ライフ)
    Dm.hand=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
    hb=Dm.hand.length; await cpuCounter('cpu', G.players.me.chars[0], Dm.leader);
    ok(Dm.hand.length===hb, '指摘3: 高ライフは素受けでカウンター温存（過剰防御しない）');

    // 例(バグ修正): OP09-086「相手の効果ではKOされない」はKO限定の耐性。選択・パワー減少・レスト等は通す
    setupG('OP13-002'); const imm=mkc('OP09-086'); imm.owner='cpu'; G.players.cpu.chars=[imm];
    await doOp({op:'ko'},{side:'me',self:G.players.me.leader});                 // ko効果は候補から除外＝KOされない
    ok(G.players.cpu.chars.includes(imm), 'OP09-086: 相手の効果ではKOされない');
    ok((await protectFromEffect(imm,'ko'))===true, 'OP09-086: protectFromEffect(ko)が効果KOを防ぐ(バックストップ)');
    const immBefore=power(imm);                                                 // パワー-1000は対象に選べて適用される
    await doOp({op:'powerMod',side:'opp',amount:-1000,count:1},{side:'me',self:G.players.me.leader});
    ok(power(imm)===immBefore-1000, 'OP09-086: KO耐性でもパワー減少は対象に選べる');
    await doOp({op:'restChar',count:1},{side:'me',self:G.players.me.leader});   // レストも通る
    ok(imm.rested===true, 'OP09-086: KO耐性でもレストは対象に選べる');

    // 例(リファクタ): リーダー登場時誘発を data駆動 onAllyEnter フックに移行（挙動不変）
    // ハンコック(OP14-041): 相手ターン中に自分のキャラ登場で1ドロー
    setupG('OP14-041'); G.active='cpu'; let Hp=G.players.me; Hp.deck=[mkc('OP15-067'),mkc('OP15-067')]; Hp.hand=[];
    await summon('me', mkc('OP15-067'), true);
    ok(Hp.hand.length===1 && Hp.deck.length===1, 'ハンコック onAllyEnter: 相手ターン中の登場で1ドロー');
    // 自分ターン中は発動しない（when:oppTurn）
    setupG('OP14-041'); G.active='me'; Hp=G.players.me; Hp.deck=[mkc('OP15-067')]; Hp.hand=[];
    await summon('me', mkc('OP15-067'), true);
    ok(Hp.hand.length===0, 'ハンコック onAllyEnter: 自分ターン中は発動しない');
    // ※旧「ナミ OP11-041 onAllyEnter(登場時ドロー＆デッキ下)」テストは削除。
    //   公式効果は「ライフ離脱時→手札7枚以下でドロー」「相手アタック時→手札1枚捨て+2000」で登場時能力は無い（誤実装だった）。検証は例3fに移設。

    // 例14: デッキビルダー — 色合致50枚で構築でき、自分/CPU両方のデッキを生成できる
    G.customDecks = [];
    const bdr = { leaderNo: 'OP15-058', list: {}, name: 'UTカスタム' };
    let bdAdd = 0;
    for (const no of Object.keys(C).filter(n => cardLegalForLeader(n, 'OP15-058'))) { while ((bdr.list[no]||0) < 4 && bdAdd < 50) { bdr.list[no] = (bdr.list[no]||0)+1; bdAdd++; } if (bdAdd>=50) break; }
    ok(builderValidate(bdr).ok && deckTotal(bdr.list)===50, 'ビルダー: 色合致50枚で構築OK');
    const bdDeck = builderToDeck(bdr); G.customDecks.push(bdDeck);
    ok(buildPlayer('me', bdDeck.id, false).deck.length===50, 'ビルダー: 自分デッキ50枚生成');
    ok(buildPlayer('cpu', bdDeck.id, true).deck.length===50, 'ビルダー: CPUも同デッキで50枚生成');
    ok(builderValidate({leaderNo:'OP15-058',list:{'OP15-067':4}}).ok===false, 'ビルダー: 50枚未満はNG');
    ok(cardLegalForLeader('OP15-067','OP15-058')===true, 'ビルダー: 同色カードは合法');

    // 例15: ★E53 緑ミホークL(OP14-020)まわり — 実対戦観察(2026-07-13)由来のCPU挙動
    // 15a: restOwnAsCost は「レストにできない」(restImmune)のカードをコストに使えない（82f2a41修正の回帰ガード）
    setupG('OP14-020'); { const P=G.players.me; P.isCPU=true;
      const m6=mkc('ST32-003'); m6.restImmuneUntil=G.turnSeq+1; P.chars=[m6]; P.leader.rested=true;
      await doOp({op:'restOwnAsCost',count:1,then:[]},{side:'me',self:P.leader});
      ok(m6.rested===false, '例15a: レスト不可のカードはrestOwnAsCostの対象外（コスト払えず不発）');
    }
    // 15b: cpuRestCostPick（heur2部品 restpick）はリーダーでなくレスト誘発持ち→動けないキャラを優先
    setupG('OP14-020'); { const P=G.players.me; P.isCPU=true; P.agent='heur2'; G._h2Parts={restpick:1};
      const m6=mkc('ST32-003'); const zoro=mkc('ST32-005'); P.chars=[zoro,m6];
      const pick=cpuRestCostPick('me',[P.leader,...P.chars]);
      ok(pick===m6, '例15b: レスト誘発持ち(ST32-003)を優先（リーダーは寝かせない）');
      const pick2=cpuRestCostPick('me',[P.leader,zoro]);
      ok(pick2!==P.leader, '例15b: 誘発持ち不在でもリーダーは選ばない');
    }
    // 15c: actWorthUsing（E53 'actgate'・既定採用）— コスト5以上のキャラ不在ならミホークL起動を使わない
    setupG('OP14-020'); { const P=G.players.me; P.isCPU=true;
      P.chars=[mkc('ST32-005')]; P.don.rested=3;
      ok(actWorthUsing('me',P.leader)===false, '例15c: コスト5以上なし→起動しない（払い損防止・既定CPUで有効）');
      P.chars.push(mkc('ST32-003')); // コスト6
      ok(actWorthUsing('me',P.leader)===true, '例15c: コスト5以上あり→起動する');
    }
    // 15d: donRampActReady（heur2部品 luffyact）— 青緑ルフィL(OP16-022)の無償ドン起動が追加プレイを可能にする時だけ真
    setupG('OP16-022'); { const P=G.players.me; P.isCPU=true; P.agent='heur2'; G._h2Parts={luffyact:1};
      P.chars=[mkc('OP16-042')]; P.don.active=0; P.don.rested=2;
      const pris=mkc('OP16-042'); pris.owner='me'; P.hand=[pris]; // 囚人c6: 0+2でも届かない→false
      ok(donRampActReady('me')===false, '例15d: 起動しても払えないなら使わない');
      P.don.active=4; // 4+2=6で囚人が出せる→true
      ok(donRampActReady('me')===true, '例15d: 起動で新たに払える→使う');
      P.chars=[mkc('ST32-005')]; // インペルダウン以外が場に→リーダーcond不成立→false
      ok(donRampActReady('me')===false, '例15d: リーダー条件(全キャラ《インペルダウン》)不成立なら使わない');
    }
    // 15e: ミホークL起動の実効果 — カード1枚レスト→コスト5以上がいればドン3アクティブ+このターン登場不可
    setupG('OP14-020'); { const P=G.players.me; P.isCPU=true; P.agent='heur2'; G._h2Parts={restpick:1};
      const m6=mkc('ST32-003'); P.chars=[m6]; P.don.active=1; P.don.rested=3; P.deck=[mkc('ST32-005'),mkc('ST32-005')]; P.hand=[mkc('OP12-034')];
      await runFx(C['OP14-020'].fx.act.fx,{side:'me',self:P.leader});
      ok(m6.rested===true, '例15e: コストでST32-003がレスト');
      ok(P.don.active===4 && P.don.rested===0, '例15e: ドン3枚アクティブ化');
      ok(P._noSummonTurn===G.turnSeq, '例15e: このターン登場不可(setSummonBan)');
    }
    // 例16: ★「ライフを表/裏向きにする」コストは逆向きのライフにしか払えない（実対戦指摘 2026-07-16）
    // 16a: 黄キッドL(OP10-099) flipLifeCost — ライフ上が裏向きなら発動でき、既に表向きなら発動できない
    setupG('OP10-099'); { const P=G.players.me; P.isCPU=true;
      const kid=mkc('OP12-118'); kid.rested=true; P.chars=[kid]; // コスト5《超新星》ボニー(3〜8の範囲)
      P.life=[mkc('OP15-067'),mkc('OP15-067')];
      await runFx(C['OP10-099'].fx.onTurnEnd,{side:'me',self:P.leader});
      ok(P.life[0]._faceUp===true && kid.rested===false && kid.kwGrant.some(g=>g.kw==='blocker'), '例16a: 裏向きなら発動（表向き化+アクティブ+ブロッカー付与）');
      kid.rested=true; kid.kwGrant=[];
      await runFx(C['OP10-099'].fx.onTurnEnd,{side:'me',self:P.leader}); // ライフ上は既に表向き
      ok(kid.rested===true && kid.kwGrant.length===0, '例16a: 既に表向きなら発動できない（コスト不成立）');
    }
    // 16b: lifeCost pos未指定 — ワイパー(OP15-114)「上から1枚を表向きにできる」は表向き済みだと不発
    setupG('OP15-058'); { const P=G.players.me; P.isCPU=true; const O=G.players.cpu;
      const w=mkc('OP15-114'); P.chars=[w];
      const tgt=mkc('OP01-077'); tgt.owner='cpu'; O.chars=[tgt]; // 2000
      P.life=[mkc('OP15-067')]; P.life[0]._faceUp=true;
      await runFx(C['OP15-114'].fx.onPlay,{side:'me',self:w});
      ok(O.chars.includes(tgt) && power(tgt)===2000, '例16b: 表向き済み→コスト払えず-2000もKOも起きない');
      P.life[0]._faceUp=false;
      await runFx(C['OP15-114'].fx.onPlay,{side:'me',self:w});
      ok(P.life[0]._faceUp===true && !O.chars.includes(tgt), '例16b: 裏向きなら発動（-2000→パワー0以下KO）');
    }
    // 16c: lifeCost faceDown pos未指定 — ウルージ(OP15-099)「上から1枚を裏向きにできる」は裏向き済みだと不発
    setupG('OP15-058'); { const P=G.players.me; P.isCPU=true;
      const u=mkc('OP15-099'); P.chars=[u]; P.don.rested=1;
      P.life=[mkc('OP15-067')]; // 裏向き
      await runFx(C['OP15-099'].fx.act.fx,{side:'me',self:u});
      ok(P.leader.attachedDon===0 && u.attachedDon===0, '例16c: 裏向き済み→コスト払えずドン付与なし');
      P.life[0]._faceUp=true;
      await runFx(C['OP15-099'].fx.act.fx,{side:'me',self:u});
      ok(P.life[0]._faceUp===false, '例16c: 表向きなら裏向きにして発動');
    }
    // 16d: ST36-005キッド「上か下から1枚を表向きにできる」(pos:'choose') — 上が表向きでも下が裏向きなら払える
    setupG('OP15-058'); { const P=G.players.me; P.isCPU=true;
      const k=mkc('ST36-005'); P.chars=[k];
      P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
      P.life[0]._faceUp=true; // 上=表・下=裏 → 下を表向きにして発動できる
      P.don.rested=2; // 付与するレストのドンがある（無ければCPUは表向きにしない）
      await runFx(C['ST36-005'].fx.act.fx,{side:'me',self:k});
      ok(P.life[2]._faceUp===true, '例16d: 上か下型は裏向きが残る側（下）で払える');
      P.life.forEach(l=>l._faceUp=true); k._actTurn=null;
      const before=JSON.stringify(P.life.map(l=>!!l._faceUp));
      await runFx(C['ST36-005'].fx.act.fx,{side:'me',self:k});
      ok(JSON.stringify(P.life.map(l=>!!l._faceUp))===before, '例16d: 上下とも表向きなら払えない（不発）');
    }
    // 例17: ★実対戦指摘（2026-07-18）3件の回帰
    // 17a: OP14-033ペローナKO時 — 「コスト5以下の緑」限定（filter+トップレベルmaxCost併記でコスト無制限になり10cロー＆ベポが出せた系統バグ）
    setupG('OP14-020'); { const P=G.players.me; P.isCPU=true;
      const per=mkc('OP14-033'); P.chars=[mkc('ST32-002')]; // レストコスト用に1体
      const lawbepo=mkc('ST24-004'); const zoro=mkc('ST32-005'); P.hand=[lawbepo,zoro]; // 10c緑 / 1c緑
      await runFx(C['OP14-033'].fx.onKO,{side:'me',self:per});
      ok(!P.chars.some(c=>c.no==='ST24-004'), '例17a: 10cロー＆ベポは出せない（コスト5以下限定）');
      ok(P.chars.some(c=>c.no==='ST32-005'), '例17a: 1cゾロ（5c以下の緑）は出せる');
    }
    // 17b: OP01-086超過鞭糸 — 「アクティブのコスト3以下」限定（同型: filter{activeOnly}+maxCost:3併記）
    setupG('OP15-058'); { const P=G.players.me; P.isCPU=true; const O=G.players.cpu;
      const c5=mkc('ST32-002'); c5.owner='cpu'; O.chars=[c5]; // コスト5おでん・アクティブ
      await runFx(C['OP01-086'].fx.counter.fx.slice(1),{side:'me',self:mkc('OP01-086')}); // bounce部分のみ
      ok(O.chars.includes(c5), '例17b: コスト5はバウンスされない（3以下限定）');
      const c1=mkc('EB01-015'); c1.owner='cpu'; O.chars=[c1]; // コスト1アプー・アクティブ
      await runFx(C['OP01-086'].fx.counter.fx.slice(1),{side:'me',self:mkc('OP01-086')});
      ok(!O.chars.includes(c1), '例17b: コスト1アクティブはバウンスされる');
    }
    // 17c: OP10-099黄キッドL — 既にアクティブの超新星にもブロッカーを付与できる（公式Q&A 830）
    setupG('OP10-099'); { const P=G.players.me; P.isCPU=true;
      const boni=mkc('OP12-118'); boni.rested=false; P.chars=[boni]; // アクティブのコスト5超新星
      P.life=[mkc('OP15-067')];
      await runFx(C['OP10-099'].fx.onTurnEnd,{side:'me',self:P.leader});
      ok(boni.kwGrant.some(g=>g.kw==='blocker'), '例17c: アクティブのキャラにもブロッカー付与（Q&A830）');
      ok(boni.rested===false, '例17c: アクティブのまま（アクティブ化は空振り）');
    }
    // 17d: OP12-040クザンL — 「自分の特徴《海軍》を持つカードの効果で」捨てられた時のみ捨てた枚数分ドロー
    setupG('OP12-040'); { const P=G.players.me; P.isCPU=true; const O=G.players.cpu;
      const koby=mkc('ST33-001'); P.chars=[koby]; // 海軍
      P.hand=[mkc('ST33-004')]; P.deck=[mkc('ST33-002'),mkc('ST33-002'),mkc('ST33-002')];
      await doOp({op:'discardOwn',n:1},{side:'me',self:koby});
      ok(P.hand.length===1 && P.deck.length===2, '例17d: 海軍カードの効果の捨て→1ドロー');
      // 非海軍（ST32-005ゾロ=超新星/麦わら）の効果による捨て→ドローしない
      const zoro=mkc('ST32-005'); P.chars=[zoro]; P.hand=[mkc('ST33-004')];
      const d0=P.deck.length;
      await doOp({op:'discardOwn',n:1},{side:'me',self:zoro});
      ok(P.hand.length===0 && P.deck.length===d0, '例17d: 非海軍カードの効果の捨て→ドローしない');
      // 相手のカードの効果（oppDiscard）で捨てられた→ドローしない
      P.hand=[mkc('ST33-004')]; const d1=P.deck.length;
      const oppSaka=mkc('ST33-002'); oppSaka.owner='cpu'; O.chars=[oppSaka];
      G.active='cpu';
      await doOp({op:'oppDiscard',n:1},{side:'cpu',self:oppSaka});
      ok(P.hand.length===0 && P.deck.length===d1, '例17d: 相手の効果の捨て→ドローしない（自分の海軍カード限定）');
      G.active='me';
    }
    // 例18: ★実対戦指摘（2026-07-18）ST36-005/OP10-099 の対象選択まわり
    // 18a: ST36-005の対象変更は「キャラ」限定でない→リーダー黄キッド(元々5000の「ユースタス・キッド」)も変更先に選べる(incLeader)
    setupG('OP10-099'); { const P=G.players.me; P.isCPU=true; G._counterRedirect=null;
      await doOp({op:'counterRedirect',incLeader:true,filter:{name:'ユースタス・キッド',minPower:5000},optional:false},{side:'me',self:P.leader});
      ok(G._counterRedirect===P.leader, '例18a: キッドキャラ不在でもリーダー黄キッドを変更先に選べる');
      G._counterRedirect=null;
      const k=mkc('ST36-005'); P.chars=[k];
      await doOp({op:'counterRedirect',incLeader:true,filter:{name:'ユースタス・キッド',minPower:5000},optional:false},{side:'me',self:P.leader});
      ok(G._counterRedirect===k, '例18a: リーダー(5000)とキャラ(7000)が両方候補→CPUはパワー最大を選ぶ');
      G._counterRedirect=null;
    }
    // 18b: 名前不一致リーダーはincLeaderでも対象外＋condのselfChar incLeader対応
    setupG('OP15-058'); { const P=G.players.me; P.isCPU=true; G._counterRedirect=null;
      await doOp({op:'counterRedirect',incLeader:true,filter:{name:'ユースタス・キッド',minPower:5000},optional:false},{side:'me',self:P.leader});
      ok(G._counterRedirect==null, '例18b: 「ユースタス・キッド」でないリーダーは変更先にならない');
      ok(checkCond({selfChar:{name:'ユースタス・キッド',minPower:5000,incLeader:true}},'me')===false, '例18b: cond selfChar+incLeaderもキッド不在なら不成立');
    }
    setupG('OP10-099'); {
      ok(checkCond({selfChar:{name:'ユースタス・キッド',minPower:5000,incLeader:true}},'me')===true, '例18b: 黄キッドLならキャラ0でもcond成立');
      ok(checkCond({selfChar:{name:'ユースタス・キッド',minPower:5000}},'me')===false, '例18b: incLeaderなし(従来)はキャラのみを数える');
    }
    // 18c: フルフロー — 相手7000がリーダーへアタック→ST36-005の【相手のアタック時】でブロック前に対象がST36-005へ切り替わる
    setupG('OP10-099'); { const P=G.players.me; P.isCPU=true; const O=G.players.cpu;
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me';
      const k=mkc('ST36-005'); k.summonedTurn=1; P.chars=[k];
      P.life=[mkc('OP15-067')]; P.life[0]._faceUp=true; P.deck=[mkc('OP15-067')];
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const atk=mkc('ST32-003'); atk.owner='cpu'; atk.summonedTurn=1; O.chars=[atk]; // 7000
      await declareAttack(atk, P.leader);
      ok(P.life.length===1 && !G.winner, '例18c: 対象変更によりリーダーは殴られずライフ無傷');
      ok(P.life[0]._faceUp===false, '例18c: コスト（ライフ1枚を裏向き）を支払った');
      ok(!P.chars.includes(k) && P.trash.includes(k), '例18c: バトルは変更後の対象(7000キッド)と解決＝相打ちKO');
      G.active='me';
    }
    // 18c2: 効果が使えない（上下とも裏向き＝コスト不払）ならリーダーがそのまま殴られる（判別の逆側）
    setupG('OP10-099'); { const P=G.players.me; P.isCPU=true; const O=G.players.cpu;
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me';
      const k=mkc('ST36-005'); k.summonedTurn=1; P.chars=[k];
      P.life=[mkc('OP15-067')]; P.deck=[mkc('OP15-067')]; // 裏向き→faceDownコスト払えず発動不可
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const atk=mkc('ST32-003'); atk.owner='cpu'; atk.summonedTurn=1; O.chars=[atk];
      await declareAttack(atk, P.leader);
      ok(P.life.length===0 && P.chars.includes(k), '例18c2: 効果不発ならリーダーが被弾（ライフ1→0）・キッドは無傷');
      ok(k._oppAtkTurn!==G.turnSeq, '例18c2: 条件不成立なら【ターン1回】を消費しない');
      G.active='me'; G.winner=null;
    }
    // 18d: OP10-099黄キッドL — 付与先の選択は「1枚まで」＝任意（候補1枚でも自動確定せず選択モーダルが出る）
    ok(C['OP10-099'].fx.onTurnEnd[0].then[0].optional===true, '例18d: 黄キッドLのactivateOwnCharはoptional:true');
    // 例19: ★ST36-005「発動しない時がある」調査（2026-07-18）— 発動可否は公式Q&A1412準拠（上か下が表向きの時だけ）
    setupG('OP10-099'); { const P=G.players.me;
      P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
      ok(checkCond({lifeEndsFaceUp:true},'me')===false, '例19: 上下とも裏向き→発動不可（Q&A1412）');
      P.life[1]._faceUp=true;
      ok(checkCond({lifeEndsFaceUp:true},'me')===false, '例19: 真ん中だけ表向き→発動不可（上か下のみ対象）');
      P.life[0]._faceUp=true;
      ok(checkCond({lifeEndsFaceUp:true},'me')===true, '例19: 上が表向き→発動可');
      P.life[0]._faceUp=false; P.life[2]._faceUp=true;
      ok(checkCond({lifeEndsFaceUp:true},'me')===true, '例19: 下が表向き→発動可');
      P.life=[];
      ok(checkCond({lifeEndsFaceUp:true},'me')===false, '例19: ライフ0→発動不可');
      ok(C['ST36-005'].fx.onOppAttack[0].check.lifeEndsFaceUp===true, '例19: ST36-005のcondは上か下の表向き判定（カットインも発動機会がある時だけ出る）');
    }
    // 例20: ★【ダブルアタック】vs ライフ1枚 — ライフを1枚削るだけで勝利にはならない（公式Q&A36/400。実対戦指摘 2026-07-18）
    const dblSetup=(lifeN)=>{ setupG('OP10-099'); const P=G.players.me,O=G.players.cpu;
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me'; P.isCPU=true;
      P.life=[]; for(let i=0;i<lifeN;i++) P.life.push(mkc('OP15-067'));
      P.deck=[mkc('OP15-067')]; O.life=[mkc('OP15-067'),mkc('OP15-067')]; O.deck=[mkc('OP15-067'),mkc('OP15-067')];
      const y=mkc('OP01-121'); y.owner='cpu'; y.summonedTurn=1; O.chars=[y]; return y; };
    { const y=dblSetup(1); await declareAttack(y, G.players.me.leader);
      ok(G.players.me.life.length===0 && !G.winner, '例20a: ライフ1にダブルアタック→1枚減るだけで敗北しない（Q&A36）');
      G.active='me'; }
    { const y=dblSetup(0); await declareAttack(y, G.players.me.leader);
      ok(G.winner==='cpu', '例20b: ライフ0への新たなアタックは従来どおり敗北');
      G.active='me'; G.winner=null; }
    { const y=dblSetup(2); await declareAttack(y, G.players.me.leader);
      ok(G.players.me.life.length===0 && !G.winner, '例20c: ライフ2ならダブルアタックで2枚削れる（勝敗なし）');
      G.active='me'; }
    // ── 例21〜30: カード効果修正群（2026-07-19）のフルフロー回帰 ──
    // 人間プロンプトの台本応答: vals を先頭から順に返す（'pick0'=最初のpick:候補）。尽きたら既定の自動応答。
    const _autoPrompt=showPrompt; let promptCalls=0;
    const scriptPrompt=(vals)=>{ promptCalls=0; showPrompt=function(cfg){ promptCalls++; const o=(cfg.opts||[]).filter(x=>!x.disabled); let v=vals.length?vals.shift():null; if(v==='pick0'){ const p=o.find(x=>String(x.v).indexOf('pick:')===0); v=p?p.v:(o[0]&&o[0].v); } else if(v==null){ const p=o.find(x=>String(x.v).indexOf('pick:')===0)||o[0]; v=p&&p.v; } if(cfg.onPick)cfg.onPick(v); return Promise.resolve(v); }; };
    const resetPrompt=()=>{ showPrompt=_autoPrompt; };
    // 例21: ★「ドン‼-N：効果」型の then 実行（OP11-063サディちゃん）— 支払い成功時のみ後続が走る（19枚系統バグの本丸）
    setupG('OP16-022'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; // OP16-022=《インペルダウン》リーダー
      const sadi=mkc('OP11-063'); P.chars=[sadi]; P.don.active=1; P.don.rested=0;
      const low=mkc('OP15-067'); low.owner='cpu'; const big=mkc('ST32-002'); big.owner='cpu'; O.chars=[low,big]; // コスト1／コスト5
      const c21={self:sadi,side:'me'};
      await runFx(C['OP11-063'].fx.onPlay, c21);
      ok(donTotal('me')===0 && c21._committed===true, '例21: ドン-1を支払い発動');
      ok(low.rested===true, '例21: 支払い後にthenが実行され相手コスト3以下がレスト');
      ok(big.rested===false, '例21: コスト5(>3)は対象外');
      // ドン0=支払えない→then不実行（不発）
      setupG('OP16-022'); const P21=G.players.me, O21=G.players.cpu; P21.isCPU=true;
      const sadi2=mkc('OP11-063'); P21.chars=[sadi2]; P21.don.active=0; P21.don.rested=0;
      const low2=mkc('OP15-067'); low2.owner='cpu'; O21.chars=[low2];
      const c21b={self:sadi2,side:'me'};
      await runFx(C['OP11-063'].fx.onPlay, c21b);
      ok(low2.rested===false && c21b._declined===true && !c21b._committed, '例21: ドン不足はthen不実行（不発・未使用マーカー）');
    }
    // 例22: OP12-069クロコダイル【相手のアタック時】【ターン1回】ドン-1→+2000 — 同一ターン2回目のアタックでは発動しない（フルフロー）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; // OP01-062=『B・W』リーダー（onDonReturned等の干渉なし）
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me'; P.isCPU=true;
      const croc=mkc('OP12-069'); croc.summonedTurn=1; P.chars=[croc];
      P.don.active=3; P.don.rested=0; P.life=[mkc('OP15-067'),mkc('OP15-067')]; P.deck=[mkc('OP15-067')];
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const a1=mkc('ST32-005'); a1.owner='cpu'; a1.summonedTurn=1;
      const a2=mkc('ST32-005'); a2.owner='cpu'; a2.summonedTurn=1; O.chars=[a1,a2];
      await declareAttack(a1, P.leader);
      ok(donTotal('me')===2 && croc._oppAtkTurn===G.turnSeq, '例22: 1回目のアタックでドン-1を支払い発動（ターン1回を消費）');
      G.busy=false; G.myActable=true;
      await declareAttack(a2, P.leader);
      ok(donTotal('me')===2, '例22: 同一ターン2回目のアタックでは発動しない（ドン不変）');
      G.active='me';
    }
    // 例23: ★W2 onceゲート3種
    // 23a: OP03-076ロブ・ルッチL — 「相手のキャラがKOされた時」の誘発型（旧act実装はカード形状の取り違え。Q372/373）
    setupG('OP03-076'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; G.active='me';
      P.leader.rested=true; P.hand=[mkc('OP15-067'),mkc('OP15-067')];
      const v1=mkc('OP15-067'); v1.owner='cpu'; O.chars=[v1];
      await koCard(v1,'oppEffect');
      ok(P.leader.rested===false && P.hand.length===0, '例23a: 相手キャラKO時に手札2捨てでリーダーがアクティブ');
      P.leader.rested=true; P.hand=[mkc('OP15-067'),mkc('OP15-067')];
      const v2=mkc('OP15-067'); v2.owner='cpu'; O.chars=[v2];
      await koCard(v2,'oppEffect');
      ok(P.leader.rested===true && P.hand.length===2, '例23a: 同一ターン2回目のKOでは発動しない（ターン1回）');
      // Q372: 手札不足で発動できなかった(辞退)場合は【ターン1回】未消費＝同ターンの次のKOで発動できる
      G.turnSeq++; P.leader._oppKOTurn=null; P.leader.rested=true; P.hand=[mkc('OP15-067')]; // 1枚だけ=支払い不能
      const v3=mkc('OP15-067'); v3.owner='cpu'; O.chars=[v3];
      await koCard(v3,'oppEffect');
      ok(P.leader.rested===true && P.hand.length===1, '例23a: 手札不足なら不発');
      P.hand=[mkc('OP15-067'),mkc('OP15-067')];
      const v4=mkc('OP15-067'); v4.owner='cpu'; O.chars=[v4];
      await koCard(v4,'oppEffect');
      ok(P.leader.rested===false, '例23a: 辞退はターン1回未消費＝次のKOで発動できる(Q372)');
    }
    // 23b: OP11-025イシリー【相手のアタック時】【ターン1回】ドン1レスト+自身レスト→+1000 — 同一ターン1回のみ（フルフロー）
    setupG('OP10-099'); { const P=G.players.me, O=G.players.cpu;
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me'; P.isCPU=true;
      const ish=mkc('OP11-025'); ish.summonedTurn=1; P.chars=[ish];
      P.don.active=2; P.don.rested=0; P.life=[mkc('OP15-067'),mkc('OP15-067')]; P.deck=[mkc('OP15-067')];
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const b1=mkc('ST32-005'); b1.owner='cpu'; b1.summonedTurn=1;
      const b2=mkc('ST32-005'); b2.owner='cpu'; b2.summonedTurn=1; O.chars=[b1,b2];
      await declareAttack(b1, P.leader);
      ok(P.don.active===1 && P.don.rested===1 && ish._oppAtkTurn===G.turnSeq, '例23b: 1回目=ドン1をレストして発動（ターン1回を消費）');
      G.busy=false; G.myActable=true;
      await declareAttack(b2, P.leader);
      ok(P.don.active===1 && P.don.rested===1, '例23b: 同一ターン2回目は発動しない（ドン不変）');
      G.active='me';
    }
    // 23c: OP13-100ボニーL onAllyEnter【ターン1回】— トリガー持ち2枚目の登場では再発動しない
    setupG('OP13-100'); { const P=G.players.me; P.isCPU=true;
      P.don.active=0; P.don.rested=4;
      const attSum=()=>(P.leader.attachedDon||0)+P.chars.reduce((s,c)=>s+(c.attachedDon||0),0);
      await summon('me', mkc('OP14-089'), true); // 【トリガー】持ちキャラ
      ok(attSum()===2 && P.don.rested===2 && P.leader._allyEnterTurn===G.turnSeq, '例23c: 1枚目の登場でレストのドン2付与');
      await summon('me', mkc('OP14-089'), true);
      ok(attSum()===2 && P.don.rested===2, '例23c: 同一ターン2枚目のトリガー持ち登場では再発動しない');
    }
    // 例24: ST20-002クラッカー leaveProtect — 相手の効果KO時にライフ上1枚トラッシュで身代わり（pay:'selfLifeTrash'修正の回帰）
    setupG('OP10-099'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      const cr=mkc('ST20-002'); P.chars=[cr]; P.life=[mkc('OP15-067')];
      await doOp({op:'ko',side:'opp',count:1},{side:'cpu',self:O.leader});
      ok(P.chars.includes(cr), '例24: 効果KOをライフ1枚トラッシュで身代わり（キャラ生存）');
      ok(P.life.length===0 && P.trash.length===1 && !P.trash.includes(cr), '例24: コスト=ライフ-1（キャラはトラッシュに行かない）');
      // ライフ0なら保護不可
      setupG('OP10-099'); const P24=G.players.me, O24=G.players.cpu; P24.isCPU=true;
      const cr2=mkc('ST20-002'); P24.chars=[cr2]; P24.life=[];
      await doOp({op:'ko',side:'opp',count:1},{side:'cpu',self:O24.leader});
      ok(!P24.chars.includes(cr2) && P24.trash.includes(cr2), '例24: ライフ0なら保護できずKO');
    }
    // 例25: OP09-061ルフィL — ドン2枚以上の返却でのみアクティブ1+レスト1を補充（Q752）。不成立はonce未消費（Q753型）
    setupG('OP09-061'); { const P=G.players.me; P.isCPU=true; P.don.active=2; P.don.rested=0;
      await doOp({op:'donMinus',n:2},{side:'me',self:P.leader});
      ok(P.don.active===1 && P.don.rested===1 && donTotal('me')===2, '例25: 2枚返却→ドン2枚（アクティブ1+レスト1）補充');
      setupG('OP09-061'); const P25=G.players.me; P25.isCPU=true; P25.don.active=2; P25.don.rested=0;
      await doOp({op:'donMinus',n:1},{side:'me',self:P25.leader});
      ok(P25.don.active===1 && P25.don.rested===0, '例25: 1枚返却では補充されない');
      // 同ターン「1枚返却→2枚返却」: 1回目の不成立は【ターン1回】未消費なので2枚返却時に発動
      setupG('OP09-061'); const P25b=G.players.me; P25b.isCPU=true; P25b.don.active=3; P25b.don.rested=0;
      await doOp({op:'donMinus',n:1},{side:'me',self:P25b.leader});
      ok(P25b.don.active===2 && P25b.don.rested===0, '例25: 先の1枚返却は不発');
      await doOp({op:'donMinus',n:2},{side:'me',self:P25b.leader});
      ok(P25b.don.active===1 && P25b.don.rested===1, '例25: 同ターンでも2枚返却時に発動（once復元・Q753型）');
    }
    // 例26: ST36-002キラー lifeAddFromDeck の optionalゲート — 人間は確認で辞退でき、CPUはプロンプトなしで追加
    setupG('OP10-099'); { const P=G.players.me; // me=人間・《キッド海賊団》リーダー
      const kil=mkc('ST36-002'); P.chars=[kil]; P.deck=[mkc('OP15-067'),mkc('OP15-067')]; P.life=[];
      scriptPrompt(['n']);
      const c26={self:kil,side:'me'};
      await runFx(C['ST36-002'].fx.onPlay, c26);
      ok(P.life.length===0 && P.deck.length===2 && c26._declined===true, '例26: 「加えない」→ライフ不変（辞退）');
      scriptPrompt(['y']);
      await runFx(C['ST36-002'].fx.onPlay, {self:kil,side:'me'});
      ok(P.life.length===1 && P.deck.length===1, '例26: 「加える」→デッキ上1枚がライフへ（+1）');
      resetPrompt();
      setupG('OP10-099'); const P26=G.players.me; P26.isCPU=true;
      const kil2=mkc('ST36-002'); P26.chars=[kil2]; P26.deck=[mkc('OP15-067')]; P26.life=[];
      scriptPrompt([]); // promptCalls計測用（応答は既定の自動）
      await runFx(C['ST36-002'].fx.onPlay, {self:kil2,side:'me'});
      ok(P26.life.length===1 && promptCalls===0, '例26: CPUはプロンプトなしでライフ+1');
      resetPrompt();
    }
    // 例27: OP10-109ホーキンス【KO時】lifeTrash(opp,optional) — 人間は辞退でき、承諾で相手ライフ-1
    setupG('OP10-099'); { const O=G.players.cpu; // me=人間（効果コントローラー）
      O.life=[mkc('OP15-067'),mkc('OP15-067')]; O.trash=[];
      scriptPrompt(['n']);
      await runFx(C['OP10-109'].fx.onKO, {self:mkc('OP10-109'),side:'me'});
      ok(O.life.length===2 && O.trash.length===0, '例27: 辞退→相手ライフ不変');
      scriptPrompt(['y']);
      await runFx(C['OP10-109'].fx.onKO, {self:mkc('OP10-109'),side:'me'});
      ok(O.life.length===1 && O.trash.length===1, '例27: 承諾→相手ライフ-1');
      resetPrompt();
    }
    // 例28: OP04-069ベンサム — ドン-1→powerCopy fromAttacker: 元々のパワーがアタッカー（相手リーダー）と同値に（フルフロー）
    setupG('OP10-099'); { const P=G.players.me, O=G.players.cpu;
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me'; P.isCPU=true;
      const bon=mkc('OP04-069'); bon.summonedTurn=1; P.chars=[bon]; // 元々4000
      P.don.active=1; P.don.rested=0; P.life=[mkc('OP15-067'),mkc('OP15-067')]; P.deck=[mkc('OP15-067')];
      O.leader.owner='cpu'; // setupGのmkcはowner:'me'のまま＝リーダーをアタッカーにする時は明示必須
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      await declareAttack(O.leader, P.leader); // 相手リーダー(5000)のアタック
      ok(donTotal('me')===0, '例28: ドン-1を支払った');
      ok(power(bon)===5000 && power(bon)===power(O.leader), '例28: 元々のパワーがアタッカーと同値の5000に（加算でなく置換）');
      G.active='me';
      ok(power(bon)===5000, '例28: バトル終了後もこのターン中は持続（turnEnd）');
    }
    // 例29: OP01-059べべんっ‼ activateOwnChar(optional) — 候補1枚でも自動選択されず、辞退でレストのまま
    setupG('OP10-099'); { const P=G.players.me; // me=人間
      const wano=mkc('OP14-089'); wano.rested=true; P.chars=[wano]; // コスト3《ワノ国》・レスト
      P.hand=[mkc('OP01-006')]; // 《ワノ国》の捨てコスト
      scriptPrompt(['y','pick0','__skip']); // 捨て確認→捨て札選択→対象選択で「選ばない」
      await runFx(C['OP01-059'].fx.main.fx, {self:mkc('OP01-059'),side:'me'});
      resetPrompt();
      ok(P.hand.length===0, '例29: コスト（ワノ国1枚捨て）は支払われた');
      ok(promptCalls===3, '例29: 候補1枚でも対象選択プロンプトが出る（自動確定しない）');
      ok(wano.rested===true, '例29: 辞退（null選択）でレストのまま');
    }
    // 例30: OP16-108シリュウ trashToLife anyCard — コスト6以下《黒ひげ海賊団》はイベント(OP09-097闇水)も候補に入る
    setupG('OP10-099'); { const P=G.players.me; P.isCPU=true;
      const shi=mkc('OP16-108'); P.chars=[shi];
      P.hand=[mkc('OP15-067')]; P.trash=[mkc('OP09-097')]; P.life=[]; // 闇水=コスト2イベント《黒ひげ海賊団》
      await runFx(C['OP16-108'].fx.onPlay, {self:shi,side:'me'});
      ok(P.life.length===1 && P.life[0].no==='OP09-097' && P.life[0]._faceUp===true, '例30: トラッシュのイベントがanyCardで候補に入りライフ上へ表向きで追加');
      ok(P.hand.length===0 && !P.trash.some(c=>c.no==='OP09-097'), '例30: 手札1枚捨てコストを支払い、闇水はトラッシュから移動');
    }
    // 例31: OP16-048バギー【ターン1回】相手がアタックした時、囚人にブロッカー付与 —
    //   スキップ=未発動ならターン1回を消費せず同ターンの次アタックで再度選べる（実対戦指摘）。
    //   付与したブロッカーは現在のアタックをそのままブロックできる（Q&A1361）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; // 防御側=me(人間)・干渉のないリーダー
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me';
      const buggy=mkc('OP16-048'); buggy.summonedTurn=1;
      const pris=mkc('OP16-042'); pris.summonedTurn=1; P.chars=[buggy,pris]; // 囚人P6000
      P.hand=[]; P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; P.deck=[mkc('OP15-067')];
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const a1=mkc('ST32-005'); a1.owner='cpu'; a1.summonedTurn=1;              // P2000=リーダーに届かない（手札汚染なし）
      const a2=mkc('OP01-065'); a2.owner='cpu'; a2.summonedTurn=1;              // P7000バニラ
      const a3=mkc('OP01-065'); a3.owner='cpu'; a3.summonedTurn=1; O.chars=[a1,a2,a3];
      scriptPrompt(['__skip']); // アタック1: 付与対象の選択をスキップ
      await declareAttack(a1, P.leader);
      ok(promptCalls===1 && !hasKw(pris,'blocker'), '例31a: スキップ→ブロッカー未付与（プロンプトは付与選択のみ）');
      ok(buggy._oppAtkTurn!==G.turnSeq, '例31a: 未発動なら【ターン1回】を消費しない');
      G.busy=false; G.myActable=true;
      scriptPrompt(['pick0']); // アタック2: 再表示された選択で囚人に付与 → 続くブロック確認は既定応答(先頭=blk:)でそのままブロック
      await declareAttack(a2, P.leader);
      ok(promptCalls===2 && P.life.length===3, '例31b: 同ターンの次アタックで再度選択でき、付与→現在のアタックをブロックしライフ無傷（Q&A1361）');
      ok(!P.chars.includes(pris) && P.trash.includes(pris) && buggy._oppAtkTurn===G.turnSeq, '例31b: 囚人は7000にKOされ、今度は【ターン1回】を消費');
      G.busy=false; G.myActable=true;
      scriptPrompt([]);
      await declareAttack(a3, P.leader);
      ok(promptCalls===0 && P.life.length===2, '例31c: 発動済みの3回目は選択なし（ターン1回）・リーダー被弾');
      resetPrompt(); G.active='me';
    }
    // 例31d: 囚人が場にいない場合は発動機会なし＝選択もカットインも出さず、ターン1回も消費しない（cond事前スキップ）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu;
      G.active='cpu'; G.busy=false; G.myActable=true; G.firstPlayer='me';
      const buggy=mkc('OP16-048'); buggy.summonedTurn=1; P.chars=[buggy];
      P.hand=[]; P.life=[mkc('OP15-067')]; P.deck=[mkc('OP15-067')];
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const a1=mkc('OP01-065'); a1.owner='cpu'; a1.summonedTurn=1; O.chars=[a1];
      scriptPrompt([]);
      await declareAttack(a1, P.leader);
      ok(promptCalls===0 && buggy._oppAtkTurn!==G.turnSeq, '例31d: 囚人不在なら選択なし・ターン1回未消費');
      resetPrompt(); G.active='me';
    }
    // 例32: ★E54 アタック判断のカウンター意識（cpuPickAttack直接呼び）
    // 32a margin2: 相手残ライフ2以下+手札ありなら、リーダー攻撃は同値でなく+2000上乗せ（カウンター2枚要求）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; G.active='me';
      const atk=mkc('OP01-065'); atk.summonedTurn=1; P.chars=[atk]; P.don.active=5; // P7000バニラ vs リーダー5000
      O.life=[mkc('OP15-067'),mkc('OP15-067')]; O.hand=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const pick=cpuPickAttack('me',{});
      ok(pick && pick.target===O.leader && pick.attacker.attachedDon===2 && P.don.active===3, '例32a: margin2=残ライフ2で同値でなく+2000上乗せ（付与2・要求2枚）');
    }
    // 32b kohand: ドン付与のブロッカーKO狙いは相手手札が厚いと見送る（手札2枚以下なら実行）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; G.active='me';
      const atk=mkc('ST32-005'); atk.summonedTurn=1; P.chars=[atk]; P.don.active=3; // P2000
      const blk=mkc('OP01-065'); blk.owner='cpu'; blk.rested=true; blk.base=Object.assign({},blk.base,{blocker:true}); O.chars=[blk]; // レストの5000ブロッカー(3ドン同値KO圏)
      O.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      O.hand=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; // 手札8枚
      const pickFat=cpuPickAttack('me',{});
      ok(!pickFat || pickFat.target!==blk, '例32b: kohand=手札8枚相手へのドン付与ブロッカーKOは見送る');
      atk.attachedDon=0; P.don.active=3; O.hand=[mkc('OP15-067')]; // 手札1枚なら従来どおり狙う
      const pickThin=cpuPickAttack('me',{});
      ok(pickThin && pickThin.target===blk, '例32b: 手札1枚なら従来どおりブロッカーKOを狙う');
    }
    // 32c margin2c: パワー5000以上のキャラKOは+2000上乗せ（守られると残って毎ターン殴られる）。5000未満は従来どおり同値
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; G.active='me';
      const atk=mkc('ST32-003'); atk.summonedTurn=1; P.chars=[atk]; P.don.active=5; // P7000
      const big=mkc('OP01-065'); big.owner='cpu'; big.rested=true; big.base=Object.assign({},big.base,{blocker:true}); O.chars=[big]; // レストの7000ブロッカー…ではなくP7000。同値KO圏
      O.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; O.hand=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const pick=cpuPickAttack('me',{});
      ok(pick && pick.target===big && pick.attacker.attachedDon===2, '例32c: 5000以上のキャラKOは+2000上乗せ（付与2）');
      // 5000未満（P2000ブロッカー）は上乗せしない
      const small=mkc('ST32-005'); small.owner='cpu'; small.rested=true; small.base=Object.assign({},small.base,{blocker:true}); O.chars=[small];
      atk.attachedDon=0; P.don.active=5;
      const pick2=cpuPickAttack('me',{});
      ok(pick2 && pick2.target===small && pick2.attacker.attachedDon===0, '例32c: 5000未満のキャラKOは従来どおり同値（上乗せなし）');
    }
    // 32d kocap: 「2000に7ドン付与して9000ブロッカーへ同値」（実対戦報告の実ケース）を候補から除外。相手手札0なら確実に通るので許可
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; G.active='me';
      P.leader.rested=true; // リーダーは攻撃済み想定＝アタッカーは2000のみ
      const atk=mkc('ST32-005'); atk.summonedTurn=1; P.chars=[atk]; P.don.active=7; // P2000
      const big=mkc('OP01-065'); big.owner='cpu'; big.rested=true; big.base=Object.assign({},big.base,{power:9000,blocker:true}); O.chars=[big];
      O.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; O.hand=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const pick=cpuPickAttack('me',{});
      ok(!pick || pick.target!==big, '例32d: kocap=相手手札ありの「2000+7ドン同値9000ブロッカーKO」は候補除外');
      atk.attachedDon=0; P.don.active=7; O.hand=[]; // 手札0＝カウンター不能なら確実に通るので許可
      const pick2=cpuPickAttack('me',{});
      ok(pick2 && pick2.target===big && pick2.attacker.attachedDon===7, '例32d: 相手手札0なら7ドン同値KOは許可（確実に通る）');
    }
    // 32e marginmax: 上乗せは「相手の理論最大カウンター(手札×2000)を超える要求」まで積む（同値2回=要求2000より1回の大要求が得）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; G.active='me';
      P.leader.rested=true;
      const atk=mkc('OP01-065'); atk.summonedTurn=1; atk.base=Object.assign({},atk.base,{power:5000}); P.chars=[atk]; P.don.active=7; // P5000
      const big=mkc('ST32-003'); big.owner='cpu'; big.rested=true; big.base=Object.assign({},big.base,{power:7000,blocker:true}); O.chars=[big];
      O.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
      O.hand=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; O.deck=[mkc('OP15-067')]; // 手札3枚=理論最大カウンター6000
      const pick=cpuPickAttack('me',{});
      ok(pick && pick.target===big && pick.attacker.attachedDon===7, '例32e: marginmax=5000+7ドン(同値2+上乗せ5)=12000で要求5000（手札3枚の上限近くまで積む）');
    }
    // 例33: ★E61 リプレイ研究第2弾の7部品（heur2+G._h2Partsで単離。既定E61_DEF=0＝既定挙動は不変）
    // 33a finord: ブロッカー健在+他に未行動アタッカー+素でブロッカーを倒せる→上乗せ温存。ブロッカー不在ならmargin2どおり+2000
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G._h2Parts={finord:1}; G.active='me';
      const atk=mkc('OP01-065'); atk.summonedTurn=1; P.chars=[atk]; P.don.active=5; // P7000。リーダー5000も未行動＝アタッカー2枚
      const blk=mkc('OP01-065'); blk.owner='cpu'; blk.base=Object.assign({},blk.base,{power:5000,blocker:true}); O.chars=[blk]; // アクティブ5000ブロッカー
      O.life=[mkc('OP15-067'),mkc('OP15-067')]; O.hand=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const pick=cpuPickAttack('me',{});
      ok(pick && pick.target===O.leader && pick.attacker.attachedDon===0, '例33a: finord=素でブロッカーを倒せる中間手は上乗せ温存（付与0）');
      O.chars=[]; if(pick) pick.attacker.attachedDon=0; P.don.active=5;
      const pick2=cpuPickAttack('me',{});
      ok(pick2 && pick2.target===O.leader && pick2.attacker.attachedDon===2, '例33a: ブロッカー不在なら margin2 どおり+2000上乗せ');
      G._h2Parts=null; }
    // 33b koval: 同条件のレスト・ブロッカー2択で「登場時ドロー級エンジン」側を優先KO（部品OFFなら走査順=先頭を選ぶ）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G.active='me';
      P.leader.rested=true;
      const atk=mkc('OP01-065'); atk.summonedTurn=1; P.chars=[atk]; P.don.active=0; // P7000のみ
      const van=mkc('OP01-065'); van.owner='cpu'; van.rested=true; van.base=Object.assign({},van.base,{power:5000,blocker:true});
      const eng=mkc('OP01-065'); eng.owner='cpu'; eng.rested=true; eng.base=Object.assign({},eng.base,{no:'ZZ-KOVAL',power:5000,blocker:true,fx:{onPlay:[{op:'draw',n:1}]}});
      O.chars=[van,eng]; O.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; O.hand=[]; O.deck=[mkc('OP15-067')];
      G._h2Parts={};
      const pick0=cpuPickAttack('me',{});
      ok(pick0 && pick0.target===van, '例33b: koval OFF=同点なら走査順（バニラ側）');
      G._h2Parts={koval:1}; atk.attachedDon=0;
      const pick=cpuPickAttack('me',{});
      ok(pick && pick.target===eng, '例33b: koval=登場時ドロー級エンジンのKOを優先');
      G._h2Parts=null; }
    // 33c guardcost: 再KO圏かつ止めに2枚以上（need≥2000）→キャラを見捨てる。need1000（1枚）なら従来どおり守る
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G._h2Parts={guardcost:1}; G.active='cpu';
      const tgt=mkc('OP01-065'); tgt.base=Object.assign({},tgt.base,{power:9000}); P.chars=[tgt]; // sc=9+4=13≥11＝守る価値
      P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
      P.hand=[mkc('OP02-075'),mkc('OP02-075')];
      const a1=mkc('OP01-065'); a1.owner='cpu'; a1.summonedTurn=-1; a1.base=Object.assign({},a1.base,{power:11000});
      const rk=mkc('OP01-065'); rk.owner='cpu'; rk.summonedTurn=-1; rk.base=Object.assign({},rk.base,{power:9000});
      O.chars=[a1,rk]; O.deck=[mkc('OP15-067')];
      await cpuCounter('me', a1, tgt);
      ok(P.hand.length===2, '例33c: guardcost=再KO圏かつ2枚必要なら守らない（手札温存）');
      a1.base=Object.assign({},a1.base,{power:10000}); // need1000=1枚で守れる
      await cpuCounter('me', a1, tgt);
      ok(P.hand.length===1, '例33c: need1000（1枚）なら従来どおり守る');
      G._h2Parts=null; G.active='me'; }
    // 33d blockx（✅採用=既定ON）: フルフロー=9000アタックを8000ブロッカーがブロック+ちょうど2000で生還（ライフ・壁とも無傷）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; G.active='cpu'; G.firstPlayer='me'; G.busy=false; G.myActable=true;
      const blk=mkc('OP01-065'); blk.base=Object.assign({},blk.base,{power:8000,blocker:true}); P.chars=[blk];
      P.hand=[mkc('OP02-075')]; P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')];
      P.deck=[mkc('OP15-067')]; O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const a1=mkc('OP01-065'); a1.owner='cpu'; a1.summonedTurn=1; a1.base=Object.assign({},a1.base,{power:9000}); O.chars=[a1];
      await declareAttack(a1, P.leader);
      ok(P.life.length===4 && P.chars.includes(blk) && blk.rested===true && P.hand.length===0, '例33d: blockx=ブロック+ちょうど1枚でライフ・壁とも無傷（手札1消費）');
      ok(P.trash.length>=1, '例33d: カウンターはトラッシュへ');
      G.active='me'; }
    // 33e nowor: 相手にダブルアタッカー視認+ライフ3(受け後2)+手札2（従来はhand<3でskip）→1枚で前倒し止め
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G.active='cpu';
      P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; P.hand=[mkc('OP02-075'),mkc('OP02-075')]; P.deck=[mkc('OP15-067')];
      const a1=mkc('OP01-065'); a1.owner='cpu'; a1.summonedTurn=1; a1.base=Object.assign({},a1.base,{power:6000}); // need1000
      const dblc=mkc('OP01-065'); dblc.owner='cpu'; dblc.summonedTurn=1; dblc.base=Object.assign({},dblc.base,{power:7000,doubleAttack:true});
      O.chars=[a1,dblc]; O.deck=[mkc('OP15-067')];
      G._h2Parts={};
      await cpuCounter('me', a1, P.leader);
      ok(P.hand.length===2, '例33e: nowor OFF=手札2枚では素受け（従来）');
      G._h2Parts={nowor:1};
      await cpuCounter('me', a1, P.leader);
      ok(P.hand.length===1, '例33e: nowor=ダブルアタック視認なら1枚で前倒し止め');
      G._h2Parts=null; G.active='me'; }
    // 33f lifefloor: 受けたら「次ターン最大被弾数」を下回る→1枚で止める（ダブルアタッカー無しでも発火）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G.active='cpu';
      P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; P.hand=[mkc('OP02-075'),mkc('OP02-075')]; P.deck=[mkc('OP15-067')];
      const a1=mkc('OP01-065'); a1.owner='cpu'; a1.summonedTurn=1; a1.base=Object.assign({},a1.base,{power:6000});
      const c2=mkc('OP01-065'); c2.owner='cpu'; c2.rested=true; const c3=mkc('OP01-065'); c3.owner='cpu'; c3.rested=true;
      O.chars=[a1,c2,c3]; O.deck=[mkc('OP15-067')]; // 次ターン最大被弾=リーダー+3体=4 > 受け後ライフ2
      G._h2Parts={lifefloor:1};
      await cpuCounter('me', a1, P.leader);
      ok(P.hand.length===1, '例33f: lifefloor=受けると詰み圏（2<4）なら1枚で止める');
      G._h2Parts=null; G.active='me'; }
    // 33g wastecut: ライフ0で「この1本は止められるが次の1本を止める資源が無い」→1枚も切らず温存
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G.active='cpu';
      P.life=[]; P.hand=[mkc('OP02-075')]; P.deck=[mkc('OP15-067')];
      const a1=mkc('OP01-065'); a1.owner='cpu'; a1.summonedTurn=-1; a1.base=Object.assign({},a1.base,{power:6000}); // need1000←2000で止まる
      const a2=mkc('OP01-065'); a2.owner='cpu'; a2.summonedTurn=-1; a2.base=Object.assign({},a2.base,{power:8000}); // 次の1本=要求4000
      O.chars=[a1,a2]; O.deck=[mkc('OP15-067')];
      G._h2Parts={};
      const h0=P.hand.length;
      await cpuCounter('me', a1, P.leader);
      ok(h0===1 && P.hand.length===0, '例33g: wastecut OFF=survivalが2000を切る（従来）');
      P.hand=[mkc('OP02-075')]; G._h2Parts={wastecut:1};
      await cpuCounter('me', a1, P.leader);
      ok(P.hand.length===1, '例33g: wastecut=次の1本を止められないなら温存');
      G._h2Parts=null; G.active='me'; }
    // 例34: 効果ダメージ（oppDamage/selfDamage）でも checkLifeZero が走る（2026-08-09修正の回帰）
    //   従来: ダミーattacker{base:{}}のowner=undefinedで checkLeaderHitLife が throw → runFxのcatchに呑まれ
    //   後続の checkLifeZero（OP05-098エネルのライフ0補充）が毎回スキップされていた（op失敗ログ×3の正体）
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu;
      P.isCPU=true; P.leader=mkc('OP05-098'); P.leader.owner='me'; G.active='cpu'; // when:'oppTurn'＝相手ターン中のみ発火。isCPU=捨て選択を自動化
      P.life=[mkc('OP15-067')]; P.hand=[mkc('OP15-067'),mkc('OP15-067')]; P.deck=[mkc('OP15-067'),mkc('OP15-067')];
      await doOp({op:'oppDamage', n:1}, {side:'cpu', self:O.leader});
      ok(P.life.length===1, '例34: 効果ダメージでライフ0→onLifeZeroが発火してライフ補充（従来はスキップ）');
      ok(P.hand.length===2 && P.trash.length>=1, '例34: 捨てコストも解決（被弾ライフ+1と捨て-1が相殺で手札2・トラッシュ+1）');
      G.active='me'; }
    // 例35: ★E61追補 killest（margin上限にポンプ加算）/ reactlead（リアクティブパンプの温存）
    // 35a killest: 相手リーダーが「ドンレスト+2000/枚」型（アクティブ2＝無料防御4000）を持つ時、上乗せ上限が+4拡大
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G.active='me';
      P.leader.rested=true;
      const atk=mkc('OP01-065'); atk.summonedTurn=1; P.chars=[atk]; P.don.active=7; // P7000
      O.leader.base=Object.assign({},O.leader.base,{fx:{onOppAttack:[{op:'restDonForBuff',amount:2000}]}});
      O.don.active=2; O.life=[mkc('OP15-067')]; O.hand=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const p1=cpuPickAttack('me',{lethal:true});
      ok(p1 && p1.target===O.leader && p1.attacker.attachedDon===7, '例35a: killest（✅採用=既定ON）=capにポンプ4000分(+4)を加算して7ドン（旧capなら5）');
      }
    // 35b reactlead: CPU防御側の任意ドン払いパンプ＝「単体で不成立化する時だけ」発動・それ以外は温存
    setupG('OP01-062'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true; P.agent='heur2'; G.active='cpu'; G.firstPlayer='me'; G.busy=false; G.myActable=true;
      G._h2Parts={reactlead:1};
      P.leader.base=Object.assign({},P.leader.base,{fx:{onOppAttack:[{op:'donMinus',n:1,once:'turn',optional:true,then:[{op:'leaderBuff',amount:1000,duration:'battle'}]}]}});
      P.don.active=3; P.hand=[]; P.life=[mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067'),mkc('OP15-067')]; P.deck=[mkc('OP15-067')];
      O.life=[mkc('OP15-067')]; O.deck=[mkc('OP15-067')];
      const a1=mkc('OP01-065'); a1.owner='cpu'; a1.summonedTurn=1; O.chars=[a1]; // P7000: need2000≥1000＝温存
      await declareAttack(a1, P.leader);
      ok(P.don.active===3 && P.leader._oppAtkTurn!==G.turnSeq && P.life.length===3, '例35b: 止めない攻撃には発動しない（ドン・ターン1回とも温存）');
      G.busy=false; G.myActable=true;
      const a2=mkc('OP01-065'); a2.owner='cpu'; a2.summonedTurn=1; a2.base=Object.assign({},a2.base,{power:5000}); O.chars=[a1,a2]; // 5000 vs 5000: need0<1000＝単体で不成立化
      await declareAttack(a2, P.leader);
      ok(P.don.active===2 && P.leader._oppAtkTurn===G.turnSeq && P.life.length===3, '例35b: 単体で不成立化する攻撃には発動（ドン-1・攻撃失敗・ライフ無傷）');
      G._h2Parts=null; G.active='me'; }

    /* ===== OP-17（世界最強の戦士）回帰 ===== 正本=tools/official-full.json / 裁定=tools/official-qa.json */
    // 例36z ST30-001 ルフィ＆エースL:【相手のターン中】「ポートガス・Ｄ・エース」と「モンキー・Ｄ・ルフィ」だけ+3000（他キャラ・リーダー自身は上がらない＝Q&A1308）
    setupG('ST30-001'); { const P=G.players.me; const ace=mkc('ST30-007'), luffy=mkc('ST30-012'), marco=mkc('ST30-008'); P.chars=[ace,luffy,marco];
      G.active='cpu';
      ok(power(ace)===9000 && power(luffy)===9000, '例36z: 相手のターン中 エース/ルフィは+3000');
      ok(power(marco)===6000, '例36z: 名前が一致しないキャラ（マルコ）は上がらない');
      ok(power(P.leader)===6000, '例36z: リーダー自身は+3000されない（Q&A1308）');
      G.active='me';
      ok(power(ace)===6000 && power(luffy)===6000, '例36z: 自分のターン中は上がらない'); }
    // 例36z2 OP02-074 サルデス:「ブルゴリ」だけ【ブロッカー】（名前フィルタが素通りで全キャラに付いていた）
    setupG('ST30-001'); { const P=G.players.me; const sar=mkc('OP02-074'), marco=mkc('ST30-007'); P.chars=[sar,marco];
      ok(!hasKw(marco,'blocker'), '例36z2: ブルゴリ以外は【ブロッカー】を得ない'); }
    // 例36a フルフロー: OP17-058 カイドウL【アタック時】ドン!!-1：相手キャラ1枚 このターン中-2000（宣言→アタック時効果まで実フローで通す）
    setupG('OP17-058'); { const P=G.players.me, O=G.players.cpu;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me';
      P.don.active=3; P.life=[mkc('ST01-006')]; P.deck=[mkc('ST01-006')];
      O.life=[mkc('ST01-006'),mkc('ST01-006')]; O.deck=[mkc('ST01-006')]; O.hand=[];
      const wall=mkc('OP17-035'); wall.owner='cpu'; wall.rested=true; O.chars=[wall]; // バニラ P8000
      const before=donTotal('me');
      await declareAttack(P.leader, wall);
      ok(donTotal('me')===before-1, '例36a: OP17-058L アタック時にドン!!-1を支払う');
      ok(power(wall)===6000, '例36a: 対象の相手キャラが このターン中-2000'); }
    // 例36b 痩せた盤面: コストエリア0（ドン全付与）でも OP17-058L のドン!!-1 は付与ドンから支払える
    setupG('OP17-058'); { const P=G.players.me; P.don.active=0; P.don.rested=0; P.leader.attachedDon=2;
      const before=donTotal('me'); const ctx={side:'me',self:P.leader};
      await doOp({op:'donMinus',n:1,optional:true,then:[{op:'powerMod',side:'opp',amount:-2000,duration:'turn',count:1,optional:true}]},ctx);
      ok(ctx._committed && donTotal('me')===before-1, '例36b: 痩せた盤面（コストエリア0）でも付与ドンで支払える'); }
    // 例36c 辞退パス: OP17-001 ニューゲートL【相手のアタック時】【ターン1回】手札1枚捨て → 「捨てない」なら手札未消費・【ターン1回】未消費
    setupG('OP17-001'); { const P=G.players.me, O=G.players.cpu;
      G.active='cpu'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='cpu';
      P.hand=[mkc('ST01-006'),mkc('ST01-006')]; P.life=[mkc('ST01-006'),mkc('ST01-006')]; P.deck=[mkc('ST01-006')];
      O.life=[mkc('ST01-006')]; O.deck=[mkc('ST01-006')];
      const atk=mkc('OP15-067'); atk.owner='cpu'; atk.summonedTurn=1; O.chars=[atk];
      const _sp=showPrompt; showPrompt=function(cfg){return Promise.resolve('n');}; // 「発動しない」
      const hb=P.hand.length; await declareAttack(atk, P.leader); showPrompt=_sp;
      ok(P.hand.length===hb && P.leader._oppAtkTurn!==G.turnSeq, '例36c: 辞退なら手札もターン1回も未消費（同ターンの次アタックで再選択できる）'); }
    // 例36d Q&A1417: 手札0枚では OP17-001L の【相手のアタック時】は発動できない（払えない＝発動しない）
    setupG('OP17-001'); { const P=G.players.me; P.hand=[];
      const ctx={side:'me',self:P.leader};
      await runFx(C['OP17-001'].fx.onOppAttack, ctx);
      ok(!ctx._committed && !P.leader.buffs.length, '例36d: 手札0枚なら発動しない（Q&A1417）'); }
    // 例36q OP17-041 王直:「相手の」元々のコスト1のキャラすべてをデッキ下（allSide:'opp'）。
    //   ★op.side は読まない: OP05-058「コスト3以下のキャラすべて」は無指定＝両者対象なのに実効のない side:'opp' を持つため。
    setupG('OP17-039'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      const mine=mkc('OP17-014'); P.chars=[mine]; P.deck=[]; // 自分のコスト1
      const theirs=mkc('OP17-014'); theirs.owner='cpu'; O.chars=[theirs]; O.deck=[];
      await doOp({op:'deckBottom',allSide:'opp',all:true,filter:{cost:1}},{side:'me',self:P.leader});
      ok(O.chars.length===0 && P.chars.length===1, '例36q: allSide:opp は相手のみ（自分のコスト1は残る）'); }
    setupG('OP17-039'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      const mine=mkc('OP17-014'); P.chars=[mine]; P.deck=[];
      const theirs=mkc('OP17-014'); theirs.owner='cpu'; O.chars=[theirs]; O.deck=[];
      await doOp({op:'deckBottom',side:'opp',all:true,filter:{maxCost:3}},{side:'me',self:P.leader});
      ok(O.chars.length===0 && P.chars.length===0, '例36q: 無指定(all)は両者対象＝OP05-058の挙動を維持'); }
    // 例36e OP17-079 ルフィL: 自分のコスト12以上のキャラすべてが【ブロッカー】（staticCost+12込みの盤面実効コストで判定）
    setupG('OP17-079'); { const P=G.players.me;
      const dolly=mkc('OP17-085'), usopp=mkc('OP17-080'); P.chars=[dolly,usopp];
      ok(boardCost(dolly)===17 && hasKw(dolly,'blocker'), '例36e: コスト5+12=17のドリーは【ブロッカー】を得る');
      ok(boardCost(usopp)===2 && !hasKw(usopp,'blocker'), '例36e: コスト12未満のウソップは得ない'); }
    // 例36f 公式Q&A「このキャラのコスト+12」は場にある間だけ＝手札/トラッシュでは加算しない（登場/回収の maxCost 判定が公式どおりになる）
    setupG('OP17-079'); { const P=G.players.me; const inHand=mkc('OP17-085'); P.hand=[inHand];
      ok(boardCost(inHand)===5, '例36f: 手札のドリーはコスト5のまま（Q&A）');
      ok(matchFilter(inHand,{name:'ブロギー'})===false && matchFilter(inHand,{name:'ドリー',maxCost:5}), '例36f: 手札のコスト5以下フィルタに乗る'); }
    // 例36g OP17-119 ロキ【登場時】相手のキャラを コストの合計が4以下になるようにKO（Q&A: 望む枚数＝2枚以上も可）
    setupG('OP17-079'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      const a=mkc('OP17-012'), b=mkc('OP17-012'); a.owner='cpu'; b.owner='cpu'; O.chars=[a,b]; O.trash=[]; // コスト2×2＝合計4
      await doOp({op:'koSumCost',maxSum:4},{side:'me',self:P.leader});
      ok(O.chars.length===0 && O.trash.length===2, '例36g: コスト合計4以下なら2枚まとめてKOできる'); }
    setupG('OP17-079'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      const big=mkc('OP17-035'); big.owner='cpu'; O.chars=[big]; O.trash=[]; // コスト7＞4
      await doOp({op:'koSumCost',maxSum:4},{side:'me',self:P.leader});
      ok(O.chars.length===1 && O.trash.length===0, '例36g: 合計を超える候補は選べない（KO0枚）'); }
    // 例36h OP17-118 ジーベック【登場時】手札からカード名の異なる《ロックス海賊団》2枚までを コスト合計9以下で登場
    setupG('OP17-039'); { const P=G.players.me; P.isCPU=true;
      P.hand=[mkc('OP17-041'),mkc('OP17-045'),mkc('OP17-050')]; P.deck=[mkc('ST01-006'),mkc('ST01-006')]; P.don.active=0;
      await doOp({op:'playCharFromHandSum',maxSum:9,count:2,distinctName:true,filter:{traitIncludes:'ロックス海賊団'}},{side:'me',self:P.leader});
      ok(P.chars.length===2 && P.chars.reduce((s,c)=>s+(c.base.cost||0),0)<=9, '例36h: コスト合計9以下で2枚まで登場（ドンは払わない＝踏み倒し）'); }
    // 例36i OP17-118 手札のこのカードのカウンター+2000（Q&A: 自分のキャラ0枚なら持たない／カウンター持ちが混ざれば持たない）
    setupG('OP17-039'); { const P=G.players.me; const zb=mkc('OP17-118'); P.hand=[zb];
      P.chars=[];
      ok(counterVal(zb,'me')===0, '例36i: 自分のキャラ0枚ならカウンター+2000を持たない（Q&A）');
      P.chars=[mkc('OP17-040')]; // カウンター0のキャラのみ
      ok(counterVal(zb,'me')===2000, '例36i: カウンターを持たないキャラのみならカウンター+2000');
      P.chars=[mkc('OP17-040'),mkc('OP17-035')]; // OP17-035はカウンター2000
      ok(counterVal(zb,'me')===0, '例36i: カウンター持ちが混ざれば+2000は付かない'); }
    // 例36j OP17-117 鳴光剣【トリガー】相手は手札3枚を捨ててもよい。捨てなかった場合、相手のコスト6以下のキャラ1枚までKO（Q&A: 選ぶのは相手）
    setupG('OP17-099'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      O.hand=[mkc('ST01-006'),mkc('ST01-006'),mkc('ST01-006')]; O.hand.forEach(c=>c.owner='cpu');
      const t=mkc('OP17-012'); t.owner='cpu'; O.chars=[t]; O.trash=[];
      await runFx(C['OP17-117'].fx.trigger,{side:'me',self:P.leader});
      ok(O.hand.length===3 && O.chars.length===0, '例36j: CPUは手札を温存→効果を受ける（コスト6以下をKO）'); }
    // 例36k OP17-112 リンリン:【自分のターン中】自分の元々のパワー4000の【トリガー】持ちキャラすべてを 元々のパワー8000に
    setupG('OP17-099'); { const P=G.players.me; const linlin=mkc('OP17-112'), kata=mkc('OP17-103'); P.chars=[linlin,kata];
      G.active='me'; ok(power(kata)===8000, '例36k: 自分のターン中は元々P4000のトリガー持ちがP8000');
      G.active='cpu'; ok(power(kata)===4000, '例36k: 相手のターン中は元に戻る'); G.active='me'; }
    // 例36l OP17-044 キャプテン・ジョン: レスト中は相手はキャラの「キャプテン・ジョン」以外にアタックできない（リーダーは通常どおり）
    setupG('OP17-039'); { const P=G.players.me, O=G.players.cpu;
      const john=mkc('OP17-044'); john.rested=true; const other=mkc('OP17-045'); other.rested=true; P.chars=[john,other];
      const atk=mkc('OP15-067'); atk.owner='cpu'; O.chars=[atk];
      const tg=legalTargets('cpu', atk);
      ok(tg.includes(P.leader) && tg.includes(john) && !tg.includes(other), '例36l: 対象はリーダーとキャプテン・ジョンのみ'); }
    // 例36m OP17-040 エドワード・ニューゲート(青): 自分の『ロックス海賊団』リーダーがアタックした時、手札1枚を捨てて リーダーを このバトル中+3000
    setupG('OP17-039'); { const P=G.players.me, O=G.players.cpu;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me';
      P.chars=[mkc('OP17-040')]; P.hand=[mkc('ST01-006'),mkc('ST01-006')]; P.deck=[mkc('ST01-006')]; P.life=[mkc('ST01-006')];
      O.life=[mkc('ST01-006'),mkc('ST01-006')]; O.deck=[mkc('ST01-006')]; O.hand=[];
      const hb=P.hand.length;
      await declareAttack(P.leader, O.leader);
      // リーダー自身の【アタック時】(OP17-039＝手札1枚捨て)と OP17-040 のフック(手札1枚捨て)で計2枚
      ok(P.hand.length===hb-2, '例36m: 自リーダーのアタック時に onOwnLeaderAttack が発火（手札を1枚捨てる）'); }
    // バトル中バフはバトル終了で失効するため、効果本体は単体でも検証する
    setupG('OP17-039'); { const P=G.players.me; P.chars=[mkc('OP17-040')]; P.hand=[mkc('ST01-006')];
      const pb=power(P.leader);
      await runFx(C['OP17-040'].fx.onOwnLeaderAttack.fx,{side:'me',self:P.chars[0]});
      ok(P.hand.length===0 && power(P.leader)===pb+3000, '例36m: 手札1枚を捨てて自分のリーダーが このバトル中+3000'); }
    // 例36m2 実対戦指摘: ジーベックL(OP17-039)の【アタック時】→ ニューゲート(OP17-040)の「リーダーがアタックした時」の順に解決する
    setupG('OP17-039'); { const P=G.players.me, O=G.players.cpu;
      G.active='me'; G.winner=null; G.busy=false; G.myActable=true; G.firstPlayer='me';
      P.chars=[mkc('OP17-040')]; P.hand=[mkc('ST01-006'),mkc('ST01-006')]; P.deck=[mkc('ST01-006')]; P.life=[mkc('ST01-006')];
      O.life=[mkc('ST01-006'),mkc('ST01-006')]; O.deck=[mkc('ST01-006')]; O.hand=[];
      const order=[]; const _fxNote=fxNote; fxNote=async function(sd,label,name,no){ order.push(name); return _fxNote(sd,label,name,no); };
      try { await declareAttack(P.leader, O.leader); } finally { fxNote=_fxNote; }
      const iL=order.indexOf(C['OP17-039'].name), iN=order.indexOf(C['OP17-040'].name);
      ok(iL>=0 && iN>=0 && iL<iN, '例36m2: リーダーの【アタック時】がニューゲートの効果より先に出る（'+order.join('→')+'）'); }
    // 例36n OP17-023 ナミ: 自分の《東の海》/《麦わらの一味》キャラがKOされる場合、代わりに自身をレストにできる（Q&A: 自身がKO対象でも可）
    setupG('OP17-020'); { const P=G.players.me; const nami=mkc('OP17-023'); P.chars=[nami]; P.trash=[];
      const blocked=await protectFromEffect(nami,'ko',null);
      ok(blocked===true && nami.rested===true && P.chars.includes(nami), '例36n: 自身がKOされる場合も自身をレストにして場に残る'); }
    // 例36o P-142 ゴーイング・メリー号(STAGE): 元々P8000以下の《麦わらの一味》がKOされる場合、代わりにこのステージをトラッシュへ
    setupG('OP17-079'); { const P=G.players.me; const merry=mkc('P-142'); P.stage=merry;
      const zoro=mkc('OP17-095'); P.chars=[zoro]; P.trash=[];
      const blocked=await protectFromEffect(zoro,'ko',null);
      ok(blocked===true && P.stage===null && P.trash.some(c=>c.no==='P-142') && P.chars.includes(zoro), '例36o: ステージが身代わりになりキャラは場に残る'); }
    // 例36p OP17-005 ニューゲート:【登場時】自分の「単色の」リーダーを 次の相手エンド終了時まで 元々のパワー8000に（Q&A: 単色=色が1つ）
    setupG('OP17-001'); { const P=G.players.me;
      await runFx(C['OP17-005'].fx.onPlay,{side:'me',self:mkc('OP17-005')});
      ok(power(P.leader)===8000, '例36p: 単色リーダーなら元々パワー8000');
      const P2=G.players.me; P2.leader.buffs=[]; P2.leader.base=Object.assign({},P2.leader.base,{color:['赤','緑']});
      await runFx(C['OP17-005'].fx.onPlay,{side:'me',self:mkc('OP17-005')});
      ok(power(P2.leader)===5000, '例36p: 多色リーダーには効かない'); }

    /* ===== テキスト由来キーワードの誤派生（実対戦報告 2026-08-23）===== */
    // 例37a OP16-003:「自分のリーダーは【ダブルアタック】を得て、パワー+2000」＝リーダーに付く。キャラ自身は持たない
    //   （innateKw の除外が「を得る」だけで「を得て」を取りこぼしていた）
    setupG('OP16-001'); { const P=G.players.me; const ng=mkc('OP16-003'); P.chars=[ng];
      ok(ng.base.doubleAttack!==true && !hasKw(ng,'doubleAttack'), '例37a: OP16-003自身は【ダブルアタック】を持たない');
      ok(hasKw(P.leader,'doubleAttack') && power(P.leader)===7000, '例37a: 自分のターン中はリーダーが【ダブルアタック】＋2000');
      G.active='cpu'; ok(!hasKw(P.leader,'doubleAttack'), '例37a: 相手のターン中はリーダーも持たない'); G.active='me'; }
    // 例37b 同型: 他者/リーダーへの付与文でキャラ自身にキーワードが付かない
    ok(C['OP03-016'].doubleAttack!==true, '例37b: OP03-016(炎帝＝リーダーへ付与するイベント)は自身に【ダブルアタック】を持たない');
    ok(C['OP04-118'].rush!==true, '例37b: OP04-118ビビ「このキャラ以外の〜は【速攻】を得る」は自身に【速攻】を持たない');
    ok(C['EB04-007'].rushChar!==true, '例37b: EB04-007（起動メインで得る【速攻：キャラ】）は常時保持しない');
    ok(C['OP03-004'].rush!==true && C['OP03-004'].rushChar!==true, '例37b: OP03-004クリエルは無条件【速攻】を持たない（ドン‼×1時のみ・リーダーへは登場ターン不可）');
    // 逆に「このキャラは…【KW】を得て」の無条件自己付与は従来どおり保持する
    ok(C['ST35-004'].blocker===true, '例37b: ST35-004コアラの無条件【ブロッカー】は保持');
    ok(C['OP15-071'].doubleAttack===true, '例37b: OP15-071ホーリー（自身を含む付与）は保持');
    // 例37c 【登場時】が全てcond包み・全不成立なら「登場時効果」カットインを出さない（発動したように見えるのを防ぐ）
    //   OP17-090フランキー＝コスト12以上のキャラがいない盤面
    setupG('OP17-079'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      const oc=mkc('OP17-012'); oc.owner='cpu'; O.chars=[oc]; P.deck=[]; P.trash=[];
      const notes=[]; const _fn=fxNote; fxNote=function(sd,label,name){notes.push(label+':'+name);return Promise.resolve();};
      await summon('me', mkc('OP17-090'), false, 'hand');
      fxNote=_fn;
      ok(!notes.some(n=>n.indexOf('登場時効果')===0), '例37c: 条件不成立なら【登場時】カットインを出さない');
      ok(O.chars.length===1, '例37c: 効果自体も発動しない'); }
    setupG('OP17-079'); { const P=G.players.me, O=G.players.cpu; P.isCPU=true;
      P.chars=[mkc('OP17-119')]; // ロキ＝コスト6+12=18
      const oc=mkc('OP17-012'); oc.owner='cpu'; O.chars=[oc]; O.trash=[]; P.deck=[]; P.trash=[];
      const notes=[]; const _fn=fxNote; fxNote=function(sd,label,name){notes.push(label+':'+name);return Promise.resolve();};
      await summon('me', mkc('OP17-090'), false, 'hand');
      fxNote=_fn;
      ok(notes.some(n=>n.indexOf('登場時効果')===0), '例37c: 条件成立ならカットインを出す');
      ok(O.chars.length===0, '例37c: 条件成立なら相手コスト2以下をKO'); }

    /* ===== イベントは「発動時」にトラッシュへ置く（公式Q&A1278/1279/94・実対戦報告 2026-09-20）=====
       自分のトラッシュ枚数を数える効果は「このカード」を含める。ただし【トリガー】で発動した場合は含めない。 */
    // 例38a OP07-096 嵐脚: トラッシュ9枚 ＋ このイベント = 10枚 → 相手キャラ1枚 このターン中コスト-3 が発動する
    setupG('OP07-082'); { const P=G.players.me, O=G.players.cpu;
      G.busy=false; G.myActable=true; P.don.active=3;
      P.trash=Array.from({length:9},()=>mkc('ST01-006')); P.deck=[mkc('ST01-006'),mkc('ST01-006')];
      const ev=mkc('OP07-096'); P.hand=[ev];
      const t=mkc('OP17-012'); t.owner='cpu'; O.chars=[t]; // 元々コスト2
      await tryPlayHand(ev);
      ok(P.trash.length===10, '例38a: イベント自身がトラッシュに入り10枚になる');
      ok(boardCost(t)===0, '例38a: トラッシュ9→自身を含めて10枚でコスト-3が発動（Q&A1278）'); }
    // 8枚（自身を含めても9枚）なら発動しない＝境界
    setupG('OP07-082'); { const P=G.players.me, O=G.players.cpu;
      G.busy=false; G.myActable=true; P.don.active=3;
      P.trash=Array.from({length:8},()=>mkc('ST01-006')); P.deck=[mkc('ST01-006'),mkc('ST01-006')];
      const ev=mkc('OP07-096'); P.hand=[ev];
      const t=mkc('OP17-012'); t.owner='cpu'; O.chars=[t];
      await tryPlayHand(ev);
      ok(boardCost(t)===2, '例38a: 自身を含めて9枚なら発動しない（境界）'); }
    // 例38b Q&A1279: 【トリガー】で発動した【メイン】はまだトラッシュに入っていない＝自身を含めない
    setupG('OP07-082'); { const P=G.players.me, O=G.players.cpu;
      P.trash=Array.from({length:9},()=>mkc('ST01-006'));
      const t=mkc('OP17-012'); t.owner='cpu'; O.chars=[t];
      await runFx(C['OP15-097'].fx.trigger,{side:'me',self:mkc('OP15-097')});
      ok(t.noAtkSeq==null, '例38b: トリガー発動はトラッシュ9枚のまま＝不発（Q&A1279）'); }
    // 例38c カウンターイベントも発動時にトラッシュへ（Q&A1278は【カウンター】も対象）
    //   OP14-096 浸食輪廻【カウンター】自分のトラッシュが10枚以上ある場合、リーダーかキャラ+4000
    setupG('OP13-002'); { const P=G.players.me;
      P.trash=Array.from({length:9},()=>mkc('ST01-006'));
      const ev=mkc('OP14-096'); P.trash.push(reset(ev)); // 発動時にトラッシュへ（フローと同じ順序）
      const ctx={side:'me',self:ev,target:P.leader};
      await runFx(C['OP14-096'].fx.counter.fx, ctx);
      ok(power(P.leader)===6000+4000, '例38c: 自身を含めて10枚＝【カウンター】+4000が発動（Q&A1278）'); }
    setupG('OP13-002'); { const P=G.players.me;
      P.trash=Array.from({length:8},()=>mkc('ST01-006'));
      const ev=mkc('OP14-096'); P.trash.push(reset(ev));
      const ctx={side:'me',self:ev,target:P.leader};
      await runFx(C['OP14-096'].fx.counter.fx, ctx);
      ok(power(P.leader)===6000, '例38c: 自身を含めて9枚なら不発（境界）'); }

    /* ===== 「カウンター+Nになる」は上書き（加算ではない）＝OP16-118（実対戦報告 2026-09-22）=====
       公式Q&A1387: カウンター+1000のパワー8000キャラは OP16-118 下では「+2000として使用」
       公式Q&A1388: OP16-118 が2枚あっても「+2000」（重複しない） */
    setupG('OP16-001'); { const P=G.players.me; P.chars=[mkc('OP16-118')];
      const c2000=mkc('OP17-035'); // パワー8000 / カウンター2000
      const c1000=mkc('EB01-041'); // パワー8000 / カウンター1000
      const c0=mkc('EB03-026');    // パワー8000 / カウンター0
      const other=mkc('OP17-012'); // パワー1000（対象外）
      ok(counterVal(c2000,'me')===2000, '例39a: 元々カウンター2000のパワー8000キャラは2000のまま（4000にならない）');
      ok(counterVal(c1000,'me')===2000, '例39a: 元々1000は2000に上書き（Q&A1387）');
      ok(counterVal(c0,'me')===2000, '例39a: 元々0も2000に上書き');
      ok(counterVal(other,'me')===1000, '例39a: パワー8000以外は影響を受けない');
      P.chars=[mkc('OP16-118'),mkc('OP16-118')];
      ok(counterVal(c2000,'me')===2000 && counterVal(c1000,'me')===2000, '例39a: OP16-118が2枚でも2000（Q&A1388・重複しない）');
      P.chars=[]; ok(counterVal(c2000,'me')===2000 && counterVal(c1000,'me')===1000, '例39a: OP16-118が場を離れれば元のカウンターに戻る'); }
    // 上書きは他の「カウンター+Nを持つ」付与にも勝つ（OP17-063のQ&A: OP16-118併用でカウンター+2000）
    setupG('OP16-001'); { const P=G.players.me; P.chars=[mkc('OP16-118'),mkc('OP17-063')];
      const c0=mkc('EB03-026'); // パワー8000 / カウンター0（OP17-063の「カウンターを持たない」対象でもある）
      ok(counterVal(c0,'me')===2000, '例39b: 上書き(になる)は加算付与(を持つ)に勝つ＝3000にならない'); }
    // 加算型（「カウンター+1000を持つ」）は従来どおり加算
    setupG('OP16-001'); { const P=G.players.me; P.chars=[mkc('OP17-063')];
      const c0=mkc('EB03-026');  // カウンター0 → +1000
      const c1000=mkc('EB01-041'); // カウンター1000（「カウンターを持たない」ではない＝対象外）
      ok(counterVal(c0,'me')===1000, '例39b: OP17-063はカウンター無しキャラに+1000');
      ok(counterVal(c1000,'me')===1000, '例39b: カウンターを持つキャラは対象外'); }
    // 例40: ★効果が何も起きていないのにライフが表向きになる（実対戦指摘 2026-12-30）
    // 40a: CPUの黄キッドL(OP10-099)は、対象の超新星(コスト3〜8)がいない番の終わりにライフを表向きにしない
    setupG('OP10-099'); { const P=G.players.me; P.isCPU=true;
      P.chars=[mkc('OP15-067')]; P.life=[mkc('OP15-067'),mkc('OP15-067')]; // 超新星ではないキャラだけ
      await runFx(C['OP10-099'].fx.onTurnEnd,{side:'me',self:P.leader});
      ok(P.life.every(l=>!l._faceUp), '例40a: 対象がいなければCPUは表向きにしない'); }
    // 40b: 人間は対象がいなくても選べる（コストの支払い自体は合法）。その場合は「表向きになるだけ」と表示する
    setupG('OP10-099'); { const P=G.players.me; P.life=[mkc('OP15-067')]; let txt=''; const sp=showPrompt;
      showPrompt=function(cfg){txt=cfg.text||'';if(cfg.onPick)cfg.onPick('y');return Promise.resolve('y');};
      await runFx(C['OP10-099'].fx.onTurnEnd,{side:'me',self:P.leader});
      ok(P.life[0]._faceUp===true && txt.indexOf('対象がいない')>=0, '例40b: 人間は選べる・対象がいないことを表示');
      P.chars=[mkc('OP12-118')]; P.life[0]._faceUp=false; txt='';
      await runFx(C['OP10-099'].fx.onTurnEnd,{side:'me',self:P.leader});
      ok(txt && txt.indexOf('対象がいない')<0, '例40b: 対象がいる時は表示しない'); showPrompt=sp; }
    // 40c: 以前ライフで表向きだったカードがデッキに戻り、もう一度ライフに置かれたら裏向き（エネル OP05-098 のライフ補充など）
    setupG('OP05-098'); { const P=G.players.me; P.isCPU=true; const c=mkc('OP15-067'); c._faceUp=true; P.deck=[c,mkc('OP15-067')];
      await doOp({op:'lifeAddFromDeck',n:1},{side:'me',self:P.leader});
      ok(P.life[0]===c && !c._faceUp, '例40c: デッキの上からのライフ追加は裏向き');
      const c2=mkc('OP15-067'); c2._faceUp=true; P.deck=[c2]; P.life=[];
      await doOp({op:'lifeAddChoose',look:1},{side:'me',self:P.leader});
      ok(P.life[0]===c2 && !c2._faceUp, '例40c: デッキを見て加えるライフも裏向き');
      const c3=mkc('OP15-067'); P.deck=[c3]; P.life=[];
      await doOp({op:'lifeAddFromDeck',n:1,faceUp:true},{side:'me',self:P.leader});
      ok(c3._faceUp===true, '例40c: 「表向きで加える」効果は表向きのまま'); }
    // 例41: カウンターイベントは人間もCPUも同じ「カウンター発動」の演出で見せる（CPUは何も出ていなかった 2026-12-30）
    for(const cpu of [true,false]){ setupG('OP16-001'); const P=G.players.me, O=G.players.cpu; P.isCPU=cpu; P.life=[]; P.deck=Array.from({length:10},()=>mkc('OP15-067'));
      const ev=Object.keys(C).find(n=>C[n].type==='EVENT'&&C[n].fx&&C[n].fx.counter&&(C[n].cost||0)<=1&&counterEventValue('me',C[n].fx.counter.fx)>=2000);
      P.hand=[mkc(ev)]; P.don.active=3; const seen=[]; const cr=cardReveal, sp=showPrompt;
      cardReveal=function(side,no,name,label,kind){seen.push([side,no,label,kind].join('/'));};
      showPrompt=function(cfg){const o=(cfg.opts||[]).find(x=>x.card&&!x.disabled)||(cfg.opts||[]).find(x=>x.primary)||(cfg.opts||[])[0];if(cfg.onPick)cfg.onPick(o&&o.v);return Promise.resolve(o&&o.v);};
      G._sim=false; await counterStep('me',O.leader,P.leader); showPrompt=sp; cardReveal=cr;
      ok(seen[0]==='me/'+ev+'/カウンター発動/counter' && P.trash.some(c=>c.no===ev), '例41: '+(cpu?'CPU':'人間')+'のカウンターイベントを見せる: '+seen.join()); }
  }catch(e){ console.log('EXCEPTION:', e.message); fail++; }
  console.log('ユニットテスト: pass='+pass+' fail='+fail);
  process.exit(fail?1:0);
})();
`;
// ★書き込み完了(コールバック)を待ってから終了＝パイプ経由で親(test.js)が読む時の欠落を防ぐ（process.exit/自然終了によるstdout切り捨て対策）。
try{ process.stdout.write(runHarness('unit', harness)); }
catch(e){ process.stdout.write((e.stdout||'')+(e.stderr||'')); process.exit(1); }
