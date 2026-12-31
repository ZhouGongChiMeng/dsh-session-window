import { createWindowLauncher } from '../host/windows.js'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'session-window')
const launcher = createWindowLauncher({ dataDir, pluginDir, log: console.error })
try {
  const dir = await launcher.ensureRuntime()
  console.log('runtime ready:', dir)
  launcher.shutdown()
} catch (error) {
  console.error('ensureRuntime failed:', error?.stack ?? error)
  process.exitCode = 1
}
