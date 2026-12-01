import { createHmac, timingSafeEqual } from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/node'

const MP_API = 'https://api.mercadopago.com'

export type MpMode = 'test' | 'prod'

export interface MpConfig {
  mode: MpMode
  accessToken: string
  webhookSecret: string
}

// Elige token y secret según MP_MODE. null si falta algo.
export function getMpConfig(): MpConfig | null {
  const mode = process.env.MP_MODE
  if (mode !== 'test' && mode !== 'prod') return null
  const suffix = mode === 'test' ? 'TEST' : 'PROD'
  const accessToken = process.env[`MP_ACCESS_TOKEN_${suffix}`]
  const webhookSecret = process.env[`MP_WEBHOOK_SECRET_${suffix}`]
  if (!accessToken || !webhookSecret) return null
  return { mode, accessToken, webhookSecret }
}

// Como requireWriteToken: si falta la config, responde 500 con un mensaje claro y devuelve null.
export function requireMpConfig(res: VercelResponse): MpConfig | null {
  const config = getMpConfig()
  if (config) return config
  const mode = process.env.MP_MODE
  const message =
    mode !== 'test' && mode !== 'prod'
      ? 'MP_MODE no configurado en el servidor (test | prod)'
      : `Faltan MP_ACCESS_TOKEN_${mode.toUpperCase()} o MP_WEBHOOK_SECRET_${mode.toUpperCase()} en el servidor`
  res.status(500).json({ error: message })
  return null
}

// fetch a la API de MP con el token del modo actual. Lanza si falta la config
// (los endpoints la validan antes con requireMpConfig).
export function mpFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const config = getMpConfig()
  if (!config) throw new Error('Configuración de Mercado Pago incompleta')
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${config.accessToken}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  return fetch(`${MP_API}${path}`, { ...init, headers })
}

// Base de las back_urls: SITE_URL → https://VERCEL_URL → origin del request. Sin barra final.
export function getSiteUrl(req: VercelRequest): string {
  const fromEnv = process.env.SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
  if (fromEnv) return fromEnv.replace(/\/+$/, '')
  const proto = firstHeader(req.headers['x-forwarded-proto']) || 'http'
  const host = firstHeader(req.headers['x-forwarded-host']) || firstHeader(req.headers.host) || 'localhost:3000'
  return `${proto}://${host}`.replace(/\/+$/, '')
}

export function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

/**
 * Valida el header x-signature ("ts=…,v1=…") de una notificación de MP.
 * Manifest: `id:{dataId};request-id:{xRequestId};ts:{ts};`, HMAC-SHA256 en hex con el secret.
 * Si dataId o x-request-id no vienen, esa parte se omite del manifest (criterio de la doc de MP).
 */
export function verifyWebhookSignature(req: VercelRequest, secret: string, dataId: string | undefined): boolean {
  const signature = firstHeader(req.headers['x-signature'])
  const requestId = firstHeader(req.headers['x-request-id'])
  if (!signature) return false

  let ts: string | undefined
  let v1: string | undefined
  for (const part of signature.split(',')) {
    const [key, ...rest] = part.split('=')
    const value = rest.join('=').trim()
    if (key.trim() === 'ts') ts = value
    else if (key.trim() === 'v1') v1 = value
  }
  if (!ts || !v1 || !/^[0-9a-f]+$/i.test(v1)) return false

  let manifest = ''
  if (dataId) {
    const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId
    manifest += `id:${id};`
  }
  if (requestId) manifest += `request-id:${requestId};`
  manifest += `ts:${ts};`

  const expected = Buffer.from(createHmac('sha256', secret).update(manifest).digest('hex'), 'hex')
  const provided = Buffer.from(v1.toLowerCase(), 'hex')
  if (provided.length !== expected.length) return false
  return timingSafeEqual(provided, expected)
}
