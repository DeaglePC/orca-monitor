declare module 'node:dgram' {
  export interface Socket {
    bind(port: number, address: string, callback: () => void): void
    addMembership(multicastAddress: string, multicastInterface: string): void
    setMulticastInterface(multicastInterface: string): void
    setMulticastTTL(ttl: number): void
    setTTL(ttl: number): void
    on(event: 'error', callback: (err: Error) => void): void
    on(event: 'message', callback: (data: Buffer, sender: { address: string; port: number }) => void): void
    send(message: string, port: number, address: string, callback: (error: Error | null) => void): void
    close(): void
  }
  export function createSocket(options: { type: 'udp4'; reuseAddr?: boolean }): Socket
}
