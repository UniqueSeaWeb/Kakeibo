# かんたん家計簿

スマホで使える家計簿 Web アプリ（PWA）です。外食・スーパー・コンビニ・電気・水道・ガス・カーシェア・固定費の支出を記録し、月別・カテゴリ別の金額や 12 か月の推移を確認できます。

Cloudflare（無料枠）で公開すると、**エンドツーエンド暗号化されたクラウド同期**で複数の端末から同じデータを使えます。

## 主な機能

| 画面 | 内容 |
| --- | --- |
| 記録 | カテゴリをタップ → 金額入力 → 記録。メモは過去の入力から候補を表示 |
| 明細 | 月ごとの明細を日付別に表示。カテゴリで絞り込み、タップで編集・削除 |
| 集計 | 月の合計と前月比、分類別の割合、カテゴリ別の金額と前月比、12 か月の推移グラフ |
| AI相談 | 自分の PC で動く [OpenJarvis](https://github.com/open-jarvis/OpenJarvis)（ローカル AI）に、表示中の月の家計簿について質問（分析・前月比較・節約のヒントなど） |
| 設定 | クラウド同期、毎月の固定費（自動記録）、CSV 書き出し、バックアップ・復元 |

## セキュリティ設計

| 層 | 仕組み |
| --- | --- |
| ログイン | **Cloudflare Access**（メールのワンタイムコード）。アプリ全体がログイン必須になり、許可したメールアドレス以外は画面すら表示されません |
| API の認証 | Worker でも Access の JWT（RS256 署名・aud・iss・有効期限）を検証し、許可リスト `ALLOWED_EMAILS` と照合。設定不足や検証失敗はすべて拒否 |
| データの暗号化 | 端末内で **AES-256-GCM** により暗号化してから送信。鍵は合言葉から **PBKDF2-SHA256（60 万回）** で導出。サーバー（Cloudflare）には暗号文しか保存されず、運営者を含め誰も中身を読めません |
| 改ざん検知 | 記録 ID を追加認証データ（AAD）に含め、暗号文の改ざん・入れ替えを検知 |
| 端末内の鍵 | 取り出し不可（non-extractable）の鍵として IndexedDB に保存 |
| Web の防御 | 厳格な CSP（インラインスクリプト禁止）、HSTS、クリックジャッキング対策、同一オリジン + JSON のみ受け付ける CSRF 対策 |
| AI 相談 | 端末内で集計したデータを、自分の OpenJarvis に**ブラウザから直接**送信（Cloudflare は経由しない）。画面が通信できる外部の接続先は CSP で `AI_ORIGINS` に限定 |

> **合言葉を忘れるとクラウドのデータは復元できません。** 端末内のデータとバックアップファイルは残ります。

## Cloudflare への公開手順（無料）

必要なもの：Cloudflare アカウント、Node.js 20 以上

```sh
npm install
npx wrangler login

# 1. データベースを作成し、表示された database_id を wrangler.jsonc に記入
npx wrangler d1 create kakeibo
npm run db:migrate:remote

# 2. デプロイ（https://kakeibo.<あなたのサブドメイン>.workers.dev で公開）
npm run deploy
```

3. **Cloudflare Access を有効化**
   1. Cloudflare ダッシュボード → Zero Trust を開き、初回はチーム名を決めて Free プランを選択
   2. Workers & Pages → `kakeibo` → **Access** タブで Access を有効化（すべてのトラフィック）
   3. 「Cloudflare Access を管理」から、許可するメールアドレスを自分のものだけにする
   4. Access アプリケーションの **AUD タグ** をコピー
4. `wrangler.jsonc` の `TEAM_DOMAIN`（`https://<チーム名>.cloudflareaccess.com`）と `POLICY_AUD`（AUD タグ）を設定して `npm run deploy`。許可するメールアドレスは `npx wrangler secret put ALLOWED_EMAILS` で登録
5. スマホで URL を開き、メールに届くコードでログイン →「設定 → クラウド同期」で合言葉を設定

2 台目以降の端末は、同じ URL でログインして合言葉を入力するだけで同じデータを使えます。

### GitHub Pages 版からの移行

1. GitHub Pages 版で「設定 → バックアップを保存」
2. Cloudflare 版で「設定 → バックアップから復元」
3. クラウド同期を設定

## AI 相談（OpenJarvis 連携）

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) は、自分の PC 上でローカル LLM（Ollama など）を動かす AI 基盤です。その API サーバー（`jarvis serve`、OpenAI 互換）に家計簿の画面から接続し、家計の相談ができます。

### 送られるデータ

「AI相談」で送信するたびに、次の内容を設定した接続先にだけ送ります。

- 直近 12 か月の月別・カテゴリ別の合計金額
- 毎月の固定費の一覧
- 表示中の月の明細（日付・カテゴリ・金額・メモ）。画面のチェックを外すと送りません

会話はページを閉じると消え、端末にもクラウドにも保存しません。

### PC で使う（いちばん簡単）

1. PC に OpenJarvis をインストール（macOS・Linux・WSL2 の場合。Windows は [公式の手順](https://open-jarvis.github.io/OpenJarvis/getting-started/install/)）

   ```sh
   curl -fsSL https://open-jarvis.github.io/OpenJarvis/install.sh | bash
   jarvis doctor   # モデルの準備ができたか確認
   ```

2. 家計簿のアドレスからの接続を許可して、API サーバーを起動

   ```sh
   OPENJARVIS_CORS_ORIGINS=https://kakeibo.<あなたのサブドメイン>.workers.dev \
     jarvis serve --host 127.0.0.1 --port 8000
   ```

   `--host 127.0.0.1` で PC の中からだけ接続できるようにします（既定の `0.0.0.0` では API キーの設定が必要です）。

3. PC のブラウザ（Chrome・Edge・Firefox）で家計簿を開き、「設定 → OpenJarvis（AI相談）」で接続先 `http://localhost:8000` を保存して接続テスト
4. 「AI相談」タブで質問。Chrome で「ローカルネットワークへのアクセス」の確認が出たら許可してください

接続先 `http://localhost:8000` と `http://127.0.0.1:8000` は、最初から `wrangler.jsonc` の `AI_ORIGINS` で許可しています。

### スマホから使う

HTTPS のページから PC の `http://` へは接続できないため、`jarvis serve` を HTTPS で公開します（例：Cloudflare Tunnel）。Safari で `localhost` に接続できない場合も同じ方法を使います。

1. API キーを作り、キーを付けて起動（外部から届くようになるため**必須**）

   ```sh
   export OPENJARVIS_API_KEY="oj_sk_$(openssl rand -base64 32 | tr -d '/+=')"
   echo "$OPENJARVIS_API_KEY"   # 家計簿の設定に入力する
   OPENJARVIS_CORS_ORIGINS=https://kakeibo.<あなたのサブドメイン>.workers.dev \
     jarvis serve --host 127.0.0.1 --port 8000
   ```

2. 別のターミナルで HTTPS のトンネルを作成（表示された `https://….trycloudflare.com` を控える）

   ```sh
   cloudflared tunnel --url http://localhost:8000
   ```

   クイックトンネルの URL は起動のたびに変わります。固定したい場合は名前付きトンネルで自分のドメインに割り当ててください。

3. `wrangler.jsonc` の `AI_ORIGINS` にそのオリジンを空白区切りで追加して `npm run deploy`

   ```jsonc
   "AI_ORIGINS": "http://localhost:8000 http://127.0.0.1:8000 https://jarvis.example.com"
   ```

4. スマホの「設定 → OpenJarvis（AI相談）」で、接続先にトンネルの URL、API キーに手順 1 のキーを入力して接続テスト

> API キーはこの端末の localStorage に保存されます。共用の端末では入力しないでください。

### うまくいかないとき

| 表示 | 確認すること |
| --- | --- |
| 接続できません | `jarvis serve` が起動しているか／`OPENJARVIS_CORS_ORIGINS` に家計簿のアドレス（末尾の `/` なし）を入れたか／接続先が `AI_ORIGINS` に含まれているか |
| API キーが違う | `OPENJARVIS_API_KEY` と設定画面のキーが同じか |
| 使えるモデルがありません | `jarvis doctor` でモデルのダウンロード状況を確認 |

## 開発

```sh
npm install
npm run db:migrate:local
echo "DEV_USER=dev@localhost" > .dev.vars   # ローカル専用の認証バイパス（localhost のみ有効）
npm run dev                                   # http://localhost:8787
npm test                                      # JWT 検証・CSP・AI 連携のテスト

# AI 相談を試すとき（別のターミナル）
OPENJARVIS_CORS_ORIGINS=http://localhost:8787 jarvis serve --host 127.0.0.1 --port 8000
```

## 構成

```
public/               画面（静的ファイル）
  index.html
  css/style.css       スタイル（余白は 8 の倍数、ダークモード対応）
  js/categories.js    カテゴリ定義
  js/store.js         端末内の保存・固定費の自動記録・同期の変更管理
  js/sync.js          暗号化とクラウド同期
  js/ai.js            OpenJarvis 連携（データの要約、API 呼び出し）
  js/app.js           画面の処理
  sw.js               オフライン対応（Service Worker）
src/worker.js         API（Access JWT 検証、暗号文の保存・取得）と画面ファイルの配信（CSP などのヘッダー付与。AI_ORIGINS を connect-src に反映）
scripts/build-static.mjs  public/ を Worker に同梱するモジュールを生成（デプロイ時に自動実行）
migrations/           D1 のテーブル定義
wrangler.jsonc        Cloudflare の設定
```

## 無料枠の目安

Workers は 1 日 10 万リクエスト、D1 は 5 GB、Cloudflare Access は 50 ユーザーまで無料です。個人の家計簿であれば十分に収まります。
