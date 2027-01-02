import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'

// Read only the range captured by stat, including a valid final record without
// a trailing newline. Streaming preserves UTF-8 at chunk boundaries and avoids
// a second giant string array for multi-hundred-megabyte transcripts.
export async function* usageLines(file: string, start: number, size: number) {
  if (size <= start) return
  const stream = createReadStream(file, { start, end:size-1, highWaterMark:512*1024, encoding:'utf8' })
  let rest = ''
  for await (const chunk of stream) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() || ''
    for (const line of lines) yield line.trim()
  }
  if (rest) yield rest.trim()
}

// Only resume an append-only log on a complete record. Check both ends of
// the original byte range for rewrites, keeping a digest instead of log text.
export async function usageBoundary(file: string, size: number): Promise<string | undefined> {
  if (!size) return
  const handle = await open(file, 'r')
  try {
    const count = Math.min(size,512)
    const buf = Buffer.alloc(count)
    const hash = createHash('sha256')
    for (const offset of size > count ? [0,size-count] : [0]) {
      if ((await handle.read(buf,0,count,offset)).bytesRead !== count) return
      hash.update(buf)
    }
    if (buf[count-1] === 10) return hash.digest('hex')
  } finally { await handle.close() }
}
