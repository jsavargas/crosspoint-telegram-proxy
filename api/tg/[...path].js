export default async function handler(req, res) {
  const TELEGRAM_ORIGIN = 'https://api.telegram.org';
  const MAX_RESPONSE_CHARS = 60000;

  function getHeader(headers, name) {
    const key = name.toLowerCase();
    if (!headers) return '';
    for (const k of Object.keys(headers)) if (k.toLowerCase() === key) return headers[k];
    return '';
  }

  // Method: desde ?path=<método> o el segmento de URL
  let method = (req.query && req.query.path) ? String(req.query.path).trim()
               : (req.params && req.params.path) ? String(req.params.path).trim()
               : 'getMe';
  if (!/^[A-Za-z0-9_]{1,40}$/.test(method)) method = 'getMe';

  // Token: 1) ?bot_token, 2) body JSON {bot_token}, 3) BOT_TOKEN en Vercel env
  let token = (req.query && req.query.bot_token) ? String(req.query.bot_token).trim()
              : (req.method === 'POST' && req.body && typeof req.body === 'object' && 'bot_token' in req.body)
                ? String(req.body.bot_token).trim()
                : (process.env.BOT_TOKEN || '').trim();

  if (!token) {
    res.status(400).json({ ok: false, description: 'Falta bot_token' });
    return;
  }

  // Construye la URL completa con el token: /bot<TOKEN>/<MÉTODO>
  const upUrl = `${TELEGRAM_ORIGIN}/bot${token}/${method}`;

  try {
    const upstream = await fetch(upUrl, {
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
}
