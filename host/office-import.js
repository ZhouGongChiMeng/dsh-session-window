/** Host-side bridge to the bundled Python document reader (python-docx / python-pptx). */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, 'office_import.py')

function pythonCandidates(home) {
  const list = []
  if (typeof process.env.DSH_PYTHON === 'string' && process.env.DSH_PYTHON.trim()) list.push(process.env.DSH_PYTHON.trim())
  const deps = path.join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python')
  list.push(path.join(deps, 'python.exe'), path.join(deps, 'bin', 'python'), path.join(deps, 'bin', 'python3'))
  list.push('python', 'python3')
  const seen = new Set()
  return list.filter(one => {
    if (!one) return false
    if (path.isAbsolute(one)) {
      if (!fs.existsSync(one)) return false
      const key = one.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }
    return true
  })
}

function runPython(python, args, { timeoutMs = 120000, maxBytes = 48 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(python, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      })
    } catch (error) { reject(error); return }
    const out = []
    const err = []
    let outBytes = 0
    let errBytes = 0
    let settled = false
    let timedOut = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value)
    }
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill() } catch {}
      finish(new Error('导入超时（超过 ' + Math.round(timeoutMs / 1000) + ' 秒）'))
    }, timeoutMs)
    child.on('error', error => finish(error))
    child.stdout.on('data', chunk => {
      outBytes += chunk.length
      if (outBytes > maxBytes) { try { child.kill() } catch {}; finish(new Error('文档转换输出过大')); return }
      out.push(chunk)
    })
    child.stderr.on('data', chunk => {
      errBytes += chunk.length
      if (errBytes < 256 * 1024) err.push(chunk)
    })
    child.on('close', code => {
      if (timedOut) return
      if (code !== 0) {
        const detail = Buffer.concat(err).toString('utf8').trim()
        finish(new Error(detail || ('文档读取进程退出码 ' + code)))
        return
      }
      finish(null, Buffer.concat(out).toString('utf8'))
    })
  })
}

function officeKitSource(absPath) {
  const stat = fs.statSync(absPath)
  const version = String(Math.floor(stat.mtimeMs)) + '-' + stat.size
  return {
    key: 'session-window-import:' + absPath.toLowerCase() + ':' + version,
    version,
    bytes: stat.size,
    async read(signal, maxBytes) {
      if (stat.size > maxBytes) throw new Error('文件超过 officeKit 的读取上限')
      return { bytes: new Uint8Array(fs.readFileSync(absPath)), version }
    },
  }
}

async function convertLegacyWithOfficeKit({ absPath, ext, officeKit, sessionId, log }) {
  if (!officeKit || typeof officeKit.convertTo !== 'function') {
    throw new Error('老式 .doc/.ppt 需要 DSH 自带的 LibreOffice（officeKit）先做格式预转换，但当前服务不可用；请先把文件另存为 .docx/.pptx 再试。')
  }
  const targetExt = ext === '.doc' ? '.docx' : '.pptx'
  const source = officeKitSource(absPath)
  try {
    const result = await officeKit.convertTo({
      extension: ext.slice(1),
      format: targetExt.slice(1),
      source,
      output: {
        owner: typeof sessionId === 'string' && sessionId ? sessionId : 'session-window',
        name: path.basename(absPath, path.extname(absPath)) + targetExt,
      },
    })
    if (!result || typeof result.path !== 'string' || !fs.existsSync(result.path)) throw new Error('officeKit 没有返回转换后的文件')
    log('converted legacy office file with officeKit:', ext, '->', targetExt)
    return result.path
  } catch (error) {
    throw new Error('无法用 DSH 自带 LibreOffice 预转换 ' + ext + ' 文件：' + (error?.message ?? error))
  }
}

function addWarning(parsed, message) {
  if (!Array.isArray(parsed.warnings)) parsed.warnings = []
  if (!parsed.warnings.includes(message)) parsed.warnings.push(message)
}

/** Render selected pages/slides of a document to PNG files in imageDir for complex-object fallback. */
async function renderFallbackPngs({ absPath, ext, officeKit, imageDir, pages = null }) {
  if (!officeKit || typeof officeKit.renderImages !== 'function') throw new Error('officeKit.renderImages 不可用')
  const wanted = Array.isArray(pages) && pages.length > 0 ? pages : null
  const result = await officeKit.renderImages({
    extension: ext.slice(1),
    source: officeKitSource(absPath),
    ...(wanted ? { pages: wanted } : {}),
    dpi: 144,
    maxImages: wanted ? wanted.length : 20,
    maxPixels: 8388608,
    maxDimension: 4096,
    maxBytes: 32 * 1024 * 1024,
  })
  const images = (result && Array.isArray(result.images) ? result.images : []).map((image, index) => {
    const page = Number.isFinite(image.page) ? image.page : (wanted ? wanted[index] : index + 1)
    const file = path.join(imageDir, `fallback_${String(page).padStart(3, '0')}_${index}.png`)
    fs.writeFileSync(file, Buffer.from(image.png))
    return { page, path: file, width: image.width, height: image.height }
  })
  return { images, pageCount: result?.pageCount, renderer: result?.renderer, missingFonts: result?.missingFonts ?? [] }
}

async function applyComplexObjectFallback({ parsed, absPath, ext, officeKit, imageDir, log }) {
  const fallback = parsed.fallback
  if (!fallback) return
  const pptSlides = parsed.kind === 'pptx' && Array.isArray(fallback.slides) ? fallback.slides : []
  const wordPages = parsed.kind === 'docx' && fallback.wordPages === true
  if (pptSlides.length === 0 && !wordPages) return
  if (!officeKit || typeof officeKit.renderImages !== 'function') {
    addWarning(parsed, '未能生成原版页面快照兜底（DSH officeKit 服务不可用），复杂对象内容可能缺失')
    return
  }
  if (pptSlides.length > 0) {
    const selected = pptSlides.slice(0, 20)
    if (pptSlides.length > 20) addWarning(parsed, '复杂页面超过 20 页，仅前 20 页生成原版快照兜底')
    try {
      const rendered = await renderFallbackPngs({ absPath, ext, officeKit, imageDir, pages: selected.map(one => one.number) })
      const byPage = new Map(rendered.images.map(image => [image.page, image]))
      let applied = 0
      for (const target of selected) {
        const image = byPage.get(target.number)
        if (!image) continue
        let global = 0
        for (const block of parsed.blocks) {
          if (!block || block.type !== 'slides' || !Array.isArray(block.slides)) continue
          for (const slide of block.slides) {
            global += 1
            if (global !== target.number) continue
            if (!Array.isArray(slide.blocks)) slide.blocks = []
            const reason = target.reasons.join(' / ')
            slide.blocks.push({
              type: 'image', src: image.path,
              alt: `原版页面快照 · 第 ${target.number} 页（${reason}）`,
              caption: `原版快照兜底（${reason} 暂未原生提取）`,
            })
            applied += 1
          }
        }
      }
      parsed.fallbackApplied = applied
      parsed.fallbackPages = rendered.images.map(image => image.page)
      if (applied < selected.length) addWarning(parsed, '部分复杂页面未能生成原版快照，内容可能仍有缺失')
      log('rendered PPT fallback snapshots:', applied, 'via', rendered.renderer)
    } catch (error) {
      addWarning(parsed, 'PPT 复杂页面原版快照兜底失败：' + (error?.message ?? error))
      log('PPT fallback snapshot failed:', error?.message ?? error)
    }
  }
  if (wordPages) {
    try {
      const rendered = await renderFallbackPngs({ absPath, ext, officeKit, imageDir, pages: null })
      const images = rendered.images
      if (images.length > 0) {
        const reasons = Array.isArray(fallback.reasons) && fallback.reasons.length ? fallback.reasons.join(' / ') : '复杂对象'
        parsed.blocks.push({
          type: 'slides', title: `原版页面快照（${reasons} 兜底）`,
          slides: images.map((image, index) => ({ title: `第 ${image.page ?? index + 1} 页 · 原版快照`, blocks: [{ type: 'image', src: image.path, alt: '原版页面快照' }] })),
        })
        parsed.fallbackApplied = images.length
        parsed.fallbackPages = images.map((image, index) => image.page ?? index + 1)
        log('rendered Word fallback page snapshots:', images.length, 'via', rendered.renderer)
      }
    } catch (error) {
      addWarning(parsed, 'Word 复杂页面的原版快照兜底失败（页数可能超过 20）：' + (error?.message ?? error))
      log('Word fallback page snapshots failed:', error?.message ?? error)
    }
  }
}

/**
 * Convert .docx/.pptx (and legacy .doc/.ppt via DSH officeKit) to native block JSON.
 * Throws a user-readable Error on unsupported formats or failed conversion; never writes the source file.
 */
export async function importOfficeDocument({ filePath, home, log = () => {}, officeKit = null, sessionId = '' }) {
  const absPath = path.resolve(filePath)
  let stat
  try { stat = fs.statSync(absPath) } catch { throw new Error('找不到要导入的文件：' + absPath) }
  if (!stat.isFile()) throw new Error('导入路径不是文件：' + absPath)
  const ext = path.extname(absPath).toLowerCase()
  if (!['.doc', '.docx', '.ppt', '.pptx'].includes(ext)) {
    throw new Error('只支持 Word/PPT 文件（.doc/.docx/.ppt/.pptx）')
  }
  const candidates = pythonCandidates(home)
  if (candidates.length === 0) throw new Error('未找到可用的 Python 文档读取器（DSH 自带 Python 或系统 python）')
  let importPath = absPath
  let convertedFrom = null
  if (ext === '.doc' || ext === '.ppt') {
    importPath = await convertLegacyWithOfficeKit({ absPath, ext, officeKit, sessionId, log })
    convertedFrom = ext
  }
  let lastError = null
  for (const python of candidates) {
    const imageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-office-'))
    try {
      const stdout = await runPython(python, ['-X', 'utf8', SCRIPT, importPath, imageDir])
      let parsed
      try { parsed = JSON.parse(stdout.trim()) } catch { throw new Error('文档读取器返回了无法解析的内容') }
      if (!parsed || parsed.ok !== true) throw new Error(parsed && parsed.error ? parsed.error : '文档导入失败')
      if (!Array.isArray(parsed.blocks) || parsed.blocks.length === 0) throw new Error('文档里没有可导入的内容')
      parsed.imageDir = imageDir
      if (convertedFrom) {
        parsed.convertedFrom = convertedFrom
        parsed.convertedPath = importPath
      }
      await applyComplexObjectFallback({ parsed, absPath, ext, officeKit, imageDir, log })
      return parsed
    } catch (error) {
      try { fs.rmSync(imageDir, { recursive: true, force: true }) } catch {}
      lastError = error
      if (error && error.code === 'ENOENT' && !path.isAbsolute(python)) continue
      log('office import failed with', python, error?.message ?? error)
      // A real conversion error is about the document, not about locating Python.
      throw error
    }
  }
  throw lastError || new Error('无法启动文档导入器')
}
