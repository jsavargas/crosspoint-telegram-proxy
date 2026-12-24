// Proxy mínimo hacia la Bot API de Telegram.
// El lector (Xteink) habla HTTPS solo con *.vercel.app; esta función hace la
// llamada a api.telegram.org con BOT_TOKEN guardado como variable de entorno.
// No almacena nada: reenvía la respuesta de Telegram tal cual.

const TELEGRAM_ORIGIN = 'https://api.telegram.org';

function readChatId(contentType, body) {
  try {
    if (contentType.includes('application/json')) {
      const parsed = JSON.parse(body.toString('utf8'));
      return parsed && parsed.chat_id != null ? String(parsed.chat_id) : '';
    }
    if (contentType.includes('multipart/form-data')) {
      const m = /name="chat_id"\r?\n\r?\n([^\r\n]+)/.exec(body.toString('utf8'));
      return m ? m[1].trim() : '';
    }
  } catch (e) {}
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

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ ok: false, description: 'Method not allowed' });
    return;
  }
  const token = process.env.BOT_TOKEN || '';
  if (!token) {
    res.status(500).json({ ok: false, description: 'BOT_TOKEN not configured' });
    return;
  }

  const rawPath = Array.isArray(req.query.path)
    ? req.query.path.join('/')
    : (req.query.path || 'getMe');
  if (!/^[A-Za-z0-9_]+$/.test(rawPath)) {
    res.status(400).json({ ok: false, description: 'Invalid Telegram method' });
    return;
  }

  const contentType = String(req.headers['content-type'] || (req.method === 'POST' ? 'application/json' : ''));
  const body = req.method === 'POST' ? await readBody(req) : Buffer.alloc(0);

  const allowed = process.env.ALLOWED_CHAT_ID || '';
  if (allowed && rawPath !== 'getMe') {
    const chatId = readChatId(contentType, body);
    if (!chatId || chatId !== allowed) {
      res.status(403).json({ ok: false, description: 'chat_id not allowed' });
      return;
    }
  }

  const headers = {};
  if (contentType) headers['Content-Type'] = contentType;
  if (req.headers['content-length'] && !contentType.includes('multipart/form-data')) {
    headers['Content-Length'] = String(Buffer.byteLength(body));
  }

  try {
    const upstream = await fetch(`${TELEGRAM_ORIGIN}/bot${token}/${rawPath}`, {
      method: req.method,
      headers,
      body: req.method === 'POST' ? body : undefined
    });
    const text = await upstream.text();
    res.status(upstream.status);
    // El relay del Xteink rechaza cuerpos >64 KB con 502, así que recortamos
    // cualquier respuesta inesperadamente grande (sendMessage/sendDocument
    // devuelven ~100-500 bytes).
    const safe = text.length > 60000 ? text.slice(0, 60000) : text;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(safe);
  } catch (e) {
    res.status(502).json({ ok: false, description: 'Telegram upstream error: ' + String(e && e.message || e) });
  }
}
