// OpenJarvis 連携（public/js/ai.js）と、接続先を許可する CSP のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parseAiOrigins, contentSecurityPolicy, serveStatic } from '../src/worker.js'; // 事前に npm run build が必要

// ---------- ブラウザ用スクリプトを読み込む ----------
const storage = new Map();
const ctx = vm.createContext({
  console, URL, TextDecoderStream, Intl, JSON, Date, AbortController,
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v))
  },
  fetch: async () => { throw new TypeError('fetch failed'); }
});
for (const f of ['categories.js', 'ai.js']) {
  vm.runInContext(await readFile(new URL(`../public/js/${f}`, import.meta.url), 'utf8'), ctx, { filename: f });
}
const AI = vm.runInContext('AI', ctx);

function sse(chunks) {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    }
  });
}

// ---------- CSP ----------
test('AI_ORIGINS は http(s) のオリジンだけを許可する', () => {
  assert.deepEqual(parseAiOrigins('http://localhost:8000 http://127.0.0.1:8000'), ['http://localhost:8000', 'http://127.0.0.1:8000']);
  assert.deepEqual(parseAiOrigins('https://jarvis.example.com/, https://jarvis.example.com'), ['https://jarvis.example.com']);
  assert.deepEqual(parseAiOrigins("https://a.example.com/path javascript:alert(1) * 'unsafe-inline' https://x.example.com;script-src https://u:p@b.example.com"), []);
  assert.deepEqual(parseAiOrigins(undefined), []);
});
test('CSP の connect-src に AI_ORIGINS が入り、未設定なら self のみ', () => {
  assert.match(contentSecurityPolicy({ AI_ORIGINS: 'http://localhost:8000' }), /connect-src 'self' http:\/\/localhost:8000;/);
  assert.match(contentSecurityPolicy({}), /connect-src 'self';/);
});
test('画面の配信で CSP が付与される', () => {
  const res = serveStatic(new Request('https://kakeibo.example.com/'), { AI_ORIGINS: 'http://localhost:8000' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Content-Security-Policy'), /connect-src 'self' http:\/\/localhost:8000;/);
  assert.equal(serveStatic(new Request('https://kakeibo.example.com/js/ai.js')).status, 200);
});

// ---------- ai.js ----------
test('接続先 URL の正規化', () => {
  assert.equal(AI.normalizeUrl(' http://localhost:8000/ '), 'http://localhost:8000');
  assert.equal(AI.normalizeUrl('https://jarvis.example.com/base/'), 'https://jarvis.example.com/base');
  assert.equal(AI.normalizeUrl('ftp://localhost'), null);
  assert.equal(AI.normalizeUrl('javascript:alert(1)'), null);
  assert.equal(AI.normalizeUrl('http://u:p@localhost:8000'), null);
  assert.equal(AI.normalizeUrl('localhost:8000'), null);
});

test('思考部分（<think>）を取り除く', () => {
  assert.equal(AI.stripThinking('<think>考え中</think>\n答え'), '答え');
  assert.equal(AI.stripThinking('<think>まだ考え中'), '');
  assert.equal(AI.stripThinking('普通の答え'), '普通の答え');
});

const entries = [
  { id: '1', date: '2026-12-03', amount: 3200, category: 'supermarket', memo: 'イオン', createdAt: 1 },
  { id: '2', date: '2026-12-05', amount: 1200, category: 'dining', memo: '', createdAt: 2 },
  { id: '3', date: '2026-12-27', amount: 80000, category: 'rent', memo: '家賃', recurringId: 'r1', createdAt: 3 },
  { id: '4', date: '2026-11-10', amount: 5000, category: 'electricity', memo: '', createdAt: 4 },
  { id: '5', date: '2025-12-10', amount: 999, category: 'other', memo: '13か月前', createdAt: 5 }
];
const recurring = [{ id: 'r1', category: 'rent', amount: 80000, day: '27', memo: '家賃', startMonth: '2026-01' }];

test('家計簿データの要約：月別・カテゴリ別・固定費・明細', () => {
  const text = AI.buildContext({ entries, recurring, month: '2026-12', today: '2026-12-18', includeDetails: true });
  assert.match(text, /- 2026-12: 合計 84,400円（外食 1,200円、スーパー 3,200円、家賃 80,000円）/);
  assert.match(text, /- 2026-11: 合計 5,000円（電気 5,000円）/);
  assert.match(text, /- 2026-01: 合計 0円（記録なし）/);
  assert.doesNotMatch(text, /2025-12/); // 12 か月より前は含めない
  assert.match(text, /- 家賃（家賃）80,000円・毎月27日/);
  assert.match(text, /- 2026-12-03 スーパー 3,200円 イオン/);
  assert.match(text, /- 2026-12-27 家賃 80,000円 家賃（固定費）/);
  assert.doesNotMatch(text, /2026-11-10/); // 明細は対象月のみ
});

test('明細を送らない設定ではメモを含めない', () => {
  const text = AI.buildContext({ entries, recurring: [], month: '2026-12', today: '2026-12-18', includeDetails: false });
  assert.doesNotMatch(text, /イオン/);
  assert.match(text, /- 登録なし/);
});

test('ストリーミング応答を組み立てる（APIキー・モデルを送る）', async () => {
  AI.save({ url: 'http://localhost:8000', apiKey: 'oj_sk_test', model: 'qwen3:8b' });
  let sent;
  ctx.fetch = async (url, init) => {
    sent = { url, init };
    return new Response(sse([
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"外食が"}}]}\n\ndata: {"choices":[{"de',
      'lta":{"content":"増えています"}}]}\n\n',
      'data: [DONE]\n\n'
    ]), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  let out = '';
  for await (const c of AI.streamChat([{ role: 'user', content: 'どう？' }])) out += c;
  assert.equal(out, '外食が増えています');
  assert.equal(sent.url, 'http://localhost:8000/v1/chat/completions');
  assert.equal(sent.init.headers.Authorization, 'Bearer oj_sk_test');
  assert.equal(sent.init.credentials, 'omit');
  const body = JSON.parse(sent.init.body);
  assert.equal(body.model, 'qwen3:8b');
  assert.equal(body.stream, true);
});

test('モデル未指定なら /v1/models の先頭を使う', async () => {
  AI.save({ model: '', apiKey: '' });
  const calls = [];
  ctx.fetch = async (url, init) => {
    calls.push(url);
    if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'llama3.2:3b' }, { id: 'qwen3:8b' }] });
    assert.equal(JSON.parse(init.body).model, 'llama3.2:3b');
    assert.equal(init.headers.Authorization, undefined);
    return new Response(sse(['data: {"choices":[{"delta":{"content":"OK"}}]}\n\n', 'data: [DONE]\n\n']));
  };
  let out = '';
  for await (const c of AI.streamChat([])) out += c;
  assert.equal(out, 'OK');
  assert.deepEqual(calls, ['http://localhost:8000/v1/models', 'http://localhost:8000/v1/chat/completions']);
});

test('接続エラー・認証エラーを区別する', async () => {
  ctx.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(AI.listModels(), (e) => e.code === 'network');
  ctx.fetch = async () => Response.json({ detail: 'Invalid API key' }, { status: 401 });
  await assert.rejects(AI.listModels(), (e) => e.code === 'unauthorized');
  ctx.fetch = async () => Response.json({ detail: 'model not found' }, { status: 404 });
  await assert.rejects(AI.listModels(), (e) => e.code === 'http_404' && e.message === 'model not found');
});
