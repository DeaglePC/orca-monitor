// On-demand loopback Wide Dashboard server + optional opt-in LAN Peer Telemetry endpoint.
// Loopback Wide Server binds strictly to 127.0.0.1 with an ephemeral port and random session token.

import * as crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as http from 'node:http'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PeerTelemetryResponse } from './machine-collector'
import type { CustomMachineConfig, DashboardSnapshot, LiveTickPayload, RangePreset } from './types'

export interface WideServerHandlers {
  getSnapshot(opts: { range?: RangePreset; agent?: string; forceRefresh?: boolean }): Promise<DashboardSnapshot>
  getBotAvatars(): Promise<{ avatars: Record<string, string> }>
  saveCustomMachine(input: {
    id?: string
    name: string
    mode: 'ssh' | 'http'
    target: string
    token?: string
    linkedDeviceId?: string | null
  }): Promise<{ ok: true; machine: CustomMachineConfig; machines: CustomMachineConfig[] }>
  deleteCustomMachine(id: string): Promise<{ ok: true; machines: CustomMachineConfig[] }>
  probeMachinesNow(): Promise<{ ok: true; generatedAt: number }>
  openWorkspace(workspaceId: string): Promise<{ ok: boolean; message?: string }>
  exportCsv(opts: { range?: RangePreset; agent?: string; kind: 'bots' | 'projects' | 'models' }): Promise<{ filename: string; csv: string }>
  getPeerTelemetry(): PeerTelemetryResponse | null
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8'
}

const STATIC_FILES = new Set(['panel.html', 'panel.css', 'panel.js'])

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 256 * 1024) {
        reject(new Error('Body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export class WideDashboardServer {
  private server: http.Server | null = null
  private port = 0
  private sessionToken = crypto.randomBytes(18).toString('hex')
  private sseClients = new Set<http.ServerResponse>()
  private srcDir: string
  private handlers: WideServerHandlers

  private peerServer: http.Server | null = null
  private peerPort = 0

  constructor(handlers: WideServerHandlers) {
    this.handlers = handlers
    this.srcDir = path.dirname(fileURLToPath(import.meta.url))
  }

  getWideUrl(locale?: string): string | null {
    if (!this.server || !this.port) return null
    const langParam = locale ? `&lang=${encodeURIComponent(locale)}` : ''
    return `http://127.0.0.1:${this.port}/panel.html?token=${this.sessionToken}&mode=wide${langParam}`
  }

  async ensureWideServer(locale?: string): Promise<string> {
    if (this.server && this.port) {
      return this.getWideUrl(locale)!
    }

    const server = http.createServer((req, res) => {
      void this.handleWideRequest(req, res)
    })

    await new Promise<void>((resolve, reject) => {
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        if (addr && typeof addr === 'object') {
          this.port = addr.port
          resolve()
        } else {
          reject(new Error('Failed to bind wide dashboard loopback port'))
        }
      })
    })

    this.server = server
    return this.getWideUrl(locale)!
  }

  broadcastTick(payload: LiveTickPayload): void {
    if (this.sseClients.size === 0) return
    const frame = `event: tick\ndata: ${JSON.stringify(payload)}\n\n`
    for (const res of this.sseClients) {
      try {
        res.write(frame)
      } catch {
        this.sseClients.delete(res)
      }
    }
  }

  async syncPeerTelemetryServer(enabled: boolean, port: number, token: string): Promise<void> {
    if (!enabled) {
      if (this.peerServer) {
        await new Promise<void>((resolve) => this.peerServer?.close(() => resolve()))
        this.peerServer = null
        this.peerPort = 0
      }
      return
    }
    if (this.peerServer && this.peerPort === port) return
    if (this.peerServer) {
      await new Promise<void>((resolve) => this.peerServer?.close(() => resolve()))
      this.peerServer = null
    }

    const server = http.createServer((req, res) => {
      const auth = String(req.headers.authorization || '')
      if (auth !== `Bearer ${token}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method === 'GET' && reqUrl.pathname === '/telemetry') {
        const data = this.handlers.getPeerTelemetry()
        res.writeHead(data ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(data ?? { error: 'not_ready' }))
        return
      }
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'not_found' }))
    })

    try {
      await new Promise<void>((resolve, reject) => {
        server.on('error', reject)
        server.listen(port, '0.0.0.0', () => resolve())
      })
      this.peerServer = server
      this.peerPort = port
    } catch {
      // Port busy or unavailable; keep running cleanly
    }
  }

  async close(): Promise<void> {
    for (const res of this.sseClients) {
      try {
        res.end()
      } catch {
        // ignore
      }
    }
    this.sseClients.clear()

    if (this.server) {
      await new Promise<void>((resolve) => this.server?.close(() => resolve()))
      this.server = null
      this.port = 0
    }
    if (this.peerServer) {
      await new Promise<void>((resolve) => this.peerServer?.close(() => resolve()))
      this.peerServer = null
      this.peerPort = 0
    }
  }

  private async handleWideRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${this.port}`)
    const pathname = parsedUrl.pathname === '/' ? '/panel.html' : parsedUrl.pathname

    // Authenticate every API & SSE request with session token (static assets require token on HTML or header)
    const tokenParam = parsedUrl.searchParams.get('token')
    const tokenHeader = String(req.headers['x-orca-monitor-token'] || '')
    const isApi = pathname.startsWith('/api/')
    if (isApi && tokenParam !== this.sessionToken && tokenHeader !== this.sessionToken) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'forbidden' }))
      return
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      })
      res.write(': connected\n\n')
      this.sseClients.add(res)
      req.on('close', () => {
        this.sseClients.delete(res)
      })
      return
    }

    if (pathname === '/api/request' && req.method === 'POST') {
      try {
        const raw = await readBody(req)
        const { name, input } = JSON.parse(raw) as { name: string; input?: Record<string, unknown> }
        let output: unknown
        if (name === 'monitor.getSnapshot') {
          output = await this.handlers.getSnapshot({
            range: input?.range as RangePreset | undefined,
            agent: input?.agent as string | undefined,
            forceRefresh: Boolean(input?.forceRefresh)
          })
        } else if (name === 'monitor.getBotAvatars') {
          output = await this.handlers.getBotAvatars()
        } else if (name === 'monitor.saveCustomMachine') {
          output = await this.handlers.saveCustomMachine(
            input as Parameters<WideServerHandlers['saveCustomMachine']>[0]
          )
        } else if (name === 'monitor.deleteCustomMachine') {
          output = await this.handlers.deleteCustomMachine(String(input?.id || ''))
        } else if (name === 'monitor.probeMachinesNow') {
          output = await this.handlers.probeMachinesNow()
        } else if (name === 'monitor.openWorkspace') {
          output = await this.handlers.openWorkspace(String(input?.workspaceId || ''))
        } else if (name === 'monitor.exportCsv') {
          output = await this.handlers.exportCsv({
            range: input?.range as RangePreset | undefined,
            agent: input?.agent as string | undefined,
            kind: (input?.kind as 'bots' | 'projects' | 'models') || 'bots'
          })
        } else {
          res.writeHead(404, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: `unknown_method: ${name}` }))
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true, output }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
      }
      return
    }

    // Serve static UI files from src/
    const fileName = pathname.replace(/^\/+/, '')
    if (!STATIC_FILES.has(fileName)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    if (fileName === 'panel.html' && tokenParam !== this.sessionToken) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Missing session token')
      return
    }

    try {
      const fullPath = path.join(this.srcDir, fileName)
      const data = await fs.readFile(fullPath)
      const ext = path.extname(fileName)
      res.writeHead(200, {
        'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      })
      res.end(data)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('Asset missing')
    }
  }
}
