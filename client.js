/**
 * DSH web-client for dsh-repro-audit.
 *
 * Registers a dedicated "Dependency Archive" section in the Settings page.
 * The card reads live state and writes config through the Host HTTP routes
 * mounted in src/host-api.ts:
 *   GET  /api/repro-audit/state
 *   POST /api/repro-audit/config
 *   POST /api/repro-audit/archive
 *   POST /api/repro-audit/backfill
 *
 * Kept deliberately dependency-free: only `react` is required, all text is
 * resolved from an inline dictionary keyed by document.documentElement.lang,
 * and styling is inline so no host CSS contract is assumed.
 */
window.__ModuleLoader__.load({
  id: 'dsh-repro-audit',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API_BASE = '/api/repro-audit'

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
        downloadRootHint: 'Workspace root that project paths are resolved against (absolute path).',
        autoArchive: 'Auto-archive after install',
        autoArchivePrompt: 'Announce index in session',
        sessionPromptName: 'Prompt section name',
        save: 'Save settings',
        saving: 'Saving…',
        saved: 'Saved',
        saveFail: 'Save failed',
        reload: 'Reload',
        index: 'Dependency index',
        indexHint: 'Dependencies archived for offline reuse.',
        refresh: 'Refresh',
        archive: 'Archive now',
        backfill: 'Backfill from sessions',
        backfillHint: 'Replay past installs recorded in session logs and copy their lockfiles into the archive, wherever they were downloaded.',
        backfilling: 'Backfilling…',
        backfilled: 'Backfilled',
        archivePath: 'Project path (relative to download location)',
        archiveLabel: 'Project label (optional)',
        archiving: 'Archiving…',
        archived: 'Archived',
        empty: 'No dependencies archived yet. Install a dependency or use "Archive now" to build the index.',
        colName: 'Name',
        colVersion: 'Version',
        colEcosystem: 'Ecosystem',
        colSource: 'Source',
        colProject: 'Project',
        total: 'Total',
        indexFile: 'Index file',
        loadFail: 'Failed to load state. Is the plugin enabled and DSH up to date?',
        enabled: 'Plugin enabled',
        limits: 'Scan limits',
      },
      zh: {
        title: '依赖归档与离线索引',
        subtitle: '配置依赖归档位置、浏览离线索引——所有更改即时保存生效。',
        storage: '归档存储位置',
        storageHint: '索引与归档 lockfile 的根目录（绝对路径）；备份副本统一平铺在其 dependencies 子目录中。',
        downloadRoot: '依赖下载位置',
        downloadRootHint: '解析项目路径所依据的工作区根目录（绝对路径）。',
        autoArchive: '安装后自动归档',
        autoArchivePrompt: '会话中提示索引',
        sessionPromptName: '提示区名称',
        save: '保存设置',
        saving: '保存中…',
        saved: '已保存',
        saveFail: '保存失败',
        reload: '重新加载',
        index: '依赖索引',
        indexHint: '已归档、可供离线复用的依赖。',
        refresh: '刷新',
        archive: '立即归档',
        backfill: '回溯会话下载',
        backfillHint: '回放会话日志中记录过的安装命令，把任意目录下载的 lockfile 拷贝一份到归档目录。',
        backfilling: '回溯中…',
        backfilled: '回溯完成',
        archivePath: '项目路径（相对下载位置）',
        archiveLabel: '项目标签（可选）',
        archiving: '归档中…',
        archived: '已归档',
        empty: '尚未归档任何依赖。安装依赖或使用「立即归档」来建立索引。',
        colName: '名称',
        colVersion: '版本',
        colEcosystem: '生态',
        colSource: '来源',
        colProject: '项目',
        total: '合计',
        indexFile: '索引文件',
        loadFail: '加载状态失败：请确认插件已启用且 DSH 为最新版本。',
        enabled: '插件已启用',
        limits: '扫描限制',
      },
    }

    function makeT() {
      let lang = 'en'
      try { lang = (document.documentElement.lang || 'en').toLowerCase() } catch (_) {}
      const dict = lang.indexOf('zh') === 0 ? DICT.zh : DICT.en
      return (key) => dict[key] !== undefined ? dict[key] : key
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

    async function postArchive(path, projectLabel, backfill) {
      const payload = {}
      if (path && path.trim()) payload.path = path.trim()
      if (projectLabel && projectLabel.trim()) payload.projectLabel = projectLabel.trim()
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
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12, marginTop: 8 },
      th: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l2, #3a3a3a)', opacity: 0.7, fontWeight: 600 },
      td: { padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l3, #333)' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 11, wordBreak: 'break-all' },
      empty: { fontSize: 13, opacity: 0.65, padding: '12px 0' },
      meta: { fontSize: 11, opacity: 0.6, marginTop: 10, fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', wordBreak: 'break-all' },
    }

    /* ---------- component ---------- */

    function SettingsCard() {
      const t = makeT()
      const [form, setForm] = React.useState(() => fromConfig(null))
      const [state, setState] = React.useState(null)
      const [status, setStatus] = React.useState('')
      const [archivePath, setArchivePath] = React.useState('')
      const [archiveLabel, setArchiveLabel] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const load = React.useCallback(async () => {
        setStatus('')
        try {
          const s = await fetchState()
          setState(s)
          setForm(fromConfig(s.config))
        } catch (error) {
          setStatus(t('loadFail') + (error && error.message ? ' — ' + error.message : ''))
        }
      }, [t])

      React.useEffect(() => { void load() }, [load])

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
          const result = await postArchive(archivePath, archiveLabel, true)
          setStatus(t('archived') + (result && result.result && result.result.total !== undefined ? ' — ' + result.result.total : ''))
          if (result && result.backfill) {
            setStatus(t('archived') + ' + ' + t('backfilled') + ' — ' + result.backfill.archivedDirectories + ' lockfile(s)')
          }
          await load()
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
          await load()
        } catch (error) {
          setStatus(t('saveFail') + (error && error.message ? ' — ' + error.message : ''))
        } finally {
          setBusy(false)
        }
      }

      const entries = state && Array.isArray(state.entries) ? state.entries : []
      const summary = state && state.summary ? state.summary : null

      return h('div', { style: S.wrap },
        h('div', null,
          h('h2', { style: S.h2 }, t('title')),
          h('p', { style: S.sub }, t('subtitle')),
        ),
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
          h('div', { style: S.row, key: 'archive-path' },
            h('label', { style: S.label }, h('span', null, t('archivePath'))),
            h('input', { style: S.input, value: archivePath, onChange: (e) => setArchivePath(e.target.value), placeholder: '.' }),
          ),
          h('div', { style: S.row, key: 'archive-label' },
            h('label', { style: S.label }, h('span', null, t('archiveLabel'))),
            h('input', { style: S.input, value: archiveLabel, onChange: (e) => setArchiveLabel(e.target.value) }),
          ),
          h('div', { style: S.btnRow },
            h('button', { style: S.btnGhost, disabled: busy, onClick: () => void archive() }, busy ? t('archiving') : t('archive')),
            h('button', { style: S.btnGhost, disabled: busy, onClick: () => void backfill() }, busy ? t('backfilling') : t('backfill')),
            h('button', { style: S.btnGhost, disabled: busy, onClick: () => void load() }, t('refresh')),
          ),
          summary
            ? h('div', { style: S.meta }, t('total') + ': ' + summary.total + '  ·  lockfiles: ' + summary.lockfiles + '  ·  ' + t('indexFile') + ': ' + summary.indexFile)
            : null,
          entries.length === 0
            ? h('div', { style: S.empty }, t('empty'))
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
                    h('td', { style: S.td }, String(entry.project || '')),
                  )
                ))
              ),
        ),
      )
    }

    function apply(ctx) {
      ctx.inject(['slots'], (slotCtx) => {
        const slots = slotCtx.get('slots')
        if (slots === undefined || slots === null || typeof slots.inject !== 'function') return
        slotCtx.effect(() => {
          const off = slots.inject('settings.section', () => slots.register(
            { name: 'settings.section', id: 'dsh-repro-audit', order: 215, label: () => 'Dependency Archive', locale: 'dsh-repro-audit' },
            () => h(SettingsCard),
          ))
          return () => { try { if (typeof off === 'function') off() } catch (_) {} }
        }, 'dsh-repro-audit: settings section')
      })
    }

    return { name: 'dsh-repro-audit', inject: [], apply }
  },
})
