# 09 — Pago con Mercado Pago (Checkout Pro)

Rama: `mercado-pago` (no está mergeada a `main`: se prueba en un preview antes).

## Qué se hizo
- **Back** (Vercel Functions, sin SDK de MP: `fetch` nativo):
  - `api/_lib/mp.ts`:
    - `getMpConfig()`: elige token y secret según `MP_MODE`.
    - `requireMpConfig(res)`: si falta la config, responde 500 con un mensaje claro, igual que `requireWriteToken`.
    - `mpFetch(path, init)`, `getSiteUrl(req)` y `verifyWebhookSignature(req, secret, dataId)`.
  - `POST /api/mp-create-preference`:
    - Valida el body (400).
    - Trae stock y precios de Sanity. Si alguna prenda no está disponible → 409 `{ error, unavailable }`.
    - Crea el `order` en Sanity (`pending`) y la preferencia en MP.
    - Guarda `mpPreferenceId` y responde `{ url, orderId, code }`.
    - Si MP falla: loguea el body, borra el order y responde 502.
  - `POST /api/mp-webhook`:
    - Solo procesa `payment`. Valida la firma (401 si falla).
    - Consulta el pago a `GET /v1/payments/{id}` y busca el order por `external_reference`.
    - Es idempotente: si el order ya está en `paid` o `conflict`, no lo toca.
    - Guarda siempre `mpPaymentId` y `mpStatus`.
    - Si el pago está aprobado, marca las prendas como vendidas (publicado y draft) y el order como `paid` o `conflict`, todo en una sola transacción.
    - `rejected`/`cancelled` → `rejected`.
    - Ante un error inesperado → 500, para que MP reintente.
  - `vercel.json`: rewrite `/pedido/:path*` → `/index.html`.
- **Front**:
  - `CartContext`: persiste `items` en `localStorage` (`feria-cart`). La API del contexto no cambió.
  - Carrito: footer con Total, "Pagar con Mercado Pago" (principal), "Enviar pedido por WhatsApp" (secundario, misma acción y mismo mensaje que antes) y "Vaciar pedido".
  - Vista "Tus datos" (`CheckoutForm`) dentro del mismo panel, con "← Volver al pedido":
    - Campos: nombre, WhatsApp, entrega en radio-cards y dirección (solo si eligió envío).
    - Debajo: la nota fija, el resumen y el botón "Ir a pagar $X".
  - Página `/pedido/resultado` (`OrderResult`), con tres estados: aprobado, en revisión y rechazado/sin status. También tiene una versión genérica para cuando no hay `feria-last-order`.

## Archivos creados y modificados
Creados:
- `api/_lib/mp.ts`, `api/mp-create-preference.ts`, `api/mp-webhook.ts`
- `src/components/CheckoutForm.tsx`, `src/styles/checkout.css`
- `src/components/OrderResult.tsx`, `src/styles/orderResult.css`
- `src/lib/checkout.ts`: validación compartida, storage, llamada a la API y `formatPrice`. Es nuevo y no figuraba en el brief, ver Decisiones.
- `.env.example` (ya existía local, pero no estaba en git: ver Desvíos)
- `docs/avances/09-mercado-pago.md`

Modificados:
- `vercel.json`, `.gitignore`
- `src/context/CartContext.tsx`
- `src/components/Cart.tsx`, `src/styles/cart.css`
- `src/App.tsx`, `src/types/index.ts` (`Delivery`, `Buyer`, `LastOrder`)

## Variables de entorno en Vercel
Todas son del servidor y ninguna lleva `VITE_`. Además de `ADMIN_PASSWORD` y `SANITY_WRITE_TOKEN`, que ya estaban:

| Variable | Production | Preview |
|---|---|---|
| `MP_MODE` | `prod` | `test` |
| `MP_ACCESS_TOKEN_PROD` / `MP_WEBHOOK_SECRET_PROD` | sí | — |
| `MP_ACCESS_TOKEN_TEST` / `MP_WEBHOOK_SECRET_TEST` | — | sí |
| `SITE_URL` | `https://feria-americana-14.vercel.app` | no cargarla (usa `https://${VERCEL_URL}` del preview) |

- Si falta `MP_MODE` o la variable que le corresponde, los dos endpoints responden 500 con el nombre de lo que falta.
- Las public keys (`MP_PUBLIC_KEY_*`) no se usan.
- El webhook se configura en el panel de MP (Tus integraciones → la app → Webhooks), con el evento **Pagos**, en cada ambiente:
  - Productivo: `https://feria-americana-14.vercel.app/api/mp-webhook`.
  - Prueba: la URL del preview o la del túnel.
  - El secret que da cada ambiente va en `MP_WEBHOOK_SECRET_PROD` o en `MP_WEBHOOK_SECRET_TEST`, según corresponda.

## Decisiones tomadas durante la implementación
- **`requireMpConfig(res)`** se sumó a `mp.ts` para que cada endpoint valide la config en una línea, como `requireWriteToken`. `mpFetch(path, init)` mantiene la firma del brief: lee la config por su cuenta y lanza si falta.
- **Fechas de vencimiento** en el formato de MP con la hora de Argentina (`2026-11-30T21:27:25.239-03:00`). MP las aceptó tal cual.
- **Una prenda sin precio (o con precio 0) cuenta como no disponible** (va en el 409): no se puede cobrar.
- **Monto del webhook**: se compara en centavos (`Math.round(x * 100)`), no con `===` directo sobre floats.
- **Concurrencia en el webhook**: el patch del order lleva `ifRevisionId(_rev)`. Si llegan dos notificaciones del mismo pago al mismo tiempo, la segunda falla, responde 500 y MP la reintenta. En el reintento, el order ya está en `paid` y no se toca. Así no se marca dos veces ni se pisa el estado.
- **Un order `rejected` no es terminal**: en Checkout Pro el comprador puede reintentar con otra tarjeta dentro de la misma preferencia. Si después llega un pago aprobado, el order pasa a `paid`. Solo `paid` y `conflict` son terminales.
- **`conflict` por `vendido`**: igual se guarda `paidAt`, porque el cobro existió y Valentino tiene que devolver la plata o arreglar con el cliente.
- **`data.id` tiene que ser numérico**: los ids de pago de MP lo son. Uno que no lo sea, con firma válida, → 400.
- **Carrito**:
  - Cada vez que se abre el panel, arranca en "Tu pedido".
  - Si se vacía estando en "Tus datos", se muestra el pedido vacío.
  - El trap de foco ahora incluye `input`, `select` y `textarea`. Antes solo contaba links y botones, y el Tab se escapaba del form.
  - Al volver al pedido, el foco va a "Pagar con Mercado Pago".
- **El aviso de prendas vendidas** lo muestra el panel (no el form), arriba del contenido. Así se ve también cuando el carrito queda vacío y se vuelve a la vista del pedido.
- **Validación del front**: es la misma que la del back. Los errores aparecen al enviar y después se corrigen mientras se escribe. El foco va al primer campo con error.
- **El botón "Ir a pagar"** queda deshabilitado y con "Preparando el pago…" hasta que el navegador sale hacia MP. No se rehabilita en el caso OK.
- **El layout de "Tus datos" es un solo scroll**, con el botón al final y no en un footer fijo. Con el teclado abierto en Android/iOS, un footer fijo queda tapado. Así el botón se alcanza scrolleando. Los inputs usan 16px para que iOS no haga zoom.
- **Resultado**:
  - El status sale de `collection_status` y, si no está, de `status`.
  - El carrito se vacía una sola vez (con un ref, también en StrictMode).
  - En el estado rechazado, "Pedir por WhatsApp" usa el `sendOrder` de siempre con el carrito, que sigue intacto. Si el carrito está vacío (otro dispositivo), abre el chat con "¡Hola! Quería hacer un pedido 😊".
  - Pendiente sin pedido guardado: "¡Hola! Hice un pedido por Mercado Pago y el pago quedó en revisión".
- **`src/lib/checkout.ts`**: la validación, las claves de storage y `formatPrice` se usan desde dos componentes. Si se exportan desde un `.tsx`, se rompe la regla `react-refresh/only-export-components`.

## Desvíos respecto al brief
- **"Volver a intentar" navega a `/`.** El Header guarda `cartOpen` en su propio estado y no expone una forma de abrir el carrito desde afuera. El carrito sigue intacto: queda a un toque del ícono del header. Para abrirlo directo habría que tocar el Header, por ejemplo con un `location.state` o con un estado en el contexto.
- **`.gitignore`**: se agregó `!.env.example`. La regla `.env*` lo ignoraba, y por eso el `.env.example` del avance 01 nunca llegó al repo.
- **Pasos de prueba en local, distintos a los del brief**: MP descarta las `back_urls` que no son https.
  - Probado contra la API: con `http://localhost:3000` o `http://127.0.0.1:3000`, la preferencia se crea (201) pero vuelve con `back_urls` vacías, y con `auto_return` da 400 (`back_url.success must be defined`).
  - Con una URL https (Vercel o `*.trycloudflare.com`) se guardan bien.
  - O sea, si `SITE_URL=http://localhost:3000`, después de pagar MP no vuelve al sitio.
  - Además, `feria-last-order` (sessionStorage) y `feria-cart` (localStorage) son por origen. Si se arranca en `localhost:3000` y se vuelve al túnel, la página de resultado muestra la versión genérica y el carrito de localhost no se vacía.
  - Por eso, en local, **`SITE_URL` es la URL del túnel y el sitio se navega por el túnel**. Ver "Cómo probarlo".

## Diferencias con la doc de MP
- La página vigente de Webhooks ([es/docs/your-integrations/notifications/webhooks](https://www.mercadopago.com.ar/developers/es/docs/your-integrations/notifications/webhooks) y la de Checkout Pro → notificaciones) **ya no publica el manifest ni el algoritmo**. Muestra el header `x-signature` con el formato `ts=…,v1=…` y, para validar, manda a usar los SDKs (`x-signature` + `x-request-id` + `data.id` de la query).
- Se implementó el formato del brief, que es el que usaban la doc anterior y los SDKs:
  - Manifest `id:{data.id};request-id:{x-request-id};ts:{ts};`, con `data.id` en minúsculas si es alfanumérico.
  - Si falta `data.id` o `x-request-id`, esa parte se omite (criterio de la doc anterior).
  - HMAC-SHA256 en hex, comparado con `timingSafeEqual`.
  - **Falta confirmarlo con una notificación real de MP** (ver Pendientes).
- Los ejemplos de la doc traen `ts` con 10 dígitos en un lugar y 13 en otro (segundos y milisegundos). Por eso **no se valida antigüedad del `ts`**. El replay no es un problema: un pago ya procesado no cambia nada y el estado siempre sale de la API de MP.
- El ejemplo de POST de la doc trae `?data.id=…&type=payment` en la query. No aparece `topic`, aunque se acepta igual. Las órdenes de compra llegan como `topic_merchant_order_wh` y se responden 200 sin procesar.
- La doc dice que una `notification_url` de la preferencia tiene prioridad sobre la del panel. Por eso, como pide el brief, no se manda.

## Pendientes o problemas encontrados
Qué se probó y qué no:
- **Probado contra la API real** (MP en modo test y Sanity production), llamando a los handlers con req/res simulados:
  - create-preference:
    - 405 con GET.
    - 400 en los seis casos de validación.
    - 409 con un id inexistente y con una prenda ya vendida.
    - 200 con una prenda real disponible: order `pending` con `mpPreferenceId`, total igual al precio de Sanity y code válido.
    - La preferencia en MP tiene ítem, título con talle, `ARS`, vencimiento de 20 minutos, `ticket` y `atm` excluidos, `external_reference`, `metadata` y sin `notification_url`.
    - El order de prueba se borró. La prenda no se tocó.
  - webhook:
    - Tipo no `payment` → 200.
    - Sin firma, con firma mala o con la firma de otro id → 401.
    - Con firma válida y un pago inexistente → 200 sin cambios (MP responde 404).
    - Lo mismo con `topic` y el id en el body.
- **Probado en Chromium (Playwright) a 360px y 1280px**, con la API mockeada sobre `vite preview`, sin errores en consola:
  - El carrito persiste al recargar, y el footer tiene el orden pedido.
  - En "Tus datos": foco en el primer campo, errores con `aria-invalid`/`aria-describedby`, foco al primer error y la dirección aparece solo con envío.
  - Trap de foco y Escape.
  - El 409 saca la prenda y muestra el aviso.
  - El body no lleva precios.
  - Aprobado: carrito vacío, código, lista y mensaje de WhatsApp.
  - Pendiente, rechazado (carrito intacto), genérico sin `feria-last-order` y sin status.
  - Prellenado desde `feria-buyer`.
  - Sin scroll horizontal a 360px.
- **Falta probar de punta a punta con un pago real de prueba** (APRO y OTHE):
  - Requiere el navegador logueado con la cuenta comprador y el webhook configurado en el panel, así que queda para el preview o el túnel.
  - Ahí se confirma:
    - Que la firma del webhook valida con notificaciones reales. Si da 401, revisar en los logs de Vercel el `x-request-id` y el `ts`.
    - Que con `init_point` y las credenciales `APP_USR` de la cuenta vendedor de prueba se puede pagar. La API devuelve también `sandbox_init_point`, por si hace falta probarlo. Anotar cuál anduvo.
    - Los criterios de prendas en `available: false` (incluido el draft), order `paid` y reenvío sin cambios.
- **Probar en el preview de Vercel**: hay dos cosas a tener en cuenta.
  - Si está activa la Deployment Protection (Vercel Authentication), MP no puede llegar a `/api/mp-webhook` y recibe 401 de Vercel. Para probar, hay que desactivarla en ese preview o usar un bypass.
  - Para el webhook de Prueba en el panel de MP, conviene usar la URL fija de la rama (`…-git-mercado-pago-….vercel.app`) y no la del deployment, que cambia en cada push.
- **Pedidos abandonados**: el order queda en `pending` si el cliente no paga. Vence a los 20 minutos del lado de MP, pero en Sanity no se limpia. Cuando se haga "Pedidos" en el admin conviene filtrarlos por `expiresAt`.
- **`conflict`**: no hay aviso automático. Valentino lo ve cuando el cliente le escribe, y en Sanity, por `status`. Va con el brief de Pedidos en el admin.
- El comentario del `eslint.config.js` sobre `CartContext` dice "el archivo no se toca". Ya se tocó (persistencia), pero la regla sigue haciendo falta.
- Las preferencias de prueba que se crearon para verificar las `back_urls` quedaron en la cuenta de prueba de MP, sin uso. Vencen solas.

## Cómo probarlo
1. `.env` con `MP_MODE=test`, los `_TEST`, `SANITY_WRITE_TOKEN` y `ADMIN_PASSWORD`.
2. Levantar `vercel dev` (puerto 3000) y, en otra terminal, `cloudflared tunnel --url http://localhost:3000`. Copiar la URL `https://….trycloudflare.com`.
3. En el `.env`, `SITE_URL=<url-del-túnel>` (sin barra final), y reiniciar `vercel dev`. Con `http://localhost:3000`, MP no vuelve al sitio (ver Desvíos).
4. Sanity CORS: en sanity.io/manage → API → CORS origins, agregar `https://*.trycloudflare.com` (y `http://localhost:3000`). Sin eso, el front muestra los mocks y create-preference da 409.
5. Panel de MP, ambiente **Prueba** → Webhooks: URL `<url-del-túnel>/api/mp-webhook`, evento Pagos. El secret que muestra va en `MP_WEBHOOK_SECRET_TEST`.
6. Abrir el sitio **por la URL del túnel** en una ventana de incógnito y pagar logueado con la cuenta comprador de prueba:
   - Tarjeta 5031 7557 3453 0604, vencimiento 11/30, CVV 123, DNI 12345678.
   - Titular **APRO** → aprobado: vuelve a `/pedido/resultado`, carrito vacío y mensaje de WhatsApp con el pedido. En Sanity: order `paid` con `mpPaymentId` y las prendas con `available: false`.
   - Titular **OTHE** → rechazado: carrito intacto y order en `rejected`.
   - Usar una prenda de prueba, o reactivarla después desde `/admin`.
7. El checkout de MP no ofrece Rapipago, Pago Fácil ni otros medios en efectivo.
8. Marcar una prenda como vendida desde `/admin` con el carrito armado e ir a pagar: aviso "Algunas prendas ya se vendieron…" y la prenda sale del carrito.
9. Webhook a mano:
   - `curl -i -X POST "<url>/api/mp-webhook?type=payment&data.id=1"` → 401.
   - Desde el panel de MP, "Simular notificación" con un id inexistente → 200 y nada cambia en Sanity.
10. "Enviar pedido por WhatsApp" manda el mismo mensaje de siempre.
11. `npm run lint` y `npm run build` pasan.
    - Tipos de `/api`: `npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target ES2022 --skipLibCheck --types node api/*.ts api/_lib/*.ts`.
    - `grep -rE "APP_USR|MP_(MODE|ACCESS|WEBHOOK|PUBLIC)|SITE_URL" dist/` → vacío.
12. DevTools a 360px: el form sin scroll horizontal, y con el teclado abierto el botón se alcanza scrolleando.
