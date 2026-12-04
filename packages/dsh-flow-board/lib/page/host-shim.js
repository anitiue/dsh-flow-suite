const API = '/api/flow-board'
const listeners = new Set()

function normalizeApiRoute(route) {
  const value = String(route || '')
  if (value === API || value.startsWith(`${API}/`)) return value
  return `${API}/${value.replace(/^\/+/, '')}`
}
let preference = 'follow'
let media = null
let snapshot = { theme: 'light', appearance: 'light' }
const PARENT_THEME = {
  '--dsw-alias-bg-primary': '--fb-parent-bg',
  '--dsw-alias-bg-secondary': '--fb-parent-card',
  '--dsw-alias-bg-tertiary': '--fb-parent-row',
  '--dsw-alias-border-l': '--fb-parent-border',
  '--dsw-alias-label-primary': '--fb-parent-label-primary',
  '--dsw-alias-label-secondary': '--fb-parent-label-secondary',
  '--dsw-alias-label-tertiary': '--fb-parent-label-tertiary',
  '--dsw-alias-brand-primary': '--fb-parent-brand',
  '--dsw-alias-state-success-primary': '--fb-parent-success',
  '--dsw-alias-state-warn-primary': '--fb-parent-warning',
  '--dsw-alias-state-error-primary': '--fb-parent-error',
  '--dsw-alias-interactive-bg-hover': '--fb-parent-hover',
}
export const THEME_VARIABLES = PARENT_THEME
const PARENT_PROPERTIES = Object.values(PARENT_THEME)
let initialized = false

function readParentTheme() {
  try {
    const root = window.parent.document.documentElement
    const style = window.parent.getComputedStyle(root)
    const values = Object.fromEntries(
      Object.entries(PARENT_THEME)
        .map(([source, target]) => [target, style.getPropertyValue(source).trim()])
        .filter(([, value]) => value),
    )
    const declared = root.dataset?.theme || root.getAttribute?.('data-theme') || ''
    const classes = String(root.className?.baseVal || root.className || '')
    const appearance = /dark/i.test(`${declared} ${classes}`)
      ? 'dark'
      : /light/i.test(`${declared} ${classes}`)
        ? 'light'
        : media?.matches ? 'dark' : 'light'
    return { values, appearance }
  } catch {
    return { values: {}, appearance: media?.matches ? 'dark' : 'light' }
  }
}

function resolveTheme() {
  const parent = preference === 'follow' ? readParentTheme() : { values: {}, appearance: preference }
  const root = document.documentElement
  root.dataset.theme = parent.appearance
  root.dataset.themeSource = preference
  for (const name of PARENT_PROPERTIES) root.style.removeProperty(name)
  if (preference === 'follow') for (const [name, value] of Object.entries(parent.values)) root.style.setProperty(name, value)
  snapshot = { theme: parent.appearance, appearance: parent.appearance, preference }
  return snapshot
}

function notify() {
  const next = resolveTheme()
  for (const listener of listeners) listener(next)
}

async function initialize() {
  if (initialized) return
  initialized = true
  try {
    const response = await fetch(`${API}/prefs`, { headers: { accept: 'application/json' } })
    if (response.ok) {
      const data = await response.json()
      if (['follow', 'light', 'dark'].includes(data.themePreference)) preference = data.themePreference
    }
  } catch {}
  try {
    media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener?.('change', notify)
  } catch {}
  try {
    const observer = new MutationObserver(notify)
    observer.observe(window.parent.document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
  } catch {}
  notify()
}

export function createHostUi() {
  void initialize()
  return {
    api: {
      fetch: async (route, options) => {
        const response = await fetch(normalizeApiRoute(route), options)
        if (response.status === 401) throw new Error('身份校验失败，请刷新页面后再试')
        return response
      },
    },
    theme: {
      getSnapshot: () => resolveTheme(),
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      setPreference: (value) => {
        if (['follow', 'light', 'dark'].includes(value)) {
          preference = value
          notify()
        }
      },
    },
    ready: () => {},
  }
}
