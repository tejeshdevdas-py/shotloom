import { type Project, type Source, type Style } from './model.ts'
import { $, button, dialog, input } from './ui.ts'
import { wallpapers } from './wallpapers.ts'

const storageKey = 'shotloom.styles.v1'
type Saved = Pick<Style, 'frame' | 'ratio' | 'padding' | 'radius' | 'shadow'> & {
  name: string
} & (
  { background: 'solid', color: string } |
  { background: 'gradient', wallpaper: number } |
  { background: 'transparent' }
)

export function limits(source: Source) {
  const unit = Math.min(source.width, source.height * 1.6)
  return { padding: Math.max(32, Math.round(unit * .29)), radius: Math.max(8, Math.round(unit / 16)), shadow: 100 }
}

// Only persist the visible appearance. Never spread a Project or Style into storage.
function snapshot(name: string, { source, style }: Project): Saved | undefined {
  const { background, color, wallpaper, frame, ratio, shadow } = style
  const max = limits(source)
  const padding = style.padding / max.padding
  const radius = style.radius / max.radius
  const base = { name, frame, ratio, shadow, padding, radius }
  if (background === 'gradient') return { ...base, background, wallpaper }
  if (background === 'solid') return { ...base, background, color }
  if (background === 'transparent') return { ...base, background }
}

// Storage can contain old or malformed entries. Rebuild from the same allowlist
// so unrecognized keys never reach an edit or a subsequent save.
function decode(raw: string | null, ratios: ReadonlySet<number>): Saved[] {
  if (!raw) return []
  let items: unknown
  try { items = JSON.parse(raw) } catch { return [] }
  if (!Array.isArray(items)) return []
  const styles: Saved[] = []
  const names = new Set<string>()
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const { name, frame, ratio, shadow, padding, radius, background, color, wallpaper } = item
    if (typeof name !== 'string' || !name.trim() || name !== name.trim() || name.length > 40 ||
        names.has(name.toLowerCase()) || !ratios.has(ratio) || !['none','light','dark','glass'].includes(frame) ||
        !Number.isInteger(shadow) || shadow < 0 || shadow > 100 ||
        ![padding, radius].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) continue
    const base = { name, frame, ratio, shadow, padding, radius }
    if (background === 'gradient' && Number.isInteger(wallpaper) && wallpapers[wallpaper]) {
      styles.push({ ...base, background, wallpaper })
    } else if (background === 'solid' && typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color)) {
      styles.push({ ...base, background, color: color.toLowerCase() })
    } else if (background === 'transparent') {
      styles.push({ ...base, background })
    } else continue
    names.add(name.toLowerCase())
  }
  return styles
}

function preview(style: Saved, thumbnails: HTMLCanvasElement[]) {
  const swatch = document.createElement('span')
  swatch.className = 'style-preview'
  swatch.setAttribute('aria-hidden', 'true')
  if (style.background === 'solid') swatch.style.backgroundColor = style.color
  if (style.background === 'transparent') swatch.classList.add('checkers')
  if (style.background === 'gradient') {
    const tile = document.createElement('canvas')
    tile.width = tile.height = 48
    tile.style.cssText = 'display:block;width:100%;height:100%;border-radius:inherit'
    tile.getContext('2d')?.drawImage(thumbnails[style.wallpaper], 0, 0, 48, 48)
    swatch.append(tile)
  }
  return swatch
}

export function connectPresets(
  get: () => Project, apply: (patch: Partial<Style>) => void, toast: (text: string) => void,
  thumbnails: HTMLCanvasElement[], ratios: ReadonlySet<number>,
) {
  const list = $('styles')
  const modal = dialog('style-dialog')
  const description = modal.querySelector('p')!
  const hint = description.textContent
  const save = button('save-style')
  const confirm = button('save-style-confirm')
  const name = input('style-name')
  let removing: Saved | undefined
  let pending: Saved | undefined
  let styles: Saved[] = []
  let persistent = true
  try { styles = decode(localStorage.getItem(storageKey), ratios) } catch { persistent = false }

  function show(remove?: Saved) {
    removing = remove
    $('style-heading').textContent = confirm.textContent = remove ? 'Delete style' : 'Save style'
    name.parentElement!.hidden = !!remove
    name.value = ''
    confirm.disabled = !remove
    description.textContent = remove ? `Delete “${remove.name}”? This cannot be undone.`
      : persistent ? hint : 'Storage is unavailable. This style will last until you reload or close the tab.'
    modal.showModal()
    if (!remove) name.focus()
  }

  function render() {
    const rows = document.createDocumentFragment()
    for (const style of styles) {
      const row = document.createElement('div')
      row.className = 'style-row'
      const load = document.createElement('button')
      load.className = 'style-apply'
      load.setAttribute('aria-label', 'Apply ' + style.name)
      const label = document.createElement('span')
      label.className = 'style-label'
      label.textContent = style.name
      load.append(preview(style, thumbnails), label)
      load.onclick = () => {
        const { name, ...settings } = style
        const max = limits(get().source)
        const padding = Math.round(max.padding * style.padding)
        const radius = Math.round(max.radius * style.radius)
        apply({ ...settings, padding, radius })
        toast(`Applied “${name}”`)
      }
      const remove = document.createElement('button')
      remove.className = 'style-delete'
      remove.setAttribute('aria-label', 'Delete ' + style.name)
      remove.dataset.tip = 'Delete style'
      remove.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7"/></svg>`
      remove.onclick = () => show(style)
      row.append(load, remove)
      rows.append(row)
    }
    if (!styles.length) {
      const empty = document.createElement('p')
      empty.className = 'style-empty'
      empty.textContent = 'Save a style to reuse it on another screenshot.'
      rows.append(empty)
    }
    list.replaceChildren(rows)
  }

  save.onclick = () => {
    pending = snapshot('', get())
    if (!pending) {
      toast('Choose a gradient, solid color or transparent background before saving a style.')
      return
    }
    show()
  }
  name.oninput = () => { confirm.disabled = !name.value.trim() }
  name.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      confirm.click()
    }
  }
  confirm.onclick = () => {
    const value = name.value.trim()
    if (removing) {
      styles = styles.filter(item => item !== removing)
    } else {
      if (styles.some(item => item.name.toLowerCase() === value.toLowerCase())) {
        toast('A style with this name already exists. Choose another name.')
        name.select()
        return
      }
      if (!pending || !value) return
      styles.unshift({ ...pending, name: value })
    }
    if (persistent) {
      try { localStorage.setItem(storageKey, JSON.stringify(styles)) } catch { persistent = false }
    }
    modal.close()
    render()
    if (removing) save.focus()
    const action = removing ? 'Style deleted' : 'Style saved'
    toast(persistent ? action : action + ' in this tab only. Browser storage is unavailable.')
  }
  window.addEventListener('storage', event => {
    if (!persistent || (event.key !== null && event.key !== storageKey)) return
    if (event.storageArea !== localStorage) return
    styles = decode(event.newValue, ratios)
    if (modal.open && removing) {
      modal.close()
      toast('Saved styles changed in another tab. Please choose again.')
    }
    render()
  })
  render()
}
