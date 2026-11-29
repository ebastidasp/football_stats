import { Zip, ZipPassThrough } from 'fflate'

export async function createDownloadZip(files: { filename: string; blob: Blob }[], signal: AbortSignal) {
  // Classic ZIP (without ZIP64). Leave room for the local and central directory headers.
  if (files.length >= 0xffff || files.reduce((size, file) => size + file.blob.size + 600, 22) >= 0xffffffff) {
    throw new Error('This selection is too large for one ZIP. Use a smaller selection.')
  }
  const parts: BlobPart[] = []
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    parts.push(chunk.slice())
  })
  for (const { filename, blob } of files) {
    signal.throwIfAborted()
    const entry = new ZipPassThrough(filename)
    zip.add(entry)
    const reader = blob.stream().getReader()
    try {
      for (;;) {
        signal.throwIfAborted()
        const { done, value } = await reader.read()
        if (done) break
        entry.push(value)
      }
      entry.push(new Uint8Array(0), true)
    } finally {
      if (signal.aborted) await reader.cancel()
      reader.releaseLock()
    }
  }
  zip.end()
  return new Blob(parts, { type: 'application/zip' })
}
