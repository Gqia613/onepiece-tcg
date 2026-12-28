# 操作音

`src/sfx.ts` が `/sfx/<名前>.m4a` を読み込む。名前は `SOUNDS` と1対1（`tests/audio-mute.test.ts` が確かめる）。
差し替えるときは同じ名前で上書きし、`src/sfx.ts` の `VERSION` を1つ上げる。

## 素材（すべて CC0。クレジットは不要だが、出どころとして残す）

| 素材集 | 作者 | 配布元 |
|---|---|---|
| Casino Audio 1.1 | Kenney | https://opengameart.org/content/54-casino-sound-effects-cards-dice-chips |
| Interface Sounds 1.0 | Kenney | https://opengameart.org/content/interface-sounds |
| 50 RPG sound effects | Kenney | https://opengameart.org/content/50-rpg-sound-effects |
| 75 CC0 breaking / falling / hit sfx | rubberduck | https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx |

1つの音は、計算で作った低音・風切り・鐘などに上の素材を重ねて作った（`scripts/sfx/build.py`）。
作り方は3組あり（重厚 heavy・鋭い sharp・素朴 dry）、音ごとに試聴して選んだ。割り当ては `build.py` の `PICK`。
素朴の組は、参考にした対戦サイトの音の「高さと時間ごとのおおまかな強さ」を測り、その形に寄せている（`dry-shape.json`）。サイトの音源そのものは使っていない。
長さの決まりごと: summon は60ms目、swing は260ms目、summonRare / summonSec は400ms目、reveal は420ms目に山が来る（画面の動きに合わせてある）。
