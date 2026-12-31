/** Materialize image/audio/video block values into /media/<sha256>.<ext> files. */
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { BlockError } from './blocks.js'
import { MEDIA_FILE_PATTERN, MEDIA_PLAYABLE_PATTERN } from './media-types.js'

export function createMediaStore({ mediaDir, log, maxImageBytes, maxPlayableBytes, onLocalFile }) {
  function detectImageKind(buffer) {
    if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return { ext: 'png', mime: 'image/png' }
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' }
    if (buffer.length >= 6) {
      const head = buffer.subarray(0, 6).toString('ascii')
      if (head === 'GIF87a' || head === 'GIF89a') return { ext: 'gif', mime: 'image/gif' }
    }
    if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return { ext: 'webp', mime: 'image/webp' }
    if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) return { ext: 'bmp', mime: 'image/bmp' }
    return null
  }

  function storeImageBuffer(buffer, where) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new BlockError(`${where}：图片内容为空`)
    if (buffer.length > maxImageBytes) throw new BlockError(`${where}：单张图片不能超过 ${maxImageBytes / 1024 / 1024} MB`)
    const kind = detectImageKind(buffer)
    if (!kind) throw new BlockError(`${where}：图片格式不支持（仅支持 PNG、JPEG、WebP、GIF、BMP；不支持 SVG/外链）`)
    const hash = createHash('sha256').update(buffer).digest('hex')
    const filename = `${hash}.${kind.ext}`
    fs.mkdirSync(mediaDir, { recursive: true })
    const target = join(mediaDir, filename)
    if (!fs.existsSync(target)) {
      const temp = `${target}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(temp, buffer)
      fs.renameSync(temp, target)
    }
    return `/media/${filename}`
  }

  function detectPlayableKind(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null
    const head = buffer.subarray(0, Math.min(buffer.length, 16))
    if (head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WAVE') return { ext: 'wav', mime: 'audio/wav', kind: 'audio' }
    if (head.subarray(0, 4).toString('ascii') === 'OggS') return { ext: 'ogg', mime: 'audio/ogg', kind: 'audio' }
    if (head.subarray(0, 3).toString('ascii') === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return { ext: 'mp3', mime: 'audio/mpeg', kind: 'audio' }
    if (head.length >= 12 && head.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = head.subarray(8, 12).toString('ascii')
      if (brand === 'M4A ' || brand === 'M4B ') return { ext: 'm4a', mime: 'audio/mp4', kind: 'audio' }
      if (brand === 'qt  ') return { ext: 'mov', mime: 'video/quicktime', kind: 'video' }
      return { ext: 'mp4', mime: 'video/mp4', kind: 'video' }
    }
    if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { ext: 'webm', mime: 'video/webm', kind: 'video' }
    return null
  }

  function storePlayableBuffer(buffer, where, expectedKind) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new BlockError(`${where}：音视频内容为空`)
    if (buffer.length > maxPlayableBytes) throw new BlockError(`${where}：音视频文件不能超过 ${maxPlayableBytes / 1024 / 1024} MB`)
    const kind = detectPlayableKind(buffer)
    if (!kind) throw new BlockError(`${where}：音视频格式不支持（仅支持 WAV、MP3、M4A、OGG、MP4、WebM、MOV）`)
    if (expectedKind && kind.kind !== expectedKind && kind.ext !== 'webm' && kind.ext !== 'ogg') {
      throw new BlockError(`${where}：文件内容不是${expectedKind === 'audio' ? '音频' : '视频'}`)
    }
    const hash = createHash('sha256').update(buffer).digest('hex')
    const filename = `${hash}.${kind.ext}`
    fs.mkdirSync(mediaDir, { recursive: true })
    const target = join(mediaDir, filename)
    if (!fs.existsSync(target)) {
      const temp = `${target}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(temp, buffer)
      fs.renameSync(temp, target)
    }
    return `/media/${filename}`
  }

  function materializePlayableSrc(raw, where, expectedKind) {
    const src = String(raw ?? '').trim()
    if (src === '') throw new BlockError(`${where} 的音视频路径不能为空`)
    if (src.startsWith('/media/')) {
      if (!MEDIA_PLAYABLE_PATTERN.test(src.slice('/media/'.length))) throw new BlockError(`${where} 的 /media/ 音视频路径无效`)
      return src
    }
    if (/^https?:\/\//i.test(src)) throw new BlockError(`${where} 不接受外链音视频；请使用本地文件或数据 URL`)
    const data = src.match(/^data:(audio|video)\/[a-z0-9.+-]+;base64,([\s\S]+)$/i)
    if (data) return storePlayableBuffer(Buffer.from(data[2].replace(/\s+/g, ''), 'base64'), where, expectedKind)
    try {
      const filePath = src.startsWith('file://') ? fileURLToPath(src) : resolve(src)
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) throw new Error('不是文件')
      if (stat.size > maxPlayableBytes) {
        if (typeof onLocalFile === 'function') return onLocalFile(filePath, expectedKind)
        throw new Error(`超过 ${maxPlayableBytes / 1024 / 1024} MB`)
      }
      return storePlayableBuffer(fs.readFileSync(filePath), where, expectedKind)
    } catch (error) {
      if (error instanceof BlockError) throw error
      throw new BlockError(`${where} 无法读取本地音视频：${error?.message ?? error}`)
    }
  }

  function materializeImageSrc(raw, where = '图片') {
    const src = String(raw ?? '').trim()
    if (src === '') throw new BlockError(`${where} 的图片路径不能为空`)
    if (src.startsWith('/media/')) {
      if (!MEDIA_FILE_PATTERN.test(src.slice('/media/'.length))) throw new BlockError(`${where} 的 /media/ 路径无效`)
      return src
    }
    if (/^https?:\/\//i.test(src)) throw new BlockError(`${where} 不接受外链图片；请使用资料库原件/图片素材的本地路径`)
    const data = src.match(/^data:image\/(png|jpe?g|webp|gif|bmp);base64,([\s\S]+)$/i)
    if (data) {
      const buffer = Buffer.from(data[2].replace(/\s+/g, ''), 'base64')
      return storeImageBuffer(buffer, where)
    }
    try {
      const filePath = src.startsWith('file://') ? fileURLToPath(src) : resolve(src)
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) throw new Error('不是文件')
      if (stat.size > maxImageBytes) throw new Error(`超过 ${maxImageBytes / 1024 / 1024} MB`)
      return storeImageBuffer(fs.readFileSync(filePath), where)
    } catch (error) {
      if (error instanceof BlockError) throw error
      throw new BlockError(`${where} 无法读取本地图片：${error?.message ?? error}`)
    }
  }

  function srtToVtt(srt) {
    let text = String(srt || '').replace(/\r\n/g, '\n')
    text = text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    return 'WEBVTT\n\n' + text
  }

  function materializeTrackSrc(raw, where = '字幕') {
    let src = String(raw ?? '').trim()
    if (src === '') throw new BlockError(`${where} 的路径不能为空`)
    if (src.includes('\n') || src.startsWith('WEBVTT')) {
      return 'data:text/vtt;base64,' + Buffer.from(src, 'utf8').toString('base64')
    }
    if (src.startsWith('data:text/vtt')) return src
    if (/^https?:\/\//i.test(src)) throw new BlockError(`${where} 不接受外链字幕；请用本地 .vtt/.srt 文件或 data URL`)
    try {
      const filePath = src.startsWith('file://') ? fileURLToPath(src) : resolve(src)
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) throw new Error('不是文件')
      if (stat.size > 512 * 1024) throw new Error('字幕文件超过 512KB')
      const buffer = fs.readFileSync(filePath)
      const head = buffer.subarray(0, 256).toString('utf8').replace(/^\uFEFF/, '')
      const isVtt = /^WEBVTT\b/.test(head)
      const isSrt = head.includes('-->')
      if (!isVtt && !isSrt) throw new Error('不是 WebVTT/SRT 字幕文件')
      const text = buffer.toString('utf8').replace(/^\uFEFF/, '')
      const vtt = isVtt ? text : srtToVtt(text)
      return 'data:text/vtt;base64,' + Buffer.from(vtt, 'utf8').toString('base64')
    } catch (error) {
      if (error instanceof BlockError) throw error
      throw new BlockError(`${where} 无法读取本地字幕：${error?.message ?? error}`)
    }
  }

  function materializeMediaValue(value, where = '图片') {
    if (Array.isArray(value)) return value.map((item, index) => materializeMediaValue(item, `${where}[${index}]`))
    if (value && typeof value === 'object') {
      const playableKind = value.type === 'audio' || value.type === 'video' ? value.type : null
      const out = {}
      for (const [key, item] of Object.entries(value)) {
        if (key === 'src' && typeof item === 'string') {
          out[key] = playableKind ? materializePlayableSrc(item, where, playableKind) : materializeImageSrc(item, where)
        } else if (key === 'poster' && typeof item === 'string' && playableKind === 'video') {
          out[key] = materializeImageSrc(item, `${where}.poster`)
        } else if (key === 'tracks' && Array.isArray(item) && playableKind === 'video') {
          out[key] = item.map((track) => {
            if (track && typeof track === 'object') {
              const outTrack = { ...track }
              if (typeof track.src === 'string') outTrack.src = materializeTrackSrc(track.src, `${where}.字幕`)
              return outTrack
            }
            return track
          })
        } else {
          out[key] = materializeMediaValue(item, where)
        }
      }
      return out
    }
    return value
  }

  return { materializeMediaValue }
}
