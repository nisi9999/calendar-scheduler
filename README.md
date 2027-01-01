# Calendar scheduler

iPhoneのホーム画面から開く、自分専用のカレンダー＋To Do アプリ（PWA）です。
予定はGoogleカレンダー、To DoはGoogleスプレッドシートに直接保存します。

- `app/` … 画面（GitHub Pages で公開する部分。ビルド不要）
- `worker/` … Googleのログインを保つための小さなサーバー（Cloudflare Workers）
- `tests/` … テスト（`npm test`）
