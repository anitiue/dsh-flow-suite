import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSnapshot, directoryName, isSameOriginRequest, normalizePath, parseProjects, refreshTargets, statusOf, writeSnapshotAtomic, renderBoardPage, apply } from '../lib/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const defaultWorkspace = path.resolve(repoRoot, '..')
const passedGroups = new Set()
const failedGroups = new Set()
function test(name, fn, group = name) { try { fn(); passedGroups.add(group); console.log(`PASS ${name}`) } catch (error) { failedGroups.add(group); console.error(`FAIL ${name}\n${error.stack}`); process.exitCode = 1 } }
async function testAsync(name, fn, group = name) { try { await fn(); passedGroups.add(group); console.log(`PASS ${name}`) } catch (error) { failedGroups.add(group); console.error(`FAIL ${name}\n${error.stack}`); process.exitCode = 1 } }
const flow = { steps: [{ id: 'a', isFinal: false }, { id: 'last', isFinal: true }] }
test('statusOf: completed', () => assert.equal(statusOf({ status: 'completed' }, flow), 'completed'), 'status derivation')
test('statusOf: archived', () => assert.equal(statusOf({ status: 'archived' }, flow), 'completed'), 'status derivation')
test('statusOf: paused', () => assert.equal(statusOf({ status: 'paused', currentStepId: 'a' }, flow), 'paused'), 'status derivation')
test('statusOf: signed waiting', () => assert.equal(statusOf({ status: 'running', currentStepId: 'a', signedSteps: ['a'] }, flow), 'signed_waiting'), 'status derivation')
test('statusOf: waiting', () => assert.equal(statusOf({ status: 'running', currentStepId: 'a' }, flow), 'waiting'), 'status derivation')
test('statusOf: acceptance', () => assert.equal(statusOf({ status: 'running', currentStepId: 'last' }, flow), 'acceptance'), 'status derivation')
test('path association normalization', () => { assert.equal(normalizePath('C:\\Users\\PROJECT\\'), 'c:/users/project'); assert.equal(directoryName('C:\\Docs\\Project\\'), 'project') }, 'path normalization')
test('same-origin rejects forged origin', () => assert.equal(isSameOriginRequest({ headers: { host: '127.0.0.1:55864', origin: 'https://attacker.example' }, socket: { remoteAddress: '127.0.0.1' } }), false), 'route security')
test('same-origin accepts matching local origin', () => assert.equal(isSameOriginRequest({ headers: { host: '127.0.0.1:55864', origin: 'http://127.0.0.1:55864' }, socket: { remoteAddress: '127.0.0.1' } }), true), 'route security')
const header = '| 项目 | 版本 | 是什么/用途 | 后续开发路径 | 待优化 / 开发事项 | 文档位置 |'
const row = (i) => `| 项目${i} | 0.${i} | 功能描述 | 后续步骤 | 待优化项 | C:\\work\\项目${i} |`
const table = `## 分组\n${header}\n|---|---|---|---|---|---|\n${Array.from({ length: 30 }, (_, i) => row(i)).join('\n')}`
test('six-column parser reads 30 projects', () => { const result = parseProjects(table); assert.equal(result.projects.length, 30); assert.equal(result.projects[0].name, '项目0'); assert.equal(parseProjects(table).projects.length, 30) }, 'six-column and row parsing')
test('invalid project header error names expected and actual columns', () => assert.throws(() => parseProjects(table.replace('待优化 / 开发事项', '其他列')), (error) => /待优化/.test(error.message) && /其他列/.test(error.message)), 'header validation')
test('placeholder rows are not projects, usable sections keep their rows', () => {
  const md = ['## 一、开发中', header, '|---|---|---|---|---|---|', row(1), '', '## 二、已交付 · 待实测', header, '|---|---|---|---|---|---|', '| （暂无） | — | — | — | — | — |', '', '## 三、已完成', header, '|---|---|---|---|---|---|', row(2)].join('\n')
  const result = parseProjects(md)
  assert.deepEqual(result.projects.map((project) => project.name), ['项目1', '项目2'])
  assert.deepEqual(result.projects.map((project) => project.section), ['一、开发中', '三、已完成'])
  assert.equal(result.projectsSkippedRows, 0)
}, 'placeholder rows')
test('header sections such as 状态口径 are ignored entirely', () => {
  const md = ['## 状态口径', '| 阶段 | 含义 |', '|---|---|', '| 开发中 | 在写 |', '', '## 一、开发中', header, '|---|---|---|---|---|---|', row(3)].join('\n')
  const result = parseProjects(md)
  assert.equal(result.projects.length, 1)
  assert.equal(result.projects[0].name, '项目3')
}, 'non-table sections')
test('theme palettes define every semantic token for light and dark', () => {
  const css = fs.readFileSync(path.join(repoRoot, 'lib/page/board.css'), 'utf8')
  const tokenNames = ['--fb-t1', '--fb-t2', '--fb-t3', '--fb-em', '--fb-bg', '--fb-card', '--fb-b1', '--fb-b2', '--fb-row', '--fb-hover', '--fb-empty', '--fb-sel-bg', '--fb-sel-fg', '--fb-sel-b', '--st-running', '--st-waiting', '--st-acceptance', '--st-paused', '--st-done', '--st-error']
  for (const theme of ['light', 'dark']) {
    const block = css.match(new RegExp(`html\\[data-theme="${theme}"\\]\\s*\\{([^}]+)\\}`))?.[1] || ''
    assert.ok(block, `${theme} palette exists`)
    for (const token of tokenNames) assert.match(block, new RegExp(`${token}:\\s*var\\(--fb-parent-[\\w-]+,\\s*[^)]+\\)`), `${theme} ${token} fallback`)
  }
  assert.doesNotMatch(css, /data-theme-preference/)
}, 'complete light/dark palettes')
test('host shim normalizes relative and full API routes', async () => {
  const shim = fs.readFileSync(path.join(repoRoot, 'lib/page/host-shim.js'), 'utf8')
  const vm = await import('node:vm')
  const requests = []
  const context = {
    document: { documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } } },
    window: { parent: { document: { documentElement: { dataset: { theme: 'light' } } }, getComputedStyle: () => ({ getPropertyValue: () => '' }) }, matchMedia: () => ({ matches: false, addEventListener() {} }) },
    MutationObserver: class { observe() {} },
    fetch: async (url, options) => { requests.push({ url, options }); return { ok: true, json: async () => ({}) } },
    console, Set, Object, String,
  }
  vm.runInNewContext(shim.replace('export const THEME_VARIABLES', 'const THEME_VARIABLES').replace('export function createHostUi', 'function createHostUi') + '\nglobalThis.__createHostUi = createHostUi', context)
  const api = context.__createHostUi().api
  await api.fetch('/snapshot')
  await api.fetch('/api/flow-board/snapshot')
  const snapshotUrls = requests.map(({ url }) => url).filter((url) => url.includes('snapshot'))
  assert.equal(snapshotUrls[0], '/api/flow-board/snapshot')
  assert.equal(snapshotUrls[1], snapshotUrls[0])
  assert.ok(!snapshotUrls[1].includes('/api/flow-board/api/flow-board'))
}, 'API route normalization')
test('board API call sites resolve to canonical URLs', () => {
  const board = fs.readFileSync(path.join(repoRoot, 'lib/page/board.mjs'), 'utf8')
  const calls = [...board.matchAll(/hana\.api\.fetch\([\"']([^\"']+)[\"']/g)].map((match) => match[1])
  assert.deepEqual(calls, ['/prefs', '/prefs', '/snapshot'])
  const resolve = (route) => route.startsWith('/api/flow-board/') ? route : `/api/flow-board/${route.replace(/^\/+/, '')}`
  assert.deepEqual(calls.map(resolve), ['/api/flow-board/prefs', '/api/flow-board/prefs', '/api/flow-board/snapshot'])
}, 'API route normalization')
test('host shim uses parent-only inline variables across preference and host modes', async () => {
  const shim = fs.readFileSync(path.join(repoRoot, 'lib/page/host-shim.js'), 'utf8')
  assert.match(shim, /window\.parent\.getComputedStyle\(root\)/)
  assert.match(shim, /parentStyle|style\.getPropertyValue\(source\)/)
  assert.match(shim, /window\.matchMedia\('\(prefers-color-scheme: dark\)'\)/)
  assert.match(shim, /root\.dataset\.themeSource = preference/)
  assert.doesNotMatch(shim, /setProperty\(['"]--fb-(?!parent-)/)
  const vm = await import('node:vm')
  const aliases = ['--dsw-alias-bg-primary', '--dsw-alias-bg-secondary', '--dsw-alias-bg-tertiary', '--dsw-alias-border-l', '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary', '--dsw-alias-brand-primary', '--dsw-alias-state-success-primary', '--dsw-alias-state-warn-primary', '--dsw-alias-state-error-primary', '--dsw-alias-interactive-bg-hover']
  for (const parentMode of ['light', 'dark']) for (const preference of ['follow', 'light', 'dark']) {
    const written = new Map()
    const removed = []
    const root = { dataset: {}, style: { setProperty: (key, value) => written.set(key, value), removeProperty: (key) => { written.delete(key); removed.push(key) } } }
    const parentRoot = { dataset: { theme: parentMode }, className: '' }
    const parentStyle = { getPropertyValue: (key) => `${parentMode}-${key}` }
    const listeners = []
    const context = { document: { documentElement: root }, window: { parent: { document: { documentElement: parentRoot }, getComputedStyle: () => parentStyle }, matchMedia: () => ({ matches: parentMode === 'dark', addEventListener() {} }) }, MutationObserver: class { observe() {} }, fetch: async () => ({ ok: true, json: async () => ({ themePreference: preference }) }), console, Set, Object, String }
    vm.runInNewContext(shim.replace('export const THEME_VARIABLES', 'const THEME_VARIABLES').replace('export function createHostUi', 'function createHostUi') + '\nglobalThis.__createHostUi = createHostUi', context)
    const ui = context.__createHostUi()
    ui.theme.setPreference(preference)
    const actualMode = preference === 'follow' ? parentMode : preference
    assert.equal(root.dataset.theme, actualMode, `${preference} under ${parentMode} chooses palette`)
    assert.equal(root.dataset.themeSource, preference)
    assert.deepEqual([...written.keys()], preference === 'follow' ? aliases.map((_, index) => `--fb-parent-${['bg', 'card', 'row', 'border', 'label-primary', 'label-secondary', 'label-tertiary', 'brand', 'success', 'warning', 'error', 'hover'][index]}`) : [])
    for (const key of written.keys()) assert.ok(key.startsWith('--fb-parent-'), `only parent namespace inline: ${key}`)
    assert.equal(removed.length, 12)
  }
}, 'host preference × parent mode')
test('watch targets include engine and knowledge sources with 60-second fallback', () => {
  const targets = refreshTargets('ENGINE')
  for (const fragment of ['flows', 'orders', 'archive', 'bindings.json', 'projects.md']) assert.ok(targets.some((target) => target.endsWith(fragment)), fragment)
  assert.match(fs.readFileSync(path.join(repoRoot, 'lib/index.js'), 'utf8'), /setInterval\(\(\) => void refresh\(\)\.catch\(\(\) => \{\}\), 60000\)/)
  const source = fs.readFileSync(path.join(repoRoot, 'lib/index.js'), 'utf8')
  assert.match(source, /path\.join\(resolvePluginData\(\), 'flow-board'\)/)
  assert.doesNotMatch(source, /(?:writeFile|rename|unlink|mkdir)\([^\n]*(?:flow-engine|projects.md)/)
  assert.doesNotMatch(source, /writeFileSync|appendFile|rmSync/)
}, 'file refresh')
await testAsync('client registration contract', async () => {
  const source = fs.readFileSync(path.join(repoRoot, 'lib/client.js'), 'utf8')
  let plugin
  const fakeWindow = { __ModuleLoader__: { load(definition) { plugin = definition.factory((id) => id === 'react' ? { createElement: (...args) => ({ args }) } : { IconFolderOpenOutlineMedium: () => null }) } } }
  const originalWindow = globalThis.window
  globalThis.window = fakeWindow
  try { await import(`${pathToFileURL(path.join(repoRoot, 'lib/client.js')).href}?test=${Date.now()}`) } finally { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow }
  const registrations = []; const injections = []; const cleanups = []
  if (plugin && typeof plugin.then === 'function') plugin = await plugin
  const ctx = { effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup) }, locale: { register(namespace, dictionary) { registrations.push({ namespace, dictionary }); return () => {} }, bind() { return (key) => key } }, slots: { inject(name, factory) { injections.push({ name, factory }) }, register(descriptor, component) { registrations.push({ descriptor, component }); return () => {} } } }
  assert.deepEqual(plugin.inject, ['slots', 'locale'])
  plugin.apply(ctx)
  const main = injections.find((entry) => entry.name === 'main')
  const sidebar = injections.find((entry) => entry.name === 'sidebar.panellist')
  assert.ok(sidebar); assert.ok(main)
  sidebar.factory(); main.factory()
  const entry = registrations.find((entry) => entry.descriptor?.name === 'sidebar.panellist').descriptor
  const panel = registrations.find((entry) => entry.descriptor?.name === 'main').descriptor
  assert.equal(entry.id, 'flow-board'); assert.equal(panel.key, entry.id)
  assert.equal(registrations[0].dictionary.zh.title, '流程看板'); assert.equal(registrations[0].dictionary.en.title, 'Flow board')
  assert.equal(cleanups.length, 1)
}, 'client registration contract')
async function createPanelHarness() {
  const timers = new Map(); const messages = new Map(); const frameListeners = new Map()
  let timerId = 0; let failed = false; let stateInitialized = false; let setFailedState; let retryHandler; let retryButton; let cleanup; let pendingEffect; let plugin; let PanelComponent; let activeFrameListeners; let currentFrame
  const frame = { contentWindow: {}, src: '' }
  activeFrameListeners = frameListeners
  const fakeEventWindow = { addEventListener: (name, fn) => messages.set(name, fn), removeEventListener: (name) => messages.delete(name) }
  const React = {
    useState(initial) { if (!stateInitialized) { failed = initial; stateInitialized = true }; setFailedState = (value) => { failed = value }; return [failed, setFailedState] },
    useRef(initial) { return { current: initial } },
    createElement(type, props, ...children) { const node = { type, props: props || {}, children }; if (node.props.ref && node.type === 'iframe') { if (!currentFrame) currentFrame = { ...frame, addEventListener: (name, fn) => activeFrameListeners.set(name, fn), removeEventListener: (name) => activeFrameListeners.delete(name) }; node.props.ref.current = currentFrame }; if (type === 'button') { retryHandler = node.props.onClick; retryButton = node }; return node },
    useEffect(fn) { pendingEffect = fn },
  }
  const originalWindow = globalThis.window; const originalSetTimeout = globalThis.setTimeout; const originalClearTimeout = globalThis.clearTimeout
  globalThis.window = { __ModuleLoader__: { load(definition) { plugin = { definition, require: (id) => id === 'react' ? React : { IconFolderOpenOutlineMedium: () => null } } } } }
  globalThis.setTimeout = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id }
  globalThis.clearTimeout = (id) => timers.delete(id)
  try {
    await import(`${pathToFileURL(path.join(repoRoot, 'lib/client.js')).href}?panel-test=${Date.now()}-${Math.random()}`)
    plugin = plugin.definition.factory(plugin.require)
    let tree
    const ctx = { effect() {}, locale: { register() { return () => {} }, bind() { return (key) => key } }, slots: { inject(name, factory) { if (name === 'main') factory() }, register(descriptor, component) { if (descriptor.name === 'main') PanelComponent = component; return () => {} } } }
    plugin.apply(ctx)
    tree = PanelComponent()
    currentFrame = tree.children[0].props.ref.current
    globalThis.window = fakeEventWindow
    cleanup = pendingEffect()
    return { get failed() { return failed }, setFailed: setFailedState, timers, messages, frameListeners: activeFrameListeners, frame: currentFrame, cleanup, tree, render: PanelComponent, retry: () => retryHandler, retryButton: () => retryButton, restore() { globalThis.window = originalWindow; globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout } }
  } catch (error) {
    globalThis.window = originalWindow; globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout
    throw error
  }
}
await testAsync('panel starts pending and uses a visible-height layout', async () => {
  const panel = await createPanelHarness()
  try {
    assert.equal(panel.failed, false)
    assert.equal(panel.frameListeners.has('load'), true)
    assert.ok(panel.timers.size)
    const style = panel.tree.props.style
    assert.ok(['height', 'minHeight', 'flex', 'display'].some((key) => key in style))
    assert.equal(panel.timers.size, 1)
    const iframeStyle = panel.tree.children[0].props.style
    assert.ok(iframeStyle.flex)
    assert.equal(panel.tree.children[0].props.src, '/api/flow-board/page')
  } finally { panel.cleanup(); panel.restore() }
}, 'panel loading state')
await testAsync('panel ready before deadline suppresses failure notice', async () => {
  const panel = await createPanelHarness()
  try {
    panel.frameListeners.get('load')()
    panel.messages.get('message')({ source: panel.frame.contentWindow, data: { type: 'flow-board-ready' } })
    assert.equal(panel.failed, false)
    assert.equal(panel.timers.size, 0)
  } finally { panel.cleanup(); panel.restore() }
}, 'panel loading state')
await testAsync('panel shows failure after ready deadline', async () => {
  const panel = await createPanelHarness()
  try {
    panel.frameListeners.get('load')()
    const readyTimer = [...panel.timers.values()].find((timer) => timer.delay === 3000)
    assert.ok(readyTimer)
    readyTimer.fn()
    assert.equal(panel.failed, true)
  } finally { panel.cleanup(); panel.restore() }
}, 'panel loading state')
await testAsync('panel retry resets readiness and starts a fresh grace timer', async () => {
  const panel = await createPanelHarness()
  try {
    panel.frameListeners.get('load')()
    const pendingTimer = [...panel.timers.values()].find((timer) => timer.delay === 3000)
    pendingTimer.fn()
    assert.equal(panel.failed, true)
    panel.render()
    assert.equal(panel.retryButton().children[0], '重试')
    assert.equal(typeof panel.retryButton().props.onClick, 'function')
    panel.retry()()
    assert.equal(panel.failed, false)
    assert.match(panel.frame.src, /^\/api\/flow-board\/page\?retry=\d+$/)
    assert.ok([...panel.timers.values()].some((timer) => timer.delay === 8000))
  } finally { panel.cleanup(); panel.restore() }
}, 'panel loading state')
// 宿主 ctx.inject(deps, callback) 在依赖就绪后以回调 ctx 调用 callback；桩保持一致，让路由注册路径可被裸 Node 覆盖。
function stubCtx({ server, warn } = {}) {
  const routes = []
  const warnings = []
  const target = server || { register(route) { routes.push(route) } }
  const makeCtx = (svc) => ({
    get(key) { return svc },
    get server() { return svc },
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanup() },
    logger: { warn(message) { warnings.push(message); warn?.(message) } },
  })
  const ctx = makeCtx(target)
  ctx.inject = (deps, callback) => { assert.deepEqual(deps, ['webServer']); callback(makeCtx(target)) }
  return { ctx, routes, warnings }
}
testAsync('inline page includes all assets, errors, same-origin gate, and fallback routes', async () => {
  const { ctx, routes } = stubCtx()
  apply(ctx, {})
  const page = routes.find((route) => route.path.endsWith('/page'))
  const response = fakeResponse()
  const request = { method: 'GET', headers: { host: '127.0.0.1:9', origin: 'http://127.0.0.1:9' }, socket: { remoteAddress: '127.0.0.1' } }
  await page.handler(request, response)
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'text/html; charset=utf-8')
  assert.ok(response.body.includes(fs.readFileSync(path.join(repoRoot, 'lib/page/board.css'), 'utf8').trim()))
  assert.ok(response.body.includes('async function loadSnapshot()'))
  assert.ok(response.body.includes('function renderFlow()'))
  assert.equal(response.body.includes('/api/flow-board/assets/'), false)
  assert.match(response.body, /重试/)
  assert.match(response.body, /retry\.dataset\.fatalRetry = ""/)
  assert.match(response.body, /retry\.addEventListener\("click", \(\) => \{\s*clearFatalError\(\);\s*void loadSnapshot\(\);/)
  assert.match(response.body, /clearFatalError\(\);\s*void loadSnapshot\(\)/)
  assert.match(response.body, /看板数据生成失败：/)
  assert.doesNotMatch(response.body, /import \{ createHostUi \}/)
  const cross = fakeResponse()
  await page.handler({ ...request, headers: { ...request.headers, origin: 'https://attacker.example' } }, cross)
  assert.equal(cross.status, 403)
  const clientSource = fs.readFileSync(path.join(repoRoot, 'lib/client.js'), 'utf8')
  assert.match(clientSource, /看板页面加载失败/)
  assert.match(clientSource, /刷新/)
  assert.doesNotMatch(clientSource, /身份校验未通过/)
  assert.match(fs.readFileSync(path.join(repoRoot, 'lib/client.js'), 'utf8'), /readyTimerRef\.current = setTimeout\(function \(\) \{ if \(!readyRef\.current\) setFailed\(true\) \}, 3000\)/)
}, 'inline page response contract')
test('inline page contains a single escaped executable bundle', async () => {
  const { ctx, routes } = stubCtx()
  apply(ctx, {})
  const response = fakeResponse()
  await routes.find((route) => route.path.endsWith('/page')).handler({ method: 'GET', headers: { host: '127.0.0.1:9' }, socket: { remoteAddress: '127.0.0.1' } }, response)
  const executable = response.body.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] || ''
  assert.ok(executable.includes('function createHostUi()'))
  assert.ok(executable.includes('async function loadSnapshot()'))
  assert.doesNotMatch(executable, /<\/script/i)
  assert.equal((response.body.match(/<script type="module">/g) || []).length, 1)
}, 'inline assembly behavior')
testAsync('inline CSS preserves replacement tokens from injected sources', async () => {
  const sources = {
    'board.html': '<head><!--FLOW_BOARD_STYLES--><link rel=\'stylesheet\' href=\'/api/flow-board/assets/board.css\'></head><body><!--FLOW_BOARD_SCRIPTS--><script type=\'module\' src=\'/api/flow-board/assets/board.mjs\'></script></body>',
    'board.css': '.probe::after{content:"$& $\' $` $1"}',
    'host-shim.js': 'export const THEME_VARIABLES = {}; export function createHostUi() {}',
    'board.mjs': 'import { createHostUi } from "/api/flow-board/assets/host-shim.js"; createHostUi()',
  }
  const page = await renderBoardPage(sources)
  assert.ok(page.includes(sources['board.css']))
  assert.doesNotMatch(page, /<link[^>]*board\.css/i)
  assert.doesNotMatch(page, /<script[^>]*src=[^>]*board\.mjs/i)
}, 'inline assembly behavior')
test('inline scripts retain a development-only module fallback', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'lib/page/board.html'), 'utf8')
  assert.match(html, /<!--FLOW_BOARD_STYLES-->/)
  assert.match(html, /<!--FLOW_BOARD_SCRIPTS-->/)
  assert.match(html, /href="\/api\/flow-board\/assets\/board\.css"/)
  assert.match(html, /src="\/api\/flow-board\/assets\/board\.mjs"/)
}, 'development asset fallback')
test('page-level auth and snapshot failures have visible recovery paths', () => {
  const board = fs.readFileSync(path.join(repoRoot, 'lib/page/board.mjs'), 'utf8')
  const shim = fs.readFileSync(path.join(repoRoot, 'lib/page/host-shim.js'), 'utf8')
  const client = fs.readFileSync(path.join(repoRoot, 'lib/client.js'), 'utf8')
  assert.match(shim, /response\.status === 401[\s\S]*身份校验失败，请刷新页面后再试/)
  assert.match(board, /看板数据生成失败：\$\{reason\}/)
  assert.match(board, /window\.parent\.postMessage\(\{ type: "flow-board-ready" \}/)
  assert.match(client, /onLoad\(\) \{ startReadyTimeout\(\) \}/)
  assert.match(client, /startLoadGrace\(\)/)
  assert.match(client, /loadTimerRef\.current = setTimeout\(function \(\) \{ if \(!readyRef\.current\) setFailed\(true\) \}, 8000\)/)
  assert.match(client, /readyRef\.current = false[\s\S]*frameRef\.current\.src/)
}, 'visible error and outer fallback')
test('assets remain exact whitelist and request body remains capped at 64KB', () => {
  const index = fs.readFileSync(path.join(repoRoot, 'lib/index.js'), 'utf8')
  assert.match(index, /const assets = \{ 'board\.mjs': 'text\/javascript; charset=utf-8', 'host-shim\.js': 'text\/javascript; charset=utf-8', 'board\.css': 'text\/css; charset=utf-8' \}/)
  assert.match(index, /if \(size > 65536\)/)
}, 'security controls preserved')
test('apply registers six exact routes', async () => {
  const { ctx, routes } = stubCtx()
  apply(ctx, {})
  assert.equal(routes.length, 6)
  assert.ok(routes.every((route) => route.kind === 'exact'))
  const paths = routes.map((route) => route.path)
  for (const endpoint of ['/api/flow-board/snapshot', '/api/flow-board/prefs', '/api/flow-board/page', '/api/flow-board/assets/board.mjs', '/api/flow-board/assets/host-shim.js', '/api/flow-board/assets/board.css']) assert.ok(paths.includes(endpoint), endpoint)
}, 'sidebar route contribution')
test('routes wait for the webServer injection instead of probing once', () => {
  const routes = []
  const source = fs.readFileSync(path.join(repoRoot, 'lib/index.js'), 'utf8')
  assert.match(source, /^export const inject = \[\]$/m)
  assert.doesNotMatch(source, /export const inject = \[[^\]]*webServer/)
  let injected = 0
  const webCtx = { logger: { warn() {} }, effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanup() }, get() { return { register(route) { routes.push(route) } } } }
  const ctx = { get() { throw new Error('apply must not probe services eagerly') }, effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanup() }, inject(deps, callback) { injected += 1; assert.deepEqual(deps, ['webServer']); return callback(webCtx) } }
  apply(ctx, {})
  assert.equal(injected, 1)
  assert.equal(routes.length, 6)
}, 'webServer injection')
// 0.1.9 起 webServer 探测死分支已删除：进到 inject 回调就说明服务已 active，不再有「unavailable」警告；
// 取而代之的是注册失败的逐条警告，且任何一条失败都不能打断 apply。
test('a throwing effect surface no longer aborts apply', () => {
  const warn = []
  const webCtx = { logger: { warn(message) { warn.push(message) } }, effect() { throw new Error('effect must not run without a server') }, get() {} }
  const ctx = { get() {}, effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanup() }, inject(deps, callback) { assert.deepEqual(deps, ['webServer']); return callback(webCtx) } }
  assert.doesNotThrow(() => apply(ctx, {}))
  assert.equal(warn.length, 6)
  assert.ok(warn.every((message) => message.startsWith('flow-board: /api/flow-board/') && message.includes('注册失败，已跳过该路由：effect must not run without a server')))
}, 'webServer injection')
test('registered routes are bound to the injection context lifecycle', () => {
  const registered = []; const labels = []
  const webCtx = { logger: { warn() {} }, effect(fn, label) { labels.push(label); const cleanup = fn(); if (typeof cleanup === 'function') cleanup() }, get() { return { register(route) { registered.push(route) } } } }
  const ctx = { get() {}, effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanup() }, inject(deps, callback) { return callback(webCtx) } }
  apply(ctx, {})
  assert.equal(registered.length, 6)
  assert.deepEqual(labels, registered.map((route) => `flow-board: ${route.path}`))
}, 'webServer injection')
// 回归（0.1.9）：宿主 register 对重复 (kind, path) 抛 webserver: duplicate exact route；
// 旧实现无防护，错误逐条冒穿 inject 回调，六条路由一条都不注册。现要求单条失败不影响其余路由。
function duplicateRouteServer(registered, duplicated, failOn) {
  return { register(route) {
    const key = `${route.kind} ${route.path}`
    if (failOn(route) || duplicated.has(key)) throw new Error(`webserver: duplicate exact route "${route.path}"`)
    duplicated.add(key); registered.push(route); return () => { registered.splice(registered.indexOf(route), 1) }
  } }
}
function stubWebCtx(server, warnings, registerCalls) {
  // 宿主 effect 走 safeCollect：回调返回值既不是函数也不是 null 即抛 TypeError('Invalid effect')，
  // 这里照搬该约束，防止实现改回「返回值不合法」的老路。
  const effect = (fn, label) => {
    registerCalls.push(label)
    const disposer = fn()
    if (typeof disposer !== 'function' && disposer !== null && disposer !== undefined) throw new TypeError('Invalid effect')
    return disposer
  }
  return { logger: { warn(message) { warnings.push(message) } }, effect, get() { return server } }
}
function runInjected(webCtx) {
  const ctx = { get() { throw new Error('apply must not probe services eagerly') }, effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanup() }, inject(deps, callback) { assert.deepEqual(deps, ['webServer']); return callback(webCtx) } }
  return () => apply(ctx, {})
}
test('a failing route registration does not abort the remaining routes', () => {
  const registered = []; const warnings = []; const calls = []
  const duplicated = new Set()
  const target = "/api/flow-board/assets/board.mjs"
  const server = duplicateRouteServer(registered, duplicated, (route) => route.path === target)
  assert.doesNotThrow(runInjected(stubWebCtx(server, warnings, calls)))
  const paths = registered.map((route) => route.path)
  assert.equal(paths.length, 5)
  assert.equal(paths.includes(target), false)
  for (const endpoint of ['/api/flow-board/snapshot', '/api/flow-board/prefs', '/api/flow-board/page', '/api/flow-board/assets/host-shim.js', '/api/flow-board/assets/board.css']) assert.ok(paths.includes(endpoint), endpoint)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /board\.mjs/)
  assert.match(warnings[0], /duplicate exact route/)
  assert.equal(calls.length, 6)
}, 'webServer injection')
test('a pre-existing duplicate route only drops that one route and keeps the rest', () => {
  const registered = []; const warnings = []; const calls = []
  const duplicated = new Set(['exact /api/flow-board/page'])
  const server = duplicateRouteServer(registered, duplicated, () => false)
  assert.doesNotThrow(runInjected(stubWebCtx(server, warnings, calls)))
  assert.deepEqual(registered.map((route) => route.path).sort(), ['/api/flow-board/assets/board.css', '/api/flow-board/assets/board.mjs', '/api/flow-board/assets/host-shim.js', '/api/flow-board/prefs', '/api/flow-board/snapshot'])
  assert.deepEqual(warnings.map((message) => message.startsWith("flow-board: /api/flow-board/page 注册失败")), [true])
}, 'webServer injection')
test('every route failing to register still leaves apply without exceptions', () => {
  const registered = []; const warnings = []; const calls = []
  const server = { register(route) { registered.push(route); throw new Error(`webserver: duplicate exact route "${route.path}"`) } }
  assert.doesNotThrow(runInjected(stubWebCtx(server, warnings, calls)))
  assert.equal(registered.length, 6)
  assert.equal(warnings.length, 6)
  assert.deepEqual(registered.map((route) => `flow-board: ${route.path}`), calls)
}, 'webServer injection')
test('registered route disposers are handed back to the injection context', () => {
  const registered = []; const warnings = []; const calls = []; const disposers = []
  const duplicated = new Set()
  const server = duplicateRouteServer(registered, duplicated, () => false)
  const webCtx = stubWebCtx(server, warnings, calls)
  const originalEffect = webCtx.effect
  webCtx.effect = (fn, label) => { const disposer = originalEffect(fn, label); disposers.push(disposer); return disposer }
  assert.doesNotThrow(runInjected(webCtx))
  assert.equal(registered.length, 6)
  assert.equal(disposers.filter((disposer) => typeof disposer === 'function').length, 6)
  for (const disposer of disposers) disposer()
  assert.equal(registered.length, 0)
}, 'webServer injection')
function fakeResponse() { return { status: 0, headers: {}, body: '', writeHead(status, headers) { this.status = status; this.headers = headers }, end(body = '') { this.body = body } } }
async function hashTree(root) {
  const crypto = await import('node:crypto')
  const files = []
  async function walk(dir) {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(target)
      else files.push([path.relative(root, target), crypto.createHash('sha256').update(await fsp.readFile(target)).digest('hex')])
    }
  }
  await walk(root)
  return files.sort(([a], [b]) => a.localeCompare(b))
}
testAsync('route rejects cross-origin and invalid preferences, path traversal remains unmapped', async () => {
  const { ctx, routes } = stubCtx()
  apply(ctx, {})
  const prefs = routes.find((route) => route.path.endsWith('/prefs'))
    const cross = fakeResponse()
  await prefs.handler({ method: 'GET', headers: { host: '127.0.0.1:9', origin: 'https://elsewhere.example' }, socket: { remoteAddress: '127.0.0.1' } }, cross)
  assert.equal(cross.status, 403)
  const invalid = fakeResponse()
  await prefs.handler({ method: 'POST', headers: { host: '127.0.0.1:9', origin: 'http://127.0.0.1:9' }, socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() { yield Buffer.from('{"themePreference":"purple"}') } }, invalid)
  assert.equal(invalid.status, 400)
  const maliciousPath = '/api/flow-board/assets/../package.json'
  assert.equal(routes.some((route) => route.kind === 'exact' && route.path === maliciousPath), false)
  assert.equal(routes.find((route) => route.path.endsWith('/assets/board.css')).path, '/api/flow-board/assets/board.css')
  assert.ok(routes.every((route) => route.kind === 'exact'))
}, 'route security and six-route registration')
await testAsync('flow snapshot preserves verification model and unsigned final-step metadata', async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'fb-flow-meta-'))
  const data = path.join(temp, 'data')
  const workspace = path.join(temp, 'workspace')
  await fsp.mkdir(path.join(data, 'flows'), { recursive: true })
  await fsp.mkdir(path.join(data, 'orders'), { recursive: true })
  await fsp.mkdir(path.join(data, 'archive'), { recursive: true })
  await fsp.mkdir(workspace, { recursive: true })
  await fsp.writeFile(path.join(data, 'flows', 'demo-flow.yaml'), JSON.stringify({ flow_id: 'demo-flow', version: '2.1.0', name: '完整代码开发流程', steps: [{ id: 'verify', name: '功能性验证', agent: 'FV', provider: 'test-provider', model: 'test-model', acceptance: [] }, { id: 'maintain', name: '维护收尾', agent: 'PE', sign_required: false, is_final: true, acceptance: [] }] }))
  await fsp.writeFile(path.join(data, 'projects.md'), `${header}\\n|---|---|---|---|---|---|\\n`)
  const snapshot = buildSnapshot({ dataDir: data })
  const flow = snapshot.flows.find((item) => item.id === 'demo-flow')
  assert.equal(flow.steps[0].agent, 'FV')
  assert.equal(flow.steps[0].provider, 'test-provider')
  assert.equal(flow.steps[0].model, 'test-model')
  assert.equal(flow.steps[1].signRequired, false)
  await fsp.rm(temp, { recursive: true, force: true })
}, 'flow step metadata')

await testAsync('events deduplicate signed steps, summarize unlinked projects, and preserve source hashes', async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'fb-events-'))
  try {
    const data = path.join(temp, 'engine'); const workspace = path.join(temp, 'workspace')
    await fsp.mkdir(path.join(data, 'flows'), { recursive: true }); await fsp.mkdir(path.join(data, 'orders', 'order-1'), { recursive: true }); await fsp.mkdir(path.join(data, 'archive'), { recursive: true }); await fsp.mkdir(workspace, { recursive: true })
    await fsp.writeFile(path.join(data, 'flows', 'flow.yaml'), JSON.stringify({ flow_id: 'f', version: '1', steps: [{ id: 'a' }] }))
    await fsp.writeFile(path.join(data, 'orders', 'order-1', 'manifest.json'), JSON.stringify({ order_id: 'order-1', flow_id: 'f', current_step_id: 'a', project_path: 'c:\\WORK\\demo\\', status: 'running' }))
    await fsp.writeFile(path.join(data, 'orders', 'order-1', 'events.jsonl'), [{ type: 'signed', step_id: 'a' }, { type: 'signed', step_id: 'a' }, { type: 'paused', reason: 'first' }, { type: 'paused', reason: 'last' }].map(JSON.stringify).join('\n'))
    await fsp.writeFile(path.join(data, 'bindings.json'), JSON.stringify({ 'C:/Docs/Demo/': 'order-1' }))
    await fsp.writeFile(path.join(data, 'projects.md'), `## section\n${header}\n|---|---|---|---|---|---|\n| linked | 1 | desc | next | todo | C:\\DOCS\\DEMO\\ |\n| orphan-1 | 1 | desc | next | todo | C:\\DOCS\\ORPHAN1\\ |\n| orphan-2 | 1 | desc | next | todo | C:\\DOCS\\ORPHAN2\\ |`)
    const sourceFiles = [path.join(data, 'flows', 'flow.yaml'), path.join(data, 'orders', 'order-1', 'manifest.json'), path.join(data, 'orders', 'order-1', 'events.jsonl'), path.join(data, 'bindings.json'), path.join(data, 'projects.md')]
    const hashesBefore = await Promise.all(sourceFiles.map(async (file) => (await fsp.readFile(file)).toString('base64')))
    const snapshot = buildSnapshot({ dataDir: data, now: new Date('2026-01-01T00:00:00.000Z') })
    const hashesAfter = await Promise.all(sourceFiles.map(async (file) => (await fsp.readFile(file)).toString('base64')))
    assert.deepEqual(hashesAfter, hashesBefore)
    const sourceCode = await fsp.readFile(path.join(repoRoot, 'lib/index.js'), 'utf8')
    assert.match(sourceCode, /path\.join\(resolvePluginData\(\), 'flow-board'\)/)
    assert.doesNotMatch(sourceCode, /(?:writeFile|rename|unlink|mkdir)\([^\n]*(?:flow-engine|projects.md)/)
    assert.doesNotMatch(sourceCode, /writeFileSync|appendFile|rmSync/)
    assert.deepEqual(snapshot.orders[0].signedSteps, ['a']); assert.equal(snapshot.orders[0].pauseReason, 'last'); assert.equal(snapshot.projects[0].flowClue.latestOrderId, 'order-1')
    assert.deepEqual(snapshot.unlinkedProjects, ['orphan-1', 'orphan-2'])
    assert.deepEqual(snapshot.warnings.filter((warning) => warning.includes('未关联')), ['有 2 个项目登记表项目未关联到流程单'])
  } finally { await fsp.rm(temp, { recursive: true, force: true }) }
}, 'snapshot, unlinked summary, and readonly boundary')
await testAsync('correction rolls back signed steps at and after the affected step', async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'fb-correct-'))
  try {
    const data = path.join(temp, 'engine'); const workspace = path.join(temp, 'workspace')
    await fsp.mkdir(path.join(data, 'flows'), { recursive: true }); await fsp.mkdir(path.join(data, 'orders', 'order-1'), { recursive: true }); await fsp.mkdir(path.join(data, 'archive'), { recursive: true }); await fsp.mkdir(workspace, { recursive: true })
    await fsp.writeFile(path.join(data, 'projects.md'), `## section\n${header}\n|---|---|---|---|---|---|`)
    await fsp.writeFile(path.join(data, 'flows', 'flow.yaml'), JSON.stringify({ flow_id: 'f', version: '1', steps: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }))
    await fsp.writeFile(path.join(data, 'orders', 'order-1', 'manifest.json'), JSON.stringify({ order_id: 'order-1', flow_id: 'f', current_step_id: 'b', project_path: 'c:\\WORK\\demo\\', status: 'running' }))
    const events = [{ type: 'signed', step_id: 'a' }, { type: 'signed', step_id: 'b' }, { type: 'signed', step_id: 'c' }, { type: 'corrected', affected_step_id: 'b' }]
    await fsp.writeFile(path.join(data, 'orders', 'order-1', 'events.jsonl'), events.map(JSON.stringify).join('\n'))
    const snapshot = buildSnapshot({ dataDir: data, now: new Date('2026-01-01T00:00:00.000Z') })
    assert.deepEqual(snapshot.orders[0].signedSteps, ['a'], '打回后本环节与后续环节都不能再算已签')
    assert.equal(snapshot.orders[0].currentStepId, 'b')
  } finally { await fsp.rm(temp, { recursive: true, force: true }) }
}, 'correction rollback')
await testAsync('atomic snapshot write renames valid JSON', async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'fb-write-')); const target = path.join(temp, 'snapshot.json')
  try { await writeSnapshotAtomic(target, { ok: true, count: 3 }, 98765); assert.deepEqual(JSON.parse(await fsp.readFile(target, 'utf8')), { ok: true, count: 3 }); assert.equal(fs.existsSync(`${target}.tmp-98765`), false) } finally { await fsp.rm(temp, { recursive: true, force: true }) }
}, 'atomic snapshot write')
await testAsync('missing and empty registries preserve flow and overview', async () => {
  const data=await fsp.mkdtemp(path.join(os.tmpdir(),'board-empty-'));
  try { await fsp.mkdir(path.join(data,'flows')); await fsp.writeFile(path.join(data,'flows','demo.yaml'), JSON.stringify({flow_id:'demo',steps:[]}));
    for(const empty of [false,true]) { if(empty) await fsp.writeFile(path.join(data,'projects.md'),header+'\n|---|---|---|---|---|---|\n'); const snapshot=buildSnapshot({dataDir:data}); assert.deepEqual(snapshot.errors,[]);assert.deepEqual(snapshot.projects,[]);assert.equal(snapshot.flows[0].id,'demo');assert.deepEqual(snapshot.orders,[]);assert.ok(snapshot.warnings.some(w=>w.includes('暂无项目'))); }
  } finally {await fsp.rm(data,{recursive:true,force:true})}
}, 'isolated registry');
for (const group of failedGroups) passedGroups.delete(group)
if (process.exitCode) console.error(`${failedGroups.size} failed acceptance group(s)`)
const totalGroups = passedGroups.size + failedGroups.size
console.log(`${passedGroups.size} passed${failedGroups.size ? `, ${failedGroups.size} failed` : ''} (${totalGroups} acceptance groups)`)
