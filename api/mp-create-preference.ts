import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { parseBody, requirePost, requireWriteToken } from './_lib/http.js'
import { getSiteUrl, mpFetch, requireMpConfig } from './_lib/mp.js'
import { isProductId } from './_lib/product.js'
import { sanityWrite } from './_lib/sanityWrite.js'

const MAX_ITEMS = 20
const EXPIRES_MS = 20 * 60 * 1000
const PHONE_RE = /^[0-9+\- ]{8,20}$/
// Sin O ni I (ni 0 y 1): se leen y se dictan sin confusiones.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

type Delivery = 'retiro' | 'envio'

interface Buyer {
  name: string
  phone: string
  delivery: Delivery
  address?: string
}

interface SanityProduct {
  _id: string
  name: string | null
  price: number | null
  size: string | null
  available: boolean | null
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requirePost(req, res)) return
  if (!requireWriteToken(res)) return
  const mp = requireMpConfig(res)
  if (!mp) return

  const parsed = parseInput(parseBody(req.body))
  if (typeof parsed === 'string') {
    return res.status(400).json({ error: parsed })
  }
  const { productIds, buyer } = parsed

  let orderId: string | null = null
  try {
    // Stock y precios: siempre desde Sanity (solo documentos publicados).
    const products = await sanityWrite.fetch<SanityProduct[]>(
      '*[_type == "product" && _id in $ids]{ _id, name, price, size, available }',
      { ids: productIds },
    )
    const byId = new Map(products.map((p) => [p._id, p]))
    const unavailable = productIds.filter((id) => {
      const p = byId.get(id)
      return !p || p.available !== true || typeof p.price !== 'number' || !(p.price > 0)
    })
    if (unavailable.length > 0) {
      return res.status(409).json({ error: 'Hay prendas que ya no están disponibles', unavailable })
    }

    const items = productIds.map((id) => {
      const p = byId.get(id)!
      return {
        _key: randomBytes(6).toString('hex'),
        productId: id,
        name: p.name?.trim() || 'Prenda',
        size: p.size?.trim() || null,
        price: p.price as number,
      }
    })
    const total = items.reduce((sum, i) => sum + i.price, 0)
    const code = makeCode()
    const now = new Date()
    const expires = new Date(now.getTime() + EXPIRES_MS)

    const order = await sanityWrite.create({
      _type: 'order',
      code,
      status: 'pending',
      items,
      total,
      buyer,
      mpMode: mp.mode,
      expiresAt: expires.toISOString(),
    })
    orderId = order._id

    const siteUrl = getSiteUrl(req)
    const backUrl = `${siteUrl}/pedido/resultado`
    const preference = {
      items: items.map((i) => ({
        id: i.productId,
        title: i.size ? `${i.name} — Talle ${i.size}` : i.name,
        quantity: 1,
        unit_price: i.price,
        currency_id: 'ARS',
      })),
      payer: { name: buyer.name },
      external_reference: order._id,
      back_urls: { success: backUrl, failure: backUrl, pending: backUrl },
      // MP rechaza auto_return con back_urls que no sean https (localhost).
      ...(siteUrl.startsWith('https') ? { auto_return: 'approved' } : {}),
      expires: true,
      expiration_date_from: toMpDate(now),
      expiration_date_to: toMpDate(expires),
      // Sin efectivo: un pago en Rapipago/Pago Fácil queda pendiente días y la prenda es única.
      payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
      metadata: { order_id: order._id, code },
      // Sin notification_url: el webhook se configura en el panel de MP, que firma con el secret.
    }

    const mpRes = await mpFetch('/checkout/preferences', {
      method: 'POST',
      headers: { 'X-Idempotency-Key': randomUUID() },
      body: JSON.stringify(preference),
    })
    const mpBody = (await mpRes.json().catch(() => null)) as { id?: string; init_point?: string } | null
    if (!mpRes.ok || !mpBody?.id || !mpBody.init_point) {
      console.error('mp-create-preference: MP respondió', mpRes.status, JSON.stringify(mpBody))
      await deleteOrder(orderId)
      return res.status(502).json({ error: 'No se pudo crear el pago en Mercado Pago' })
    }

    await sanityWrite.patch(order._id).set({ mpPreferenceId: mpBody.id }).commit()

    return res.status(200).json({ url: mpBody.init_point, orderId: order._id, code })
  } catch (err) {
    console.error('mp-create-preference error:', err)
    if (orderId) await deleteOrder(orderId)
    return res.status(500).json({ error: 'Error al iniciar el pago' })
  }
}

// Devuelve el input validado o un mensaje de error (400).
function parseInput(body: Record<string, unknown> | null): { productIds: string[]; buyer: Buyer } | string {
  if (!body) return 'Body inválido'

  const rawIds = body.productIds
  if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > MAX_ITEMS) {
    return `productIds tiene que ser una lista de 1 a ${MAX_ITEMS} ids`
  }
  const productIds = rawIds.map((id) => (typeof id === 'string' ? id.trim() : id))
  if (!productIds.every(isProductId)) return 'productIds tiene ids inválidos'
  if (new Set(productIds).size !== productIds.length) return 'productIds tiene ids repetidos'

  const rawBuyer = body.buyer
  if (!rawBuyer || typeof rawBuyer !== 'object') return 'Faltan los datos del comprador'
  const b = rawBuyer as Record<string, unknown>
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  const phone = typeof b.phone === 'string' ? b.phone.trim() : ''
  const delivery = b.delivery
  const address = typeof b.address === 'string' ? b.address.trim() : ''

  if (name.length < 2 || name.length > 60) return 'El nombre tiene que tener entre 2 y 60 caracteres'
  if (!PHONE_RE.test(phone)) return 'El teléfono tiene que tener entre 8 y 20 dígitos, espacios, + o -'
  if (delivery !== 'retiro' && delivery !== 'envio') return 'La entrega tiene que ser "retiro" o "envio"'
  if (delivery === 'envio' && (address.length < 5 || address.length > 120)) {
    return 'La dirección tiene que tener entre 5 y 120 caracteres'
  }

  const buyer: Buyer = { name, phone, delivery }
  if (delivery === 'envio') buyer.address = address
  return { productIds: productIds as string[], buyer }
}

function makeCode(): string {
  let code = ''
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return code
}

// Formato de fechas de MP (yyyy-MM-ddTHH:mm:ss.SSS-03:00), en hora de Argentina (sin horario de verano).
function toMpDate(date: Date): string {
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).toISOString().replace('Z', '-03:00')
}

async function deleteOrder(id: string) {
  try {
    await sanityWrite.delete(id)
  } catch (err) {
    console.error(`mp-create-preference: no se pudo borrar el order ${id}:`, err)
  }
}
