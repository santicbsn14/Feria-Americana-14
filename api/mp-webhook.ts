import type { VercelRequest, VercelResponse } from '@vercel/node'
import { parseBody, requirePost, requireWriteToken } from './_lib/http.js'
import { mpFetch, requireMpConfig, verifyWebhookSignature } from './_lib/mp.js'
import { sanityWrite } from './_lib/sanityWrite.js'

interface MpPayment {
  id: number
  status: string
  transaction_amount: number
  currency_id: string
  external_reference: string | null
}

interface Order {
  _id: string
  _rev: string
  status: string
  total: number
  items: { productId: string }[] | null
}

const ORDER_ID_RE = /^[a-zA-Z0-9._-]+$/

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requirePost(req, res)) return
  if (!requireWriteToken(res)) return
  const mp = requireMpConfig(res)
  if (!mp) return

  const body = parseBody(req.body) ?? {}
  const type = str(req.query.type) ?? str(req.query.topic) ?? str(body.type) ?? str(body.topic)
  if (type !== 'payment') {
    return res.status(200).json({ ignored: true })
  }

  const bodyData = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : null
  const dataId = str(req.query['data.id']) ?? str(bodyData?.id) ?? (typeof bodyData?.id === 'number' ? String(bodyData.id) : undefined)

  if (!verifyWebhookSignature(req, mp.webhookSecret, dataId)) {
    console.warn('mp-webhook: firma inválida', { dataId, requestId: req.headers['x-request-id'] })
    return res.status(401).json({ error: 'Firma inválida' })
  }
  if (!dataId || !/^\d+$/.test(dataId)) {
    return res.status(400).json({ error: 'data.id inválido' })
  }

  try {
    // La fuente de verdad es la API de MP, nunca el body de la notificación.
    const payRes = await mpFetch(`/v1/payments/${dataId}`)
    if (payRes.status === 404) {
      console.warn(`mp-webhook: el pago ${dataId} no existe en MP (${mp.mode})`)
      return res.status(200).json({ ok: true })
    }
    if (!payRes.ok) {
      console.error('mp-webhook: error consultando el pago', payRes.status, await payRes.text().catch(() => ''))
      return res.status(500).json({ error: 'No se pudo consultar el pago' })
    }
    const payment = (await payRes.json()) as MpPayment

    const orderId = payment.external_reference
    const order =
      orderId && ORDER_ID_RE.test(orderId)
        ? await sanityWrite.fetch<Order | null>(
            '*[_type == "order" && _id == $id][0]{ _id, _rev, status, total, items[]{ productId } }',
            { id: orderId },
          )
        : null
    if (!order) {
      console.warn(`mp-webhook: no hay order para el pago ${payment.id} (external_reference: ${orderId})`)
      return res.status(200).json({ ok: true })
    }

    // Idempotente: MP reintenta y duplica notificaciones.
    if (order.status === 'paid' || order.status === 'conflict') {
      return res.status(200).json({ ok: true, unchanged: true })
    }

    const base = { mpPaymentId: String(payment.id), mpStatus: payment.status }

    if (payment.status === 'approved') {
      // ifRevisionId: si llegan dos notificaciones a la vez, la segunda falla (500) y MP la reintenta;
      // en el reintento el order ya está en paid/conflict y no se toca.
      if (!sameAmount(payment.transaction_amount, order.total) || payment.currency_id !== 'ARS') {
        console.error(`mp-webhook: monto distinto en ${order._id}`, payment.transaction_amount, payment.currency_id, order.total)
        await sanityWrite
          .patch(order._id)
          .ifRevisionId(order._rev)
          .set({ ...base, status: 'conflict', conflictReason: 'monto' })
          .commit()
        return res.status(200).json({ ok: true })
      }

      const productIds = (order.items ?? []).map((i) => i.productId)
      const docs = await sanityWrite.fetch<{ _id: string; available: boolean | null }[]>(
        '*[_type == "product" && _id in $ids]{ _id, available }',
        { ids: [...productIds, ...productIds.map((id) => `drafts.${id}`)] },
      )
      const byId = new Map(docs.map((d) => [d._id, d]))

      const tx = sanityWrite.transaction()
      const soldBefore: string[] = []
      for (const id of productIds) {
        if (byId.get(id)?.available !== true) {
          soldBefore.push(id)
          continue
        }
        tx.patch(id, (p) => p.set({ available: false }))
        if (byId.has(`drafts.${id}`)) tx.patch(`drafts.${id}`, (p) => p.set({ available: false }))
      }
      const paidAt = new Date().toISOString()
      tx.patch(order._id, (p) =>
        p
          .ifRevisionId(order._rev)
          .set(
            soldBefore.length === 0
              ? { ...base, status: 'paid', paidAt }
              : { ...base, status: 'conflict', paidAt, conflictReason: 'vendido', conflictProductIds: soldBefore },
          ),
      )
      await tx.commit()
      if (soldBefore.length > 0) {
        console.error(`mp-webhook: order ${order._id} pagado con prendas ya vendidas:`, soldBefore)
      }
      return res.status(200).json({ ok: true })
    }

    const patch: Record<string, unknown> = { ...base }
    if (payment.status === 'rejected' || payment.status === 'cancelled') patch.status = 'rejected'
    await sanityWrite.patch(order._id).ifRevisionId(order._rev).set(patch).commit()
    return res.status(200).json({ ok: true })
  } catch (err) {
    // 500 para que MP reintente.
    console.error('mp-webhook error:', err)
    return res.status(500).json({ error: 'Error procesando la notificación' })
  }
}

function str(value: unknown): string | undefined {
  if (Array.isArray(value)) value = value[0]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

// Comparación en centavos, para no depender de errores de punto flotante.
function sameAmount(a: number, b: number): boolean {
  return typeof a === 'number' && typeof b === 'number' && Math.round(a * 100) === Math.round(b * 100)
}
