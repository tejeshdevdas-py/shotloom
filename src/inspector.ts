import { readImage } from './files.ts'
import { clamp, type Project, type Source, type Style } from './model.ts'
import { connectPresets, limits } from './presets.ts'
import { $, input } from './ui.ts'
import { drawWallpaper, wallpapers } from './wallpapers.ts'

const colors = [
  '#f8dfcd', '#f7cad8', '#e3d5ff', '#cedfff', '#bae9e4', '#d2ecc0',
  '#ffffff', '#f1f1f4', '#c4c6ce', '#757888', '#353849', '#111218',
]

const fields = ['padding', 'radius', 'shadow'] as const
const labels = { padding: 'Padding', radius: 'Corner radius', shadow: 'Shadow' }

function parseHex(value: string) {
  const raw = value.trim().replace(/^#/, '').toLowerCase()
  if (/^[a-f0-9]{6}$/.test(raw)) return '#' + raw
  if (/^[a-f0-9]{3}$/.test(raw)) return '#' + raw.replace(/./g, '$&$&')
}

// Each grid is a single Tab stop. Arrow keys move and apply the focused color.
function grid(parent: HTMLElement, label: string, buttons: HTMLButtonElement[]) {
  parent.setAttribute('role', 'group')
  parent.setAttribute('aria-label', label)
  const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 6, ArrowUp: -6 }
  buttons.forEach((button, index) => {
    button.onkeydown = event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      const step = steps[event.key]
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : step ? (index + step + buttons.length) % buttons.length : -1
      if (next < 0) return
      event.preventDefault()
      buttons[next].focus()
      buttons[next].click()
    }
  })
  return (selected: number) => {
    buttons.forEach((button, i) => {
      const tab = i === Math.max(0, selected) ? 0 : -1
      if (button.tabIndex !== tab) button.tabIndex = tab
      const pressed = String(i === selected)
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed)
    })
  }
}

function swatch(parent: HTMLElement, label: string, select: () => void) {
  const button = document.createElement('button')
  button.className = 'swatch'
  button.setAttribute('aria-label', label)
  button.dataset.tip = label
  button.innerHTML = `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M4.5 10.5 8.5 14.5 16 6" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`
  button.onclick = select
  parent.append(button)
  return button
}

export function makeInspector(
  get: () => Project,
  apply: (patch: Partial<Style>, group?: string) => void,
  toast: (text: string) => void,
): () => void {
  const backgrounds = document.querySelectorAll<HTMLButtonElement>('[data-bg]')
  const frames = document.querySelectorAll<HTMLButtonElement>('[data-frame]')
  const gradients = $('gradients')
  const solid = $('solid')
  const color = input('color')
  const hex = input('hex')
  const photo = input('background-file')
  const choose = $('choose-photo')
  const ratio = $<HTMLSelectElement>('ratio')
  const ratios = Array.from(ratio.options, option => Number(option.value))
  const frame = $('frame')
  const address = input('address')
  const initial = new WeakMap<Source, Style>()
  const lastFrame = new WeakMap<Source, Style['frame']>()
  let source: Source | undefined
  let previous: Style | undefined
  let pendingPhoto: AbortController | undefined
  let edit = 0
  const groupFor = (field: HTMLInputElement) => `inspector-${field.id}-${edit}`

  // Keep one undo step per gesture. A fresh edit of the same field starts a new group.
  function bind(field: HTMLInputElement, patch: () => Partial<Style> | undefined) {
    field.oninput = () => {
      const change = patch()
      if (change) apply(change, groupFor(field))
    }
    field.onchange = () => { edit++ }
    field.addEventListener('blur', () => { edit++ })
    if (field.type === 'text' || field.type === 'number') {
      field.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) field.blur()
      }
    }
  }

  function cancelPhoto() {
    pendingPhoto?.abort()
    pendingPhoto = undefined
  }
  function background(patch: Partial<Style>) {
    cancelPhoto()
    apply(patch)
  }
  const thumbnails: HTMLCanvasElement[] = []
  const presets = wallpapers.map((name, wallpaper) => {
    const button = swatch(gradients, name, () => background({ background: 'gradient', wallpaper }))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 88
    canvas.style.position = 'absolute'
    canvas.setAttribute('aria-hidden', 'true')
    drawWallpaper(canvas.getContext('2d')!, wallpaper, canvas.width, canvas.height)
    thumbnails.push(canvas)
    button.prepend(canvas)
    return button
  })
  const solids = colors.map(value => {
    const button = swatch($('colors'), value, () => background({ background: 'solid', color: value }))
    button.style.backgroundColor = value
    return button
  })
  const selectGradient = grid(gradients, 'Gradients', presets)
  const selectSolid = grid($('colors'), 'Solid colors', solids)
  connectPresets(get, background, toast, thumbnails, new Set(ratios))
  bind(color, () => ({ color: color.value }))
  let firstColor = ''
  hex.onfocus = () => {
    firstColor = get().style.color
    hex.select()
  }
  hex.oninput = () => {
    const value = parseHex(hex.value)
    if (/^#?[a-f0-9]{0,6}$/i.test(hex.value.trim())) hex.removeAttribute('aria-invalid')
    else hex.setAttribute('aria-invalid', 'true')
    if (value && hex.value.replace(/^#/, '').length === 6) apply({ color: value }, 'hex-' + edit)
  }
  hex.onkeydown = event => {
    if (event.isComposing) return
    if (event.key === 'Escape') hex.value = firstColor
    if (event.key === 'Enter' || event.key === 'Escape') hex.blur()
  }
  hex.onblur = () => {
    const value = parseHex(hex.value)
    if (value) apply({ color: value }, 'hex-' + edit)
    else toast('Enter a three- or six-digit hex color, such as #08C or #0088CC.')
    hex.removeAttribute('aria-invalid')
    hex.value = get().style.color.toUpperCase()
    edit++
  }
  hex.onpaste = event => {
    const pasted = event.clipboardData?.getData('text')
    if (!pasted) return
    // Validate before maxlength can silently truncate an eight-digit color.
    event.preventDefault()
    const value = parseHex(pasted)
    if (!value) {
      toast('Paste a three- or six-digit hex color.')
      return
    }
    hex.value = value.toUpperCase()
    hex.removeAttribute('aria-invalid')
    apply({ color: value }, 'hex-' + edit)
  }
  $('shuffle').onclick = () => {
    const next = 1 + Math.floor(Math.random() * (wallpapers.length - 1))
    background({ background: 'gradient', wallpaper: (get().style.wallpaper + next) % wallpapers.length })
  }
  function pickPhoto() {
    cancelPhoto()
    photo.value = ''
    photo.click()
  }
  backgrounds.forEach(button => {
    button.onclick = () => {
      const mode = button.dataset.bg as Style['background']
      if (mode === 'image' && !get().style.photo) pickPhoto()
      else background({ background: mode })
    }
  })
  choose.onclick = pickPhoto
  photo.onchange = async () => {
    const file = photo.files?.[0]
    if (!file) return
    // Let unrelated edits proceed while the image decodes. A later choice,
    // reset, background undo or new screenshot takes precedence.
    cancelPhoto()
    const controller = new AbortController()
    pendingPhoto = controller
    photo.value = ''
    try {
      const image = await readImage(file, controller.signal)
      if (!controller.signal.aborted) {
        pendingPhoto = undefined
        apply({ background: 'image', photo: image })
      }
    } catch (error) {
      if (!controller.signal.aborted) toast(error instanceof Error ? error.message : 'Could not load the background.')
    } finally {
      if (pendingPhoto === controller) pendingPhoto = undefined
    }
  }

  ratio.onchange = () => apply({ ratio: Number(ratio.value) })
  $('reset').onclick = () => {
    const style = initial.get(get().source)
    if (style) {
      lastFrame.delete(get().source)
      background({ photo: undefined, ...style })
    }
  }
  const sliders = fields.map(key => {
    const label = labels[key]
    const unit = key === 'shadow' ? '%' : 'px'
    const slider = document.createElement('div')
    slider.className = 'slider'
    slider.innerHTML = `<div class="row">
      <label for="${key}" data-tip="Double-click to reset">${label}</label>
      <label class="number"><input id="${key}-value" type="number" inputmode="numeric" min="0" step="1"
        aria-label="${label} (${unit})">${unit}</label>
    </div><input id="${key}" type="range" min="0" aria-description="Double-click or press Enter to reset">`
    $('sliders').append(slider)
    const range = input(key)
    const number = input(key + '-value')
    const reset = (group?: string) => {
      const original = initial.get(get().source)
      if (original) apply({ [key]: original[key] }, group)
    }
    // The browser moves the thumb on the first click. Keep that intermediate
    // position out of undo history if the user was double-clicking to reset.
    let firstClick: string | undefined
    range.onmousedown = event => {
      if (event.detail === 1) firstClick = groupFor(range)
    }
    range.ondblclick = () => reset(firstClick)
    slider.querySelector('label')!.ondblclick = () => reset()
    range.onkeydown = event => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      reset()
    }
    bind(range, () => ({ [key]: range.valueAsNumber }))
    const update = () => {
      const value = number.valueAsNumber
      if (!Number.isFinite(value)) return
      const bounded = clamp(Math.round(value), 0, Number(number.max))
      if (value !== bounded) number.valueAsNumber = bounded
      return { [key]: bounded }
    }
    bind(number, update)
    number.onblur = () => { number.value = String(get().style[key]) }
    number.addEventListener('keydown', event => {
      if (!event.shiftKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      const value = get().style[key] + (event.key === 'ArrowUp' ? 10 : -10)
      number.valueAsNumber = clamp(value, 0, Number(number.max))
      number.dispatchEvent(new Event('input'))
    })
    return (value: number, max: number) => {
      if (range.max !== String(max)) range.max = number.max = String(max)
      if (range.valueAsNumber !== value) range.value = String(value)
      if (document.activeElement !== number) number.value = String(value)
      range.setAttribute('aria-valuetext', value + ' ' + unit)
      range.style.setProperty('--fill', value / max * 100 + '%')
    }
  })
  frame.onclick = () => apply({ frame: get().style.frame === 'none' ? lastFrame.get(get().source) ?? 'light' : 'none' })
  frames.forEach(button => {
    button.onclick = () => apply({ frame: button.dataset.frame as Style['frame'] })
  })
  bind(address, () => ({ address: address.value }))

  return () => {
    const project = get(), style = project.style
    const changedSource = source !== project.source
    if (!changedSource && style === previous) return
    const before = previous
    previous = style
    if (changedSource) {
      source = project.source
      if (!initial.has(source)) initial.set(source, style)
    }
    if (changedSource || before?.background !== style.background || before.photo !== style.photo ||
        before.wallpaper !== style.wallpaper || before.color !== style.color) cancelPhoto()
    const pressed = (button: HTMLElement, on: boolean) => button.setAttribute('aria-pressed', String(on))
    if (before?.background !== style.background) {
      backgrounds.forEach(button => pressed(button, button.dataset.bg === style.background))
      gradients.hidden = style.background !== 'gradient'
      solid.hidden = style.background !== 'solid'
      choose.hidden = style.background !== 'image'
    }
    if (before?.wallpaper !== style.wallpaper) selectGradient(style.wallpaper)
    if (before?.color !== style.color) {
      selectSolid(colors.indexOf(style.color))
      if (color.value !== style.color) color.value = style.color
      if (document.activeElement !== hex) hex.value = style.color.toUpperCase()
    }

    // Select by numeric value so decimal option strings like ".8" also round-trip.
    if (before?.ratio !== style.ratio) ratio.selectedIndex = ratios.indexOf(style.ratio)
    const max = limits(project.source)
    fields.forEach((key, i) => {
      if (changedSource || before?.[key] !== style[key]) sliders[i](style[key], max[key])
    })
    if (changedSource || before?.frame !== style.frame) {
      const shown = style.frame !== 'none'
      if (shown) lastFrame.set(project.source, style.frame)
      frame.setAttribute('aria-checked', String(shown))
      $('frame-controls').hidden = !shown
      frames.forEach(button => pressed(button, button.dataset.frame === style.frame))
    }
    if (before?.address !== style.address && address.value !== style.address) address.value = style.address
  }
}
