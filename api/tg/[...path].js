// Proxy genérico y sin estado hacia la Bot API de Telegram.
// El firmware 2.0.0 del Xteink completa TLS con *.vercel.app pero no con los
// certificados GoDaddy de api.telegram.org. Este wrapper reenvía cada petición
// a api.telegram.org usando el token que cada usuario envía en el cuerpo del POST
// (o BOT_TOKEN de Vercel). No almacena nada.
//
// Rutas: /api/tg/sendMessage, /api/tg/sendDocument, /api/tg/getMe, etc.
// El token puede venir en: req.query.bot_token, body JSON {bot_token}, o BOT_TOKEN en Vercel.
// El método Telegram se deriva desde el path de la URL (/api/tg/<método>) o usa getMe por defecto.

const TELEGRAM_ORIGIN = 'https://api.telegram.org';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_CHARS = 60000;

function getHeader(headers, name) {
  const key = name.toLowerCase();
  if (!headers) return '';
  for (const k of Object.keys(headers)) if (k.toLowerCase() === key) return headers[k];
  return '';
}

// --- Resolve method from URL path ---
// Vercel [....path] deja el segmento después de /api/tg/ en req.query.path o req.params.path.
// Probamos los tresOrden: query.path > params.path > URL pathname
let method = '';
if (req.query && req.query.path && typeof req.query.path === 'string') method = req.query.path.trim();
if (!method && req.params && req.params.path && typeof req.params.path === 'string') method = req.params.path.trim();
if (!method) {
  try {
    const u = new URL(req.url, 'http://localhost');
    const m = /\/api\/tg\/([A-Za-z0-9_]+)/.exec(u.pathname);
    if (m) method = m[1];
  } catch (e) {}
}
if (!method) method = 'getMe';
if (!/^[A-Za-z0-9_]{1,40}$/.test(method)) method = 'getMe';

// --- Resolve token ---
let token = '';
// 1) req.query.bot_token
if (req.query && req.query.bot_token) token = String(req.query.bot_token).trim();
// 2) body JSON {bot_token}
if (!token && req.method === 'POST' && req.body && typeof req.body === 'object' && 'bot_token' in req.body) token = String(req.body.bot_token).trim();
// 3) BOT_TOKEN en Vercel env vars
if (!token) token = (process.env.BOT_TOKEN || '').trim();

if (!token) {
  res.status(400).json({ ok: false, description: 'Falta bot_token' });
  return;
}

// --- Reenvío a Telegram ---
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
  res.status(502).json({ ok: false, description: 'Telegram upstream error' });
}
