# NDLOCR-Lite Web MVP

iPhoneのSafariで画像1枚をOCRするためのPWA MVPです。`ndl-lab/ndlocr-lite` のONNXモデルとONNX Runtime Webをローカル配下に同梱し、端末内推論します。

## 使い方

PCだけで確認する場合:

```powershell
node dev-server.js 8000
```

iPhoneから同じPCへ接続する場合:

```powershell
$env:HOST = "0.0.0.0"
node dev-server.js 8000
```

PCとiPhoneが同じネットワークにいる場合は、iPhoneのSafariで次のように開きます。

```text
http://PCのIPアドレス:8000/
```

PWAとしてホーム画面に追加したい場合やオフライン保存を使う場合は、HTTPSで配信してください。`http://PCのIPアドレス:8000/` は動作確認用です。

ONNX Runtime WebのWASM実行では、配信先が `Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: require-corp` を返せる必要があります。このリポジトリにはNetlify形式の `_headers` を同梱しています。

モデルは最大約42MB、同梱アセット全体は約190MBあります。Cloudflare Pagesは単一ファイル25MiB制限があるため、このままではモデルを置けません。50MB以上の静的ファイルを配信でき、上記ヘッダーを設定できるHTTPSホスト、または自前HTTPSサーバーで公開してください。

## iPhone単体で使う流れ

1. HTTPSで公開したURLをiPhoneのSafariで開く。
2. 「オフライン保存」を押して、アプリ本体・ONNX Runtime・OCRモデルを端末に保存する。
3. Safariの共有メニューから「ホーム画面に追加」を選ぶ。
4. 以後はホーム画面のアイコンから起動し、画像を選択してOCRする。

モデル一式が大きいため、初回保存はWi-Fi接続で行ってください。

## 現在の範囲

- 画像1枚の読み込み
- 行検出モデルによる文字行検出
- PARSeq 30/50/100文字モデルによるカスケード認識
- 簡易読み順整序
- テキスト表示、コピー、TXT/JSON保存

PDF、複数画像一括処理、NDLOCR-Lite本体と同等の読み順整序、テキストレイヤーPDF出力は未対応です。

## 参照している外部資産

- NDLOCR-Lite: https://github.com/ndl-lab/ndlocr-lite
- ONNX Runtime Web: https://onnxruntime.ai/docs/tutorials/web/
