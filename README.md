# Beats forge

無料で使える音楽制作アプリ(DAW)。ブラウザでそのまま動き、Android タブレット用の APK にもなる。
A free DAW for tablets and browsers — no account, no server, no build step for the web version.

## できること (v0.4)

- **タブレット向けUI** — 指とペンの両対応。ツール切替(描く / 選択 / 消す)、2本指ピンチでズーム、
  大きめのボタン、初回ガイド
- **アレンジ画面** — クリップの作成・移動・長さ変更・複製、トラック間移動、ループ範囲
- **ノート編集(ピアノロール)** — タップで音符を置く、ドラッグで移動、範囲選択、スナップ(3連符対応)、ベロシティ
- **楽器128種 + ドラムキット** — General MIDI 音源(GeneralUser GS、サンプリング音源)
- **内蔵シンセ** — 2オシレーター + ユニゾン(スーパーソウ) + ローパスフィルター + ADSR、プリセット7種
- **エフェクト** — トラックごとに3バンドEQ・ディレイ・リバーブ・コーラス・ドライブ、マスターリミッター
- **ミキサー画面** — 縦フェーダー、パン、リバーブ送り、ミュート/ソロ、メーター
- **鍵盤 / ドラムパッド** — 画面を叩いて演奏(マルチタッチ)。PCキーボード、Web MIDI にも対応
- **ループステーション(全画面モード)** — 上のバーの「🔁 ルーパー」で開く。実機のルーパー(BOSS RC-505mkII の取扱説明書を参照)と同じ操作体系:
  - 5トラック。丸ボタン1つで **録音 → 再生 → 重ね録り**(順番は設定で変更可)。赤=録音 / 緑=再生 / 黄=重ね録り
  - 1本目は自由な長さで録れて、その長さからテンポが決まる。2本目以降は小節の頭から始まり小節ぴったりの長さになる
  - ■ で停止、長押しで消去、↶ で取り消し/やり直し、全部スタート/ストップ
  - トラックごとの設定: 逆再生、ワンショット、パン、半分/2倍速、長さ固定、置き換え録音、フェード/ループ末尾で停止
  - **INPUT FX / TRACK FX 各4スロット、26種類**: LPF/HPF/BPF、DJフィルター、フェイザー、フランジャー、コーラス、スライサー、オートパン、リングモジュレーター、ディストーション、ローファイ、ラジオ、ピッチ、オクターブ、ハーモニー、ロボット、ディレイ、テープエコー、パンディレイ、リバーブ、ロール、ビートリピート、ビートスキャッター、ビートシフト、レコードストップ
  - リズムガイド10種とTAPテンポ、AUTO REC、BOUNCE、メモリー8個、ループをDAWのトラックへ送る
  - 録音・再生はすべてオーディオスレッド(AudioWorklet)内でサンプル単位に処理。スピーカー→マイクの遅れは自動測定して補正
  - 制限: 4/4拍子のみ。ループがある間はテンポ変更不可。ボコーダー、FXシーケンサー、MIDI同期は無い
- **オーディオ** — 音声ファイルの読み込み、マイク録音、波形表示
- **保存** — 自動保存、プロジェクトファイル(音声込み)の保存/読み込み、WAV書き出し
- 元に戻す/やり直す、メトロノーム、日本語/英語切り替え

データはすべて端末内に置かれ、サーバーには何も送らない。

## ブラウザで動かす

静的ファイルだけなので、どのHTTPサーバーでも動く。

```sh
npm start          # = python3 -m http.server 8080
# http://localhost:8080 を開く
```

公開するときは GitHub Pages などの静的ホスティングにそのまま置けばよい
(Settings → Pages → Deploy from a branch → ルートを指定)。

## Android アプリ (APK) を作る

[Capacitor](https://capacitorjs.com/) で WebView に包んでいる。必要なもの: Node.js 24 以上、JDK 21、Android SDK。

```sh
npm install
npm run android:apk
# → android/app/build/outputs/apk/debug/app-debug.apk
```

できた APK をタブレットにコピーして開けばインストールできる(「提供元不明のアプリ」の許可が必要)。
これはデバッグ署名の APK で、Google Play には出せない。Play に出すにはリリース署名が要る。

アプリ内での保存先は `Documents/BeatsForge/`。書き込めない端末では共有シートが開く。
アイコンを作り直すときは `node scripts/android-icons.mjs`。

## 開発

Web 側は依存パッケージなし、ビルドなしの素の ES Modules。

```sh
npm test           # ロジックの単体テスト (node:test)
npm run e2e        # ブラウザでの通しテスト (Playwright + Chromium が必要)。タッチ操作も含む
```

| 場所 | 中身 |
| --- | --- |
| `js/model.js` | プロジェクトのデータ構造と純粋関数(拍単位) |
| `js/store.js` | 状態管理とアンドゥ履歴 |
| `js/audio/engine.js` | 再生トランスポート(先読みスケジューラ)とオフライン書き出し |
| `js/audio/graph.js` | ミキサーの信号経路。再生と書き出しで同じものを使う |
| `js/audio/sf2.js` | SoundFont 2 の読み込みと発音 |
| `js/audio/loopcore.js` `station-worklet.js` | ループステーションの中核(録音・再生・重ね録りをサンプル単位で行う純粋なDSP。Nodeで単体テスト) |
| `js/audio/fxcore.js` `fx-worklet.js` `stationfx.js` | ループステーションのエフェクト |
| `js/audio/station.js` `js/ui/station.js` | ループステーションの配線・リズム・メモリーと全画面UI |
| `js/audio/synth.js` `drums.js` | 内蔵シンセ / シンセドラム |
| `js/ui/` | 上部バー、アレンジ、ノート編集、音色、ミキサー、鍵盤、初回ガイド |
| `js/native.js` | Android アプリ内でのファイル保存 |
| `android/` | Capacitor が生成した Android プロジェクト |

再生タイミングは、JSのタイマーで少し先までを `AudioContext.currentTime` 基準で予約する方式
([A tale of two clocks](https://web.dev/articles/audio-scheduling))。

## 音源のライセンス

`assets/GeneralUser-GS.sf2` は S. Christian Collins 氏の GeneralUser GS v2.0.3。
ライセンスは `assets/GeneralUser-GS.LICENSE.txt` を参照(商用を含め自由に利用・再配布できる)。

## まだ無いもの

MIDIのリアルタイム録音、オートメーション、テンポ/拍子の変更、オーディオのタイムストレッチ、
録音のレイテンシ補正、プラグイン、MIDIファイル入出力、共同編集。
