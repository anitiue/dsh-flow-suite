window.__ModuleLoader__.load({
  id: 'dsh-flow-board',
  factory: function (require) {
    var React = require('react')
    var ui = require('@deepseek-ai/dsh-client-ui-primitives')
    var h = React.createElement
    var PANEL_ID = 'flow-board'
    var NS = 'flow-board'
    var DICT = { zh: { title: '流程看板' }, en: { title: 'Flow board' } }

    function SidebarIcon(props) {
      return h(ui.IconFolderOpenOutlineMedium, { size: props && props.size || 16 })
    }

    function MainPanel() {
      var React = require('react')
      var state = React.useState(false)
      var failed = state[0]
      var setFailed = state[1]
      var frameRef = React.useRef(null)
      var readyRef = React.useRef(false)
      var loadTimerRef = React.useRef(null)
      var readyTimerRef = React.useRef(null)
      React.useEffect(function () {
        function clearTimers() {
          clearTimeout(loadTimerRef.current)
          clearTimeout(readyTimerRef.current)
          loadTimerRef.current = null
          readyTimerRef.current = null
        }
        function startReadyTimeout() {
          clearTimers()
          readyTimerRef.current = setTimeout(function () { if (!readyRef.current) setFailed(true) }, 3000)
        }
        function startLoadGrace() {
          clearTimers()
          loadTimerRef.current = setTimeout(function () { if (!readyRef.current) setFailed(true) }, 8000)
        }
        function onMessage(event) {
          if (event.source === frameRef.current?.contentWindow && event.data?.type === 'flow-board-ready') {
            readyRef.current = true
            clearTimers()
            setFailed(false)
          }
        }
        function onLoad() { startReadyTimeout() }
        window.addEventListener('message', onMessage)
        frameRef.current?.addEventListener('load', onLoad)
        startLoadGrace()
        return function () { clearTimers(); window.removeEventListener('message', onMessage); frameRef.current?.removeEventListener('load', onLoad) }
      }, [])
      function retry() {
        readyRef.current = false
        clearTimeout(loadTimerRef.current)
        clearTimeout(readyTimerRef.current)
        setFailed(false)
        loadTimerRef.current = setTimeout(function () { if (!readyRef.current) setFailed(true) }, 8000)
        if (frameRef.current) frameRef.current.src = '/api/flow-board/page?retry=' + Date.now()
      }
      return h('div', { style: { position: 'relative', display: 'flex', flexDirection: 'column', boxSizing: 'border-box', width: '100%', height: '100%', minHeight: 'calc(100vh - var(--dsh-frame-top-clearance, 48px))', paddingTop: 'var(--dsh-frame-top-clearance, 48px)' } },
        h('iframe', { ref: frameRef, title: '流程看板', src: '/api/flow-board/page', style: { flex: '1 1 auto', minHeight: 0, width: '100%', display: 'block', border: 0 } }),
        failed && h('div', { role: 'alert', style: { position: 'absolute', inset: 'var(--dsh-frame-top-clearance, 48px) 0 0', zIndex: 2, display: 'grid', placeContent: 'center', gap: 16, background: 'var(--dsw-alias-bg-primary, #fff)', color: 'var(--dsw-alias-label-primary, #222)', textAlign: 'center' } },
          h('div', null, '看板页面加载失败，请刷新页面后再试；若反复失败，请用新的启动链接重新打开'),
          h('button', { type: 'button', onClick: retry }, '重试')))
    }

    function apply(ctx) {
      ctx.effect(function () { return ctx.locale.register(NS, DICT) }, 'flow-board: dictionaries')
      var t = ctx.locale.bind(NS)
      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: function () { return t('title') }, locale: NS }, SidebarIcon)
      })
      ctx.slots.inject('main', function () {
        return ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, MainPanel)
      })
    }

    return { apply: apply, inject: ['slots', 'locale'] }
  },
})
