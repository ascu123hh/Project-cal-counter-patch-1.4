const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const match = html.match(/\/\* TESTABLE_CORE_START \*\/([\s\S]*?)\/\* TESTABLE_CORE_END \*\//);
if (!match) throw new Error('Cannot locate CaloMood testable core inside index.html');
const coreSource = match[1];

function getCore() {
  const context = { window: {}, AbortController, setTimeout, clearTimeout, fetch };
  vm.runInNewContext(coreSource, context, { filename: 'calomood-core.vm.js' });
  return context.window.CaloMoodCore;
}
function response(status, body, raw = false) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => raw ? String(body) : JSON.stringify(body)
  };
}
function geminiSuccess(text = '{"items":[{"name":"Phở","qty":"1 tô","kcal":450,"protein":25,"carb":60,"fat":10,"sodium":900}]}') {
  return response(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
}
function scanGemini(core, fetcher, options = {}) {
  return core.scan({ provider: 'gemini', model: 'gemini-test', key: 'secret-test', imageUrl: 'data:image/jpeg;base64,QUJD', fetcher, ...options });
}

test('Gemini: gửi API key trong header trước', async () => {
  const core = getCore(); let calls = 0;
  const result = await scanGemini(core, async (url, init) => {
    calls++; assert.match(url, /generateContent$/);
    assert.equal(init.headers['x-goog-api-key'], 'secret-test');
    assert.equal(init.headers['Content-Type'], 'application/json');
    return geminiSuccess();
  });
  assert.equal(calls, 1);
  assert.equal(result.items[0].kcal, 450);
});

test('Gemini: chỉ fallback sang ?key= khi request header bị lỗi mạng/CORS', async () => {
  const core = getCore(); let calls = 0;
  const result = await scanGemini(core, async (url, init) => {
    calls++;
    if (calls === 1) { assert.ok(init.headers['x-goog-api-key']); throw new TypeError('Failed to fetch'); }
    assert.match(url, /\?key=secret-test$/);
    assert.equal(init.headers['x-goog-api-key'], undefined);
    return geminiSuccess();
  });
  assert.equal(calls, 2);
  assert.equal(result.items.length, 1);
});

test('OpenRouter: Bearer key nằm trong Authorization header', async () => {
  const core = getCore();
  const result = await core.scan({
    provider: 'openrouter', model: 'provider/model', key: 'or-secret',
    imageUrl: 'data:image/jpeg;base64,QUJD', fetcher: async (url, init) => {
      assert.match(url, /openrouter.ai\/api\/v1\/chat\/completions$/);
      assert.equal(init.headers.Authorization, 'Bearer or-secret');
      const body = JSON.parse(init.body);
      assert.equal(body.messages[0].content[1].image_url.url, 'data:image/jpeg;base64,QUJD');
      return response(200, { choices: [{ finish_reason: 'stop', message: { content: '{"items":[{"name":"Cơm","kcal":500}]}' } }] });
    }
  });
  assert.equal(result.items[0].name, 'Cơm');
});

test('timeout mặc định là 45 giây và abort request khi quá hạn', async () => {
  const core = getCore();
  assert.equal(core.TIMEOUT, 45000);
  await assert.rejects(
    scanGemini(core, (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }, { once: true });
    }), { timeoutMs: 20 }),
    e => e.code === 'TIMEOUT'
  );
});

test('hủy thủ công truyền AbortSignal tới fetch và không thử fallback', async () => {
  const core = getCore(); const controller = new AbortController(); let calls = 0;
  const promise = scanGemini(core, (_url, init) => {
    calls++;
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    }, { once: true }));
  }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(promise, e => e.code === 'CANCEL');
  assert.equal(calls, 1);
});

test('JSON bị cắt bị từ chối, không nhặt object con để lưu nhầm', async () => {
  const core = getCore();
  await assert.rejects(
    scanGemini(core, async () => geminiSuccess('{"items":[{"name":"Phở","kcal":450}')),
    /JSON bị cắt|chưa hoàn chỉnh/
  );
});

for (const status of [401, 404, 429]) {
  test(`Gemini lỗi HTTP ${status} được phân loại`, async () => {
    const core = getCore();
    const message = status === 401 ? 'invalid api key' : status === 404 ? 'model not found' : 'rate limit quota';
    await assert.rejects(scanGemini(core, async () => response(status, { error: { message } })),
      e => status === 401 ? /API key không hợp lệ/.test(e.message) : status === 404 ? /Model/.test(e.message) : /giới hạn lượt gọi/.test(e.message));
  });
}

test('OpenRouter lỗi 401/404/429 được phân loại', async () => {
  const core = getCore();
  for (const status of [401, 404, 429]) {
    await assert.rejects(core.scan({
      provider: 'openrouter', model: 'x/y', key: 'x', imageUrl: 'data:image/jpeg;base64,AA==',
      fetcher: async () => response(status, { error: { message: status === 401 ? 'unauthorized' : status === 404 ? 'model not found' : 'rate limit' } })
    }));
  }
});

test('sang ngày mới: lưu tổng ngày cũ, xóa items hôm nay và giới hạn lịch sử 31 ngày', () => {
  const core = getCore();
  const state = { date: '2026-12-27', goal: 2800, tol: 10, items: [{ kcal: 450 }, { kcal: 550 }], hist: {} };
  core.rollState(state, '2026-12-28');
  assert.equal(state.hist['2026-12-27'].k, 1000);
  assert.equal(state.date, '2026-12-28');
  assert.equal(state.items.length, 0);
  for (let i = 1; i <= 40; i++) {
    const d = new Date(Date.UTC(2026, 10, i)).toISOString().slice(0, 10);
    state.hist[d] = { k: 100, g: 2800, t: 10 };
  }
  core.rollState(state, '2026-12-28');
  assert.ok(Object.keys(state.hist).length <= 31);
});

test('rollover xử lý date cũ sai định dạng mà không ghi nó vào lịch sử', () => {
  const core = getCore();
  const state = { date: 'not-a-date', goal: 2800, tol: 10, items: [{ kcal: 500 }], hist: {} };
  core.rollState(state, '2026-12-28');
  assert.equal(state.date, '2026-12-28');
  assert.deepEqual(state.hist, {});
  assert.equal(state.items.length, 0);
});

test('xuất dữ liệu không chứa API key/model; nhập hôm nay và lịch sử đúng cấu trúc', () => {
  const core = getCore();
  const current = {
    date: '2026-12-28', goal: 2800, tol: 10, na: 2300,
    items: [{ name: 'Món cũ', kcal: 200 }], hist: {},
    cfg: { gemini: { key: 'DO_NOT_EXPORT', model: 'private-model' } },
    metricEnabled: { protein: true, carb: true, fat: false, sodium: true }
  };
  const exported = core.exportData(current);
  assert.equal(JSON.stringify(exported).includes('DO_NOT_EXPORT'), false);
  assert.equal(JSON.stringify(exported).includes('private-model'), false);
  const imported = core.importData(current, {
    app: 'CaloMood', goal: 3000, tol: 5, na: 2000, date: '2026-12-28',
    items: [{ name: 'Bún', qty: '1 tô', kcal: 600, protein: 20 }],
    hist: { '2026-12-27': { k: 1800, g: 2800, t: 10 } },
    metricEnabled: { protein: false }
  }, '2026-12-28');
  assert.equal(imported.items[0].name, 'Bún');
  assert.equal(imported.goal, 3000);
  assert.equal(imported.hist['2026-12-27'].k, 1800);
  assert.equal(imported.metricEnabled.protein, false);
  assert.equal(imported.cfg.gemini.key, 'DO_NOT_EXPORT');
});

test('nhập bản sao lưu ngày khác: không ghi đè nhật ký đang mở', () => {
  const core = getCore();
  const current = { date: '2026-12-28', goal: 2800, tol: 10, na: 2300, items: [{ kcal: 300 }], hist: {}, metricEnabled: {} };
  const result = core.importData(current, { app: 'CaloMood', date: '2026-12-27', goal: 2800, tol: 10, items: [{ kcal: 700 }] }, '2026-12-28');
  assert.equal(result.items[0].kcal, 300);
  assert.equal(result.hist['2026-12-27'].k, 700);
});

test('chỉ số có thể bật/tắt bằng state; tắt không cộng vào tổng hiển thị', () => {
  const core = getCore();
  const items = [{ protein: 20, carb: 50, fat: 10, sodium: 500 }];
  const enabled = core.metricTotals(items, { protein: true, carb: true, fat: true, sodium: true });
  const disabled = core.metricTotals(items, { protein: false, carb: true, fat: false, sodium: true });
  assert.equal(enabled.protein, 20);
  assert.equal(disabled.protein, 0);
  assert.equal(disabled.fat, 0);
  assert.equal(disabled.carb, 50);
});

test('CaloMood proxy nhận base64, ids, note và kiểm tra schema items', async () => {
  const core = getCore();
  const result = await core.scan({
    provider: 'calomood', model: '', key: '', proxyUrl: 'https://example.workers.dev/scan',
    imageUrl: 'data:image/jpeg;base64,QUJD', ids: 'device-uuid-1234', note: 'ít nước mắm',
    fetcher: async (url, init) => {
      assert.equal(url, 'https://example.workers.dev/scan');
      const body = JSON.parse(init.body);
      assert.deepEqual(body, { image: 'QUJD', ids: 'device-uuid-1234', note: 'ít nước mắm' });
      return response(200, { items: [{ name: 'Cơm', qty: '1 phần', kcal: 500, protein: 20 }] });
    }
  });
  assert.equal(result.items[0].kcal, 500);
});
