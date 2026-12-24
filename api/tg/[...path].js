// Proxy genérico y sin estado hacia la Bot API de Telegram.
// El firmware 2.0.0 del Xteink completa TLS con *.vercel.app pero no con los
// certificados GoDaddy de api.telegram.org. Este wrapper reenvía cada petición
// a api.telegram.org usando el token que cada usuario envía en el cuerpo del POST
// (o BOT_TOKEN de Vercel). No almacena nada.
//
// Rutas: /api/tg/sendMessage, /api/tg/sendDocument, /api/tg/getMe, etc.
// El método se deriva automáticamente desde req.query.path o desde el segmento
// posterior a /api/tg/ en req.url.

const TELEGRAM_ORIGIN = 'https://api.telegram.org';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB; el plugin limita el txt a 32 KB
const MAX_RESPONSE_CHARS = 60000;       // límite del relay Xteink: ~64 KB

function getHeader(headers, name) {
  const key = name.toLowerCase();
  if (!headers) return '';
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === key) return headers[k];
  }
  return '';
}

// --- Resolve Telegram method ---
// Primero busca req.query.path; si no hay, toma el segmento posterior a /api/tg/
// en req.url (útil con ...path en la ruta de Vercel).
function resolveMethod(req) {
  const query = req.query || {};
  const qp = query.path;
  let rawPath;
  if (qp && typeof qp === 'string' && qp.trim()) {
    rawPath = qp.trim();
  } else {
    const urlPath = String(req.url || '').split('?')[0];
    const m = /\/api\/tg\/(.+)$/.exec(urlPath);
    rawPath = m ? m[1] : 'getMe';
  }
  rawPath = decodeURIComponent(rawPath).replace(/^\/+|\/+$/g, '');
  if (/^[A-Za-z0-9_]{1,40}$/.test(rawPath)) return rawPath;
  return 'getMe';
}

// --- Read request body ---
function readBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  if (req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body));
  // Fallback: leer como stream y concatenar buffers
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// --- Extrae bot_token de cuerpo multipart ---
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

// --- Extrae bot_token de cuerpo JSON ---
function extractBotTokenFromJson(buf) {
  try {
    const obj = JSON.parse(buf.toString('utf8'));
    return typeof obj.bot_token === 'string' ? obj.bot_token.trim() : '';
  } catch (e) { return ''; }
}

export default async function handler(req, res) {
  // 405 si no es GET ni POST
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ ok: false, description: 'Method not allowed' });
    return;
  }

  // Opcional: clave de proxy si se configuró PROXY_KEY en Vercel
  const proxyKey = process.env.PROXY_KEY || '';
  if (proxyKey && getHeader(req.headers, 'x-proxy-key') !== proxyKey) {
    res.status(403).json({ ok: false, description: 'Invalid proxy key' });
    return;
  }

  const method = resolveMethod(req);
  if (!/^[A-Za-z0-9_]{1,40}$/.test(method)) {
    res.status(400).json({ ok: false, description: 'Invalid Telegram method' });
    return;
  }

  const contentType = String(getHeader(req.headers, 'content-type') || '');
  const body = req.method === 'POST' ? await readBody(req) : Buffer.alloc(0);
  if (body.length > MAX_BODY_BYTES) {
    res.status(413).json({ ok: false, description: 'Request body too large' });
    return;
  }

  let token = '';
  let outboundBody = body;
  let outboundType = contentType;
  let chatId = '';

  if (req.method === 'POST') {
    if (contentType.includes('multipart/form-data')) {
      const bm = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
      if (!bm) {
        res.status(400).json({ ok: false, description: 'Missing multipart boundary' });
        return;
      }
      const boundary = bm[1] || bm[2];
      const parsed = stripMultipartToken(body, boundary);
      token = parsed.token;
      outboundBody = parsed.body;
      outboundType = contentType;
      chatId = readMultipartChatId(outboundBody.toString('utf8'));
    } else if (contentType.includes('application/json')) {
      token = extractBotTokenFromJson(body);
      // Quitar bot_token del payload antes de reenviar
      let payload = {};
      try { payload = JSON.parse(body.toString('utf8')); } catch (e) { return res.status(400).json({ ok: false, description: 'Invalid JSON' }); }
      delete payload.bot_token;
      outboundBody = Buffer.from(JSON.stringify(payload), 'utf8');
      outboundType = contentType;
    } else {
      token = String(req.query.token || '').trim();
    }
  } else if (req.method === 'GET') {
    token = String(req.query.token || req.query.bot_token || '').trim();
  }

  token = token || (process.env.BOT_TOKEN || '').trim();
  if (!token) {
    res.status(400).json({ ok: false, description: 'Falta bot_token en el POST (o BOT_TOKEN en Vercel)' });
    return;
  }

  // Whitelist opcional de chat_id
  const allowed = process.env.ALLOWED_CHAT_ID || '';
  if (allowed && method !== 'getMe') {
    if (!chatId || chatId !== allowed) {
      res.status(403).json({ ok: false, description: 'chat_id not allowed' });
      return;
    }
  }

  // Headers de reenvío
  const headers = {};
  if (outboundType) headers['Content-Type'] = outboundType;
  if (req.method === 'POST' && !outboundType.includes('multipart/form-data') && !headers['Content-Length']) {
    headers['Content-Length'] = String(outboundBody.length);
  }

  try {
    const upstream = await fetch(`${TELEGRAM_ORIGIN}/bot${method}`, {
      method: req.method,
      headers,
      body: req.method === 'POST' ? outboundBody : undefined
    });
    const rawText = await upstream.text();
    const safeText = rawText.length > MAX_RESPONSE_CHARS ? rawText.slice(0, MAX_RESPONSE_CHARS) : rawText;
    res.status(upstream.status);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(safeText);
  } catch (e) {
    const msg = String(e && e.message || e).replace(/https?:\/\/[^\s]+/g, 'URL oculta');
    res.status(502).json({ ok: false, description: 'Telegram upstream error: ' + msg });
  }
}
