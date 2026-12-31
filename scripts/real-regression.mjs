#!/usr/bin/env node
/**
 * Optional real-tool regression for the office importer.
 *
 * Usage (from session-window/):
 *   node scripts/real-regression.mjs [--skip-wps] [--skip-ffmpeg] [--keep] [--ci]
 *
 * It always generates and checks the synthetic fixtures with the bundled Python.
 * When WPS COM (KWPP/KWPS) and/or ffmpeg are available it also creates real
 * SmartArt / audio-video Office files and checks the production importer against
 * them. Missing optional tools are reported as SKIP, not failures.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const KEEP = args.has('--keep')
const CI = args.has('--ci')
const SKIP_WPS = args.has('--skip-wps')
const SKIP_FFMPEG = args.has('--skip-ffmpeg')
const failures = []
const passes = []
const skips = []
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-real-regression-'))

function findPython() {
  const candidates = [
    process.env.DSH_PYTHON,
    path.join(os.homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
    'python3',
    'python',
  ].filter(Boolean)
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 15000 })
    if (probe.status === 0) return candidate
  }
  return candidates[0]
}

const python = findPython()

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', timeout: 180000, ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} exited ${result.status}: ${(result.stderr || result.stdout || '').trim().slice(-2000)}`)
  }
  return result
}

function step(name, fn) {
  try {
    const detail = fn()
    passes.push(name)
    console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`)
  } catch (error) {
    failures.push(name)
    console.error(`FAIL ${name}: ${error.message}`)
  }
}

function findFfmpeg() {
  for (const candidate of [process.env.FFMPEG, 'ffmpeg', 'C:\\ffmpeg\\bin\\ffmpeg.exe']) {
    if (!candidate) continue
    const probe = spawnSync(candidate, ['-version'], { encoding: 'utf8', timeout: 15000 })
    if (probe.status === 0) return candidate
  }
  return null
}

function writeWpsScript() {
  const dirLiteral = tmp.replace(/'/g, "''")
  const script = [
    "$ErrorActionPreference='Continue'",
    `$dir='${dirLiteral}'`,
    '$ppt=$null',
    'try {',
    '  $ppt=New-Object -ComObject KWPP.Application',
    '  $pr=$ppt.Presentations.Add(); $s=$pr.Slides.Add(1,1)',
    '  $sa=$s.Shapes.AddSmartArt($ppt.SmartArtLayouts.Item(94),80,80,700,400); $smart=$sa.SmartArt',
    "  $texts=@('识别问题','辨证分析','施治用药')",
    '  for($i=1;$i -le $smart.AllNodes.Count -and $i -le $texts.Count;$i++){ $smart.AllNodes.Item($i).TextFrame2.TextRange.Text=$texts[$i-1] }',
    "  $pr.SaveAs((Join-Path $dir 'real-smartart-flow.pptx'),24); $pr.Close()",
    '  $pr=$ppt.Presentations.Add(); $s=$pr.Slides.Add(1,1)',
    '  $sa=$s.Shapes.AddSmartArt($ppt.SmartArtLayouts.Item(50),80,80,700,400); $smart=$sa.SmartArt',
    "  $texts=@('中医辨证','八纲辨证','脏腑辨证','六经辨证','卫气营血','三焦辨证')",
    '  for($i=1;$i -le $smart.AllNodes.Count -and $i -le $texts.Count;$i++){ $smart.AllNodes.Item($i).TextFrame2.TextRange.Text=$texts[$i-1] }',
    "  $pr.SaveAs((Join-Path $dir 'real-smartart-hier.pptx'),24); $pr.Close()",
    "  Write-Output 'WPS_PPT_OK'",
    '} catch { Write-Output ("WPS_PPT_ERROR: " + $_.Exception.Message) } finally { if($ppt){ try{$ppt.Quit()}catch{} } }',
    '$wps=$null',
    'try {',
    '  $wps=New-Object -ComObject KWPS.Application; $wps.Visible=$false',
    '  $d=$wps.Documents.Add()',
    '  $d.Content.Text="中医辨证层次图测试`r`n下面是一张 Word SmartArt 层次结构图：`r`n"',
    '  $rg=$d.Content; $rg.Collapse(0)',
    '  $sa=$d.Shapes.AddSmartArt($wps.SmartArtLayouts.Item(50),60,110,430,260); $smart=$sa.SmartArt',
    "  $texts=@('中医辨证','八纲辨证','脏腑辨证','六经辨证','卫气营血','三焦辨证')",
    '  for($i=1;$i -le $smart.AllNodes.Count -and $i -le $texts.Count;$i++){ $smart.AllNodes.Item($i).TextFrame2.TextRange.Text=$texts[$i-1] }',
    '  $d.Content.InsertAfter("`r`n以上是 SmartArt 图后的说明文字。")',
    "  $d.SaveAs2((Join-Path $dir 'real-word-smartart-hier.docx'),16); $d.Close(0)",
    "  Write-Output 'WPS_WORD_OK'",
    '} catch { Write-Output ("WPS_WORD_ERROR: " + $_.Exception.Message) } finally { if($wps){ try{$wps.Quit()}catch{} } }',
  ].join('\r\n')
  const scriptPath = path.join(tmp, 'make_real_wps.ps1')
  fs.writeFileSync(scriptPath, '\ufeff' + script, 'utf16le')
  return scriptPath
}

function buildRealMediaPptx(mp3, mp4) {
  const code = [
    'import os, sys',
    'from pptx import Presentation',
    'from pptx.util import Inches',
    'out=sys.argv[1]',
    "prs=Presentation(); prs.core_properties.title='真实音视频回归'",
    's=prs.slides.add_slide(prs.slide_layouts[6])',
    "s.shapes.add_textbox(Inches(0.5), Inches(0.3), Inches(8), Inches(0.6)).text_frame.text='真实音视频页'",
    "s.shapes.add_movie(os.path.join(out,'tone-2s.mp3'), Inches(0.8), Inches(1.4), Inches(2.2), Inches(0.9), mime_type='audio/mpeg')",
    "s.shapes.add_movie(os.path.join(out,'clip-2s.mp4'), Inches(4.2), Inches(1.2), Inches(3.4), Inches(2.24), mime_type='video/mp4')",
    "prs.save(os.path.join(out,'real-media.pptx'))",
  ].join('\n')
  run(python, ['-X', 'utf8', '-c', code, tmp])
}

console.log('temp:', tmp)
step('python available', () => {
  const probe = spawnSync(python, ['--version'], { encoding: 'utf8', timeout: 15000 })
  if (probe.status !== 0) throw new Error('Python not found/executable: ' + python)
  return python
})

step('generate synthetic fixtures', () => {
  for (const name of ['make_smartart.py', 'make_formula_edges.py', 'make_media.py']) {
    run(python, ['-X', 'utf8', path.join(ROOT, 'test', 'fixtures', name), tmp])
  }
  for (const name of ['smartart.pptx', 'smartart-flat.pptx', 'smartart.docx', 'formula-edges.docx', 'media-av.pptx']) {
    if (!fs.existsSync(path.join(tmp, name))) throw new Error('missing fixture: ' + name)
  }
  return 'smartart / flat / word-smartart / formula-edges / media-av'
})

if (SKIP_WPS || (CI && process.env.DSH_RUN_WPS !== '1')) {
  skips.push('WPS COM SmartArt / Word SmartArt')
  console.log('SKIP WPS COM fixtures (' + (SKIP_WPS ? '--skip-wps' : 'CI without DSH_RUN_WPS=1') + ')')
} else if (!fs.existsSync('C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe')) {
  skips.push('WPS COM fixtures (32-bit PowerShell not found)')
  console.log('SKIP WPS COM fixtures (32-bit PowerShell not found)')
} else {
  step('generate real WPS SmartArt/Word fixtures', () => {
    const scriptPath = writeWpsScript()
    const result = spawnSync('C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-NonInteractive', '-File', scriptPath], { encoding: 'utf8', timeout: 180000 })
    const output = ((result.stdout || '') + '\n' + (result.stderr || '')).trim()
    if (output) console.log(output.split(/\r?\n/).filter(line => /WPS_|ERROR/i.test(line)).join('\n'))
    if (result.status !== 0) throw new Error('PowerShell WPS script exited ' + result.status)
    if (!/WPS_PPT_OK/.test(output) || !/WPS_WORD_OK/.test(output)) throw new Error('WPS COM did not report both OKs')
    for (const name of ['real-smartart-flow.pptx', 'real-smartart-hier.pptx', 'real-word-smartart-hier.docx']) {
      if (!fs.existsSync(path.join(tmp, name))) throw new Error('WPS fixture missing: ' + name)
    }
    return 'KWPP flow/hierarchy + KWPS word hierarchy'
  })
}

if (SKIP_FFMPEG) {
  skips.push('ffmpeg real MP3/MP4')
  console.log('SKIP ffmpeg real media (--skip-ffmpeg)')
} else {
  const ffmpeg = findFfmpeg()
  if (!ffmpeg) {
    skips.push('ffmpeg real MP3/MP4 (ffmpeg not found)')
    console.log('SKIP ffmpeg real media (ffmpeg not found)')
  } else {
    step('generate real ffmpeg MP3/MP4 + real-media.pptx', () => {
      run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', '-codec:a', 'libmp3lame', '-b:a', '32k', path.join(tmp, 'tone-2s.mp3')])
      run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1.5:size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1.5', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', '-shortest', '-movflags', '+faststart', path.join(tmp, 'clip-2s.mp4')])
      buildRealMediaPptx(path.join(tmp, 'tone-2s.mp3'), path.join(tmp, 'clip-2s.mp4'))
      if (!fs.existsSync(path.join(tmp, 'real-media.pptx'))) throw new Error('real-media.pptx not generated')
      return 'real 1.5s MP3 (libmp3lame) + H.264/AAC MP4'
    })
  }
}

step('validate fixtures with production importer', () => {
  const result = run(python, ['-X', 'utf8', path.join(ROOT, 'scripts', 'regression_validate.py'), tmp])
  const lines = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean)
  for (const line of lines) console.log('  ' + line)
  return lines.filter(line => line.startsWith('OK ')).length + ' checks'
})

if (failures.length === 0) {
  if (!KEEP) fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`\nReal regression passed: ${passes.length} steps${skips.length ? ', skipped: ' + skips.join(' / ') : ''}.`)
  if (CI) console.log(`CI_SUMMARY: pass=${passes.length} fail=0 skip=${skips.length}`)
} else {
  console.error(`\nReal regression failed (${failures.length}): ${failures.join(', ')}`)
  console.error('Fixtures kept for diagnosis:', tmp)
  if (CI) console.error(`CI_SUMMARY: pass=${passes.length} fail=${failures.length} skip=${skips.length}`)
  process.exitCode = 1
}
