# Wrapper Vercel → Telegram (genérico, sin estado)

El firmware 2.0.0 del Xteink no completa el handshake TLS con los certificados
GoDaddy de `api.telegram.org`, pero sí con `*.vercel.app`. Esta función recibe
las peticiones del lector y las reenvía a la Bot API de Telegram usando **el
token que envía cada usuario en el cuerpo del POST** (o `BOT_TOKEN` de entorno
si se configura).

No guarda nada, no tiene base de datos y **cualquier persona puede usar el mismo
despliegue con su propio bot**. El token nunca va en la URL (no queda en los
logs de Vercel).

## Desplegar

1. Importa este repositorio en [Vercel](https://vercel.com/new) → **Deploy**
   (detecta `api/` automáticamente), o desde CLI:

```sh
npm i -g vercel
vercel --prod
```

2. Variables de entorno (todas **opcionales**):
   - `BOT_TOKEN`: valor por defecto si el cliente no envía `bot_token`.
   - `ALLOWED_CHAT_ID`: si se fija, solo permite envíos a ese `chat_id`.
   - `PROXY_KEY`: si se fija, exige la cabecera `x-proxy-key` con ese valor
     (recomendado si publicas el endpoint para evitar uso abusivo).

3. URL del wrapper: `https://TU-PROYECTO.vercel.app/api/tg`

## API

| Método y ruta | Cuerpo | Descripción |
|---|---|---|
| `POST /api/tg/sendMessage` | JSON `{ "bot_token", "chat_id", "text", ... }` | Envía un mensaje |
| `POST /api/tg/sendDocument` | `multipart/form-data` con parte `bot_token`, `chat_id` y `document` | Envía un archivo |
| `POST /api/tg/getMe` | JSON `{ "bot_token" }` | Comprueba token |

Cualquier método de la Bot API válido (`^[A-Za-z0-9_]+$`) se reenvía a
`https://api.telegram.org/bot<TOKEN>/<método>`, devolviendo la respuesta de
Telegram sin modificarla. Límite de cuerpo: 1 MB; respuesta recortada a 60 KB
para no superar el tope de 64 KB del relay del lector.

Prueba rápida (el token no se imprime):

```sh
curl -X POST https://TU-PROYECTO.vercel.app/api/tg/getMe \
  -H 'Content-Type: application/json' \
  -d '{"bot_token":"123456:ABCdef..."}'
```

Debe devolver `{"ok":true,"result":{...}}`.

## Uso desde el plugin

En la tarjeta **Telegram Clippings** de la web del lector:
- **URL del wrapper**: `https://TU-PROYECTO.vercel.app/api/tg`
- **Token del bot**: tu propio token de @BotFather
- **chat_id**: tu ID de Telegram
- **Clave del proxy**: solo si configuraste `PROXY_KEY` en Vercel

## Seguridad

- El endpoint es público si no se configura `PROXY_KEY`: cualquiera que conozca
  la URL puede usarlo con su propio bot. Con `PROXY_KEY`, solo quien la conozca
  puede usarlo.
- `bot_token` y `chat_id` siguen guardándose en texto plano en `config.json` en
  la SD del lector, y el TLS del firmware no verifica el certificado del peer.
  Usa un bot dedicado al lector.
- Los errores del wrapper nunca incluyen la URL de Telegram ni el token.
