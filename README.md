# Totex

Totex は、ターミナルで AI に依頼すると、隣のキャンバスに結果が返ってくる IDE です。AI が開いた画面を自分で操作して、気づいたことをその場で次の指示にできます。

> 土日の落ち込みが分かるように、土日だけ色を変えて。変更前の画像も横に残して。

![右のターミナルで AI に色分けを依頼。左に変更前のスクリーンショット、中央に土日がオレンジになった操作可能なページが並ぶ](docs/images/canvas-comparison.png)

*Totex のデモ用セッションで撮影しました。会話は説明用の例で、グラフはサンプルデータです。*

**1 つのタブに、1 つのキャンバスと複数のターミナル。** 上の例では、変更前の画像を残したまま、修正版の「14日間」を押して先週の土日も確認できます。別のターミナルで AI にテストを頼んでも、比較していた画面はそのままです。

[ダウンロード](https://github.com/sasaki-s-sci/totex/releases/latest) · [利用ガイド](docs/guide.md) · [AI と接続して試す](docs/feedback.md) · [ターミナル間で画面を共有する](docs/canvas.md) · [更新と復帰](docs/updates.md)

## ガイドを手元で読む

リポジトリのルートで次のコマンドを実行します。

```sh
npm install -g @dooc-dev/dooc
dooc reader run docs
```

編集には `dooc editor run docs`、文書構成とリンクの検証には `dooc check docs/dooc.yaml` を使います。
