const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_DAILY_LIMIT = 10;
const MAX_NOTE_CHARS = 500;
const MAX_IMAGE_BYTES_DEFAULT = 7 * 1024 * 1024;

function corsFor(request, env) {
  const origin = request.headers.get('Origin') || '';
  const configured = String(env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
  let allowOrigin = '*';
  if (!origin) allowOrigin = '*';
  else if (configured.length) {
    if (configured.includes('*')) allowOrigin = '*';
    else if (configured.includes(origin)) allowOrigin = origin;
    else allowOrigin = null;
  }
  const headers = new Headers({
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-CaloMood-Client',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  if (allowOrigin) headers.set('Access-Control-Allow-Origin', allowOrigin);
  return { headers, allowed: !!allowOrigin };
}

function json(data, status, cors) {
  const headers = new Headers(cors.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(data), { status, headers });
}

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function toNumber(value) {
  const n = Number.parseFloat(String(value ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeItems(value) {
  let items = Array.isArray(value) ? value : value && Array.isArray(value.items) ? value.items : [];
  return items.map(item => {
    if (!item || typeof item !== 'object') return null;
    return {
      name: String(item.name || item.ten || item.food || 'Món ăn').trim().slice(0, 80),
      qty: String(item.qty || item.serving || item.khau_phan || '').trim().slice(0, 60),
      kcal: toNumber(item.kcal ?? item.calories ?? item.calo),
      protein: toNumber(item.protein),
      carb: toNumber(item.carb ?? item.carbs),
      fat: toNumber(item.fat),
      sodium: toNumber(item.sodium ?? item.natri)
    };
  }).filter(item => item && item.kcal > 0);
}

function parseModelJSON(text) {
  const input = String(text || '').replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(input); } catch (_) {}
  const start = input.search(/[\[{]/);
  if (start < 0) throw new Error('Gemini không trả về JSON.');
  let depth = 0, quote = false, escaped = false, end = -1;
  for (let i = start; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quote = false;
      continue;
    }
    if (c === '"') quote = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) throw new Error('JSON do Gemini trả về bị cắt.');
  return JSON.parse(input.slice(start, end + 1));
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function extractDeviceId(ids) {
  const id = Array.isArray(ids) ? ids.find(x => typeof x === 'string' && x.trim()) : ids;
  return typeof id === 'string' ? id.trim() : '';
}

async function handleScan(request, env, cors) {
  if (request.method !== 'POST') return json({ error: { message: 'Method not allowed.' } }, 405, cors);
  if (!env.GEMINI_API_KEY) return json({ error: { message: 'Máy chủ chưa cấu hình GEMINI_API_KEY.' } }, 503, cors);
  if (!env.RATE_LIMIT_KV) return json({ error: { message: 'Máy chủ chưa gắn KV namespace RATE_LIMIT_KV.' } }, 503, cors);

  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > 10 * 1024 * 1024) return json({ error: { message: 'Ảnh quá lớn.' } }, 413, cors);

  let body;
  try { body = await request.json(); }
  catch (_) { return json({ error: { message: 'Body phải là JSON hợp lệ.' } }, 400, cors); }

  let image = typeof body.image === 'string' ? body.image.trim() : '';
  image = image.replace(/^data:image\/(?:jpeg|jpg|png|webp);base64,/i, '').replace(/\s/g, '');
  const deviceId = extractDeviceId(body.ids);
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, MAX_NOTE_CHARS) : '';
  if (!deviceId || deviceId.length < 8 || deviceId.length > 128) {
    return json({ error: { message: 'Thiếu ID thiết bị hợp lệ trong trường ids.' } }, 400, cors);
  }
  if (!image || !/^[A-Za-z0-9+/]+={0,2}$/.test(image) || image.length % 4 === 1) {
    return json({ error: { message: 'Trường image phải là chuỗi base64 của ảnh JPEG.' } }, 400, cors);
  }
  const maxBytes = clampInt(env.MAX_IMAGE_BYTES, MAX_IMAGE_BYTES_DEFAULT, 1024, 10 * 1024 * 1024);
  const estimatedBytes = Math.floor(image.length * 3 / 4);
  if (estimatedBytes > maxBytes) return json({ error: { message: 'Ảnh vượt giới hạn dung lượng.' } }, 413, cors);

  const dailyLimit = clampInt(env.DAILY_LIMIT, DEFAULT_DAILY_LIMIT, 1, 100);
  const today = new Date().toISOString().slice(0, 10);
  const deviceHash = await sha256(deviceId);
  const quotaKey = `daily:${today}:${deviceHash}`;
  const used = Number(await env.RATE_LIMIT_KV.get(quotaKey)) || 0;
  if (used >= dailyLimit) {
    const response = json({ error: { message: `Thiết bị đã dùng hết ${dailyLimit} lượt quét hôm nay.` } }, 429, cors);
    response.headers.set('Retry-After', '3600');
    return response;
  }
  // KV is eventually consistent; this counter is suitable for a best-effort per-device cap,
  // not a strict atomic limiter under simultaneous requests.
  await env.RATE_LIMIT_KV.put(quotaKey, String(used + 1), { expirationTtl: 172800 });

  const model = String(env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  const prompt = 'Bạn là chuyên gia dinh dưỡng. Nhận diện từng món ăn trong ảnh và ước tính khẩu phần cùng dinh dưỡng. ' +
    'Chỉ trả về JSON hợp lệ, không markdown, theo đúng schema: ' +
    '{"items":[{"name":"tên món","qty":"khẩu phần","kcal":0,"protein":0,"carb":0,"fat":0,"sodium":0}]}. ' +
    'kcal là calo; protein, carb, fat là gram; sodium là mg. Tất cả trường số phải là số không âm. ' +
    'Nếu ảnh không có món ăn thì trả {"items":[]}. ' + (note ? `Ghi chú: ${note}` : '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: 'image/jpeg', data: image } }, { text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: 'application/json' }
      })
    });
    const raw = await upstream.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; }
    catch (_) { return json({ error: { message: 'Gemini trả về JSON không hợp lệ hoặc bị cắt.' } }, 502, cors); }
    if (!upstream.ok || data.error) {
      const status = Number(data.error?.code) || upstream.status || 502;
      const message = String(data.error?.message || 'Gemini request failed.').slice(0, 350);
      return json({ error: { message } }, [400, 401, 403, 404, 429].includes(status) ? status : 502, cors);
    }
    const candidate = data.candidates?.[0];
    const answer = (candidate?.content?.parts || []).map(part => part.text || '').join('');
    if (!answer.trim()) return json({ error: { message: 'Gemini không trả về nội dung; hãy thử ảnh khác.' } }, 502, cors);
    if (candidate?.finishReason === 'MAX_TOKENS') return json({ error: { message: 'Gemini response bị cắt do giới hạn token; hãy thử ảnh gọn hơn.' } }, 502, cors);
    const parsed = parseModelJSON(answer);
    const items = normalizeItems(parsed);
    return json({ items }, 200, cors);
  } catch (error) {
    const message = error && error.name === 'AbortError' ? 'Gemini quá thời gian 45 giây.' : String(error?.message || 'Không gọi được Gemini.').slice(0, 350);
    return json({ error: { message } }, 502, cors);
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request, env) {
    const cors = corsFor(request, env);
    if (!cors.allowed) return json({ error: { message: 'Origin không được phép.' } }, 403, cors);
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
    if (url.pathname !== '/scan') return json({ error: { message: 'Not found.' } }, 404, cors);
    return handleScan(request, env, cors);
  }
};
