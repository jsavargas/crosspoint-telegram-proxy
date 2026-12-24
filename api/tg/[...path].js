export const config = {
  api: {
    bodyParser: false, // necesitamos el body crudo para poder reenviar multipart/form-data sin romperlo
  },
};

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

// Busca un campo de texto dentro de un body multipart/form-data sin depender de librerías externas.
// Usa 'latin1' para no corromper bytes (no necesitamos decodificar UTF-8 correctamente,
// solo ubicar el valor de un campo ASCII como bot_token).
function extractMultipartField(buffer, contentTypeHeader, fieldName) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentTypeHeader || '');
  if (!m) return '';
  const boundary = (m[1] || m[2] || '').trim();
  if (!boundary) return '';
  const delimiter = '--' + boundary;
  const text = buffer.toString('latin1');
  const parts = text.split(delimiter);
  for (const part of parts) {
    if (part.includes('name="' + fieldName + '"')) {
      const idx = part.indexOf('\r\n\r\n');
      if (idx !== -1) {
        return part.slice(idx + 4).replace(/\r\n$/, '');
      }
    }
  }
  return '';
}

export default async function handler(req, res) {
  const TELEGRAM_ORIGIN = 'https://api.telegram.org';
  const MAX_RESPONSE_CHARS = 60000;

  // 1) Método Telegram: Vercel [...path] deja el segmento en req.query.path
  let method = '';
  if (req.query && req.query.path && typeof req.query.path === 'string') method = req.query.path.trim();
  if (!method) {
    try {
      const u = new URL(req.url, 'http://localhost');
      const m = /\/api\/tg\/([A-Za-z0-9_]+)/.exec(u.pathname);
      if (m) method = m[1];
    } catch (e) {}
  }
  if (!method) method = 'getMe';
  if (!/^[A-Za-z0-9_]{1,40}$/.test(method)) method = 'getMe';

  const contentType = String(req.headers['content-type'] || '');
  const isMultipart = /multipart\/form-data/i.test(contentType);

  // 2) Leer el body crudo (bodyParser está desactivado arriba)
  let rawBody = Buffer.alloc(0);
  let jsonBody = null;
  if (req.method === 'POST') {
    rawBody = await readRawBody(req);
    if (!isMultipart) {
      try { jsonBody = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {}; } catch (e) { jsonBody = {}; }
    }
  }

  // 3) Token: 1) ?bot_token en query, 2) campo multipart, 3) body JSON {bot_token}, 4) BOT_TOKEN en Vercel env
  let token = '';
  if (req.query && req.query.bot_token) token = String(req.query.bot_token).trim();
  if (!token && isMultipart) token = extractMultipartField(rawBody, contentType, 'bot_token').trim();
  if (!token && jsonBody && typeof jsonBody === 'object' && 'bot_token' in jsonBody) {
    token = String(jsonBody.bot_token).trim();
  }
  if (!token) token = (process.env.BOT_TOKEN || '').trim();

  if (!token) {
    res.status(400).json({ ok: false, description: 'Falta bot_token' });
    return;
  }

  // 4) Body y headers de salida: multipart se reenvía crudo (con su boundary intacto);
  //    el resto se reenvía como JSON, igual que antes.
  let upstreamHeaders;
  let upstreamBody;
  if (isMultipart) {
    upstreamHeaders = { 'Content-Type': contentType };
    upstreamBody = rawBody;
  } else {
    upstreamHeaders = { 'Content-Type': 'application/json' };
    upstreamBody = Buffer.from(JSON.stringify(jsonBody || {}));
  }

  // 5) Reenvío a Telegram (siempre con el token en la URL)
  try {
    const upUrl = `${TELEGRAM_ORIGIN}/bot${token}/${method}`;
    const upstream = await fetch(upUrl, {
      method: req.method,
      headers: upstreamHeaders,
      body: req.method === 'POST' ? upstreamBody : undefined
    });
    const rawText = await upstream.text();
    const safeText = rawText.length > MAX_RESPONSE_CHARS ? rawText.slice(0, MAX_RESPONSE_CHARS) : rawText;
    res.status(upstream.status);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(safeText);
  } catch (e) {
    res.status(502).json({ ok: false, description: 'Telegram upstream error' });
  }
}