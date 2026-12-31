/**
 * Session window · browser half.
 *
 * Replaces the generic `session_view` tool row with a compact named card and
 * keeps the Host's visual theme snapshot up to date so the independent window
 * can use the exact same palette and fonts as the DSH page.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-window',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'session-window'
    const ROUTE = '/session-window-api'
    const SCENE_ROUTE = '/scene-mode-api'
    const SIDEBAR_TAB_ID = 'dsh-session-window/view'
    const SIDEBAR_TAB_KIND = 'session-window-view'
    /** Filled by apply(ctx); PendingDock uses it to hand a host open-request to the right sidebar. */
const surfaceBridge = { open: null, prefs: null }

    const zh = {
      'status.preparing': '正在准备视图…',
      'status.running': '处理中…',
      'status.created': '已打开',
      'status.updated': '已更新',
      'status.waiting': '等待你作答',
      'status.answered': '已收到回答',
      'status.notAnswered': '未提交',
      'status.opened': '已打开窗口',
      'status.closed': '已关闭视图',
      'status.list': '已列出视图',
      'status.read': '已读取提交',
      'status.history': '已读取成绩记录',
      'status.none': '尚无人提交',
      'status.failed': '调用失败',
      'row.open': '打开窗口',
      'row.opening': '正在打开…',
      'row.inspect': '查看调用详情',
      'row.untitled': '未命名视图',
      'row.blockCount': '{count} 块',
      'row.openFailed': '打开失败：{error}',
    }

    const en = {
      'status.preparing': 'Preparing view…',
      'status.running': 'Working…',
      'status.created': 'Opened',
      'status.updated': 'Updated',
      'status.waiting': 'Waiting for your answer',
      'status.answered': 'Answer received',
      'status.notAnswered': 'Not submitted',
      'status.opened': 'Window opened',
      'status.closed': 'View closed',
      'status.list': 'Views listed',
      'status.read': 'Submission loaded',
      'status.history': 'History loaded',
      'status.none': 'No submission yet',
      'status.failed': 'Call failed',
      'row.open': 'Open window',
      'row.opening': 'Opening…',
      'row.inspect': 'Inspect call details',
      'row.untitled': 'Untitled view',
      'row.blockCount': '{count} blocks',
      'row.openFailed': 'Could not open: {error}',
    }

    const CSS = [
      '.sw-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;width:fit-content;max-width:100%;box-sizing:border-box;margin:3px 0;padding:6px 8px 6px 10px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:10px;background:var(--dsw-alias-bg-layer-1,transparent);font-size:13px;line-height:1.4;color:var(--dsw-alias-label-primary,#111);}',
      '.sw-icon{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;flex:none;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 12%,transparent);color:var(--dsw-alias-brand-primary,#4d6bfe);}',
      '.sw-icon svg{display:block;width:15px;height:15px;}',
      '.sw-name{font-weight:600;overflow-wrap:anywhere;}',
      '.sw-status{color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px;white-space:nowrap;}',
      '.sw-status.is-ok{color:var(--dsw-alias-state-success-primary,#16855a);}',
      '.sw-status.is-waiting{color:var(--dsw-alias-brand-primary,#4d6bfe);}',
      '.sw-status.is-error{color:var(--dsw-alias-state-error-primary,#cf3f3f);}',
      '.sw-count{color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px;white-space:nowrap;}',
      '.sw-open{border:0;background:transparent;color:var(--dsw-alias-brand-primary,#4d6bfe);cursor:pointer;padding:4px 8px;border-radius:6px;font-size:12px;font-weight:500;line-height:1.4;white-space:nowrap;}',
      '.sw-open:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 10%,transparent);}',
      '.sw-open:disabled{opacity:.55;cursor:wait;}',
      '.sw-inspect{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);cursor:pointer;padding:3px 5px;border-radius:5px;font-size:12px;line-height:1.2;}',
      '.sw-inspect:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary,#111) 7%,transparent);}',
      '.sw-notice{flex-basis:100%;color:var(--dsw-alias-state-error-primary,#cf3f3f);font-size:12px;overflow-wrap:anywhere;}',
      '@media (prefers-reduced-motion: reduce){.sw-open{transition:none;}}',
    ].join('')

    function IconWindow() {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M3 8.5h18', stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M7 16v-3M11 16v-5M15 16v-2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
    }

    function textOf(block) {
      if (!block || !Array.isArray(block.content)) return ''
      return block.content.filter(one => one && one.type === 'text').map(one => one.text).join('\n')
    }

    function parseJson(text) {
      try { return JSON.parse(text) } catch { return null }
    }

    function readArgs(block, phase) {
      let raw
      if (phase === 'start') raw = block && block.argsRaw
      else if (phase === 'result') raw = block && block.call && block.call.argsRaw
      if (typeof raw !== 'string') return null
      return parseJson(raw)
    }

    function readResult(block) {
      const value = parseJson(textOf(block))
      return value && typeof value === 'object' ? value : null
    }

    function truncate(value, max) {
      const text = String(value ?? '')
      return text.length > max ? text.slice(0, max - 1) + '…' : text
    }

    function statusFor(t, args, phase, result, hasError) {
      if (phase === 'preparing') return { text: t('status.preparing'), tone: '' }
      const action = args && typeof args.action === 'string' ? args.action : ''
      if (phase === 'start') {
        return action === 'ask'
          ? { text: t('status.waiting'), tone: 'is-waiting' }
          : { text: t('status.running'), tone: '' }
      }
      if (hasError) return { text: t('status.failed'), tone: 'is-error' }
      if (!result) return { text: t('status.running'), tone: '' }
      switch (action) {
        case 'show': return { text: result.created ? t('status.created') : t('status.updated'), tone: 'is-ok' }
        case 'update': return { text: t('status.updated'), tone: 'is-ok' }
        case 'ask': return result.submitted
          ? { text: t('status.answered'), tone: 'is-ok' }
          : { text: t('status.notAnswered'), tone: '' }
        case 'open': return { text: t('status.opened'), tone: 'is-ok' }
        case 'close': return { text: t('status.closed'), tone: '' }
        case 'list': return { text: t('status.list'), tone: '' }
        case 'answers': return result.submitted
          ? { text: t('status.read'), tone: 'is-ok' }
          : { text: t('status.none'), tone: '' }
        case 'history': return { text: t('status.history'), tone: 'is-ok' }
        default: return { text: '', tone: '' }
      }
    }

    function SessionViewRow(props) {
      const { phase, block, sessionId, inspect, t } = props
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState('')

      let args = null
      if (phase !== 'preparing') args = readArgs(block, phase)
      const name = args && typeof args.name === 'string' ? args.name.trim() : ''
      const action = args && typeof args.action === 'string' ? args.action : ''
      const hasError = phase === 'result' && Boolean(block && (block.isError || block.error))
      let result = null
      let renderNotice = ''
      if (phase === 'result' && block) {
        const errorText = textOf(block)
        if (hasError) {
          const message = truncate(errorText || (block.error && block.error.code) || '', 160)
          if (message) renderNotice = message
        } else {
          result = readResult(block)
        }
      }
      if (notice) renderNotice = notice
      const status = statusFor(t, args, phase, result, hasError)
      const canOpen = Boolean(name) && ['show', 'update', 'ask', 'open'].includes(action) && phase !== 'preparing' && !hasError
      const blockCount = args && Array.isArray(args.blocks) ? args.blocks.length : 0

      async function onOpen() {
        if (busy || !name) return
        setBusy(true)
        setNotice('')
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'open', sessionId, name }),
          })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          if (typeof window !== 'undefined') {
            const detail = { sessionId, ...(Array.isArray(data.scene?.capabilities) ? { capabilities: data.scene.capabilities } : {}) }
            window.dispatchEvent(new CustomEvent('dsw-scene-change', { detail }))
          }
        } catch (error) {
          setNotice(t('row.openFailed', { error: truncate(error && error.message ? error.message : error, 160) }))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'sw-row', 'data-tool': 'session_view', 'data-phase': phase },
        h('style', null, CSS),
        h('span', { className: 'sw-icon' }, h(IconWindow)),
        name ? h('span', { className: 'sw-name' }, name) : null,
        h('span', { className: 'sw-status ' + status.tone }, status.text),
        blockCount > 0 ? h('span', { className: 'sw-count' }, t('row.blockCount', { count: blockCount })) : null,
        canOpen ? h('button', {
          type: 'button', className: 'sw-open', disabled: busy, onClick: onOpen,
          title: t('row.open'),
        }, busy ? t('row.opening') : t('row.open')) : null,
        inspect ? h('button', {
          type: 'button', className: 'sw-inspect', onClick: inspect, title: t('row.inspect'), 'aria-label': t('row.inspect'),
        }, '···') : null,
        renderNotice ? h('span', { className: 'sw-notice', role: 'status' }, renderNotice) : null)
    }

    // A small dock under the composer: while an `ask` is pending, closing the
    // native window no longer ends the wait. This chip reopens the same view
    // (draft answers and typed note are still in the window/host state).
    function PendingDock(props) {
      const sessionId = props.sessionId
      const [items, setItems] = React.useState([])
      const [busy, setBusy] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [autoDone, setAutoDone] = React.useState([])
      const draftText = typeof props.useInput === 'function' ? props.useInput(state => state && state.draft ? state.draft : '') : ''

      React.useEffect(() => {
        let alive = true
        let timer = 0
        async function poll() {
          if (!sessionId) return
          try {
            const response = await fetch(ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'pending', sessionId }),
            })
            if (!response.ok) return
            const data = await response.json()
            if (!alive) return
            if (data && data.prefs) surfaceBridge.prefs = data.prefs
            const next = Array.isArray(data && data.items) ? data.items : []
            setItems(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
            const surfaceRequests = Array.isArray(data && data.surfaceRequests) ? data.surfaceRequests : []
            for (const request of surfaceRequests) {
              try {
                if (surfaceBridge.open) surfaceBridge.open(request)
              } catch (error) {
                console.error('session-window: could not open right-sidebar view:', error)
                setNotice('右侧栏打开失败：' + String(error && error.message ? error.message : error))
              }
            }
          } catch { /* keep previous chips until the host is reachable again */ }
        }
        poll()
        timer = setInterval(poll, 1500)
        return () => { alive = false; clearInterval(timer) }
      }, [sessionId])

      // Once the window puts an answer sheet into the input area, immediately
      // append its reference to the composer so the user can add a note and
      // press Send — no extra "引用到输入框" click needed. Existing draft text
      // is preserved; a citation the user deletes is not forced back.
      React.useEffect(() => {
        const handoff = Array.isArray(items) ? items.filter(item => item.state === 'handoff') : []
        const names = new Set(handoff.map(item => item.name))
        setAutoDone(previous => previous.every(name => names.has(name)) ? previous : previous.filter(name => names.has(name)))
        if (handoff.length === 0) return
        const actions = props.inputActions
        const current = typeof draftText === 'string' ? draftText : ''
        let next = current
        let changed = false
        const handled = []
        const marks = []
        for (const item of handoff) {
          // The host persists autoFilled per submission: once a citation has
          // been auto-inserted (or was already present), remounting this dock
          // after a scene/session switch must never re-insert deleted text.
          if (item.autoFilled === true || autoDone.includes(item.name)) continue
          const marker = `（name: ${item.name}）`
          if (next.includes(marker)) {
            handled.push(item.name)
            marks.push(item)
            continue
          }
          if (!actions || typeof actions.setDraft !== 'function') continue
          const line = `【答卷】视图「${item.title || item.name}」（name: ${item.name}）已提交，请读取我的答案、成绩和补充说明。`
          next = next.trim() ? next.replace(/\s+$/, '') + '\n' + line : line
          changed = true
          handled.push(item.name)
          marks.push(item)
        }
        if (changed) actions.setDraft(next)
        if (handled.length) setAutoDone(previous => [...previous, ...handled])
        for (const item of marks) {
          fetch(ROUTE, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'handoff-auto-filled', sessionId, name: item.name, at: item.at }),
          }).catch(() => {})
        }
      }, [items, draftText])

      async function reopen(name) {
        if (busy || !name) return
        setBusy(name)
        setNotice('')
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'open', sessionId, name }),
          })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
        } catch (error) {
          setNotice('打开失败：' + truncate(error && error.message ? error.message : error, 120))
        } finally {
          setBusy('')
        }
      }

      async function dismiss(item) {
        if (busy || !item || !item.name) return
        setBusy(item.name)
        setNotice('')
        try {
          const response = await fetch(ROUTE, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'dismiss-pending', sessionId, name: item.name }),
          })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          setItems(previous => previous.filter(one => one.name !== item.name))
          setNotice('已收起卡片；答卷和成绩不会删除。')
        } catch (error) {
          setNotice('收起失败：' + truncate(error && error.message ? error.message : error, 120))
        } finally {
          setBusy('')
        }
      }

      function attach(item) {
        const actions = props.inputActions
        if (!actions || typeof actions.setDraft !== 'function') {
          setNotice('输入框暂不可写；请直接输入：我已提交答卷「' + (item.title || item.name) + '」')
          return
        }
        const marker = `（name: ${item.name}）`
        const current = typeof draftText === 'string' ? draftText : ''
        if (current.includes(marker)) { setNotice('输入框里已经引用过这份答卷了。'); return }
        const line = `【答卷】视图「${item.title || item.name}」（name: ${item.name}）已提交，请读取我的答案、成绩和补充说明。`
        const next = current.trim() ? current.replace(/\s+$/, '') + '\n' + line : line
        actions.setDraft(next)
        setNotice('已把答卷引用写入输入框，可继续补充说明，然后按发送。')
      }

      if (!Array.isArray(items) || items.length === 0) {
        if (!notice) return null
        return h('div', { role: 'status', style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary, #cf3f3f)', padding: '2px 0' } }, notice)
      }
      const chipStyle = {
        border: '1px solid rgba(127,127,127,.45)', borderRadius: '999px', background: 'transparent',
        color: 'inherit', padding: '3px 10px', cursor: 'pointer', font: 'inherit', lineHeight: 1.4,
      }
      return h('div', {
        className: 'sw-pending-dock',
        style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '7px', fontSize: '12px' },
      },
      h('span', { style: { opacity: .72 } }, items.some(item => item.state === 'handoff') ? '答卷：' : '待完成：'),
      ...items.map(item => {
        const label = item.title || item.name
        if (item.state === 'handoff') {
          const score = typeof item.score === 'number' ? `（${item.score} / ${item.maxScore}）` : ''
          return h('span', { key: item.name, style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
            h('button', {
              type: 'button', style: chipStyle, disabled: busy === item.name,
              title: '点开答卷窗口重新查看或修改；改完再点窗口里的「更新答卷」',
              onClick: () => reopen(item.name),
            }, (busy === item.name ? '正在打开…' : '看答卷：') + label + score),
            String(draftText || '').includes(`（name: ${item.name}）`)
              ? null
              : h('button', {
                  type: 'button', style: chipStyle,
                  title: '把这份答卷引用到输入框；可在输入框里补充说明，再按会话发送',
                  onClick: () => attach(item),
                }, '引用到输入框'),
            h('button', {
              type: 'button', style: { ...chipStyle, padding: '2px 7px' },
              disabled: busy === item.name,
              title: '收起这张卡片；不会删除答卷、成绩或错题记录',
              onClick: () => { void dismiss(item) },
            }, '×'))
        }
        return h('span', { key: item.name, style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
          h('button', {
            type: 'button', style: chipStyle, disabled: busy === item.name,
            title: '打开窗口继续作答；关闭窗口不会提交，也不会清空已填的答案和补充说明',
            onClick: () => reopen(item.name),
          }, (busy === item.name ? '正在打开…' : '继续作答：') + label),
          h('button', {
            type: 'button', style: { ...chipStyle, padding: '2px 7px' },
            disabled: busy === item.name,
            title: '收起这张卡片；不会删除草稿或已填写的答案，视图仍保留',
            onClick: () => { void dismiss(item) },
          }, '×'))
      }),
      notice ? h('span', { role: 'status' }, notice) : null)
    }

    function viewTitleFromAddress(address) {
      const raw = String(address ?? '')
      const last = raw.slice(raw.lastIndexOf('/') + 1)
      let decoded = last
      try { decoded = decodeURIComponent(last) } catch { /* keep raw */ }
      return decoded.replace(/\.dshview\.json$/i, '') || '交互式视图'
    }

    // A top-level conversation tab (next to Chat/轨迹/…) listing saved views for one-click reopen.
    function SessionViewsTab(props) {
      const sessionId = (props && typeof props.sessionId === 'string' && props.sessionId) || ''
      const [loading, setLoading] = React.useState(true)
      const [liveViews, setLiveViews] = React.useState([])
      const [savedFiles, setSavedFiles] = React.useState([])
      const [notice, setNotice] = React.useState('')
      const [busyKey, setBusyKey] = React.useState('')
      const btnStyle = { border: '1px solid var(--dsw-alias-border-l2, #cfd3db)', background: 'transparent', color: 'inherit', borderRadius: '8px', padding: '6px 12px', fontSize: '12px', cursor: 'pointer' }
      const cardStyle = { border: '1px solid var(--dsw-alias-border-l1, #e5e7ec)', borderRadius: '10px', padding: '10px 12px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }
      const load = React.useCallback(async () => {
        if (!sessionId) { setLoading(false); return }
        try {
          const [r1, r2] = await Promise.all([
            fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'session-views-list', sessionId }) }),
            fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'views-files-list', sessionId }) }),
          ])
          const d1 = await r1.json().catch(() => ({}))
          const d2 = await r2.json().catch(() => ({}))
          setLiveViews(Array.isArray(d1.views) ? d1.views : [])
          setSavedFiles(Array.isArray(d2.files) ? d2.files : [])
        } catch (error) {
          setNotice('读取视图列表失败：' + String(error && error.message ? error.message : error))
        } finally { setLoading(false) }
      }, [sessionId])
      React.useEffect(() => { void load() }, [load])
      async function openLive(name) {
        if (busyKey) return
        setBusyKey('live:' + name); setNotice('')
        try {
          const res = await fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'open', sessionId, name }) })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status))
        } catch (error) { setNotice('打开失败：' + String(error && error.message ? error.message : error)) }
        finally { setBusyKey('') }
      }
      async function openFile(file) {
        if (busyKey) return
        setBusyKey('file:' + file.absPath); setNotice('')
        try {
          const res = await fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'view-file-open', sessionId, absPath: file.absPath }) })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status))
          if (data.surface === 'sidebar' && data.url && surfaceBridge.open) surfaceBridge.open({ sessionId: data.sessionId || sessionId, name: data.name || '', url: data.url })
          await load()
        } catch (error) { setNotice('打开失败：' + String(error && error.message ? error.message : error)) }
        finally { setBusyKey('') }
      }
      const sectionTitle = (text) => h('h3', { style: { fontSize: '14px', margin: '18px 0 8px', fontWeight: 650 } }, text)
      return h('div', { className: 'sw-views-page', style: { height: '100%', overflow: 'auto', boxSizing: 'border-box', padding: '22px clamp(16px, 3vw, 36px) 120px' } },
        h('div', { style: { maxWidth: '920px', margin: '0 auto' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
            h('h2', { style: { margin: 0, fontSize: '20px' } }, '交互式视图'),
            h('span', { style: { flex: 1 } }),
            h('button', { type: 'button', style: btnStyle, disabled: loading, onClick: () => { setLoading(true); void load() } }, loading ? '刷新中…' : '刷新')),
          h('div', { style: { opacity: .7, fontSize: '13px', margin: '6px 0 4px' } }, '在这里一键重开本会话的视图；或从已保存的视图文件里找回之前的视图。'),
          notice ? h('div', { role: 'status', style: { color: '#c0392b', fontSize: '13px', margin: '8px 0' } }, notice) : null,
          sectionTitle('本会话的视图'),
          liveViews.length === 0
            ? h('div', { style: { opacity: .6, fontSize: '13px' } }, '（本会话暂无视图；可在下面“已保存的视图文件”里打开历史视图）')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                ...liveViews.map(view => h('div', { key: 'live:' + view.name, style: cardStyle },
                  h('div', { style: { flex: '1 1 240px', minWidth: 0 } },
                    h('div', { style: { fontWeight: 600, overflowWrap: 'anywhere' } }, view.title || view.name),
                    h('div', { style: { fontSize: '12px', opacity: .65, marginTop: '2px', overflowWrap: 'anywhere' } }, [view.kinds, view.file].filter(Boolean).join(' · '))),
                  h('button', { type: 'button', style: btnStyle, disabled: busyKey === 'live:' + view.name, onClick: () => void openLive(view.name) }, busyKey === 'live:' + view.name ? '打开中…' : '打开')))),
          sectionTitle('已保存的视图文件'),
          savedFiles.length === 0
            ? h('div', { style: { opacity: .6, fontSize: '13px' } }, loading ? '正在读取…' : '（没有已保存的视图文件）')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                ...savedFiles.slice(-40).reverse().map(file => h('div', { key: 'file:' + file.absPath, style: cardStyle },
                  h('div', { style: { flex: '1 1 240px', minWidth: 0 } },
                    h('div', { style: { fontWeight: 600, overflowWrap: 'anywhere' } }, file.title || file.name || file.relPath),
                    h('div', { style: { fontSize: '12px', opacity: .65, marginTop: '2px', overflowWrap: 'anywhere' } }, [(file.category || ''), (file.active ? '使用中' : ''), (file.pinned ? '已固定' : ''), new Date(file.mtimeMs).toLocaleString('zh-CN')].filter(Boolean).join(' · '))),
                  h('button', { type: 'button', style: btnStyle, disabled: busyKey === 'file:' + file.absPath, onClick: () => void openFile(file) }, busyKey === 'file:' + file.absPath ? '打开中…' : '打开')))
          )
        )
      )
    }

    // A tab in DSH's own right sidebar. It either embeds the existing
    // session-window page in an iframe (sidebar surface) or reports that the
    // native window was opened (popup-first surface).
    function SessionViewSidebarBody(props) {
      const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
      const tab = info && info.tab ? info.tab : null
      const navigation = tab && tab.navigation ? tab.navigation : null
      const params = navigation && navigation.params && typeof navigation.params === 'object' ? navigation.params : null
      const address = navigation && typeof navigation.address === 'string' ? navigation.address : ''
      const sessionId = (props && typeof props.sessionId === 'string' && props.sessionId) || (params && params.sessionId) || ''
      const initialUrl = params && typeof params.url === 'string' ? params.url : ''
      const [target, setTarget] = React.useState(initialUrl ? { url: initialUrl, name: params.name || '' } : null)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const tabSignal = tab && tab.signal ? tab.signal : null

      React.useEffect(() => {
        setError('')
        if (initialUrl) {
          setTarget({ url: initialUrl, name: params && params.name ? params.name : '' })
          return undefined
        }
        if (!address || !sessionId) {
          setError('缺少会话或文件地址，无法打开这个视图文件。')
          return undefined
        }
        let alive = true
        setTarget(null)
        const closeThisTab = () => {
          try {
            if (tab && tab.actions && typeof tab.actions.close === 'function') { tab.actions.close(); return true }
          } catch {}
          return false
        }
        async function openFileRequest() {
          const response = await fetch(ROUTE, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'open-file', sessionId, address }),
          })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          return data
        }
        async function run() {
          let surface = surfaceBridge.prefs && surfaceBridge.prefs.surface ? surfaceBridge.prefs.surface : null
          if (surface !== 'sidebar' && surface !== 'popup-first') {
            try {
              const response = await fetch(ROUTE, {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action: 'window-prefs-get' }),
              })
              const data = await response.json()
              if (data && data.ok && data.prefs) {
                surfaceBridge.prefs = data.prefs
                surface = data.prefs.surface
              }
            } catch {}
            if (!alive) return
          }
          if (surface === 'popup-first') {
            // In popup-first mode a view file belongs in its native window, not in a
            // right-sidebar tab. Start the host request and close this temporary tab
            // immediately. If the native launch fails, the host returns a sidebar URL
            // and we reopen it as a content tab below.
            void openFileRequest().then(data => {
              if (data && data.surface === 'sidebar' && data.url && surfaceBridge.open) {
                surfaceBridge.open({ sessionId, name: data.name || '', url: data.url })
              }
            }).catch(error => { console.error('session-window: could not open view file:', error) })
            if (!closeThisTab()) setTarget({ native: true, name: '', address })
            return
          }
          try {
            const data = await openFileRequest()
            if (!alive) return
            if (data.surface === 'native') {
              if (!closeThisTab()) setTarget({ native: true, name: data.name || '', address })
            } else if (data.url) {
              setTarget({ url: data.url, name: data.name || '' })
            } else {
              setError('视图没有返回可用的显示位置。')
            }
          } catch (failure) { if (alive) setError(String(failure && failure.message ? failure.message : failure)) }
        }
        void run()
        return () => { alive = false }
      }, [address, sessionId, initialUrl])

      // Closing the sidebar tab behaves like closing the native window: resolve
      // a waiting `ask` as "closed without submitting", keep the draft.
      React.useEffect(() => {
        if (!tabSignal || !target || !target.name || !sessionId) return undefined
        const onAbort = () => {
          fetch(ROUTE, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'sidebar-closed', sessionId, name: target.name }),
          }).catch(() => {})
        }
        if (tabSignal.aborted) return undefined
        tabSignal.addEventListener('abort', onAbort)
        return () => tabSignal.removeEventListener('abort', onAbort)
      }, [tabSignal, target && target.name, sessionId])

      async function reopenNative() {
        if (busy || !sessionId || !target || !target.name) return
        setBusy(true)
        try {
          const response = await fetch(ROUTE, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'open', sessionId, name: target.name }),
          })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        } finally { setBusy(false) }
      }

      if (error) {
        return h('div', { style: { padding: '14px 16px', fontSize: '13px', lineHeight: 1.6, color: 'var(--dsw-alias-state-error-primary, #cf3f3f)' } },
          '视图打开失败：' + error)
      }
      if (!target) {
        return null
      }
      if (target.native) {
        return h('div', { style: { padding: '14px 16px', fontSize: '13px', lineHeight: 1.7 } },
          h('div', null, '已在独立窗口中打开视图', target.name ? '「' + target.name + '」' : ''),
          h('button', { type: 'button', disabled: busy, onClick: () => { void reopenNative() }, style: { marginTop: '8px', border: '1px solid var(--dsw-alias-border-l2, #cfd3db)', borderRadius: '8px', background: 'transparent', color: 'inherit', padding: '5px 10px', fontSize: '12px', cursor: 'pointer' } }, busy ? '正在打开…' : '再次打开窗口'))
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden' } },
        h('iframe', {
          title: target.name ? '交互式视图：' + target.name : '交互式视图',
          src: target.url,
          style: { flex: '1 1 auto', width: '100%', height: '100%', minHeight: '360px', border: '0', background: 'transparent' },
        }))
    }

    // ---------- interactive session platform settings ----------
    function PlatformSettingsSection(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const [platform, setPlatform] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [editor, setEditor] = React.useState(null)
      const [prefs, setPrefs] = React.useState({ surface: 'popup-first', viewRoot: '' })
      const [viewRootDraft, setViewRootDraft] = React.useState('')
      const [viewFiles, setViewFiles] = React.useState(null)
      const [viewFilesRoot, setViewFilesRoot] = React.useState('')
      const [viewFilesNotice, setViewFilesNotice] = React.useState('')
      const [viewFilesBusy, setViewFilesBusy] = React.useState(false)
      const [mediaStats, setMediaStats] = React.useState(null)
      const [mediaNotice, setMediaNotice] = React.useState('')
      const [mediaBusy, setMediaBusy] = React.useState(false)
      const importInputRef = React.useRef(null)

      async function readPlatform(payload, quiet = false) {
        if (!quiet) { setBusy(true); setNotice('') }
        try {
          const requestBody = sessionId && payload.sessionId === undefined ? { ...payload, sessionId } : payload
          const response = await fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(requestBody) })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          if (data.platform) setPlatform(data.platform)
          if (data.prefs) {
            surfaceBridge.prefs = data.prefs
            setPrefs(data.prefs)
            setViewRootDraft(typeof data.prefs.viewRoot === 'string' ? data.prefs.viewRoot : '')
          }
          return data
        } catch (error) {
          if (!quiet) setNotice('操作失败：' + String(error && error.message ? error.message : error))
          return null
        } finally { if (!quiet) setBusy(false) }
      }
      React.useEffect(() => { void readPlatform({ action: 'platform-get' }, true); void loadViewFiles(); void loadMediaStats() }, [sessionId])
      async function act(payload, successMessage) {
        const data = await readPlatform(payload)
        if (data && successMessage) setNotice(successMessage)
        return data
      }
      async function saveWindowPrefs(patch, successMessage) {
        const data = await readPlatform({ action: 'window-prefs-set', prefs: patch })
        if (data && successMessage) setNotice(successMessage)
        if (data) void loadViewFiles()
        return data
      }
      async function loadViewFiles() {
        try {
          const response = await fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'views-files-list', sessionId }) })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          setViewFiles(Array.isArray(data.files) ? data.files : [])
          setViewFilesRoot(typeof data.root === 'string' ? data.root : '')
        } catch (error) { setViewFilesNotice('读取视图文件列表失败：' + String(error && error.message ? error.message : error)) }
      }
      async function loadMediaStats() {
        try {
          const response = await fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'views-media-stats', sessionId }) })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          setMediaStats(data)
        } catch (error) { setMediaNotice('读取媒体缓存统计失败：' + String(error && error.message ? error.message : error)) }
      }
      async function viewFileAction(action, payload, successText) {
        if (viewFilesBusy) return
        setViewFilesBusy(true)
        setViewFilesNotice('')
        try {
          const response = await fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, sessionId, ...payload }) })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          if (action === 'view-file-open' && data && data.surface === 'sidebar' && data.url && surfaceBridge.open) {
            surfaceBridge.open({ sessionId: data.sessionId || sessionId, name: data.name || '', url: data.url })
          }
          if (successText) setViewFilesNotice(successText)
          await loadViewFiles()
          await loadMediaStats()
        } catch (error) {
          setViewFilesNotice('操作失败：' + String(error && error.message ? error.message : error))
        } finally { setViewFilesBusy(false) }
      }
      function cleanupOwnViewFiles() {
        if (!window.confirm('清理交互式会话的通用窗口文件？将删除超过 7 天或超出最近 200 个的文件（已固定的、正在会话中使用的除外）；不会碰任何业务插件自己的文件。')) return
        void viewFileAction('views-cleanup', {}, '已按规则清理旧的通用窗口文件。')
      }
      function removeOwnViewFile(file) {
        if (!window.confirm('删除视图文件「' + (file.title || file.name || file.relPath) + '」？此操作只删除文件。')) return
        void viewFileAction('view-file-delete', { absPath: file.absPath }, '视图文件已删除。')
      }
      async function cleanupOrphanMedia() {
        if (mediaBusy) return
        const orphanFiles = mediaStats && Number(mediaStats.orphanFiles) || 0
        if (!orphanFiles) { setMediaNotice('当前没有孤立缓存需要清理。'); return }
        const orphanBytes = mediaStats && Number(mediaStats.orphanBytes) || 0
        if (!window.confirm(`清理媒体缓存？将删除 ${orphanFiles} 个未被任何现有视图/题库引用的孤立图片（约 ${(orphanBytes / 1024 / 1024).toFixed(2)} MB）；仍被引用的文件会保留。`)) return
        setMediaBusy(true); setMediaNotice('')
        try {
          const response = await fetch(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'views-media-cleanup', sessionId }) })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || ('HTTP ' + response.status))
          const freed = Number(data.freedBytes) || 0
          const freedText = freed >= 1024 * 1024 ? (freed / 1024 / 1024).toFixed(2) + ' MB' : (freed / 1024).toFixed(1) + ' KB'
          setMediaNotice('已清理 ' + (Number(data.removed) || 0) + ' 个孤立媒体文件，释放 ' + freedText + '。')
          await loadMediaStats()
        } catch (error) {
          setMediaNotice('清理失败：' + String(error && error.message ? error.message : error))
        } finally { setMediaBusy(false) }
      }
      function startCreate() {
        setNotice('')
        setEditor({ id: '', name: '', description: '', prompt: '', requiresText: '' })
      }
      function startCopy(strategy) {
        setNotice('')
        setEditor({ id: '', name: strategy.name.slice(0, 52) + '（副本）', description: strategy.description || '', prompt: strategy.prompt, requiresText: (strategy.requires || []).join(', ') })
      }
      function startEdit(strategy) {
        setNotice('')
        setEditor({ id: strategy.id, name: strategy.name, description: strategy.description || '', prompt: strategy.prompt, requiresText: (strategy.requires || []).join(', ') })
      }
      async function saveEditor(event) {
        event.preventDefault()
        if (!editor) return
        const payload = {
          name: editor.name, description: editor.description, prompt: editor.prompt,
          requires: String(editor.requiresText || '').split(/[,，\n]/).map(one => one.trim()).filter(Boolean),
        }
        const data = editor.id
          ? await act({ action: 'strategy-update', id: editor.id, patch: payload }, '策略已保存，下一轮对话生效。')
          : await act({ action: 'strategy-create', strategy: payload }, '策略已创建，可在全局默认或作用域绑定中选用。')
        if (data) setEditor(null)
      }
      async function deleteStrategy(strategy) {
        if (!window.confirm(`删除策略「${strategy.name}」？引用它的绑定会被清空为不使用策略。`)) return
        const data = await act({ action: 'strategy-delete', id: strategy.id }, '策略已删除。')
        if (data && data.cleared) setNotice('策略已删除；原引用位置已改为不使用策略。')
      }
      async function restoreDefaults() {
        const builtins = (platform && platform.strategies || []).filter(one => one.source === 'builtin')
        for (const one of builtins) await act({ action: 'strategy-enable', id: one.id, enabled: true })
        await act({ action: 'platform-settings', settings: { strategyEnabled: true, defaultStrategyId: 'session-window/default' } }, '已恢复内置默认策略并设为全局默认。')
      }
      async function exportUserStrategies() {
        const data = await readPlatform({ action: 'strategy-export' })
        if (!data || !data.export) return
        if (!Array.isArray(data.export.strategies) || data.export.strategies.length === 0) { setNotice('没有可导出的“我的策略”；请先复制内置策略或新建策略。'); return }
        try {
          const blob = new Blob([JSON.stringify(data.export, null, 2)], { type: 'application/json;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = 'dsh-interactive-strategies.json'
          document.body.appendChild(link)
          link.click()
          link.remove()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          setNotice('已导出 ' + data.export.strategies.length + ' 条“我的策略”。')
        } catch (error) { setNotice('导出失败：' + String(error && error.message ? error.message : error)) }
      }
      async function importStrategyFile(event) {
        const file = event.target.files && event.target.files[0]
        if (!file) return
        try {
          const text = await file.text()
          let parsed
          try { parsed = JSON.parse(text) } catch { throw new Error('文件不是有效的 JSON') }
          const data = await act({ action: 'strategy-import', payload: parsed })
          if (data && data.imported) setNotice('已导入 ' + data.imported.count + ' 条策略作为“我的策略”；可在全局默认或作用域绑定中选用。')
        } catch (error) {
          setNotice('导入失败：' + String(error && error.message ? error.message : error))
        } finally {
          if (importInputRef.current) importInputRef.current.value = ''
        }
      }
      async function bindTarget(target, selected, label) {
        const payload = selected === '__inherit__'
          ? { action: 'platform-unbind', target }
          : { action: 'platform-bind', target, strategyId: selected === '__none__' ? null : selected }
        await act(payload, selected === '__inherit__'
          ? '已恢复「' + label + '」继承较低优先级绑定。'
          : selected === '__none__'
            ? '「' + label + '」已设为不使用交互式策略（仅调用工具）。'
            : '已更新「' + label + '」的交互式策略绑定，下一轮对话生效。')
      }
      function bindingSelect(kind, id, label) {
        const bindings = platform && platform.bindings && platform.bindings[kind] ? platform.bindings[kind] : {}
        const raw = Object.hasOwn(bindings, id) ? bindings[id] : '__inherit__'
        const selected = raw === '__inherit__' ? '__inherit__' : raw === null ? '__none__' : raw
        const known = selected === '__inherit__' || selected === '__none__' || strategies.some(one => one.id === selected)
        return h('select', {
          key: kind + ':' + id,
          value: selected,
          disabled: busy || settings.strategyEnabled !== true,
          title: settings.strategyEnabled !== true ? '策略总开关关闭时绑定保留但不生效' : '选择该作用域使用的交互式策略',
          onChange: event => { void bindTarget({ kind, id }, event.target.value, label) },
          style: { ...inputStyle, width: 'auto', minWidth: '210px', maxWidth: '100%', flex: '1 1 220px', padding: '5px 8px', fontSize: '12px' },
        },
        h('option', { value: '__inherit__' }, '继承（较低优先级 / 全局默认）'),
        h('option', { value: '__none__' }, '不使用交互式策略（仅工具）'),
        ...(known ? [] : [h('option', { key: 'missing', value: selected }, '已失效：' + selected)]),
        ...strategies.map(one => h('option', { key: one.id, value: one.id }, one.name + ' · ' + sourceLabel(one) + (one.enabled === true ? '' : '（已停用）'))))
      }

      const labelStyle = { display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '5px', color: 'var(--dsw-alias-label-secondary, #69707d)' }
      const inputStyle = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l1, #d9dce3)', borderRadius: '8px', background: 'transparent', color: 'inherit', padding: '7px 9px', font: 'inherit', fontSize: '13px' }
      const buttonStyle = { border: '1px solid var(--dsw-alias-border-l2, #cfd3db)', borderRadius: '8px', background: 'transparent', color: 'inherit', padding: '5px 10px', font: 'inherit', fontSize: '12px', cursor: 'pointer' }
      const primaryStyle = { ...buttonStyle, borderColor: 'var(--dsw-alias-link, #4176e6)', color: 'var(--dsw-alias-link, #4176e6)' }
      const dangerStyle = { ...buttonStyle, color: 'var(--dsw-alias-state-error-primary, #cf3f3f)' }
      const cardStyle = { border: '1px solid var(--dsw-alias-border-l1, #e5e7eb)', borderRadius: '10px', padding: '10px 12px', marginBottom: '9px' }
      const descStyle = { margin: '4px 0 0', opacity: .72, fontSize: '12px', lineHeight: 1.65 }
      const fmtBytes = value => {
        const n = Number(value) || 0
        if (n < 1024) return n + ' B'
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
        return (n / 1024 / 1024).toFixed(2) + ' MB'
      }
      const sourceLabel = strategy => strategy.source === 'builtin' ? '内置' : strategy.source === 'user' ? '我的策略' : '插件 · ' + (strategy.owner || '')
      const strategies = platform && Array.isArray(platform.strategies) ? platform.strategies : []
      const settings = platform && platform.settings ? platform.settings : { strategyEnabled: true, defaultStrategyId: null }
      const effective = platform && platform.effectiveGlobal ? platform.effectiveGlobal : null
      const availableScopes = platform && Array.isArray(platform.availableScopes) ? platform.availableScopes : []
      return h('div', { style: { padding: '18px 22px', maxWidth: '820px', color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '13px' } },
        h('h2', { style: { margin: '0 0 4px', fontSize: '18px' } }, '交互式会话'),
        h('p', { style: { margin: '0 0 14px', opacity: .72, fontSize: '12px', lineHeight: 1.65 } },
          '工具能力层 + 交互式策略层。这里的策略只是提示词软规则，决定何时优先使用 session_view 以及正文如何围绕窗口写；不会拦截或改写模型输出，不会额外调用模型，也不会关闭工具或影响场景模式。关闭策略只停止注入交互式提示词，场景模式仍可调用工具。'),
        notice ? h('div', { role: 'status', style: { margin: '0 0 10px', fontSize: '12px', opacity: .85, lineHeight: 1.6 } }, notice) : null,
        h('div', { style: cardStyle },
          h('div', { style: { fontWeight: 600, fontSize: '13px', marginBottom: '6px' } }, '窗口显示位置'),
          h('label', { style: { display: 'flex', alignItems: 'flex-start', gap: '7px', cursor: 'pointer', padding: '3px 0', fontWeight: 600 } },
            h('input', { type: 'radio', name: 'sw-window-surface', checked: prefs.surface !== 'sidebar', disabled: busy, onChange: () => { void saveWindowPrefs({ surface: 'popup-first' }, '已切换为「弹窗优先」：之后打开的视图走独立窗口，无法弹窗时走右侧栏预览兜底。') } }),
            h('span', null, '弹窗优先（默认）',
              h('span', { style: { display: 'block', fontWeight: 400, opacity: .72, fontSize: '12px', lineHeight: 1.65, marginTop: '2px' } }, '能弹窗的视图都走独立原生窗口；不能弹窗的交给主窗口右侧栏预览兜底。'))),
          h('label', { style: { display: 'flex', alignItems: 'flex-start', gap: '7px', cursor: 'pointer', padding: '3px 0', fontWeight: 600 } },
            h('input', { type: 'radio', name: 'sw-window-surface', checked: prefs.surface === 'sidebar', disabled: busy, onChange: () => { void saveWindowPrefs({ surface: 'sidebar' }, '已切换为「右侧栏优先」：之后打开的视图在主窗口右侧栏标签中显示。') } }),
            h('span', null, '右侧栏优先',
              h('span', { style: { display: 'block', fontWeight: 400, opacity: .72, fontSize: '12px', lineHeight: 1.65, marginTop: '2px' } }, '之后打开的视图在主窗口右侧栏标签里显示与操作。'))),
          h('div', { style: descStyle }, '切换只影响之后新打开或重新打开的窗口；已经开着的窗口不会被关闭或挪位置。'),
          h('div', { style: { marginTop: '10px' } },
            h('label', { style: labelStyle }, '自定义视图目录（留空 = 当前工作区的 views/）'),
            h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
              h('input', { value: viewRootDraft, onChange: event => setViewRootDraft(event.target.value), placeholder: '绝对路径，例如 D:\\notes\\dsh-views', disabled: busy, style: { ...inputStyle, flex: '1 1 280px' } }),
              h('button', { type: 'button', style: primaryStyle, disabled: busy, onClick: () => { void saveWindowPrefs({ viewRoot: viewRootDraft }, viewRootDraft.trim() ? '自定义视图目录已保存。' : '已恢复为当前工作区的 views/ 目录。') } }, '保存目录')),
            h('div', { style: descStyle }, '不搞隐藏目录：留空就用会话工作区的 views/；也可以在这里手动填一个目录存放新视图文件（其下自动按 quizzes / surveys / dashboards / reports / others 分类）。只对新创建的视图生效。')),
        ),
        h('div', { style: { ...cardStyle, marginTop: '9px' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' } },
            h('strong', { style: { fontSize: '13px' } }, '通用窗口文件（仅交互式会话自己生成）'),
            h('span', { style: { fontSize: '11px', opacity: .55, overflowWrap: 'anywhere' } }, viewFilesRoot || ''),
            h('span', { style: { flex: 1 } }),
            h('button', { type: 'button', style: buttonStyle, disabled: viewFilesBusy, onClick: cleanupOwnViewFiles }, '按规则清理')),
          h('div', { style: descStyle }, '这边的文件只包括交互式会话自己生成的通用视图：默认保留最近 7 天、最多 200 个，已固定和会话中正在使用的会跳过。业务插件（如学习场景的 scene-study）生成的视图文件不在这个列表里，也不参与这里的清理，由业务插件自己管理。'),
          viewFilesNotice ? h('div', { role: 'status', style: { fontSize: '12px', margin: '4px 0', opacity: .85 } }, viewFilesNotice) : null,
          !viewFiles ? h('div', { style: { fontSize: '12px', opacity: .6 } }, '正在读取视图文件列表…')
            : viewFiles.length === 0 ? h('div', { style: { fontSize: '12px', opacity: .6 } }, '目前没有通用窗口文件。')
              : h('div', { style: { marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' } },
                ...viewFiles.slice(-40).map(file => h('div', { key: file.absPath, style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '12px', borderTop: '1px solid var(--dsw-alias-border-l1, #eef0f3)', paddingTop: '4px' } },
                  h('span', { style: { fontWeight: 600, flex: '1 1 180px', overflowWrap: 'anywhere' } }, file.title || file.name || file.relPath),
                  h('span', { style: { opacity: .62, fontSize: '11px' } }, (file.category || '') + ' · ' + Math.max(1, Math.round((file.size || 0) / 1024)) + ' KB · ' + new Date(file.mtimeMs).toLocaleString('zh-CN') + (file.active ? ' · 使用中' : '') + (file.pinned ? ' · 已固定' : '')),
                  h('button', { type: 'button', style: { ...buttonStyle, fontWeight: 600 }, disabled: viewFilesBusy, title: '重新打开这个视图', onClick: () => { void viewFileAction('view-file-open', { absPath: file.absPath }, '已打开「' + (file.title || file.name || '视图') + '」。') } }, '打开'),
                  h('button', { type: 'button', style: buttonStyle, disabled: viewFilesBusy, onClick: () => { void viewFileAction('view-file-pin', { absPath: file.absPath, pinned: !file.pinned }, file.pinned ? '已取消固定。' : '已固定，不会被自动清理。') } }, file.pinned ? '取消固定' : '固定'),
                  h('button', { type: 'button', style: buttonStyle, disabled: viewFilesBusy || file.active, title: file.active ? '视图正在会话中使用，请先关闭视图再删除文件' : '删除这个视图文件', onClick: () => removeOwnViewFile(file) }, '删除'))),
                viewFiles.length > 40 ? h('div', { style: { fontSize: '11px', opacity: .6 } }, '只显示最近 40 个（共 ' + viewFiles.length + ' 个）。') : null),
        ),
        h('div', { style: { ...cardStyle, marginTop: '9px' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' } },
            h('strong', { style: { fontSize: '13px' } }, '通用媒体缓存（图片 / 音视频 / 画廊 / 兜底图）'),
            h('span', { style: { flex: 1 } }),
            h('button', { type: 'button', style: buttonStyle, disabled: mediaBusy || !mediaStats || !mediaStats.orphanFiles, onClick: cleanupOrphanMedia }, mediaBusy ? '清理中…' : '清理孤立缓存')),
          h('div', { style: descStyle }, '导入的 Word/PPT 图片、音视频、画廊、原版快照等按内容哈希缓存在插件媒体目录；仍被任何现有视图/题库引用的文件会保留。删除视图文件时也会自动清理它独占的文件。'),
          mediaNotice ? h('div', { role: 'status', style: { fontSize: '12px', margin: '4px 0', opacity: .85, lineHeight: 1.6 } }, mediaNotice) : null,
          !mediaStats ? h('div', { style: { fontSize: '12px', opacity: .6 } }, '正在读取媒体缓存统计…')
            : h('div', { style: { fontSize: '12px', lineHeight: 1.7, marginTop: '4px' } },
                '共 ' + mediaStats.totalFiles + ' 个文件（' + fmtBytes(mediaStats.totalBytes) + '）；被引用 ' + mediaStats.referencedFiles + ' 个（' + fmtBytes(mediaStats.referencedBytes) + '）；孤立缓存 ' + mediaStats.orphanFiles + ' 个（' + fmtBytes(mediaStats.orphanBytes) + '）。',
                mediaStats.dir ? h('div', { style: { fontSize: '11px', opacity: .55, overflowWrap: 'anywhere', marginTop: '2px' } }, mediaStats.dir) : null),
        ),
        !platform ? h('div', { style: { fontSize: '12px', opacity: .65 } }, busy ? '正在加载平台设置…' : '暂无可读取的平台设置。') : h(React.Fragment, null,
          h('div', { style: { ...cardStyle, background: 'color-mix(in srgb, var(--dsw-alias-link, #4176e6) 3%, transparent)' } },
            h('label', { style: { display: 'flex', alignItems: 'flex-start', gap: '7px', cursor: 'pointer', fontWeight: 600 } },
              h('input', { type: 'checkbox', checked: settings.strategyEnabled === true, disabled: busy, onChange: event => { void act({ action: 'platform-settings', settings: { strategyEnabled: event.target.checked } }, '策略总开关已更新，下一轮对话生效。') } }),
              h('span', null, '启用交互式策略注入（总开关）')),
            h('div', { style: descStyle }, '关闭后所有交互式策略都停止注入，全局/场景/会话绑定保留但不生效；session_view 工具仍然可用，场景模式、答题、判分不受影响。'),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '10px' } },
              h('span', { style: { fontSize: '12px', fontWeight: 600 } }, '全局默认策略'),
              h('select', {
                value: settings.defaultStrategyId === null ? '' : settings.defaultStrategyId,
                disabled: busy || settings.strategyEnabled !== true,
                onChange: event => { void act({ action: 'platform-settings', settings: { defaultStrategyId: event.target.value === '' ? null : event.target.value } }, '全局默认策略已更新，下一轮对话生效。') },
                style: { ...inputStyle, width: 'auto', minWidth: '220px', maxWidth: '100%', flex: '1 1 240px' },
              },
              h('option', { value: '' }, '不使用策略（仅纯工具）'),
              ...strategies.map(one => h('option', { key: one.id, value: one.id, disabled: one.enabled !== true }, one.name + ' · ' + sourceLabel(one) + (one.enabled === true ? '' : '（已停用）'))))),
            h('div', { style: { fontSize: '11px', opacity: .62, marginTop: '6px', lineHeight: 1.6 } }, '优先级：会话 > 场景 > Agent 预设 > 全局默认。每个作用域只注入一套主策略。')),
          effective ? h('div', { style: { ...cardStyle, background: 'color-mix(in srgb, var(--dsw-alias-link, #4176e6) 2%, transparent)' } }, effective.strategy
            ? h(React.Fragment, null,
                h('div', { style: { fontSize: '12px', lineHeight: 1.6 } }, h('strong', null, '当前全局生效：'), effective.strategy.name, '（', effective.source, '）'),
                h('div', { style: { fontSize: '11px', opacity: .62, marginTop: '3px' } }, (effective.reason || '') + ' · ' + effective.strategy.prompt.length + ' 字符'),
                h('details', { style: { marginTop: '6px' } }, h('summary', { style: { cursor: 'pointer', fontSize: '12px', opacity: .78 } }, '预览实际注入的提示词'), h('pre', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: '12px', lineHeight: 1.65, margin: '6px 0 0', padding: '8px 10px', borderRadius: '8px', background: 'color-mix(in srgb, var(--dsw-alias-label-primary, #111) 4%, transparent)' } }, effective.strategy.prompt)))
            : h('div', { style: { fontSize: '12px', lineHeight: 1.6, opacity: .8 } }, h('strong', null, '当前全局不注入交互式策略：'), (effective.reason || '总开关关闭或默认策略为空') + '。session_view 工具仍可使用。')) : null,
          settings.strategyEnabled === true ? h('div', { style: cardStyle },
            h('div', { style: { fontWeight: 600, fontSize: '13px', marginBottom: '4px' } }, '作用域绑定（覆盖全局默认）'),
            h('div', { style: { fontSize: '11px', opacity: .62, lineHeight: 1.6, marginBottom: '7px' } }, '优先级从高到低：当前会话 > 场景 > Agent 预设 > 全局默认。每个作用域只注入一套主策略；“不使用”会阻断较低层默认；策略总开关关闭时所有绑定保留但不生效。'),
            sessionId ? h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' } },
              h('span', { style: { fontSize: '12px', fontWeight: 600, minWidth: '92px' } }, '当前会话'),
              bindingSelect('session', sessionId, '当前会话')) : h('div', { style: { fontSize: '11px', opacity: .55, marginBottom: '6px' } }, '当前设置页没有关联会话；仍可为已注册的场景/预设配置绑定。'),
            ...availableScopes.map(scope => h('div', { key: scope.kind + ':' + scope.id, style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' } },
              h('span', { style: { fontSize: '12px', fontWeight: 600, minWidth: '92px' } }, (scope.kind === 'scene' ? '场景' : scope.kind === 'preset' ? '预设' : scope.kind) + ' · ' + scope.name),
              bindingSelect(scope.kind, scope.id, (scope.kind === 'scene' ? '场景' : scope.kind) + '「' + scope.name + '」'))),
            availableScopes.length === 0 ? h('div', { style: { fontSize: '11px', opacity: .55, lineHeight: 1.6 } }, '暂无插件注册可列举的作用域（已安装场景模式并启用后，其场景会出现在这里）。') : null) : null,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', margin: '14px 0 8px' } },
            h('strong', { style: { fontSize: '14px' } }, '交互式策略库（' + strategies.length + '）'),
            h('span', { style: { flex: 1 } }),
            h('input', { ref: importInputRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: event => { void importStrategyFile(event) } }),
            h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => { if (importInputRef.current) importInputRef.current.click() } }, '导入策略'),
            h('button', { type: 'button', style: buttonStyle, disabled: busy || !strategies.some(one => one.source === 'user'), onClick: () => { void exportUserStrategies() } }, '导出我的策略'),
            h('button', { type: 'button', style: primaryStyle, disabled: busy, onClick: startCreate }, '＋ 新建策略'),
            h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => { void restoreDefaults() } }, '恢复内置默认')),
          ...strategies.map(strategy => h('div', { key: strategy.id, style: cardStyle },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
              h('strong', { style: { fontSize: '14px' } }, strategy.name),
              h('span', { style: { fontSize: '11px', padding: '1px 6px', borderRadius: '999px', border: '1px solid var(--dsw-alias-border-l2, #cfd3db)', opacity: .75 } }, sourceLabel(strategy)),
              h('span', { style: { fontSize: '11px', opacity: .55 } }, strategy.id),
              h('span', { style: { flex: 1 } }),
              strategy.source === 'plugin'
                ? h('span', { style: { fontSize: '11px', opacity: .65 } }, strategy.enabled ? '已启用（由插件管理）' : '已停用（由插件管理）')
                : h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', cursor: busy ? 'default' : 'pointer' } },
                    h('input', { type: 'checkbox', checked: strategy.enabled === true, disabled: busy, onChange: event => { void act({ action: 'strategy-enable', id: strategy.id, enabled: event.target.checked }, '策略「' + strategy.name + '」已' + (event.target.checked ? '启用' : '停用') + '，下一轮对话生效。') } }), '启用')),
            strategy.description ? h('div', { style: { marginTop: '4px', opacity: .78, fontSize: '12px', lineHeight: 1.6 } }, strategy.description) : null,
            strategy.requires && strategy.requires.length ? h('div', { style: { marginTop: '3px', fontSize: '11px', opacity: .55 } }, '能力要求：' + strategy.requires.join('、') + ' · ' + strategy.prompt.length + ' 字符') : h('div', { style: { marginTop: '3px', fontSize: '11px', opacity: .55 } }, strategy.prompt.length + ' 字符'),
            h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '7px' } },
              strategy.source === 'user' ? h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => startEdit(strategy) }, '编辑') : null,
              strategy.source === 'user' ? h('button', { type: 'button', style: dangerStyle, disabled: busy, onClick: () => { void deleteStrategy(strategy) } }, '删除') : h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => startCopy(strategy) }, '复制为我的策略')),
            h('details', { style: { marginTop: '6px' } }, h('summary', { style: { cursor: 'pointer', fontSize: '12px', opacity: .72 } }, '查看提示词'), h('pre', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: '12px', lineHeight: 1.65, margin: '6px 0 0', padding: '8px 10px', borderRadius: '8px', background: 'color-mix(in srgb, var(--dsw-alias-label-primary, #111) 4%, transparent)' } }, strategy.prompt)))),
          editor ? h('form', { onSubmit: saveEditor, style: { ...cardStyle, marginTop: '12px', background: 'color-mix(in srgb, var(--dsw-alias-link, #4176e6) 4%, transparent)' } },
            h('div', { style: { fontWeight: 600, marginBottom: '9px' } }, editor.id ? '编辑我的策略' : '新建/复制交互式策略'),
            h('label', { style: labelStyle }, '名称'), h('input', { value: editor.name, onChange: event => setEditor(prev => ({ ...prev, name: event.target.value })), maxLength: 60, required: true, style: { ...inputStyle, marginBottom: '9px' } }),
            h('label', { style: labelStyle }, '说明（可选）'), h('input', { value: editor.description, onChange: event => setEditor(prev => ({ ...prev, description: event.target.value })), maxLength: 300, style: { ...inputStyle, marginBottom: '9px' } }),
            h('label', { style: labelStyle }, '策略提示词（最多 8000 字；只是提示词，不会被执行或改写输出）'), h('textarea', { value: editor.prompt, onChange: event => setEditor(prev => ({ ...prev, prompt: event.target.value })), rows: 9, maxLength: 8000, required: true, style: { ...inputStyle, marginBottom: '9px', resize: 'vertical', lineHeight: 1.65 } }),
            h('label', { style: labelStyle }, '能力要求（可选，逗号分隔，例如 table, chart；仅提示，不强制）'), h('input', { value: editor.requiresText, onChange: event => setEditor(prev => ({ ...prev, requiresText: event.target.value })), placeholder: 'table, chart, choice', style: { ...inputStyle, marginBottom: '9px' } }),
            h('div', { style: { display: 'flex', gap: '8px' } },
              h('button', { type: 'submit', style: primaryStyle, disabled: busy }, editor.id ? '保存修改' : '创建策略'),
              h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => setEditor(null) }, '取消'))): null,
          h('details', { style: { ...cardStyle, marginTop: '12px', opacity: .82 } }, h('summary', { style: { cursor: 'pointer', fontSize: '12px', fontWeight: 600 } }, '当前工具包能力（' + (platform.capabilities ? platform.capabilities.length : 0) + '）'), h('div', { style: { marginTop: '6px', fontSize: '11px', lineHeight: 1.75, opacity: .8 } }, (platform.capabilities || []).map(one => one.kind + ' · ' + one.id + '：' + one.description).join('；')))),
        platform && platform.loadNotice ? h('div', { role: 'alert', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-state-warn-primary, #ad7100)' } }, platform.loadNotice) : null)
    }

    // ---------- theme snapshot push ----------

    function pushTheme(ctx) {
      let payload
      try { payload = readThemeSnapshot(ctx) } catch { return }
      fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'theme', theme: payload }),
      }).catch(() => { /* host may not be ready; later retries cover it */ })
    }

    return {
      inject: ['slots', 'locale', 'theme', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-window: dictionaries')
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: SIDEBAR_TAB_ID,
          kind: SIDEBAR_TAB_KIND,
          patterns: ['*.dshview.json'],
          title: viewTitleFromAddress,
        }), 'session-window: right sidebar view tab type')
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: SIDEBAR_TAB_ID },
          SessionViewSidebarBody,
        )), 'session-window: right sidebar view body')
        ctx.effect(() => ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'session-window-views',
          order: 36,
          label: () => '视图',
        }, SessionViewsTab)), 'session-window: conversation views tab')
        ctx.effect(() => {
          surfaceBridge.open = (request) => {
            if (!request || typeof request.name !== 'string' || !request.name) return
            ctx.sidebarRight.openContent(SIDEBAR_TAB_KIND, {
              sessionId: request.sessionId,
              name: request.name,
              url: request.url,
            }, { key: (request.sessionId || '') + ':' + request.name })
          }
          return () => { surfaceBridge.open = null }
        }, 'session-window: surface bridge')
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'session-window-settings', order: 55, label: () => '交互式会话' },
          PlatformSettingsSection,
        ))
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
          { name: 'tool.call.toolview', key: 'session_view', locale: NS },
          SessionViewRow,
        ))
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
          { name: 'conversation.composer.dock', id: 'session-window-pending', order: -10 },
          PendingDock,
        ))

        ctx.effect(() => {
          const timers = [400, 1500, 3500].map(delay => setTimeout(() => pushTheme(ctx), delay))
          return () => { for (const timer of timers) clearTimeout(timer) }
        }, 'session-window: initial theme sync')

        ctx.on('theme/change', () => {
          setTimeout(() => pushTheme(ctx), 120)
        })
      },
    }
  },
})
