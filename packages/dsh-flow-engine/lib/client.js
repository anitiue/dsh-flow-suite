window.__ModuleLoader__.load({
  id: 'dsh-flow-engine',
  factory: function (require) {
    var React = require('react')
    var h = React.createElement
    var PANEL_ID = 'flow-engine-models'
    var NS = 'flow-engine'
    var API = '/api/flow-engine/model'
    var SEP = '\u0000'
    var CLEAR = '__follow_definition__'

    var DICT = {
      zh: {
        nav: '流程模型',
        title: '流程模型',
        intro: '改的是每个环节派发用哪个模型，不动步骤和验收内容。改完只对新开的单生效。',
        step: '环节',
        agent: '角色',
        effective: '派发模型',
        status: '状态',
        overrideTag: '已覆盖',
        definedTag: '定义值',
        follow: '跟随定义',
        running: '有 {n} 个运行中的单仍用旧定义，不受这次改动影响。',
        saved: '已保存，新开的单会按新模型派发。',
        cleared: '已恢复成定义里的模型。',
        defaultModel: '未指定（用主模型）',
        noRoute: '这环节不派子代理，无需设置',
        catalogMissing: '暂时读不到你录入的模型清单，下面只显示当前值；稍后刷新可恢复。',
        allowMissing: '未放行',
        allowMissingTip: '这个模型不在子代理放行清单里：普通派发会被拒，只有走 workflow 派发能过，两条路结果不一致。建议先到「模型」设置里放行。',
        empty: '没有读到任何流程定义。',
        retry: '重新读取',
        failed: '读取失败',
        updatedAt: '改动时间',
        allowNote: '「未放行」指不在子代理放行清单里。放行清单改在 DSH 配置里，改完要重启 DSH 并新开会话才真正生效，这页的标记只反映配置文件当前内容。',
      },
      en: {
        nav: 'Flow models',
        title: 'Flow models',
        intro: 'Changes which model each step dispatches to. Steps and acceptance are untouched. New orders only.',
        step: 'Step',
        agent: 'Role',
        effective: 'Model',
        status: 'Status',
        overrideTag: 'overridden',
        definedTag: 'default',
        follow: 'Follow definition',
        running: '{n} running order(s) still use the old definition.',
        saved: 'Saved. New orders will use the new model.',
        cleared: 'Restored to the definition value.',
        defaultModel: 'Unspecified (main model)',
        noRoute: 'No subagent dispatch, nothing to set',
        catalogMissing: 'Model catalog unavailable; showing current values only.',
        allowMissing: 'not allowed',
        allowMissingTip: 'Not in the subagent allowlist: plain dispatch is rejected, only the workflow path works.',
        empty: 'No flow definitions found.',
        retry: 'Reload',
        failed: 'Failed to load',
        updatedAt: 'changed at',
        allowNote: 'Not allowed = missing from the subagent allowlist. Allowlist edits take effect after restarting DSH and starting a new session.',
      },
    }

    // 自带一套配色，不依赖宿主的 CSS 变量是否在当前层级可解析：
    // 变量缺失时用 #fff 兜底，在深色主题下就会变成「白底白字」。
    var PALETTE = {
      light: {
        bg: '#ffffff', soft: '#f4f5f7', text: '#1b1f24', muted: '#5b6672', line: '#dcdfe4',
        accent: '#2563eb', okBg: '#e6f4ea', okText: '#186b36', warnBg: '#fdf1d4', warnText: '#7a5600',
        errBg: '#fdecec', errText: '#a32323', field: '#ffffff',
      },
      dark: {
        bg: '#1e2124', soft: '#282b2f', text: '#f0f2f4', muted: '#adb4bc', line: '#3b4046',
        accent: '#8ab4ff', okBg: '#1c3527', okText: '#9fdcb4', warnBg: '#3a3114', warnText: '#f2d98c',
        errBg: '#3a1f1f', errText: '#f3aaaa', field: '#2a2e33',
      },
    }

    function parseRgb(value) {
      var match = String(value || '').match(/rgba?\(([^)]+)\)/)
      if (!match) return null
      var parts = match[1].split(/[,/\s]+/).filter(Boolean).map(Number)
      if (parts.length < 3 || parts.slice(0, 3).some(function (n) { return !Number.isFinite(n) })) return null
      return parts.slice(0, 3)
    }

    function luminance(rgb) { return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 }

    function detectAppearance() {
      try {
        var root = document.documentElement
        var declared = String(root.getAttribute('data-theme') || (root.dataset && root.dataset.theme) || '')
        var classes = String(root.className || '')
        var hint = declared + ' ' + classes
        if (/dark/i.test(hint)) return 'dark'
        if (/light/i.test(hint)) return 'light'
        var style = window.getComputedStyle(root)
        var background = parseRgb(style.backgroundColor) || parseRgb(style.getPropertyValue('--dsw-alias-bg-primary'))
        if (background) return luminance(background) < 0.5 ? 'dark' : 'light'
      } catch (error) { /* 读不到就退回系统偏好 */ }
      try {
        if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
      } catch (error) { /* 无 matchMedia 时按浅色 */ }
      return 'light'
    }

    /** 跟随宿主主题：切主题时（属性/样式变化、系统偏好变化）重新取色。 */
    function useAppearance() {
      var state = React.useState(detectAppearance)
      var appearance = state[0]
      var setAppearance = state[1]
      React.useEffect(function () {
        function sync() { setAppearance(detectAppearance()) }
        sync()
        var observer = null
        try {
          observer = new MutationObserver(sync)
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
        } catch (error) { /* 宿主不支持时只靠 media 监听 */ }
        var media = null
        try { media = window.matchMedia('(prefers-color-scheme: dark)'); media.addEventListener('change', sync) } catch (error) { /* 忽略 */ }
        var timer = setInterval(sync, 2000)
        return function () {
          clearInterval(timer)
          if (observer) observer.disconnect()
          try { if (media) media.removeEventListener('change', sync) } catch (error) { /* 忽略 */ }
        }
      }, [])
      return appearance
    }

    function routeValue(provider, model) { return provider && model ? provider + SEP + model : '' }
    function parseRoute(value) {
      var at = value.indexOf(SEP)
      return at < 0 ? null : { provider: value.slice(0, at), model: value.slice(at + 1) }
    }

    function badge(text, tone, colors, title) {
      var palette = tone === 'ok' ? { bg: colors.okBg, fg: colors.okText }
        : tone === 'warn' ? { bg: colors.warnBg, fg: colors.warnText }
          : tone === 'err' ? { bg: colors.errBg, fg: colors.errText }
            : { bg: colors.soft, fg: colors.muted }
      return h('span', {
        title: title,
        style: {
          display: 'inline-block', padding: '2px 9px', borderRadius: 999, fontSize: 12, lineHeight: '18px',
          background: palette.bg, color: palette.fg, whiteSpace: 'nowrap', border: '1px solid transparent',
        },
      }, text)
    }

    function StepRow(props) {
      var step = props.step
      var override = props.override
      var colors = props.colors
      var catalog = props.catalog
      var allowlist = props.allowlist
      var busy = props.busy
      var t = props.t
      var target = props.target
      var current = override || { provider: step.provider, model: step.model }
      var overridden = Boolean(override)
      var allowed = null
      if (Array.isArray(allowlist) && current.provider) {
        allowed = allowlist.some(function (item) { return item.provider === current.provider && item.model === current.model })
      }
      var optionValue = overridden ? routeValue(current.provider, current.model) : CLEAR
      var options = []
      var listed = false
      catalog.forEach(function (group) {
        group.models.forEach(function (model) { if (group.provider === current.provider && model === current.model) listed = true })
      })
      if (overridden && current.provider && !listed) {
        options.push(h('option', { key: 'current', value: routeValue(current.provider, current.model) },
          String(current.provider) + ' / ' + String(current.model) + '（当前）'))
      }
      catalog.forEach(function (group) {
        if (!group.models.length) return
        options.push(h('optgroup', { key: group.provider, label: group.provider + '（' + group.models.length + '）' },
          group.models.map(function (model) {
            return h('option', { key: group.provider + '/' + model, value: routeValue(group.provider, model) },
              group.provider + ' / ' + model)
          })))
      })
      var selectStyle = {
        width: '100%', minWidth: 180, boxSizing: 'border-box', padding: '6px 8px', borderRadius: 8,
        border: '1px solid ' + (overridden ? colors.accent : colors.line),
        background: colors.field, color: colors.text, fontSize: 13, fontFamily: 'inherit',
      }
      return h('tr', { style: { borderTop: '1px solid ' + colors.line } },
        h('td', { style: { padding: '12px' } },
          h('div', { style: { fontSize: 14, fontWeight: 600, color: colors.text, lineHeight: 1.4 } }, step.name),
          h('div', { style: { fontSize: 11, color: colors.muted, marginTop: 2 } }, step.id)),
        h('td', { style: { padding: '12px', whiteSpace: 'nowrap', color: colors.muted, fontSize: 13 } }, step.agent),
        h('td', { style: { padding: '12px' } },
          step.editable
            ? h('select', {
              value: optionValue,
              disabled: busy,
              onChange: function (event) { props.onPick(event.target.value, target) },
              style: selectStyle,
            },
            h('option', { value: CLEAR }, step.model ? t('follow') + ': ' + step.provider + ' / ' + step.model : t('defaultModel')),
            options)
            : h('span', { style: { color: colors.muted, fontSize: 12 } }, t('noRoute'))),
        h('td', { style: { padding: '12px', whiteSpace: 'nowrap' } },
          !step.editable ? h('span', { style: { color: colors.muted } }, '—')
            : overridden
              ? h('span', { title: override.updatedAt ? t('updatedAt') + ' ' + new Date(override.updatedAt).toLocaleString() : undefined },
                badge(t('overrideTag'), 'ok', colors))
              : badge(t('definedTag'), 'mute', colors),
          allowed === false
            ? h('div', { style: { marginTop: 6 } }, badge(t('allowMissing'), 'warn', colors, t('allowMissingTip')))
            : null))
    }

    function FlowModelSettings(props) {
      var t = props.t
      var appearance = useAppearance()
      var colors = PALETTE[appearance] || PALETTE.light
      var dataState = React.useState(null)
      var data = dataState[0]
      var setData = dataState[1]
      var errorState = React.useState(null)
      var error = errorState[0]
      var setError = errorState[1]
      var busyState = React.useState(false)
      var busy = busyState[0]
      var setBusy = busyState[1]
      var noteState = React.useState(null)
      var note = noteState[0]
      var setNote = noteState[1]

      function load() {
        setError(null)
        return fetch(API, { credentials: 'same-origin' })
          .then(function (response) { return response.json().then(function (body) { return { ok: response.ok, body: body } }) })
          .then(function (result) {
            if (!result.ok) throw new Error((result.body && result.body.error) || 'HTTP')
            setData(result.body)
          })
          .catch(function (failure) { setError(String((failure && failure.message) || failure)) })
      }

      React.useEffect(function () { load() }, [])

      function pick(value, target) {
        var clearing = value === CLEAR
        var picked = clearing ? null : parseRoute(value)
        if (!clearing && !picked) return
        setBusy(true)
        setNote(null)
        fetch(API, {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            flowId: target.flowId,
            stepId: target.stepId,
            provider: picked ? picked.provider : null,
            model: picked ? picked.model : null,
          }),
        })
          .then(function (response) { return response.json().then(function (body) { return { ok: response.ok, body: body } }) })
          .then(function (result) {
            if (!result.ok) throw new Error((result.body && result.body.error) || 'HTTP')
            setData(result.body)
            setNote(clearing ? t('cleared') : t('saved'))
          })
          .catch(function (failure) { setError(String((failure && failure.message) || failure)) })
          .finally(function () { setBusy(false) })
      }

      var shell = { padding: '20px 24px 40px', background: colors.bg, color: colors.text, fontFamily: 'inherit', minHeight: '100%', boxSizing: 'border-box' }

      if (error) {
        return h('div', { style: shell },
          h('div', { style: { padding: '10px 12px', borderRadius: 8, background: colors.errBg, color: colors.errText, fontSize: 13, marginBottom: 12 } },
            t('failed') + '：' + error),
          h('button', {
            type: 'button', onClick: load,
            style: { padding: '6px 14px', borderRadius: 8, border: '1px solid ' + colors.line, background: colors.soft, color: colors.text, cursor: 'pointer', fontFamily: 'inherit' },
          }, t('retry')))
      }
      if (!data) return h('div', { style: shell }, h('span', { style: { color: colors.muted } }, '…'))

      var runningTotal = 0
      Object.keys(data.running || {}).forEach(function (key) { runningTotal += data.running[key] || 0 })

      return h('div', { style: shell },
        h('div', { style: { fontSize: 20, fontWeight: 700, marginBottom: 8 } }, t('title')),
        h('div', { style: { fontSize: 13, color: colors.muted, lineHeight: 1.7, marginBottom: 14 } }, t('intro')),
        runningTotal > 0
          ? h('div', {
            style: { padding: '10px 12px', borderRadius: 8, background: colors.warnBg, color: colors.warnText, fontSize: 13, lineHeight: 1.6, marginBottom: 14 },
          }, t('running').replace('{n}', String(runningTotal)))
          : null,
        data.catalogError
          ? h('div', { style: { padding: '10px 12px', borderRadius: 8, background: colors.soft, color: colors.muted, fontSize: 12, marginBottom: 14 } }, t('catalogMissing'))
          : null,
        Array.isArray(data.allowlist)
          ? h('div', { style: { fontSize: 12, color: colors.muted, lineHeight: 1.7, marginBottom: 14 } }, t('allowNote'))
          : null,
        note ? h('div', { style: { fontSize: 13, color: colors.okText, marginBottom: 10 } }, note) : null,
        (data.errors || []).length
          ? h('div', { style: { padding: '10px 12px', borderRadius: 8, background: colors.errBg, color: colors.errText, fontSize: 12, marginBottom: 14 } }, data.errors.join(' · '))
          : null,
        !data.flows.length
          ? h('div', { style: { color: colors.muted, fontSize: 13 } }, t('empty'))
          : data.flows.map(function (flow) {
            return h('section', { key: flow.flow_id, style: { marginBottom: 24 } },
              h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 8 } },
                h('div', { style: { fontSize: 15, fontWeight: 700, color: colors.text } }, flow.name),
                badge(flow.flow_id + ' · v' + flow.version, 'mute', colors)),
              h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 13, background: colors.bg, border: '1px solid ' + colors.line, borderRadius: 10, overflow: 'hidden' } },
                h('thead', null, h('tr', { style: { background: colors.soft, textAlign: 'left' } },
                  h('th', { style: { padding: '9px 12px', fontWeight: 500, fontSize: 12, color: colors.muted } }, t('step')),
                  h('th', { style: { padding: '9px 12px', fontWeight: 500, fontSize: 12, color: colors.muted, whiteSpace: 'nowrap' } }, t('agent')),
                  h('th', { style: { padding: '9px 12px', fontWeight: 500, fontSize: 12, color: colors.muted } }, t('effective')),
                  h('th', { style: { padding: '9px 12px', fontWeight: 500, fontSize: 12, color: colors.muted, whiteSpace: 'nowrap' } }, t('status')))),
                h('tbody', null, flow.steps.map(function (step) {
                  return h(StepRow, {
                    key: flow.flow_id + '/' + step.id,
                    step: step,
                    override: data.overrides ? data.overrides[flow.flow_id + '/' + step.id] : null,
                    colors: colors,
                    catalog: data.catalog || [],
                    allowlist: data.allowlist,
                    busy: busy,
                    t: t,
                    target: { flowId: flow.flow_id, stepId: step.id },
                    onPick: pick,
                  })
                }))))
            })
      )
    }

    function apply(ctx) {
      ctx.effect(function () { return ctx.locale.register(NS, DICT) }, 'flow-engine: dictionaries')
      var t = ctx.locale.bind(NS)
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: PANEL_ID,
          order: 46,
          label: function () { return t('nav') },
          locale: NS,
        }, function () { return h(FlowModelSettings, { t: t }) })
      })
    }

    return { apply: apply, inject: ['slots', 'locale'] }
  },
})
