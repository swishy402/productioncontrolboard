import type { Context, Config } from '@netlify/functions'
import { getDatabase } from '@netlify/database'

const ESTIMATOR_KEY = 'app-state'
const FLOORPLAN_KEY = 'floorplan-state'
const PRESENCE_KEY = 'floorplan-presence'
const EMPTY_ESTIMATOR = { library: {}, wc: {}, oss: {} }
const EMPTY_FLOORPLAN = { supervisor: {}, jobs: {}, labor: {} }
const PRESENCE_TTL_MS = 70_000

function clientId(req: Request) {
  const raw = req.headers.get('x-client-id') || ''
  return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)
}

export default async (req: Request, context: Context) => {
  const url = new URL(req.url)
  const isFloorplan = url.pathname === '/api/floorplan'
  const isPresence = url.pathname === '/api/floorplan/presence'
  const db = getDatabase()

  async function readState<T>(key: string, empty: T): Promise<T> {
    const rows = await db.sql`SELECT data FROM app_state WHERE key = ${key} LIMIT 1`
    const row = Array.isArray(rows) ? rows[0] : null
    return (row?.data ?? empty) as T
  }

  async function writeState(key: string, data: unknown) {
    await db.sql`
      INSERT INTO app_state (key, data, updated_at)
      VALUES (${key}, ${JSON.stringify(data)}::jsonb, NOW())
      ON CONFLICT (key)
      DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
    `
  }

  if (isPresence) {
    const now = Date.now()
    const existing = await readState(PRESENCE_KEY, {}).catch(() => ({}))
    const clients = typeof existing === 'object' && existing ? existing as Record<string, number> : {}
    const liveClients = Object.fromEntries(
      Object.entries(clients).filter(([, lastSeen]) => typeof lastSeen === 'number' && now - lastSeen < PRESENCE_TTL_MS)
    )

    if (req.method === 'POST') {
      const id = clientId(req)
      if (!id) return new Response('Missing client id', { status: 400 })
      liveClients[id] = now
      await writeState(PRESENCE_KEY, liveClients)
    }

    if (req.method === 'GET' || req.method === 'POST') {
      return Response.json({
        active: Object.keys(liveClients).length,
        ttlSeconds: Math.round(PRESENCE_TTL_MS / 1000),
        updatedAt: new Date(now).toISOString(),
      })
    }

    return new Response('Method not allowed', { status: 405 })
  }

  const key = isFloorplan ? FLOORPLAN_KEY : ESTIMATOR_KEY
  const empty = isFloorplan ? EMPTY_FLOORPLAN : EMPTY_ESTIMATOR

  if (req.method === 'GET') {
    const data = await readState(key, empty)
    return Response.json(data ?? empty)
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    const body = await req.json().catch(() => null)
    if (!body) return new Response('Bad request', { status: 400 })

    let state: Record<string, unknown>
    if (isFloorplan) {
      state = {
        supervisor: body?.supervisor ?? {},
        jobs: body?.jobs ?? {},
        labor: body?.labor ?? {},
      }
    } else {
      state = {
        library: body?.library ?? {},
        wc: body?.wc ?? {},
        oss: body?.oss ?? {},
      }
    }

    await writeState(key, state)
    return Response.json({ ok: true })
  }

  return new Response('Method not allowed', { status: 405 })
}

export const config: Config = {
  path: ['/api/state', '/api/floorplan', '/api/floorplan/presence'],
  method: ['GET', 'PUT', 'POST'],
}
