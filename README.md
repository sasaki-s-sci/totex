# Totex

Totex は、ターミナルで AI と話しながら、隣のキャンバスで作ったものを見て、動かせる IDE です。

> このCSV、週末にアクセスが減ってる？ 日ごとの棒グラフをキャンバスに作って。7日間と14日間を切り替えたい。

グラフを見ると、金曜の 490 件から日曜の 180 件までアクセスが減っています。そこで、同じターミナルで続けます。

> ほんとだ。土日だけオレンジにしてみて。今のグラフも左に残して、見比べたい。

![右のターミナルでグラフを作り、色分けを依頼。左に変更前の画像、中央に操作できる修正版が並ぶ](docs/images/canvas-comparison.png)

*実際の Totex で撮影したデモです。Claude Code 風のターミナル表示と会話は作例で、グラフはサンプルデータを使っています。*

**1 つのタブで、複数のターミナルが同じキャンバスを共有します。** 修正版の「14日間」を押して先週の土日も比べたり、別のターミナルに切り替えて動作確認を頼んだりできます。左の画像はそのまま残ります。

ログインなしで試すには、[操作デモの HTML](docs/examples/demo.html) を保存し、Totex またはブラウザで開いてください。上の 3 つのボタンで場面を切り替えられます。

[ダウンロード](https://github.com/sasaki-s-sci/totex/releases/latest) · [利用ガイド](docs/guide.md) · [Claude Code で試す](docs/feedback.md) · [ターミナル間で画面を共有する](docs/canvas.md) · [更新と復帰](docs/updates.md)

## ガイドを手元で読む

リポジトリのルートで次のコマンドを実行します。

```sh
npm install -g @dooc-dev/dooc
dooc reader run docs
```

編集には `dooc editor run docs`、文書構成とリンクの検証には `dooc check docs/dooc.yaml` を使います。
