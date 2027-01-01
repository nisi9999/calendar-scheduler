# 公開とログインの準備（最初に1回だけ）

かかるお金は0円です。カードの登録を求められたら、先へ進まずに止まってください。

> **大事：** クライアントシークレットやパスワードは、チャットにもファイルにも書きません。
> 手順4で、ターミナルに直接貼り付けます。

画面の名前は変わることがあります。英語表示の場合の名前をかっこ内に書いています。

進む順番：**GitHub → Cloudflare → Google → 秘密の値の登録 → 公開 → iPhone**
（Googleの登録にCloudflareのURLが要るため、この順番です）

---

## 1. GitHub に置き場所を作る

1. GitHubで `calendar-scheduler` という名前の **公開（Public）** リポジトリを作ります。無料プランでGitHub Pagesを使うには公開が必要です。
   - 公開されるのはアプリのプログラムだけです。予定・To Do・メールアドレス・秘密の値は含まれません。
2. `worker/wrangler.toml` の `YOUR-GITHUB-NAME` を、2か所とも自分のGitHubのユーザー名（小文字）に書き換えます。

## 2. Cloudflare にログイン用サーバーを置く

Cloudflareの無料アカウントを用意してから、ターミナルで `calendar-scheduler/worker` フォルダに移動し、1行ずつ実行します。

```bash
npx wrangler@4 login
```

ブラウザが開くので許可します。

```bash
npx wrangler@4 kv namespace create SESSIONS
```

表示された `id` を `wrangler.toml` の `YOUR-KV-ID` と置き換えます（「設定に追加するか」と聞かれたら **No**。自分で書き換えます）。

```bash
npx wrangler@4 deploy
```

初めてのときは、workers.dev のサブドメイン名を決めるように言われます。最後に出る
`https://calendar-scheduler-login.○○.workers.dev` が **Worker URL** です。控えておきます。

## 3. Google にアプリを登録する

[Google Cloud Console](https://console.cloud.google.com/) を、**予定が入っているのと同じGoogleアカウント**で開きます。

1. 上のプロジェクト選択から「新しいプロジェクト」を作ります（名前は `calendar-scheduler` など）。
2. 「APIとサービス」→「ライブラリ」で、次の3つを検索してそれぞれ「有効にする」を押します。
   - Google Calendar API
   - Google Sheets API
   - Google Drive API
3. メニューから「Google Auth Platform」を開いて「開始（Get started）」を押し、アプリ名・自分のメール・対象は **外部（External）** で進めます。
4. 「データアクセス（Data Access）」→「スコープを追加または削除」で次を追加して保存します。
   - `openid`
   - `https://www.googleapis.com/auth/userinfo.email`
   - `https://www.googleapis.com/auth/calendar`
   - `https://www.googleapis.com/auth/drive.file`
5. 「ブランディング（Branding）」で次を入れて保存します。空欄のままだと、次の公開ボタンが押せません。ロゴは付けません（審査が必要になることがあるため）。
   - アプリのホームページ：`https://<GitHubのユーザー名>.github.io/calendar-scheduler/`
   - プライバシー ポリシー：`https://<GitHubのユーザー名>.github.io/calendar-scheduler/privacy.html`
   - 承認済みドメイン：`<GitHubのユーザー名>.github.io`
6. 「対象（Audience）」で「**アプリを公開（Publish app）**」を押し、公開ステータスを **本番環境（In production）** にします。
   - 「テスト」のままだと7日ごとにログインが切れます。
   - 審査の申請はしません。自分だけが使うアプリなので、未確認のままで大丈夫です。
   - 本番にしても、メールアドレスが違う人はWorkerが断るので使えません。
7. 「クライアント（Clients）」→「クライアントを作成」で、種類は **ウェブ アプリケーション**。
   - 「承認済みのリダイレクト URI」に `<Worker URL>/auth/callback` を追加します。
   - 「承認済みの JavaScript 生成元」は空のままで構いません。
8. 作成すると **クライアントID** と **クライアント シークレット** が出ます。
   シークレットは**この画面でしか見られない**ので、閉じずに手順4へ進みます。

> **補足：** 手順3の途中で、対象に **個人用（Personal）** が選べる場合があります。作った本人だけが使える種類で、
> 未確認の警告も7日の期限もありません。ただし後から「外部」には変えられず、ウェブアプリで使えるかは公式の説明に書かれていません。
> 試してうまくいかなければ、プロジェクトを作り直して「外部」で進めます。

## 4. 秘密の値を登録する

`worker` フォルダで1つずつ実行し、聞かれたら値を貼り付けてEnterを押します（貼り付けた文字は画面に出ません）。

```bash
npx wrangler@4 secret put GOOGLE_CLIENT_ID
```

```bash
npx wrangler@4 secret put GOOGLE_CLIENT_SECRET
```

```bash
npx wrangler@4 secret put ALLOWED_EMAIL
```

`ALLOWED_EMAIL` には、使うGoogleアカウントのメールアドレスを入れます。このアカウント以外はログインできません。

## 5. アプリを公開する

1. `app/src/config.js` の `WORKER_URL` を、手順2の Worker URL に書き換えてコミットします（末尾の `/` は付けません）。
2. GitHubのリポジトリの「Settings」→「Pages」→「Build and deployment」の「Source」を **GitHub Actions** にします。
3. `main` ブランチをGitHubに送ります。「Actions」タブで緑のチェックが付けば公開完了です。
   先に送って失敗していた場合は、「Re-run all jobs」でやり直せます。

URLは `https://<GitHubのユーザー名>.github.io/calendar-scheduler/` です。まずMacのブラウザで開いて確かめます。

## 6. iPhone で使い始める

1. **Safari** でURLを開き、共有ボタン →「ホーム画面に追加」。
2. ホーム画面のアイコンから開き、「Googleでログイン」を押します（Safariとホーム画面のアプリは別扱いなので、ログインは必ずアイコンから）。
3. 「このアプリは Google で確認されていません」と出たら、自分で作ったアプリなので正常です。
   「詳細」→「calendar-scheduler（安全ではないページ）に移動」で進みます。
4. 許可の画面では、**すべての項目にチェック**を入れます。

### 確認すること

- [ ] ログイン後、ホーム画面のアプリに戻って予定が出る
- [ ] To Doを1つ追加すると、Googleドライブに `Calendar scheduler ToDo` ができる
- [ ] 1時間以上あとに開いても、ログインなしで使える
- [ ] 「Claudeに相談」でClaude Duetが開く
- [ ] 機内モードで開くと、最後に読んだ予定とTo Doが出る
- [ ] Claudeに「To Doに○○を足して」と頼むと、アプリにも出る

## 7. メモをNotionに保存できるようにする

1. Notionに、メモ用の空のデータベースを1つ作ります（名前の例：`Calendar scheduler メモ`）。
2. パソコンで https://app.notion.com/developers/connections を開き、「Developer connections」→「New connection」。
3. 名前を `Calendar scheduler`、「Authentication method」を **API token** にして「Create connection」。
4. 「Configuration」タブで、コンテンツの読み取り・更新・挿入（Read / Update / Insert content）を有効にします。ユーザー情報は不要です。
5. 「Content access」タブ →「Edit access」で、**1のデータベースだけ**を選びます。
6. `worker` フォルダで次を実行し、「Configuration」タブの API token を貼り付けます（貼り付けた文字は画面に出ません）。

```bash
npx wrangler@4 secret put NOTION_TOKEN
```

7. 続けて、データベースの中の「データソース」のIDを登録します（データベースのURLのIDとは別のものです）。

```bash
npx wrangler@4 secret put NOTION_MEMO_SOURCE
```

8. `npx wrangler@4 deploy` でサーバーを更新してから、アプリを公開します。

---

## 困ったとき

| 症状 | 見るところ |
|---|---|
| `redirect_uri_mismatch` と出る | 手順3-7のURIが `<Worker URL>/auth/callback` と完全に同じか。反映に5分〜数時間かかることもあります |
| 「このアカウントでは使えません」 | 手順4の `ALLOWED_EMAIL` と、選んだGoogleアカウント |
| 7日くらいでログインが切れる | 手順3-6が「本番環境」か。切り替えたあとに一度ログインし直したか |
| 「Googleとの通信に失敗しました（403）」 | 手順3-2のAPIが3つとも有効か |
| 「通信できませんでした」が続く | `config.js` の `WORKER_URL` と、`wrangler.toml` の `APP_ORIGIN` |
| メモで「Notionにつながりません」 | 手順7-5で選んだデータベースと、手順7-6・7-7の値 |
| 半年以上使わなかった | Googleがログインや登録を自動で無効にすることがあります。ログインし直すか、手順3-7からやり直します |
