import type { Buyer, Delivery, LastOrder } from '../types'

export const LAST_ORDER_KEY = 'feria-last-order'
export const BUYER_KEY = 'feria-buyer'

export const STORE_ADDRESS = 'Santiago del Estero y Garibaldi'

export const formatPrice = (n: number) => `$${n.toLocaleString('es-AR')}`

// ===== Validación (la misma que hace /api/mp-create-preference) =====
export interface BuyerForm {
  name: string
  phone: string
  delivery: Delivery
  address: string
}

export type BuyerField = 'name' | 'phone' | 'address'
export type BuyerErrors = Partial<Record<BuyerField, string>>

const PHONE_CHARS_RE = /^[0-9+\- ]*$/

export function validateBuyer(form: BuyerForm): BuyerErrors {
  const errors: BuyerErrors = {}
  const name = form.name.trim()
  const phone = form.phone.trim()
  const address = form.address.trim()

  if (name.length < 2) errors.name = 'Escribí tu nombre y apellido.'
  else if (name.length > 60) errors.name = 'Usá 60 caracteres como máximo.'

  if (!phone) errors.phone = 'Escribí tu número de WhatsApp.'
  else if (!PHONE_CHARS_RE.test(phone)) errors.phone = 'Usá solo números, espacios, + o -.'
  else if (phone.length < 8 || phone.length > 20) errors.phone = 'El número tiene que tener entre 8 y 20 caracteres.'

  if (form.delivery === 'envio') {
    if (address.length < 5) errors.address = 'Escribí la dirección de entrega.'
    else if (address.length > 120) errors.address = 'Usá 120 caracteres como máximo.'
  }
  return errors
}

export function toBuyer(form: BuyerForm): Buyer {
  const buyer: Buyer = { name: form.name.trim(), phone: form.phone.trim(), delivery: form.delivery }
  if (form.delivery === 'envio') buyer.address = form.address.trim()
  return buyer
}

// ===== Storage (siempre con try/catch: modo privado o storage bloqueado) =====
export function loadBuyerForm(): BuyerForm {
  const empty: BuyerForm = { name: '', phone: '', delivery: 'retiro', address: '' }
  try {
    const saved = JSON.parse(localStorage.getItem(BUYER_KEY) ?? 'null') as Partial<BuyerForm> | null
    if (!saved || typeof saved !== 'object') return empty
    return {
      name: typeof saved.name === 'string' ? saved.name : '',
      phone: typeof saved.phone === 'string' ? saved.phone : '',
      delivery: saved.delivery === 'envio' ? 'envio' : 'retiro',
      address: typeof saved.address === 'string' ? saved.address : '',
    }
  } catch {
    return empty
  }
}

export function saveBuyerForm(form: BuyerForm) {
  try {
    localStorage.setItem(BUYER_KEY, JSON.stringify(form))
  } catch {
    // Sin storage: no se prellena la próxima vez.
  }
}

export function saveLastOrder(order: LastOrder) {
  try {
    sessionStorage.setItem(LAST_ORDER_KEY, JSON.stringify(order))
  } catch {
    // Sin storage: la página de resultado muestra la versión genérica.
  }
}

// Solo devuelve el pedido guardado si es el mismo que informa Mercado Pago.
export function loadLastOrder(orderId: string | null): LastOrder | null {
  if (!orderId) return null
  try {
    const saved = JSON.parse(sessionStorage.getItem(LAST_ORDER_KEY) ?? 'null') as LastOrder | null
    if (!saved || saved.orderId !== orderId || !Array.isArray(saved.items) || !saved.buyer) return null
    return saved
  } catch {
    return null
  }
}

// ===== API =====
export type CreatePaymentResult =
  | { kind: 'ok'; url: string; orderId: string; code: string }
  | { kind: 'unavailable'; unavailable: string[] }
  | { kind: 'error' }

export async function createPayment(productIds: string[], buyer: Buyer): Promise<CreatePaymentResult> {
  try {
    const res = await fetch('/api/mp-create-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productIds, buyer }),
    })
    const data = await res.json().catch(() => null)
    if (res.ok && typeof data?.url === 'string' && typeof data.orderId === 'string') {
      return { kind: 'ok', url: data.url, orderId: data.orderId, code: String(data.code ?? '') }
    }
    if (res.status === 409 && Array.isArray(data?.unavailable)) {
      return {
        kind: 'unavailable',
        unavailable: data.unavailable.filter((id: unknown): id is string => typeof id === 'string'),
      }
    }
    return { kind: 'error' }
  } catch {
    return { kind: 'error' }
  }
}
