#!/usr/bin/env node
/**
 * Maintenance gate: syntax-check every JS/Python source and verify that the
 * package version, host readyMarker and docs/STATUS.md agree.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const passes = []

function fail(message) { failures.push(message); console.error('FAIL ' + message) }
function pass(message) { passes.push(message); console.log('PASS ' + message) }

function collect(dir, ext) {
  const out = []
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (entry.isDirectory()) out.push(...collect(path.join(dir, entry.name), ext))
    else if (entry.isFile() && ext.includes(path.extname(entry.name))) out.push(path.join(dir, entry.name))
  }
  return out
}

const jsFiles = [
  path.join(ROOT, 'client.js'),
  path.join(ROOT, 'host.js'),
  ...collect(path.join(ROOT, 'host'), ['.js']),
  ...collect(path.join(ROOT, 'web'), ['.js']),
  ...collect(path.join(ROOT, 'scripts'), ['.mjs', '.js']),
]
const seen = new Set()
for (const file of jsFiles) {
  const key = path.resolve(file)
  if (seen.has(key)) continue
  seen.add(key)
  const result = spawnSync(process.execPath, ['--check', key], { encoding: 'utf8' })
  if (result.status !== 0) fail(`node --check ${path.relative(ROOT, key)}: ${(result.stderr || result.stdout || '').trim()}`)
}
pass(`node --check ${seen.size} JavaScript files`)

function findPython() {
  const candidates = [
    process.env.DSH_PYTHON,
    path.join(os.homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
    'python3',
    'python',
  ].filter(Boolean)
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' })
    if (probe.status === 0) return candidate
  }
  return candidates[0]
}
const python = findPython()
const pythonProbe = spawnSync(python, ['--version'], { encoding: 'utf8' })
if (pythonProbe.status !== 0) {
  fail('Python not found/executable: ' + python)
} else {
  const pyFiles = [
    path.join(ROOT, 'host', 'office_import.py'),
    path.join(ROOT, 'host', 'office_shared.py'),
    path.join(ROOT, 'host', 'office_word.py'),
    path.join(ROOT, 'host', 'office_pptx.py'),
    path.join(ROOT, 'scripts', 'regression_validate.py'),
    ...collect(path.join(ROOT, 'test', 'fixtures'), ['.py']),
  ]
  const result = spawnSync(python, ['-m', 'py_compile', ...pyFiles], { encoding: 'utf8' })
  if (result.status !== 0) fail('py_compile: ' + (result.stderr || result.stdout || '').trim())
  pass(`py_compile ${pyFiles.length} Python files`)
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const hostText = fs.readFileSync(path.join(ROOT, 'host.js'), 'utf8')
const marker = hostText.match(/readyMarker = \{[^}]*version: '([^']+)'/)?.[1]
const statusText = fs.readFileSync(path.join(ROOT, 'docs', 'STATUS.md'), 'utf8')
const statusHead = statusText.match(/版本：v(\d+\.\d+\.\d+)/)?.[1]
const statusCurrent = statusText.match(/当前：\*\*v(\d+\.\d+\.\d+)\*\*/)?.[1]
const version = pkg.version
for (const [label, value] of [['readyMarker', marker], ['STATUS.md 头部版本', statusHead], ['STATUS.md 当前版本', statusCurrent]]) {
  if (value !== version) fail(`version mismatch: package=${version}, ${label}=${value}`)
}
pass(`version consistent: ${version} (package / readyMarker / STATUS.md)`)

if (failures.length) {
  console.error(`\ncheck-syntax failed (${failures.length}).`)
  process.exitCode = 1
} else {
  console.log(`\ncheck-syntax passed (${passes.length} gates).`)
}
