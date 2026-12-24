// Proxy genérico y sin estado hacia la Bot API de Telegram.
// El lector (Xteink) habla HTTPS solo con *.vercel.app; esta función reenvía
// la petición a api.telegram.org usando el token que cada usuario envía en el
// cuerpo del POST (o BOT_TOKEN de entorno como alternativa).
// No almacena nada: reenvía la respuesta de Telegram tal cual.
//
// POST /api/tg/sendMessage   JSON:   { bot_token, chat_id, text, ... }
// POST /api/tg/sendDocument  multipart: parte "bot_token" + el resto del form
// POST /api/tg/getMe         JSON:   { bot_token }
// GET  /api/tg/getMe         (solo si BOT_TOKEN está configurado en Vercel)

const TELEGRAM_ORIGIN = 'https://api.telegram.org';
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB; el plugin limita el txt a 32 KB
const MAX_RESPONSE_CHARS = 60000;   // el relay del Xteink rechaza >64 KB
const TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,}$/;

function getHeader(headers, name) {
  const key = name.toLowerCase();
  for (const k of Object.keys(headers || {})) {
    if (k.toLowerCase() === key) return headers[k];
  }
  return '';
}

async function readBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  if (req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body));
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

// Extrae y elimina "bot_token" de un cuerpo multipart/form-data, conservando
// intacto el resto de partes (incluido el archivo document).
function stripMultipartToken(buf, boundary) {
  const raw = buf.toString('binary');
  const delim = '--' + boundary;
  const parts = raw.split(delim);
  let token = '';
  const kept = [];
  for (const part of parts) {
    if (/^Content-Disposition:\s*form-data;\s*name="bot_token"/i.test(part.replace(/^\r?\n/, ''))) {
      const m = /\r?\n\r?\n([\s\S]*?)\r?\n?$/.exec(part);
      if (m) token = m[1].trim();
      continue;
    }
    kept.push(part);
  }
  return { token, body: Buffer.from(kept.join(delim), 'binary') };
}

function readMultipartChatId(raw) {
  const m = /name="chat_id"\r?\n\r?\n([^\r\n]+)/.exec(raw);
  return m ? m[1].trim() : '';
}

export default async function handler(req, res) {
  const fail = (status, description) => {
    res.status(status).json({ ok: false, description });
  };

  if (req.method !== 'GET' && req.method !== 'POST') return fail(405, 'Method not allowed');

  const proxyKey = process.env.PROXY_KEY || '';
  if (proxyKey && getHeader(req.headers, 'x-proxy-key') !== proxyKey) {
    return fail(403, 'Invalid proxy key');
  }

  const rawPath = Array.isArray(req.query.path)
    ? req.query.path.join('/')
    : (req.query.path || 'getMe');
  if (!/^[A-Za-z0-9_]{1,40}$/.test(rawPath)) return fail(400, 'Invalid Telegram method');

  const contentType = String(getHeader(req.headers, 'content-type') || '');
  const body = req.method === 'POST' ? await readBody(req) : Buffer.alloc(0);
  if (body.length > MAX_BODY_BYTES) return fail(413, 'Request body too large');

  let token = '';
  let outboundBody = body;
  let outboundType = contentType;
  let chatId = '';

  if (req.method === 'POST' && contentType.includes('multipart/form-data')) {
    const bm = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
    if (!bm) return fail(400, 'Missing multipart boundary');
    const boundary = bm[1] || bm[2];
    const parsed = stripMultipartToken(body, boundary);
    token = parsed.token;
    outboundBody = parsed.body;
    chatId = readMultipartChatId(outboundBody.toString('utf8'));
  } else if (req.method === 'POST' && contentType.includes('application/json')) {
    let payload;
    try { payload = JSON.parse(body.toString('utf8')); } catch (e) { return fail(400, 'Invalid JSON'); }
    if (!payload || typeof payload !== 'object') return fail(400, 'Invalid JSON object');
    token = typeof payload.bot_token === 'string' ? payload.bot_token.trim() : '';
    delete payload.bot_token;
    chatId = payload.chat_id != null ? String(payload.chat_id) : '';
    outboundBody = Buffer.from(JSON.stringify(payload), 'utf8');
  } else if (req.method === 'GET') {
    token = String(req.query.token || req.query.bot_token || '').trim();
  }

  token = token || (process.env.BOT_TOKEN || '').trim();
  if (!token) return fail(400, 'Falta bot_token en el POST (o BOT_TOKEN en Vercel)');
  if (!TOKEN_RE.test(token)) return fail(400, 'Formato de bot_token no válido');

  const allowed = process.env.ALLOWED_CHAT_ID || '';
  if (allowed && rawPath !== 'getMe') {
    if (!chatId || chatId !== allowed) return fail(403, 'chat_id not allowed');
  }

  const headers = {};
  if (outboundType) headers['Content-Type'] = outboundType;
  if (req.method === 'POST' && !outboundType.includes('multipart/form-data')) {
    headers['Content-Length'] = String(outboundBody.length);
  }

  try {
    const upstream = await fetch(`${TELEGRAM_ORIGIN}/bot${token}/${rawPath}`, {
      method: req.method,
      headers,
      body: req.method === 'POST' ? outboundBody : undefined
    });
    const text = await upstream.text();
    const safe = text.length > MAX_RESPONSE_CHARS ? text.slice(0, MAX_RESPONSE_CHARS) : text;
    res.status(upstream.status);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(safe);
  } catch (e) {
    // Nunca incluir la URL (contiene el token) en la respuesta de error.
    fail(502, 'Telegram upstream error');
  }
}
