# Wrapper Vercel → Telegram (opcional)

Solo hace falta si el firmware del Xteink no puede abrir TLS contra
`api.telegram.org` (firmware 2.0.0 con wolfSSL y certificados GoDaddy).
El lector habla HTTPS únicamente con tu dominio `*.vercel.app`, y esta función
reenvía la petición a la Bot API de Telegram. **No guarda datos ni clippings.**

## Desplegar

1. Crea una carpeta con este `api/tg/[...path].js` y súbela a GitHub, o despliega
   directamente con [Vercel CLI](https://vercel.com/docs/cli):

```sh
npm i -g vercel
cd vercel-proxy
vercel          # sigue el asistente; al terminar da la URL del proyecto
vercel --prod
```

2. En Vercel → **Project → Settings → Environment Variables**, añade:
   - `BOT_TOKEN` = el token de @BotFather (**no se pone en la SD del lector**).
   - `ALLOWED_CHAT_ID` (recomendado) = tu `chat_id`, para que el endpoint no
     pueda enviar mensajes a otros chats.

3. La URL del wrapper será, por ejemplo:
   `https://tu-proyecto.vercel.app/api/tg`

## Uso desde el plugin

En la tarjeta **Telegram Clippings** de la web del lector:
- **URL del wrapper**: `https://tu-proyecto.vercel.app/api/tg`
- **chat_id**: tu ID de Telegram
- **Token**: déjalo vacío (el token vive en Vercel)

El plugin llama a `<wrapper>/sendMessage` y `<wrapper>/sendDocument`, y el
wrapper reenvía a `https://api.telegram.org/bot<BOT_TOKEN>/...`, devolviendo la
respuesta de Telegram sin modificarla. Puedes comprobar el extremo a extremo con:

```sh
curl https://tu-proyecto.vercel.app/api/tg/getMe
```

debe devolver `{"ok":true,"result":{...}}`.

## Seguridad

- Sin `BOT_TOKEN` en la SD: Si alguien lee la tarjeta, solo ve la URL pública y
  el `chat_id`.
- Con `ALLOWED_CHAT_ID` configurado, la función rechaza cualquier otro destino.
- No es un endpoint autenticado: quien conozca la URL puede enviar mensajes a
  ese `chat_id` (por eso conviene un bot dedicado y no exponer la URL).
