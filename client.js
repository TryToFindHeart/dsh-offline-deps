/**
 * DSH web-client for dsh-offline-deps.
 *
 * Registers a dedicated "Dependency Archive" section in the Settings page.
 * The card reads live state and writes config through the Host HTTP routes
 * mounted in src/host-api.ts:
 *   GET  /api/offline-deps/state
 *   POST /api/offline-deps/entries
 *   POST /api/offline-deps/config
 *   POST /api/offline-deps/archive
 *   POST /api/offline-deps/backfill
 *
 * Kept deliberately dependency-free: only `react` is required, all text is
 * resolved from an inline dictionary keyed by document.documentElement.lang,
 * and styling is inline so no host CSS contract is assumed.
 */
window.__ModuleLoader__.load({
  id: 'dsh-offline-deps',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API_BASE = '/api/offline-deps'

    /** Resolve an API path against the host's base URI (root-safe). */
    function api(path) {
      const relative = path.replace(/^\/+/, '')
      if (typeof document === 'undefined') return '/' + relative
      try { return new URL(relative, document.baseURI).pathname } catch (_) { return '/' + relative }
    }

    const DICT = {
      en: {
        title: 'Dependency Archive & Offline Index',
        subtitle: 'Configure where dependencies are archived and browse the offline index — all changes save immediately.',
        storage: 'Archive storage',
        storageHint: 'Root directory for the index and archived lockfiles (absolute path); backups are stored flat in its dependencies subdirectory.',
        downloadRoot: 'Download location',
        downloadRootHint: 'Workspace root used for automatic scanning and archiving (absolute path).',
        autoArchive: 'Auto-archive after install',
        autoArchivePrompt: 'Announce index in session',
        sessionPromptName: 'Prompt section name',
        save: 'Save settings',
        saving: 'Saving…',
        saved: 'Saved',
        saveFail: 'Save failed',
        reload: 'Reload',
        loading: 'Loading…',
        index: 'Dependency index',
        indexHint: 'Dependencies archived for offline reuse.',
        refresh: 'Refresh',
        archive: 'Archive now',
        backfill: 'Backfill from sessions',
        backfillHint: 'Replay past installs recorded in session logs and copy their lockfiles into the archive, wherever they were downloaded.',
        backfilling: 'Backfilling…',
        backfilled: 'Backfilled',
        search: 'Search dependencies',
        searchPlaceholder: 'e.g. markdown, npm, 1.2',
        searchHint: 'Fuzzy search across name, version, ecosystem, source and project.',
        loadMore: 'Load more',
        showing: 'Showing {shown} / {total} unique dependencies',
        emptySearch: 'No dependencies match this search.',
        archiving: 'Archiving…',
        archived: 'Archived',
        empty: 'No dependencies archived yet. Install a dependency or use "Archive now" to build the index.',
        colName: 'Name',
        colVersion: 'Version',
        colEcosystem: 'Ecosystem',
        colSource: 'Source',
        colProject: 'Project',
        total: 'Total',
        totalUnique: 'Total: {unique} unique ({raw} raw rows)',
        indexFile: 'Index file',
        loadFail: 'Failed to load state. Is the plugin enabled and DSH up to date?',
        degraded: 'The running host loaded an older build: /state only exposes {loaded} raw rows ({available} unique). Restart DSH to browse all {total} unique dependencies.',
        enabled: 'Plugin enabled',
        limits: 'Scan limits',
        copied: 'Copied:',
        copyFail: 'Copy failed:',
        warningsTitle: 'Runtime compatibility notice',
        nodeTooOld: 'Node version too old ({current}): session-log backfill requires Node {required}. Please upgrade Node; live install archiving continues to work.',
      },
      zh: {
        title: '依赖归档与离线索引',
        subtitle: '配置依赖归档位置、浏览离线索引——所有更改即时保存生效。',
        storage: '归档存储位置',
        storageHint: '索引与归档 lockfile 的根目录（绝对路径）；备份副本统一平铺在其 dependencies 子目录中。',
        downloadRoot: '依赖下载位置',
        downloadRootHint: '自动扫描与归档所依据的工作区根目录（绝对路径）。',
        autoArchive: '安装后自动归档',
        autoArchivePrompt: '会话中提示索引',
        sessionPromptName: '提示区名称',
        save: '保存设置',
        saving: '保存中…',
        saved: '已保存',
        saveFail: '保存失败',
        reload: '重新加载',
        loading: '加载中…',
        index: '依赖索引',
        indexHint: '已归档、可供离线复用的依赖。',
        refresh: '刷新',
        archive: '立即归档',
        backfill: '回溯会话下载',
        backfillHint: '回放会话日志中记录过的安装命令，把任意目录下载的 lockfile 拷贝一份到归档目录。',
        backfilling: '回溯中…',
        backfilled: '回溯完成',
        search: '搜索依赖',
        searchPlaceholder: '例如 markdown、npm、1.2',
        searchHint: '模糊搜索名称、版本、生态、来源与项目。',
        loadMore: '加载更多',
        showing: '已显示 {shown} / {total} 个去重依赖',
        emptySearch: '没有匹配的依赖。',
        archiving: '归档中…',
        archived: '已归档',
        empty: '尚未归档任何依赖。安装依赖或使用「立即归档」来建立索引。',
        colName: '名称',
        colVersion: '版本',
        colEcosystem: '生态',
        colSource: '来源',
        colProject: '项目',
        total: '合计',
        totalUnique: '合计: {unique}（去重后，原始 {raw} 条）',
        indexFile: '索引文件',
        loadFail: '加载状态失败：请确认插件已启用且 DSH 为最新版本。',
        degraded: '当前宿主仍加载旧版插件，/state 仅返回前 {loaded} 条原始记录（去重后 {available} 个）；重启 DSH 后可浏览并搜索全部 {total} 个去重依赖。',
        enabled: '插件已启用',
        limits: '扫描限制',
        copied: '已复制：',
        copyFail: '复制失败：',
        warningsTitle: '运行环境兼容提示',
        nodeTooOld: '当前 Node 版本过旧（{current}），历史会话回溯不可用；请升级到 Node {required} 及以上。联网安装依赖时的实时归档不受影响。',
      },
    }

    function makeT() {
      let lang = 'en'
      try { lang = (document.documentElement.lang || 'en').toLowerCase() } catch (_) {}
      const dict = lang.indexOf('zh') === 0 ? DICT.zh : DICT.en
      return (key) => dict[key] !== undefined ? dict[key] : key
    }

    const t = makeT()
    const PAGE_SIZE = 10

    /** Client-side fallback matching the Host filterEntries semantics. */
    function dedupeEntriesLocal(rows) {
      const seen = new Set()
      const out = []
      for (const entry of Array.isArray(rows) ? rows : []) {
        const key = [entry.ecosystem, entry.name, entry.version].join('|')
        if (seen.has(key)) continue
        seen.add(key)
        out.push(entry)
      }
      return out
    }

    function filterEntriesLocal(rows, q) {
      const terms = String(q || '').toLowerCase().trim().split(/\s+/).filter(Boolean)
      const list = dedupeEntriesLocal(rows)
      if (terms.length === 0) return list
      return list.filter((entry) => {
        const haystack = [
          entry.name, entry.version, entry.ecosystem, entry.source, entry.project,
        ].map((v) => String(v == null ? '' : v).toLowerCase()).join(' ')
        return terms.every((term) => haystack.indexOf(term) >= 0)
      })
    }

    /** Render the project cell, including a local fallback when the host is older. */
    function projectDisplayOf(entry, titles) {
      if (entry && entry.projectDisplay && typeof entry.projectDisplay === 'object') {
        return entry.projectDisplay
      }
      const raw = String(entry && entry.project != null ? entry.project : '').trim()
      if (raw === '') return { label: '', full: '' }
      const match = /^(?:session:)?(session-[0-9a-f]{8}-[0-9a-f-]+)$/i.exec(raw)
      if (!match) return { label: raw, full: raw }
      const sessionId = match[1]
      const title = titles[sessionId] || titles[raw] || '会话'
      const chars = Array.from(String(title).replace(/\s+/g, ' ').trim())
      const labelTitle = chars.length > 80 ? chars.slice(0, 80).join('') + '…' : chars.join('')
      const code = sessionId.replace(/^session-/i, '').slice(0, 6)
      return { label: labelTitle + ' ' + code, full: title + ' · ' + raw, sessionCode: code }
    }

    /** Copy text to the clipboard, with a legacy fallback for non-secure contexts. */
    async function copyText(text) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch (_) {}
      try {
        const el = document.createElement('textarea')
        el.value = text
        el.style.position = 'fixed'
        el.style.opacity = '0'
        document.body.appendChild(el)
        el.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(el)
        return ok
      } catch (_) {
        return false
      }
    }

    /* ---------- HTTP helpers ---------- */

    async function fetchState() {
      const res = await fetch(api(API_BASE + '/state'), { cache: 'no-store' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || body.ok !== true) throw new Error(body.error || 'state request failed')
      return body
    }

    async function postConfig(patch) {
      const res = await fetch(api(API_BASE + '/config'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || body.ok !== true) throw new Error(body.error || 'config request failed')
      return body
    }

    async function postArchive(backfill) {
      const payload = {}
      if (backfill === true) payload.backfill = true
      const res = await fetch(api(API_BASE + '/archive'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || body.ok !== true) throw new Error(body.error || 'archive request failed')
      return body
    }

    async function postBackfill() {
      const res = await fetch(api(API_BASE + '/backfill'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || body.ok !== true) throw new Error(body.error || 'backfill request failed')
      return body
    }

    async function postEntries(q, limit) {
      const res = await fetch(api(API_BASE + '/entries'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: q || '', limit, offset: 0 }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || body.ok !== true) throw new Error(body.error || 'entries request failed')
      return body
    }

    /* ---------- form state ---------- */

    const WRITABLE = ['enabled', 'archiveRoot', 'workspaceRoot', 'autoArchive', 'autoArchivePrompt', 'sessionPromptName', 'maxFiles', 'maxDepth', 'maxFileBytes']
    const BOOL_FIELDS = ['enabled', 'autoArchive', 'autoArchivePrompt']
    const NUM_FIELDS = ['maxFiles', 'maxDepth', 'maxFileBytes']

    function fromConfig(config) {
      const out = {}
      for (const key of WRITABLE) out[key] = config && config[key] !== undefined ? config[key] : ''
      return out
    }

    /* ---------- inline styles ---------- */

    const S = {
      wrap: { display: 'flex', flexDirection: 'column', gap: 18, padding: '4px 2px 24px', fontFamily: 'inherit' },
      h2: { fontSize: 18, fontWeight: 600, margin: 0 },
      sub: { fontSize: 13, opacity: 0.72, margin: '6px 0 0', lineHeight: 1.5 },
      card: { border: '1px solid var(--dsw-alias-border-l2, #3a3a3a)', borderRadius: 10, padding: 16, background: 'var(--dsw-alias-bg-layer-2, transparent)' },
      cardTitle: { fontSize: 14, fontWeight: 600, margin: '0 0 12px' },
      row: { display: 'grid', gridTemplateColumns: 'minmax(160px, 220px) minmax(0, 1fr)', gap: '10px 16px', alignItems: 'center', marginBottom: 10 },
      label: { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 13 },
      hint: { fontSize: 11, opacity: 0.6 },
      input: { width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2, #3a3a3a)', background: 'var(--dsw-alias-bg-layer-3, #2a2a2a)', color: 'inherit', fontFamily: 'inherit', fontSize: 13 },
      check: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 },
      btnRow: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 },
      btn: { padding: '7px 14px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2, #3a3a3a)', background: 'var(--dsw-alias-button-primary-fill, #4176e6)', color: '#fff', fontSize: 13, cursor: 'pointer' },
      btnGhost: { padding: '7px 14px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2, #3a3a3a)', background: 'transparent', color: 'inherit', fontSize: 13, cursor: 'pointer' },
      status: { fontSize: 12, opacity: 0.85 },
      warning: { border: '1px solid #e0a030', borderRadius: 8, padding: '10px 14px', background: 'rgba(224, 160, 48, 0.12)', color: 'var(--dsw-alias-text-warning, #f0c060)', fontSize: 12, lineHeight: 1.6 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12, marginTop: 8 },
      th: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l2, #3a3a3a)', opacity: 0.7, fontWeight: 600 },
      td: { padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l3, #333)' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 11, wordBreak: 'break-all' },
      empty: { fontSize: 13, opacity: 0.65, padding: '12px 0' },
        meta: { fontSize: 11, opacity: 0.6, marginTop: 10, fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', wordBreak: 'break-all' },
        projectBox: { maxWidth: 220, overflowX: 'hidden', overflowY: 'hidden', whiteSpace: 'nowrap', cursor: 'pointer', paddingBottom: 2 },
        copied: { fontSize: 12, opacity: 0.85, color: 'var(--dsw-alias-text-success, #4ade80)' },
      }

    /* ---------- component ---------- */

    /** Project cell that auto-scrolls overflowing session names and copies on click. */
    function ProjectCell({ entry, titles, onCopy }) {
      const display = projectDisplayOf(entry, titles)
      const full = display.full || display.label
      const boxRef = React.useRef(null)
      const textRef = React.useRef(null)
      const [overflow, setOverflow] = React.useState(0)

      React.useEffect(() => {
        const box = boxRef.current
        const text = textRef.current
        if (!box || !text) return undefined
        const measure = () => {
          const distance = Math.max(0, text.scrollWidth - box.clientWidth)
          setOverflow(distance > 2 ? distance : 0)
        }
        measure()
        if (typeof ResizeObserver === 'function') {
          const observer = new ResizeObserver(measure)
          observer.observe(box)
          observer.observe(text)
          return () => observer.disconnect()
        }
        return undefined
      }, [display.label])

      const textStyle = overflow > 0
        ? {
            display: 'inline-block',
            whiteSpace: 'nowrap',
            '--dsh-marquee-distance': overflow + 'px',
            animation: 'dsh-offline-deps-marquee ' + Math.max(4, Math.min(30, overflow / 18)) + 's ease-in-out infinite alternate',
          }
        : { whiteSpace: 'nowrap' }

      return h('td', { style: S.td },
        h('div', {
          ref: boxRef,
          className: 'dsh-offline-deps-project',
          style: S.projectBox,
          title: full,
          onClick: () => { if (full) onCopy(full) },
        }, h('span', {
          ref: textRef,
          'data-marquee': overflow > 0 ? 'true' : undefined,
          style: textStyle,
        }, display.label))
      )
    }

    function SettingsCard() {
      const [form, setForm] = React.useState(() => fromConfig(null))
      const [state, setState] = React.useState(null)
      const [status, setStatus] = React.useState('')
      const [runtimeWarnings, setRuntimeWarnings] = React.useState([])
      const [degraded, setDegraded] = React.useState('')
      const [search, setSearch] = React.useState('')
      const [visibleLimit, setVisibleLimit] = React.useState(PAGE_SIZE)
      const [table, setTable] = React.useState({ entries: [], total: 0, rawTotal: 0, uniqueTotal: 0, hasMore: false })
      const [tableLoading, setTableLoading] = React.useState(false)
      const [busy, setBusy] = React.useState(false)

      /* Inject the marquee keyframes once and remove them on unmount. */
      React.useEffect(() => {
        if (typeof document === 'undefined') return undefined
        const id = 'dsh-offline-deps-marquee-style'
        if (document.getElementById(id)) return undefined
        const style = document.createElement('style')
        style.id = id
        style.textContent = '@keyframes dsh-offline-deps-marquee { 0%, 15% { transform: translateX(0); } 85%, 100% { transform: translateX(calc(-1 * var(--dsh-marquee-distance, 0px))); } }' +
          '.dsh-offline-deps-project:hover [data-marquee] { animation-play-state: paused !important; }'
        document.head.appendChild(style)
        return () => { style.remove() }
      }, [])

      const load = React.useCallback(async () => {
        setStatus('')
        try {
          const s = await fetchState()
          setState(s)
          setRuntimeWarnings(Array.isArray(s.runtimeWarnings) ? s.runtimeWarnings : [])
          setForm(fromConfig(s.config))
        } catch (error) {
          setStatus(t('loadFail') + (error && error.message ? ' — ' + error.message : ''))
        }
      }, [t])

      const loadEntries = React.useCallback(async (q, limit) => {
        setTableLoading(true)
        try {
          const result = await postEntries(q, limit)
          setDegraded('')
          setTable({
            entries: Array.isArray(result.entries) ? result.entries : [],
            total: typeof result.total === 'number' ? result.total : 0,
            rawTotal: typeof result.rawTotal === 'number' ? result.rawTotal : 0,
            uniqueTotal: typeof result.total === 'number' ? result.total : 0,
            hasMore: result.hasMore === true,
          })
        } catch (error) {
          try {
            const s = await fetchState()
            setState(s)
            setRuntimeWarnings(Array.isArray(s.runtimeWarnings) ? s.runtimeWarnings : [])
            const filtered = filterEntriesLocal(s.entries, q)
            const available = dedupeEntriesLocal(s.entries).length
            const indexTotal = s.summary && typeof s.summary.uniqueTotal === 'number' ? s.summary.uniqueTotal : available
            const rawTotal = s.summary && typeof s.summary.total === 'number' ? s.summary.total : s.entries.length
            setTable({
              entries: filtered.slice(0, limit),
              total: filtered.length,
              rawTotal,
              uniqueTotal: indexTotal,
              hasMore: limit < filtered.length,
            })
            setDegraded(t('degraded')
              .replace('{loaded}', String(s.entries.length))
              .replace('{available}', String(available))
              .replace('{total}', String(indexTotal)))
          } catch (fallbackError) {
            setDegraded('')
            setStatus(t('loadFail') + (error && error.message ? ' — ' + error.message : ''))
          }
        } finally {
          setTableLoading(false)
        }
      }, [t])

      React.useEffect(() => { void load() }, [load])

      const firstEntriesLoad = React.useRef(true)
      React.useEffect(() => {
        const delay = firstEntriesLoad.current ? 0 : 200
        firstEntriesLoad.current = false
        const timer = setTimeout(() => {
          setVisibleLimit(PAGE_SIZE)
          void loadEntries(search.trim(), PAGE_SIZE)
        }, delay)
        return () => clearTimeout(timer)
      }, [search, loadEntries])

      const setField = (key, value) => setForm((prev) => Object.assign({}, prev, { [key]: value }))

      const save = async () => {
        setBusy(true)
        setStatus(t('saving'))
        try {
          const patch = {}
          for (const key of WRITABLE) {
            let value = form[key]
            if (BOOL_FIELDS.indexOf(key) >= 0) value = value === true
            else if (NUM_FIELDS.indexOf(key) >= 0) value = Number(value)
            else value = String(value || '')
            patch[key] = value
          }
          await postConfig(patch)
          setStatus(t('saved'))
          await load()
        } catch (error) {
          setStatus(t('saveFail') + (error && error.message ? ' — ' + error.message : ''))
        } finally {
          setBusy(false)
        }
      }

      const archive = async () => {
        setBusy(true)
        setStatus(t('archiving'))
        try {
          const result = await postArchive(true)
          setStatus(t('archived') + (result && result.result && result.result.total !== undefined ? ' — ' + result.result.total : ''))
          if (result && result.backfill) {
            setStatus(t('archived') + ' + ' + t('backfilled') + ' — ' + result.backfill.archivedDirectories + ' lockfile(s)')
            const errors = result.backfill.errors
            if (Array.isArray(errors) && errors.length > 0) setStatus((prev) => prev + ' — ' + errors[0])
          }
          if (result && Array.isArray(result.runtimeWarnings)) setRuntimeWarnings(result.runtimeWarnings)
          await load()
          await loadEntries(search.trim(), visibleLimit)
        } catch (error) {
          setStatus(t('saveFail') + (error && error.message ? ' — ' + error.message : ''))
        } finally {
          setBusy(false)
        }
      }

      const backfill = async () => {
        setBusy(true)
        setStatus(t('backfilling'))
        try {
          const result = await postBackfill()
          const data = result && result.result
          setStatus(t('backfilled') + (data ? ' — ' + data.scannedSessions + ' session(s), ' + data.archivedDirectories + ' lockfile(s)' : ''))
          if (data && Array.isArray(data.errors) && data.errors.length > 0) {
            setStatus((prev) => prev + ' — ' + data.errors[0])
          }
          if (result && Array.isArray(result.runtimeWarnings)) setRuntimeWarnings(result.runtimeWarnings)
          await load()
          await loadEntries(search.trim(), visibleLimit)
        } catch (error) {
          setStatus(t('saveFail') + (error && error.message ? ' — ' + error.message : ''))
        } finally {
          setBusy(false)
        }
      }

      const entries = table.entries
      const summary = state && state.summary ? state.summary : null
      const uniqueTotal = summary && typeof summary.uniqueTotal === 'number'
        ? summary.uniqueTotal
        : (table.uniqueTotal || table.total)
      const rawTotal = summary && typeof summary.total === 'number'
        ? summary.total
        : (table.rawTotal || uniqueTotal)
      const sessionTitles = state && state.sessionTitles && typeof state.sessionTitles === 'object' ? state.sessionTitles : {}
      const projectCell = (entry) => h(ProjectCell, {
        entry,
        titles: sessionTitles,
        onCopy: (full) => void copyText(full).then((ok) => setStatus((ok ? t('copied') : t('copyFail')) + ' ' + full)),
      })

      return h('div', { style: S.wrap },
        h('div', null,
          h('h2', { style: S.h2 }, t('title')),
          h('p', { style: S.sub }, t('subtitle')),
        ),
        runtimeWarnings.length > 0
          ? h('div', { style: S.warning },
              h('strong', null, t('warningsTitle') + ' — '),
              runtimeWarnings.map((w) => t('nodeTooOld')
                .replace('{current}', String(w.currentNode || ''))
                .replace('{required}', String(w.requiredNode || '>=22.15'))))
          : null,
        h('div', { style: S.card },
          h('h3', { style: S.cardTitle }, t('storage')),
          h('div', { style: S.row },
            h('label', { style: S.label },
              h('span', null, t('storage')),
              h('span', { style: S.hint }, t('storageHint')),
            ),
            h('input', { style: S.input, value: form.archiveRoot, onChange: (e) => setField('archiveRoot', e.target.value), placeholder: '/abs/path/to/archive' }),
          ),
          h('div', { style: S.row },
            h('label', { style: S.label },
              h('span', null, t('downloadRoot')),
              h('span', { style: S.hint }, t('downloadRootHint')),
            ),
            h('input', { style: S.input, value: form.workspaceRoot, onChange: (e) => setField('workspaceRoot', e.target.value), placeholder: '/abs/path/to/workspace' }),
          ),
          h('div', { style: S.row },
            h('label', { style: S.label }, h('span', null, t('sessionPromptName'))),
            h('input', { style: S.input, value: form.sessionPromptName, onChange: (e) => setField('sessionPromptName', e.target.value) }),
          ),
        ),
        h('div', { style: S.card },
          h('h3', { style: S.cardTitle }, t('limits')),
          ['maxFiles', 'maxDepth', 'maxFileBytes'].map((key) =>
            h('div', { style: S.row, key },
              h('label', { style: S.label }, h('span', null, key)),
              h('input', { style: S.input, type: 'number', value: form[key], onChange: (e) => setField(key, e.target.value) }),
            )
          ),
        ),
        h('div', { style: S.card },
          h('label', { style: Object.assign({}, S.check, { marginBottom: 8 }) },
            h('input', { type: 'checkbox', checked: form.enabled === true, onChange: (e) => setField('enabled', e.target.checked) }),
            h('span', null, t('enabled')),
          ),
          h('label', { style: Object.assign({}, S.check, { marginBottom: 8 }) },
            h('input', { type: 'checkbox', checked: form.autoArchive === true, onChange: (e) => setField('autoArchive', e.target.checked) }),
            h('span', null, t('autoArchive')),
          ),
          h('label', { style: S.check },
            h('input', { type: 'checkbox', checked: form.autoArchivePrompt === true, onChange: (e) => setField('autoArchivePrompt', e.target.checked) }),
            h('span', null, t('autoArchivePrompt')),
          ),
          h('div', { style: S.btnRow },
            h('button', { style: S.btn, disabled: busy, onClick: () => void save() }, busy ? t('saving') : t('save')),
            h('button', { style: S.btnGhost, disabled: busy, onClick: () => void load() }, t('reload')),
            status ? h('span', { style: S.status }, status) : null,
          ),
        ),
        h('div', { style: S.card },
          h('h3', { style: S.cardTitle }, t('index')),
          h('p', { style: S.hint }, t('indexHint')),
          h('p', { style: S.hint }, t('backfillHint')),
          h('div', { style: S.btnRow },
            h('button', { style: S.btnGhost, disabled: busy, onClick: () => void archive() }, busy ? t('archiving') : t('archive')),
            h('button', { style: S.btnGhost, disabled: busy, onClick: () => void backfill() }, busy ? t('backfilling') : t('backfill')),
            h('button', {
              style: S.btnGhost,
              disabled: busy,
              onClick: () => { void load(); void loadEntries(search.trim(), visibleLimit) },
            }, t('refresh')),
          ),
          h('div', { style: S.row },
            h('label', { style: S.label },
              h('span', null, t('search')),
              h('span', { style: S.hint }, t('searchHint')),
            ),
            h('input', { style: S.input, value: search, onChange: (e) => setSearch(e.target.value), placeholder: t('searchPlaceholder') }),
          ),
          h('div', { style: S.btnRow },
            h('span', { style: S.status }, t('showing')
              .replace('{shown}', String(entries.length))
              .replace('{total}', String(table.total))),
          ),
          summary
            ? h('div', { style: S.meta }, t('totalUnique')
              .replace('{unique}', String(uniqueTotal))
              .replace('{raw}', String(rawTotal)) + '  ·  lockfiles: ' + summary.lockfiles + '  ·  ' + t('indexFile') + ': ' + summary.indexFile)
            : null,
          degraded ? h('div', { style: S.hint }, degraded) : null,
          entries.length === 0
            ? h('div', { style: S.empty }, tableLoading ? t('loading') : (search.trim() ? t('emptySearch') : t('empty')))
            : h('table', { style: S.table },
                h('thead', null,
                  h('tr', null,
                    h('th', { style: S.th }, t('colName')),
                    h('th', { style: S.th }, t('colVersion')),
                    h('th', { style: S.th }, t('colEcosystem')),
                    h('th', { style: S.th }, t('colSource')),
                    h('th', { style: S.th }, t('colProject')),
                  )
                ),
                h('tbody', null, entries.map((entry, i) =>
                  h('tr', { key: i },
                    h('td', { style: S.td }, String(entry.name || '')),
                    h('td', { style: S.td, title: String(entry.version || '') }, String(entry.version || '').slice(0, 24)),
                    h('td', { style: S.td }, String(entry.ecosystem || '')),
                    h('td', { style: Object.assign({}, S.td, S.mono) }, String(entry.source || '')),
                    projectCell(entry),
                  )
                ))
              ),
          table.hasMore
            ? h('div', { style: S.btnRow },
                h('button', {
                  style: S.btnGhost,
                  disabled: busy || tableLoading,
                  onClick: () => {
                    const next = visibleLimit + PAGE_SIZE
                    setVisibleLimit(next)
                    void loadEntries(search.trim(), next)
                  },
                }, tableLoading ? t('loading') : t('loadMore'))
              )
            : null,
        ),
      )
    }

    function apply(ctx) {
      ctx.inject(['slots'], (slotCtx) => {
        const slots = slotCtx.get('slots')
        if (slots === undefined || slots === null || typeof slots.inject !== 'function') return
        slotCtx.effect(() => {
          const off = slots.inject('settings.section', () => slots.register(
            { name: 'settings.section', id: 'dsh-offline-deps', order: 215, label: () => 'Dependency Archive', locale: 'dsh-offline-deps' },
            () => h(SettingsCard),
          ))
          return () => { try { if (typeof off === 'function') off() } catch (_) {} }
        }, 'dsh-offline-deps: settings section')
      })
    }

    return { name: 'dsh-offline-deps', inject: [], apply }
  },
})
