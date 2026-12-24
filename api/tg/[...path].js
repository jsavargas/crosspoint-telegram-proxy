export default async function handler(req, res) {
  const TELEGRAM_ORIGIN = 'https://api.telegram.org';
  const MAX_RESPONSE_CHARS = 60000;

  function getHeader(headers, name) {
    const key = name.toLowerCase();
    if (!headers) return '';
    for (const k of Object.keys(headers)) if (k.toLowerCase() === key) return headers[k];
    return '';
  }

  // 1) Método Telegram: desde ?path=<método>, req.params.path o el segmento de URL
  let method = '';
  if (req.query && req.query.path) method = String(req.query.path).trim();
  if (!method && req.params && req.params.path && typeof req.params.path === 'string') method = String(req.params.path).trim();
  if (!method) {
    try {
      const u = new URL(req.url, 'http://localhost');
      const m = /\/api\/tg\/([A-Za-z0-9_]+)/.exec(u.pathname);
      if (m) method = m[1];
    } catch (e) {}
  }
  if (!method) method = 'getMe';
  if (!/^[A-Za-z0-9_]{1,40}$/.test(method)) method = 'getMe';

  // 2) Token: 1) ?bot_token en query, 2) body JSON {bot_token}, 3) BOT_TOKEN en Vercel env
  let token = '';
  if (req.query && req.query.bot_token) token = String(req.query.bot_token).trim();
  if (!token && req.method === 'POST' && req.body && typeof req.body === 'object' && 'bot_token' in req.body) token = String(req.body.bot_token).trim();
  if (!token) token = (process.env.BOT_TOKEN || '').trim();

  if (!token) {
    res.status(400).json({ ok: false, description: 'Falta bot_token' });
    return;
  }

  // 3) Body: usar el body entrante si es POST, sino vacío
  let outboundBody = Buffer.alloc(0);
  let outboundType = 'application/json';
  if (req.method === 'POST') {
    if (req.body && typeof req.body === 'object') {
      outboundBody = Buffer.from(JSON.stringify(req.body));
      outboundType = req.get('Content-Type') || 'application/json';
    } else {
      outboundBody = Buffer.from(JSON.stringify(req.query || {}));
    }
  }

  // 4) Reenvío a Telegram (siempre con el token en la URL)
  try {
    const upUrl = `${TELEGRAM_ORIGIN}/bot${token}/${method}`;
    const upstream = await fetch(upUrl, {
      method: req.method,
      headers: { 'Content-Type': outboundType },
      body: outboundBody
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
