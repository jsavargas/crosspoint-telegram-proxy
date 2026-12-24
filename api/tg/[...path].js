// Proxy mínimo hacia la Bot API de Telegram.
// Vercel [....path] deja el segmento POST/GET en req.params.path.
// El token viaja en el body JSON {bot_token} o en req.query.bot_token.

const TELEGRAM_ORIGIN = 'https://api.telegram.org';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_CHARS = 60000;

function getHeader(headers, name) {
  const key = name.toLowerCase();
  if (!headers) return '';
  for (const k of Object.keys(headers)) if (k.toLowerCase() === key) return headers[k];
  return '';
}

// Método Telegram: usamos req.params.path (Vercel catch-all [ ...path ])
let method = '';
if (req.params && req.params.path && typeof req.params.path === 'string') {
  method = String(req.params.path).trim();
}
// Fallback: intentar desde req.query.path
if (!method && req.query && req.query.path && typeof req.query.path === 'string') {
  method = String(req.query.path).trim();
}
// Fallback final: intentar desde req.url
if (!method) {
  try {
    const u = new URL(req.url, 'http://localhost');
    const m = /\/api\/tg\/([A-Za-z0-9_]+)/.exec(u.pathname);
    if (m) method = m[1];
  } catch (e) {}
}
if (!method) method = 'getMe';
if (!/^[A-Za-z0-9_]{1,40}$/.test(method)) method = 'getMe';

// Token: 1) req.query.bot_token, 2) body JSON {bot_token}, 3) BOT_TOKEN en entorno
let token = '';
if (req.query && req.query.bot_token) token = String(req.query.bot_token).trim();
else if (req.method === 'POST' && req.body && typeof req.body === 'object' && 'bot_token' in req.body) token = String(req.body.bot_token).trim();
if (!token) token = (process.env.BOT_TOKEN || '').trim();

if (!token) {
  res.status(400).json({ ok: false, description: 'Falta bot_token' });
  return;
}

try {
  const upstream = await fetch(`${TELEGRAM_ORIGIN}/bot${method}`, {
    method: req.method,
    headers: { 'Content-Type': 'application/json' },
    body: req.method === 'POST' ? JSON.stringify({}) : undefined
  });
  const rawText = await upstream.text();
  const safeText = rawText.length > MAX_RESPONSE_CHARS ? rawText.slice(0, MAX_RESPONSE_CHARS) : rawText;
  res.status(upstream.status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(safeText);
} catch (e) {
  res.status(502).json({ ok: false, description: 'Telegram error' });
}
