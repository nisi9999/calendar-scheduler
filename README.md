# Calendar scheduler

iPhoneのホーム画面から開く、自分専用のカレンダー＋To Do＋メモのアプリ（PWA）です。
予定はGoogleカレンダー、To DoはGoogleスプレッドシートに直接保存します。メモはログイン用サーバーを通してNotionに保存します。

- `app/` … 画面（GitHub Pages で公開する部分。ビルド不要）
- `worker/` … Googleのログインを保つための小さなサーバー（Cloudflare Workers）
- `tests/` … テスト（`npm test`）

公開とログインの準備は [docs/setup.md](docs/setup.md) をご覧ください。

手元で画面を確かめるときは `node dev/mock-server.mjs` を実行し、http://localhost:8788 を開きます。
本物のGoogleにはつながらず、見本の予定とTo Doが表示されます。
