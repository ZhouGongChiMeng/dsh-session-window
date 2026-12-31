import { packAsar } from '../host/asar.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(os.tmpdir(), 'dsh-session-window-packed-check.asar')
console.log(packAsar(path.join(here, '..', 'window-host'), out))
console.log('bytes', fs.statSync(out).size)
console.log('head', fs.readFileSync(out).subarray(0, 64).toString('utf8'))
