# ばね選定 (SpringFinder) — Obsidian Plugin

引張ばね・圧縮ばねの選定、実寸法ベースの特性グラフ表示、および Obsidian ノートとの連携（Markdown 表挿入、`spring-finder` コードブロック埋め込み、SVG グラフ保存）を行うプラグインです。

## 主な機能

- **114 シリーズ・9,234 型式・指定寸法用基準データを同梱**（引張 2,312 件・圧縮 6,922 件、BRAT 3 ファイル配布対応のため `main.js` 内へバンドル）
- **4 つの使用条件モード**：最小荷重＋最大荷重 / 最小荷重＋ストローク / 最大荷重＋ストローク / 取付長さ＋ストローク
- **リアルタイム絞り込み**：種類・フック・材質・シリーズ・型式系列・型式検索・追加数値条件チップ・OK のみ表示
- **実寸法ベース特性グラフ＆長さイメージ**：使用範囲・余裕ゾーン・限界超過を可視化、ホバーで任意の長さの荷重を確認
- **切断・長さ指定品**：LWS/LUS の有効長 L1、WFSP 系のコイル長 S、FW/FU 系・フック組込みタイプの指定 L から再計算。指定寸法を含む型式の検索・コードブロック保存に対応
- **Obsidian ノート連携**：
  - **ノートへ結果挿入**：選択中のばねの条件・計算結果を Markdown テーブルとしてカーソル位置へ挿入
  - **コードブロック埋め込み**：` ```spring-finder ... ``` ` ブロックを挿入し、ノート上で特性グラフ＋スペックをライブ描画・ワンクリック再編集
  - **SVG グラフ保存**：選択中の特性グラフを Vault 内へ SVG 保存し、通常の Markdown 画像リンクとして挿入

## ビルド方法

外部依存（Node.js / npm）なしで PowerShell のみでビルドできます。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build.ps1
```

ビルドすると、リポジトリ直下に `main.js` と `styles.css` が生成されます。

計算・カタログの検証は `node scripts/test-catalog.cjs` で実行できます。通常のビルドに Python は不要です。

## 追加したカタログ（2026-12-02）

- 丸線：WY/WR/WF/WL/WT/WM/WH/WB、NWL/NWM、WP、UL/UTT/UM/UH/UBB
- 異形線：SWY/SWU/SWR/SWS/SWN/SWC/SWF/SWL/SWM/SWH/SWB/SWG/SWZ/SWV/SWX
- 耐熱・ゲートカット：WFH/WLH/WMH/WHH、WSW/WSV
- ガイド用：RSWP/SWPB/BSWP/SWP/SWPL/SWMY
- エコノミー：E-GUL/E-GUTT/E-GUM/E-GUH/E-GUBB、E-GVUR/E-GVUF/E-GVUL/E-GVUM、E-GWAWT
- 引張・長さ指定：KWFM/KUFM、LWS/LUS、LWSHA/LWSHB/LUSHA/LUSHB、WFSP/BWFSP/UFSP/BUFSP、FWR/FWF/FWT/FUR/FUF/FUT

上記は既存の44シリーズへ追加・補完した範囲です。指定寸法品は基準組合せを収録し、全寸法を展開せず入力された寸法を公式式で計算します。

### LUS/LWS の切断後の計算

「切断ばねの有効長 L1」にフック組込み後の有効コイル長を入力します。`k = 基準k × 500 / L1`、`最大たわみ = L1 × 50%`、`荷重 = 初張力 + k × たわみ` で計算します。グラフ上の長さはフックを含まない有効コイル部分です。未入力では「有効長を指定」と表示し、OK判定しません。

### 参考値と許容値の区別

ガイド用ばねの公開ばね定数・密着長は参考値です。kgf/mm は9.80665倍、gf/mm は0.00980665倍して N/mm に換算します。許容たわみ・許容荷重が未確認のものは「許容値未確認」とし、OK候補に含めません。グラフは密着までの幾何学的参考範囲を表示します。

異形線ばねの断面を丸線として推定しません。未掲載の線径・密着長は未収録のまま表示します。SW系の荷重は、掲載ばね定数と100万回条件の許容たわみから計算します。

### データと出典

追加データは `data/ExpandedCatalog.json`、出典・版・件数・SHA256 は `data/ExpandedSources.json` に収録しています。旧データの2,815型式は変更していません。FA2018・プレス2017・モールド2022・エコノミー2024、および確認時点の公式商品ページを使用しており、全販売中SKU・洗浄追加工・特殊追加工・販売終了品の網羅を保証するものではありません。

`scripts/import-misumi-catalog.py --write` は公式資料の数表を再取り込みする開発用スクリプトです。PyMuPDF/lxml と、`artifacts/catalog/` の元PDF・HTML・商品ページ数表が必要です。通常の利用・ビルドでは、検証済みの同梱JSONを使用します。

## BRAT での導入（Private リポジトリ）

1. GitHub で Fine-grained PAT（対象リポジトリの `Contents: Read-only`）を発行する。
2. Obsidian の `Settings > BRAT` で Personal Access Token を登録する。
3. コマンドパレットから `BRAT: Add a beta plugin for testing` を実行し、本リポジトリの URL を指定する。

## 注意事項

初期選定用ツールです。収録範囲・出典は `data/Sources.json` と `data/ExpandedSources.json` を参照してください。採用時は最新カタログで仕様を確認してください。
