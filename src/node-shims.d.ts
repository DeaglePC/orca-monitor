// Minimal ambient declarations for Node.js built-ins used in the trusted-worker runtime.
// Keeps the plugin 100% dependency-free while passing strict TypeScript checks.

declare const process: {
  readonly env: Record<string, string | undefined>
  readonly platform: string
  readonly arch: string
  readonly pid: number
  readonly execPath: string
  readonly connected?: boolean
  readonly versions: Record<string, string | undefined>
  cwd(): string
  uptime(): number
}

interface Buffer extends Uint8Array {
  toString(encoding?: string, start?: number, end?: number): string
  subarray(start?: number, end?: number): Buffer
}

declare const Buffer: {
  alloc(size: number): Buffer
  from(input: string, encoding?: string): Buffer
  from(input: Uint8Array | ArrayBuffer | number[]): Buffer
  concat(list: readonly Uint8Array[], totalLength?: number): Buffer
}

declare module 'node:child_process' {
  export interface ExecFileOptions {
    cwd?: string
    windowsHide?: boolean
    env?: Record<string, string | undefined>
    timeout?: number
    maxBuffer?: number
    signal?: AbortSignal
  }
  export function execFile(
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: (
      error: (Error & { code?: number | string; stdout?: string; stderr?: string }) | null,
      stdout: string,
      stderr: string
    ) => void
  ): { kill(signal?: string): void }
}

declare module 'node:crypto' {
  export interface KeyObject {
    readonly asymmetricKeyType?: string
    export(opts: { type: 'spki'; format: 'der' }): Buffer
    export(opts: { type: 'pkcs8'; format: 'pem' }): string
  }
  export function generateKeyPairSync(type: 'ed25519'): { privateKey: KeyObject; publicKey: KeyObject }
  export function createPrivateKey(data: string): KeyObject
  export function createPublicKey(key: KeyObject | { key: Buffer; format: 'der'; type: 'spki' }): KeyObject
  export function sign(algorithm: null, data: Buffer, key: KeyObject): Buffer
  export function verify(algorithm: null, data: Buffer, key: KeyObject, signature: Buffer): boolean
  interface Hash { update(data: string | Buffer): Hash; digest(format: 'hex'): string }
  export function createHash(algorithm: 'sha256'): Hash
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean
  export function randomBytes(size: number): Buffer
  export function randomUUID(): string
}

declare module 'node:fs' {
  export function createReadStream(path: string, options: {
    start: number; end: number; highWaterMark: number; encoding: 'utf8'
  }): AsyncIterable<string>
  export interface Dirent {
    name: string
    isFile(): boolean
    isDirectory(): boolean
  }
  export function existsSync(path: string): boolean
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function statSync(path: string): { size: number; mtimeMs: number; isFile(): boolean }
}

declare module 'node:fs/promises' {
  export function open(path: string, mode: 'r'): Promise<{
    read(buf: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }>
  export interface Dirent {
    name: string
    isFile(): boolean
    isDirectory(): boolean
  }
  export function readFile(path: string): Promise<Buffer>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function writeFile(path: string, data: string | Uint8Array): Promise<void>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>
  export function mkdtemp(prefix: string): Promise<string>
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
  export function stat(path: string): Promise<{ size: number; ino: number; mtimeMs: number; isFile(): boolean; isDirectory(): boolean }>
  export function access(path: string): Promise<void>
  export function readdir(path: string): Promise<string[]>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
}

declare module 'node:os' {
  export interface CpuInfo {
    model: string
    speed: number
    times: {
      user: number
      nice: number
      sys: number
      idle: number
      irq: number
    }
  }
  export interface NetworkInterfaceInfo {
    address: string
    netmask: string
    family: string
    mac: string
    internal: boolean
  }
  export function homedir(): string
  export function tmpdir(): string
  export function hostname(): string
  export function platform(): string
  export function arch(): string
  export function release(): string
  export function uptime(): number
  export function totalmem(): number
  export function freemem(): number
  export function loadavg(): [number, number, number]
  export function cpus(): CpuInfo[]
  export function networkInterfaces(): Record<string, NetworkInterfaceInfo[] | undefined>
}

declare module 'node:path' {
  export function isAbsolute(path: string): boolean
  export function join(...paths: string[]): string
  export function resolve(...paths: string[]): string
  export const sep: string
  export function basename(path: string, suffix?: string): string
  export function dirname(path: string): string
  export function extname(path: string): string
  export function normalize(path: string): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}

declare module 'node:http' {
  export interface IncomingMessage {
    socket: { remoteAddress?: string }
    method?: string
    url?: string
    statusCode?: number
    headers: Record<string, string | string[] | undefined>
    on(event: 'data', listener: (chunk: Buffer) => void): this
    on(event: 'end', listener: () => void): this
    on(event: 'error', listener: (err: Error) => void): this
    on(event: 'close', listener: () => void): this
  }
  export interface ServerResponse {
    statusCode: number
    setHeader(name: string, value: string | number): void
    writeHead(statusCode: number, headers?: Record<string, string | number>): this
    write(chunk: string | Uint8Array): boolean
    end(chunk?: string | Uint8Array): this
  }
  export interface Server {
    listen(port: number, host?: string, callback?: () => void): this
    close(callback?: () => void): this
    address(): { port: number; address: string } | string | null
    on(event: 'error', listener: (err: Error) => void): this
  }
  export function createServer(
    listener: (req: IncomingMessage, res: ServerResponse) => void
  ): Server
  export function request(
    url: string,
    options: { method?: string; headers?: Record<string, string>; timeout?: number },
    callback: (res: IncomingMessage) => void
  ): {
    on(event: 'error' | 'timeout', listener: (err?: Error) => void): void
    destroy(): void
    end(): void
  }
}

declare module 'node:https' {
  import type { IncomingMessage } from 'node:http'
  export function request(
    url: string,
    options: { method?: string; headers?: Record<string, string>; timeout?: number },
    callback: (res: IncomingMessage) => void
  ): {
    on(event: 'error' | 'timeout', listener: (err?: Error) => void): void
    destroy(): void
    end(): void
  }
}

declare module 'node:zlib' {
  export function gunzipSync(buf: Uint8Array): Buffer
}
