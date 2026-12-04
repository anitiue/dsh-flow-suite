import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const name = 'flow-board'
export const inject = []
const API = '/api/flow-board'
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const resolveProjects = (root, file) => path.resolve(file || process.env.FLOW_BOARD_PROJECTS_FILE || path.join(root, 'projects.md'))
export const refreshTargets = (root, file) => [...['flows','orders','archive','bindings.json','project-summaries.json'].map(name => path.join(root,name)), resolveProjects(root,file)]
const EMPTY_PROJECTS = { projects: [], projectsSkippedRows: 0, summariesStale: false, summariesSourceHash: null, summariesCurrentHash: null, summariesMissing: 0, unlinkedProjects: [] }
// 项目登记表里这些分区是口径说明/核对依据，没有项目表，解析项目时整段跳过。
const NO_TABLE_SECTION = /^(当前裁决|状态口径|不登记范围|核对依据)/

export const normalizePath = (value) => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
export const directoryName = (value) => normalizePath(value).split('/').pop()

export function statusOf(order, flow) {
  if (order.status === 'completed' || order.status === 'archived') return 'completed'
  const signed = (order.signedSteps || []).includes(order.currentStepId)
  const step = flow?.steps?.find((item) => item.id === order.currentStepId)
  if (order.status === 'paused') return step?.isFinal && !signed ? 'acceptance' : 'paused'
  if (signed) return 'signed_waiting'
  return step?.isFinal ? 'acceptance' : 'waiting'
}

function extractKnownIssues(functionality, remainingDevelopment) {
  const unresolved = /已知未修|未修|待修复|未处理|遗留|未解决|风险/
  const completed = /已修复|已修|已解决|已处理|实测通过|已交付|已恢复|已归档|修复了|修掉/
  const excluded = /风险保留|仅留档|留档|保留供|风险档案|不代表当前|不作为当前|撤出当前主线|撤下|不再排期|不再修复|不再维护/
  const issues = []
  for (const [sourceColumn, text] of [['待优化', remainingDevelopment], ['功能', functionality]]) {
    for (const sentence of String(text).split(/[；;。①-⑳]|<br\s*\/?\s*>/i)) {
      if (excluded.test(sentence)) continue
      const parts = completed.test(sentence) && unresolved.test(sentence) ? sentence.split(/[，,]/) : [sentence]
      for (const part of parts) {
        const value = part.trim().replace(/^\*\*|\*\*$/g, '').trim()
        if (!unresolved.test(value) || completed.test(value) || excluded.test(value)) continue
        if (sourceColumn === '功能' && !value.includes('已知未修')) continue
        if (!issues.some((issue) => issue.text === value && issue.sourceColumn === sourceColumn)) issues.push({ text: value, sourceColumn })
      }
    }
  }
  return issues
}

export const PROJECT_HEADER = ['项目', '版本', '是什么', '后续开发路径', '待优化', '文档位置']

// 六列表头：名称必须对得上，含“是什么”“待优化”的两列只要语义一致即算通过（表头常带副标题）。
export const isTableHeaderMismatch = (cells) => cells.length !== 6 || cells[0] !== '项目' || cells[1] !== '版本' || !/是什么/.test(cells[2]) || !/后续开发路径/.test(cells[3]) || !/待优化/.test(cells[4]) || !/文档位置/.test(cells[5])

export function parseProjects(markdown, mdSource = '(未提供来源)') {
  const projects = []
  let section = ''
  let skippedRows = 0
  let headerSeen = false
  let projectRows = 0
  let actual = null
  let badHeaderSection = null
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*$/)
    if (heading) { section = heading[1].trim(); continue }
    if (NO_TABLE_SECTION.test(section) || !line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim().replace(/`/g, ''))
    if (cells.every((cell) => !cell || /^:?-{3,}:?$/.test(cell))) continue
    // 每个表各自认表头，不跨表沿用上一张表的判断结果
    if (cells[0] === '项目') {
      if (isTableHeaderMismatch(cells)) { actual = cells; badHeaderSection = section } else headerSeen = true
      continue
    }
    const [name, version, functionality, currentDevelopment, remainingDevelopment, documentation] = cells
    // "（暂无）" 之类的占位行不是项目
    if (/^[（(]暂无[）)]/.test(name)) continue
    if (cells.length < 6) { skippedRows++; continue }
    if (!name) { skippedRows++; continue }
    projectRows++
    const knownIssues = extractKnownIssues(functionality, remainingDevelopment)
    projects.push({ name, version, functionality, currentDevelopment, remainingDevelopment, knownBugs: knownIssues.map((issue) => issue.text), knownIssues, documentation, section, summary: null, flowClue: null, knowledgeUpdates: [], latestKnowledgeUpdate: null })
  }
  // 第一处表头不符就抛出；这是能给出期望/实际列名的最有用的错误，不要被后面的空分区掩盖。
  if (actual) {
    const columns = actual.map((cell) => `「${cell}」`).join('、')
    throw new Error(`项目登记表表头不符合要求（分区「${badHeaderSection}」）：期望正好 6 列（「项目」「版本」「是什么…」「后续开发路径」「待优化…」「文档位置」）；实际 ${actual.length} 列：${columns}；源文件：${mdSource}`)
  }

  return { projects, projectsSkippedRows: skippedRows }
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function readEvents(file) {
  try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)) } catch { return [] }
}

function extractDocumentPaths(value) {
  return String(value || '').match(/(?:[a-z]:[\\/]|workspace[\\/])[^\s`（）()；;，,]+/gi) || []
}

function createFlowClue(project, bindings, manifests) {
  const docDirs = new Set(extractDocumentPaths(project.documentation).map(directoryName))
  const bindingByDirectory = new Map(Object.entries(bindings).map(([key, value]) => [directoryName(key), value]))
  const matching = manifests.filter((manifest) => {
    const dir = directoryName(manifest.project_path)
    if (!docDirs.has(dir) || !bindingByDirectory.has(dir)) return false
    const binding = bindingByDirectory.get(dir)
    const orderId = typeof binding === 'string' ? binding : binding?.order_id
    return !orderId || orderId === manifest.order_id
  })
  matching.sort((a, b) => {
    const atA = a.archived_at || a.completed_at || a.created_at || ''
    const atB = b.archived_at || b.completed_at || b.created_at || ''
    return String(atB).localeCompare(String(atA))
  })
  if (!matching.length) return null
  const latest = matching[0]
  return { count: matching.length, latestAt: latest.created_at || '', latestResult: latest.status || '未记录', latestOrderId: latest.order_id || '' }
}

function attachSummaries(dataDir, projects, sourceBytes) {
  const currentHash = `sha256:${crypto.createHash('sha256').update(sourceBytes).digest('hex')}`
  const base = { summariesStale: false, summariesSourceHash: null, summariesCurrentHash: currentHash, summariesMissing: projects.length }
  try {
    const summaries = readJson(path.join(dataDir, 'project-summaries.json'))
    if (summaries.schemaVersion !== 1 || !summaries.projects || typeof summaries.projects !== 'object' || Array.isArray(summaries.projects) || !/^sha256:[a-f0-9]{64}$/i.test(summaries.sourceHash || '')) throw new Error('摘要文件结构或 sourceHash 无效')
    const valid = (value) => value && ['function', 'now', 'left'].every((key) => typeof value[key] === 'string' && value[key].trim())
    let missing = 0
    const attached = projects.map((project) => {
      const summary = summaries.projects[project.name]
      if (!valid(summary)) { missing++; return { ...project, summary: null } }
      return { ...project, summary: { function: summary.function, now: summary.now, left: summary.left } }
    })
    return { projects: attached, ...base, summariesStale: summaries.sourceHash.toLowerCase() !== currentHash, summariesSourceHash: summaries.sourceHash, summariesMissing: missing }
  } catch (error) {
    if (error.code === 'ENOENT') return { projects, ...base };
    return { projects: projects.map((project) => ({ ...project, summary: null })), ...base, summariesError: `摘要未读到（文件不存在或格式变化）：${error.message}` }
  }
}

function readKnowledgeUpdateFile(file, order) {
  let rawText = ''
  try { rawText = fs.readFileSync(file, 'utf8'); if (!rawText.trim()) throw new Error('empty credential') }
  catch (error) { return { projectName: '', versionFrom: '', versionTo: '', time: '', orderId: order.orderId, orderTitle: order.title, summary: `凭证读取失败：${error.message}`, rawText: '', unparsed: true } }
  const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const arrow = rawText.match(/v?([^\s→]+)\s*→\s*v?([^\s→]+)/i)
  const valueAfter = (patterns) => { const line = lines.find((item) => patterns.some((pattern) => pattern.test(item))); return line ? line.replace(/^[#*\-\s]+/, '').replace(/^(登记项名|项目名|版本变化|待优化\/开发事项变更摘要|变更摘要|摘要|本次无变更)\s*[:：]?\s*/i, '').trim() : '' }
  const projectName = valueAfter([/登记项名/i, /^项目名\s*[:：]/i]) || (lines[0] && !/^(登记项名|版本变化|摘要|待优化|本次无变更)/i.test(lines[0]) ? lines[0].replace(/^[#*\-\s]+/, '') : '')
  const summary = valueAfter([/待优化.*开发事项.*摘要/i, /变更摘要/i, /^摘要\s*[:：]/i, /本次无变更/i]) || lines.slice(2).join(' ')
  return { projectName, versionFrom: arrow?.[1] || '', versionTo: arrow?.[2] || '', time: fs.statSync(file).mtime.toISOString(), orderId: order.orderId, orderTitle: order.title, summary: summary.slice(0, 2000), rawText: rawText.slice(0, 200), unparsed: !projectName || (!arrow && !/本次无变更/i.test(rawText)) || !summary }
}

function scanKnowledgeUpdates(dataDir, orders) {
  const records = []
  for (const order of orders) {
    const root = order.status === 'archived' ? 'archive' : 'orders'
    const file = path.join(dataDir, root, order.orderId, 'knowledge-update.md')
    if (fs.existsSync(file)) { try { records.push(readKnowledgeUpdateFile(file, order)) } catch {} }
  }
  records.sort((a, b) => String(b.time).localeCompare(String(a.time)))
  return records
}

function attachKnowledgeUpdates(projects, records) {
  const attached = projects.map((project) => {
    const knowledgeUpdates = records.filter((record) => record.projectName && record.projectName === project.name).slice(0, 10)
    return { ...project, knowledgeUpdates, latestKnowledgeUpdate: knowledgeUpdates[0] || null }
  })
  return { projects: attached, recentKnowledgeUpdates: records.slice(0, 20) }
}

export function buildSnapshot({ dataDir, projectsFile: customFile, now = new Date() }) {
  const warnings = []
  const errors = []
  const flowsDir = path.join(dataDir, 'flows')
  const ordersDir = path.join(dataDir, 'orders')
  const flows = fs.readdirSync(flowsDir, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.yaml')).map((entry) => {
    const flow = readJson(path.join(flowsDir, entry.name))
    return { id: flow.flow_id || path.parse(entry.name).name, name: flow.name || flow.flow_id || path.parse(entry.name).name, version: flow.version || '', steps: (Array.isArray(flow.steps) ? flow.steps : []).map((step) => ({ id: step.id, name: step.name || step.id, agent: step.agent || null, provider: step.provider || null, model: step.model || null, signRequired: step.sign_required !== false, deliverable: step.deliverable || '', acceptance: Array.isArray(step.acceptance) ? step.acceptance : [], isFinal: Boolean(step.is_final) })) }
  })
  const flowById = new Map(flows.map((flow) => [flow.id, flow]))
  const mapOrder = (orderDir, forcedStatus) => {
    const dirName = path.basename(orderDir)
    let manifest
    try { manifest = readJson(path.join(orderDir, 'manifest.json')) } catch (error) { warnings.push(`订单 ${dirName} manifest.json 读取失败：${error.message}`); return null }
    const allEvents = readEvents(path.join(orderDir, 'events.jsonl'))
    const flow = flowById.get(manifest.flow_id)
    // 签名状态要按事件顺序回放：flow_correct（corrected）会清掉被打回环节及其后续的签名，
    // 只收集 signed 事件会让看板把已经打回的环节继续显示成“已签”。
    const signedSteps = []
    for (const event of allEvents) {
      if (event.type === 'signed' && event.step_id) { if (!signedSteps.includes(event.step_id)) signedSteps.push(event.step_id) }
      else if (event.type === 'corrected' && event.affected_step_id) {
        const stepIds = (flow?.steps || []).map((step) => step.id)
        const from = stepIds.indexOf(event.affected_step_id)
        const dropped = from >= 0 ? stepIds.slice(from) : [event.affected_step_id]
        for (const droppedId of dropped) { const index = signedSteps.indexOf(droppedId); if (index >= 0) signedSteps.splice(index, 1) }
      }
    }
    const currentStepId = manifest.current_step_id || null
    const currentOwner = flow?.steps.find((step) => step.id === currentStepId)?.agent || null
    const lastEvent = allEvents[allEvents.length - 1]
    const pauseEvent = allEvents.slice().reverse().find((event) => event.type === 'paused')
    const archivedAt = manifest.archived_at || manifest.archivedAt || manifest.closed_at || manifest.completed_at || ''
    return { orderId: manifest.order_id || dirName, title: manifest.title || manifest.order_id || dirName, flowId: manifest.flow_id || '', status: forcedStatus || manifest.status || 'running', currentStepId, currentOwner, projectPath: manifest.project_path || '', createdAt: manifest.created_at || '', updatedAt: archivedAt || lastEvent?.timestamp || manifest.updated_at || manifest.created_at || '', archivedAt: forcedStatus === 'archived' ? archivedAt : null, pauseReason: pauseEvent?.reason || manifest.pause_reason || null, pauseAgent: pauseEvent?.agent || null, signedSteps, events: allEvents.slice(-5).reverse().map((event) => ({ at: event.timestamp || '', type: event.type || '', agent: event.agent || '', step: event.step_id || '', note: event.declaration || event.reason || event.note || event.title || '' })) }
  }
  const scanOrders = (root, forcedStatus = null) => {
    const folder = path.join(dataDir, root)
    try { return fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'manifest.json'))).map((entry) => mapOrder(path.join(folder, entry.name), forcedStatus)).filter(Boolean) }
    catch (error) { if (error.code !== 'ENOENT') errors.push(`${root} 目录读取失败：${error.message}`); return [] }
  }
  const orders = scanOrders('orders').sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  const archived = scanOrders('archive', 'archived').sort((a, b) => String(b.archivedAt || b.updatedAt).localeCompare(String(a.archivedAt || a.updatedAt))).slice(0, 10)
  const allOrders = [...orders, ...archived]
  const projectsFile = resolveProjects(dataDir,customFile)
  let projectData = { ...EMPTY_PROJECTS }
  let projectBytes = null
  try {
    projectBytes = fs.readFileSync(projectsFile)
    projectData = parseProjects(projectBytes.toString('utf8'), projectsFile)
    let bindings = {}
    try { bindings = readJson(path.join(dataDir, 'bindings.json')) } catch (error) { warnings.push(`bindings.json 读取失败：${error.message}`) }
    const clueManifests = []
    for (const root of ['orders', 'archive']) for (const order of scanOrders(root, root === 'archive' ? 'archived' : null)) {
      try { clueManifests.push(readJson(path.join(dataDir, root, order.orderId, 'manifest.json'))) } catch {}
    }
    projectData.projects = projectData.projects.map((project) => ({ ...project, flowClue: createFlowClue(project, bindings, clueManifests) }))
    projectData.unlinkedProjects = projectData.projects.filter((project) => !project.flowClue).map((project) => project.name)
    Object.assign(projectData, attachSummaries(dataDir, projectData.projects, projectBytes))
  } catch (error) {
    projectData = { ...EMPTY_PROJECTS, projects: [], projectsError: error.message.startsWith('项目登记表表头') ? error.message : `项目登记表项目表读取失败：${error.message}` }
    if (error.code === 'ENOENT') projectData = { ...EMPTY_PROJECTS };
    else errors.push(projectData.projectsError + ' [SRC-' + __dirname + ']')
  }
  if (!projectData.projects.length && !projectData.projectsError) warnings.push('Flow Engine 项目登记表暂无项目，请在 projects.md 表头下添加一行。');
  const knowledge = attachKnowledgeUpdates(projectData.projects || [], scanKnowledgeUpdates(dataDir, allOrders))
  const unlinked = projectData.unlinkedProjects?.length || 0
  if (unlinked) warnings.push(`有 ${unlinked} 个项目登记表项目未关联到流程单`)
  return { ok: true, generatedAt: now.toISOString(), flows, orders: allOrders, ...projectData, ...knowledge, warnings, errors }
}

export async function writeSnapshotAtomic(target, snapshot, pid = process.pid) {
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temp = `${target}.tmp-${pid}`
  let handle
  try {
    handle = await fsp.open(temp, 'w')
    await handle.writeFile(`${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
    await handle.sync()
    await handle.close(); handle = null
    await fsp.rename(temp, target)
  } catch (error) {
    await handle?.close().catch(() => {})
    await fsp.unlink(temp).catch(() => {})
    throw error
  }
}

function isLoopback(hostname) { return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname) }
function parseAuthority(value) { try { return typeof value === 'string' && value ? new URL(`http://${value}`) : null } catch { return null } }
export function isSameOriginRequest(request) {
  const host = parseAuthority(request.headers?.host)
  if (!host || request.headers?.['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers?.origin
  if (origin !== undefined) { try { if (new URL(origin).host !== host.host) return false } catch { return false } }
  if (isLoopback(host.hostname)) return true
  const remote = request.socket?.remoteAddress || ''
  return isLoopback(remote.replace(/^::ffff:/, ''))
}
function sendJson(res, status, value) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)) }
function sendText(res, status, type, value) { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(value) }
export async function renderBoardPage(sources) {
  const pageDir = path.join(__dirname, 'page')
  const files = ['board.html', 'board.css', 'host-shim.js', 'board.mjs']
  const [template, css, shim, board] = sources
    ? files.map((file) => sources[file])
    : await Promise.all(files.map((file) => fsp.readFile(path.join(pageDir, file), 'utf8')))
  const inlineStyle = `<style>${css.replace(/<\/style/gi, () => '<\\/style')}</style>`
  const inlineShim = shim.replace('export const THEME_VARIABLES', () => 'const THEME_VARIABLES').replace('export function createHostUi', () => 'function createHostUi')
  const inlineBoard = board.replace(/^\s*import\s+\{\s*createHostUi\s*\}\s+from\s+["'][^"']+["'];?\s*$/m, () => '')
  const inlineScript = `<script type="module">${`${inlineShim}\n${inlineBoard}`.replace(/<\/script/gi, () => '<\\/script')}</script>`
  return template
    .replace('<!--FLOW_BOARD_STYLES-->', () => inlineStyle)
    .replace('<!--FLOW_BOARD_SCRIPTS-->', () => inlineScript)
    .replace(/<link[^>]*\/api\/flow-board\/assets\/board\.css[^>]*>/i, () => '')
    .replace(/<script\b[^>]*\/api\/flow-board\/assets\/board\.mjs[^>]*>\s*<\/script>/i, () => '')
}
async function readBody(request) { const chunks = []; let size = 0; for await (const chunk of request) { size += chunk.length; if (size > 65536) throw Object.assign(new Error('request body too large'), { status: 413 }); chunks.push(chunk) } return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') }


function resolvePluginData() { return path.join(os.homedir(), '.dsh', 'plugin-data') }

export function apply(ctx, config = {}) {
  const pluginRoot = path.join(resolvePluginData(), 'flow-board')
  const engineRoot = path.join(resolvePluginData(), 'flow-engine')
  const projectsFile = resolveProjects(engineRoot,config.projectsFile)
  const snapshotPath = path.join(pluginRoot, 'snapshot.json')
  let lastSnapshot = null
  let lastRefresh = 0
  let lastError = null
  let refreshPromise = null
  const refresh = async () => {
    if (refreshPromise) return refreshPromise
    refreshPromise = (async () => {
      try {
        const snapshot = buildSnapshot({ dataDir: engineRoot, projectsFile })
        await writeSnapshotAtomic(snapshotPath, snapshot)
        lastSnapshot = snapshot; lastRefresh = Date.now(); lastError = null
        return snapshot
      } catch (error) {
        lastError = { at: new Date().toISOString(), reason: String(error?.message || error) }
        throw error
      } finally { refreshPromise = null }
    })()
    return refreshPromise
  }
  const ensureFresh = async () => {
    if (!lastSnapshot || Date.now() - lastRefresh > 60000) {
      try { return await refresh() } catch (error) {
        const failure = { at: new Date().toISOString(), reason: String(error?.message || error) }
        if (lastSnapshot) return { ...lastSnapshot, errors: [...(lastSnapshot.errors || []), `snapshot 生成失败：${failure.reason}`], snapshotFailure: failure }
        const persisted = lastSnapshot || (() => { try { return readJson(snapshotPath) } catch { return null } })()
        if (persisted) return { ...persisted, errors: [...(persisted.errors || []), `snapshot 生成失败：${failure.reason}`], snapshotFailure: failure }
        return { ok: false, generatedAt: failure.at, flows: [], orders: [], projects: [], ...EMPTY_PROJECTS, warnings: [], errors: [`snapshot 生成失败：${failure.reason}`], snapshotFailure: failure }
      }
    }
    return lastSnapshot
  }
  const watchTargets = refreshTargets(engineRoot, projectsFile)
  const watchers = []
  let debounce = null
  for (const target of watchTargets) {
    try { const watcher = fs.watch(target, () => { clearTimeout(debounce); debounce = setTimeout(() => void refresh().catch(() => {}), 500) }); watcher.on('error', () => {}); watchers.push(watcher) } catch {}
  }
  const timer = setInterval(() => void refresh().catch(() => {}), 60000)
  timer.unref?.()
  void refresh().catch(() => {})
  ctx.effect(() => () => { clearTimeout(debounce); clearInterval(timer); for (const watcher of watchers) watcher.close() }, 'flow-board: refresh watchers')

  // 路由必须等 webServer 就绪后再注册：本插件 inject 为空，apply 会立即执行，此时宿主服务可能尚未 active。
  // 旧实现只探测一次 ctx.get，拿不到就静默 return，一条路由都不注册，页面因此 404。
  // 顶层 inject 保持为空（不把 webServer 变成插件其它功能的启动前提），只用 ctx.inject 做延迟注册：
  // 回调在服务 active 时执行、服务失效时随之卸载，注册绑定到服务生命周期而不是本次 apply 的执行时机。
  // 注册用回调自己的 webCtx.effect：它随触发本次回调的 fiber 销毁而回收，服务重建时不会残留旧注册。
  ctx.inject(['webServer'], (webCtx) => {
    // 不再探测 httpServer：能进入 inject(['webServer']) 的回调，说明 webServer 已 active，
    // 旧代码里的 httpServer 兜底与「webServer unavailable」警告是无法到达的死分支。
    const server = webCtx.get?.('webServer') ?? webCtx.webServer
    const route = (routePath, handler) => ({ kind: 'exact', path: routePath, handler: async (req, res) => {
      if (!isSameOriginRequest(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      try { await handler(req, res) } catch (error) { sendJson(res, error.status || 500, { ok: false, error: String(error?.message || error), ...(lastError ? { lastError } : {}) }) }
    } })
    const routes = [
      route(`${API}/snapshot`, async (req, res) => { if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' }); sendJson(res, 200, await ensureFresh()) }),
      route(`${API}/prefs`, async (req, res) => {
        if (req.method === 'GET') { let prefs = { themePreference: 'follow' }; try { prefs = { ...prefs, ...readJson(path.join(pluginRoot, 'prefs.json')) } } catch (error) { if (error.code !== 'ENOENT') throw error } return sendJson(res, 200, { themePreference: ['follow', 'light', 'dark'].includes(prefs.themePreference) ? prefs.themePreference : 'follow' }) }
        if (req.method === 'POST') { const body = await readBody(req); if (!['follow', 'light', 'dark'].includes(body.themePreference)) return sendJson(res, 400, { ok: false, error: 'themePreference must be follow, light, or dark' }); await fsp.mkdir(pluginRoot, { recursive: true }); await fsp.writeFile(path.join(pluginRoot, 'prefs.json'), JSON.stringify({ themePreference: body.themePreference }, null, 2), 'utf8'); return sendJson(res, 200, { themePreference: body.themePreference }) }
        sendJson(res, 405, { ok: false, error: 'method not allowed' })
      }),
      route(`${API}/page`, async (req, res) => { if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' }); sendText(res, 200, 'text/html; charset=utf-8', await renderBoardPage()) }),
    ]
    const assets = { 'board.mjs': 'text/javascript; charset=utf-8', 'host-shim.js': 'text/javascript; charset=utf-8', 'board.css': 'text/css; charset=utf-8' }
    for (const [file, type] of Object.entries(assets)) routes.push(route(`${API}/assets/${file}`, async (req, res) => { if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' }); sendText(res, 200, type, await fsp.readFile(path.join(__dirname, 'page', file), 'utf8')) }))
    // 每条路由独立注册、独立兜底：宿主 WebServer.register 对重复的 (kind, path) 直接抛错
    // （webserver: duplicate exact route），而 Fiber._execute 的 safeCollect 对「effect 回调既没返回函数
    // 也没返回 null」会抛 TypeError('Invalid effect')。旧写法把两者叠加：任意一条注册失败就逐条冒穿 inject
    // 回调，apply 整体失败、六条路由一条都不留，热重启/HMR/前缀路径冲突时用户再次看到 404。
    // 现在单条失败只 warn 并继续注册其余路由；回调返回值严格限定为「disposer 或 null」，异常不再外抛。
    for (const item of routes) {
      const label = `flow-board: ${item.path}`
      try {
        webCtx.effect(() => {
          let disposer
          try {
            disposer = server.register(item)
          } catch (error) {
            webCtx.logger?.warn?.(`${label} 注册失败，已跳过该路由：${String(error?.message || error)}`)
            return null
          }
          return typeof disposer === 'function' ? disposer : null
        }, label)
      } catch (error) {
        // effect 本身登记目标 fiber 失败（fiber 已销毁等）时同样不能再抛，否则又回到逐条冒穿。
        webCtx.logger?.warn?.(`${label} 注册失败，已跳过该路由：${String(error?.message || error)}`)
      }
    }
  })
}
