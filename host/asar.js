/** Tiny ASAR writer for the window host app (flat directory, plain files). */
import fs from 'node:fs'
import path from 'node:path'

function pad4(length) {
  return (4 - (length % 4)) % 4
}

/**
 * Pack a flat directory into an Electron ASAR archive.
 * (Chromium pickle framing: outer size pickle + string-payload header pickle.)
 */
export function packAsar(srcDir, destFile) {
  const names = fs.readdirSync(srcDir, { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => entry.name)
    .sort()
  if (names.length === 0) throw new Error('cannot pack an empty app directory')
  const table = { files: {} }
  let offset = 0
  const contents = []
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(srcDir, name))
    table.files[name] = { size: bytes.length, offset: String(offset) }
    offset += bytes.length
    contents.push(bytes)
  }
  const json = Buffer.from(JSON.stringify(table), 'utf8')
  const padding = Buffer.alloc(pad4(json.length))
  const headerLength = 8 + json.length + padding.length
  const headerBuf = Buffer.alloc(headerLength)
  headerBuf.writeUInt32LE(headerLength - 4, 0)
  headerBuf.writeUInt32LE(json.length, 4)
  json.copy(headerBuf, 8)
  padding.copy(headerBuf, 8 + json.length)
  const size = Buffer.alloc(8)
  size.writeUInt32LE(4, 0)
  size.writeUInt32LE(headerLength, 4)
  fs.writeFileSync(destFile, Buffer.concat([size, headerBuf, ...contents]))
  return { files: names.length, bytes: 8 + headerLength + offset }
}
