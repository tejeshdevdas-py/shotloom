import { readImage } from './files.ts'
import { clamp, type Project, type Source, type Style } from './model.ts'
import { $, input } from './ui.ts'
import { drawWallpaper, wallpapers } from './wallpapers.ts'

const colors = [
  '#f8dfcd', '#f7cad8', '#e3d5ff', '#cedfff', '#bae9e4', '#d2ecc0',
  '#ffffff', '#f1f1f4', '#c4c6ce', '#757888', '#353849', '#111218',
]

const fields = [
  ['padding', 'Padding', 'px'],
  ['radius', 'Corner radius', 'px'],
  ['shadow', 'Shadow', '%'],
] as const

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
  const color = input('color')
  const photo = input('background-file')
  const choose = $('choose-photo')
  const ratio = $<HTMLSelectElement>('ratio')
  const frame = $('frame')
  const address = input('address')
  const initial = new WeakMap<Source, Style>()
  let source: Source | undefined
  let lastFrame: Style['frame'] = 'light'
  let request = 0
  let edit = 0

  // Keep one undo step per gesture. A fresh edit of the same field starts a new group.
  function bind(field: HTMLInputElement, patch: () => Partial<Style> | undefined) {
    field.oninput = () => {
      const change = patch()
      if (change) apply(change, `inspector-${field.id}-${edit}`)
    }
    field.onchange = () => { edit++ }
    field.addEventListener('blur', () => { edit++ })
    if (field.type === 'text' || field.type === 'number') {
      field.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) field.blur()
      }
    }
  }

  function background(patch: Partial<Style>) {
    request++
    apply(patch)
  }
  const presets = wallpapers.map((name, wallpaper) => {
    const button = swatch(gradients, name, () => background({ background: 'gradient', wallpaper }))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 88
    canvas.style.position = 'absolute'
    canvas.setAttribute('aria-hidden', 'true')
    drawWallpaper(canvas.getContext('2d')!, wallpaper, canvas.width, canvas.height)
    button.prepend(canvas)
    return button
  })
  const solids = colors.map(value => {
    const button = swatch($('colors'), value, () => background({ background: 'solid', color: value }))
    button.style.backgroundColor = value
    return button
  })
  bind(color, () => ({ color: color.value }))
  $('shuffle').onclick = () => {
    const next = 1 + Math.floor(Math.random() * (wallpapers.length - 1))
    background({ background: 'gradient', wallpaper: (get().style.wallpaper + next) % wallpapers.length })
  }
  function pickPhoto() {
    request++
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
    // A later background choice, reset, undo or new screenshot takes precedence.
    const ticket = ++request
    const target = get()
    const current = () => ticket === request && target === get()
    try {
      const image = await readImage(file)
      if (current()) background({ background: 'image', photo: image })
    } catch (error) {
      if (current()) toast(error instanceof Error ? error.message : 'Could not load the background.')
    }
  }

  ratio.onchange = () => apply({ ratio: Number(ratio.value) })
  $('reset').onclick = () => {
    const style = initial.get(get().source)
    if (style) {
      lastFrame = 'light'
      background({ photo: undefined, ...style })
    }
  }
  const sliders = fields.map(([key, label, unit]) => {
    const slider = document.createElement('div')
    slider.className = 'slider'
    slider.innerHTML = `<div class="row">
      <label for="${key}">${label}</label>
      <label class="number"><input id="${key}-value" type="number" inputmode="numeric" min="0"
        aria-label="${label} (${unit})">${unit}</label>
    </div><input id="${key}" type="range" min="0">`
    $('sliders').append(slider)
    const range = input(key)
    const number = input(key + '-value')
    bind(range, () => ({ [key]: range.valueAsNumber }))
    const update = () => {
      const value = number.valueAsNumber
      if (!Number.isFinite(value)) return
      return { [key]: clamp(Math.round(value), 0, Number(number.max)) }
    }
    bind(number, update)
    number.onblur = () => { number.value = String(get().style[key]) }
    return (style: Style, max: number) => {
      const value = style[key]
      if (range.max !== String(max)) range.max = number.max = String(max)
      if (range.valueAsNumber !== value) range.value = String(value)
      if (document.activeElement !== number) number.value = String(value)
      range.setAttribute('aria-valuetext', value + ' ' + unit)
      range.style.setProperty('--fill', value / max * 100 + '%')
    }
  })
  frame.onclick = () => apply({ frame: get().style.frame === 'none' ? lastFrame : 'none' })
  frames.forEach(button => {
    button.onclick = () => apply({ frame: button.dataset.frame as Style['frame'] })
  })
  bind(address, () => ({ address: address.value }))

  return () => {
    const project = get()
    const style = project.style
    if (source !== project.source) {
      source = project.source
      request++
      lastFrame = 'light'
      if (!initial.has(source)) initial.set(source, style)
    }
    const pressed = (button: HTMLElement, on: boolean) => button.setAttribute('aria-pressed', String(on))
    backgrounds.forEach(button => pressed(button, button.dataset.bg === style.background))
    gradients.hidden = style.background !== 'gradient'
    $('solid').hidden = style.background !== 'solid'
    choose.hidden = style.background !== 'image'
    presets.forEach((button, i) => pressed(button, i === style.wallpaper))
    solids.forEach((button, i) => pressed(button, colors[i] === style.color))
    if (color.value !== style.color) color.value = style.color

    // Select by numeric value so decimal option strings like ".8" also round-trip.
    ratio.selectedIndex = Array.from(ratio.options).findIndex(option => Number(option.value) === style.ratio)
    const unit = Math.min(source.width, source.height * 1.6)
    sliders[0](style, Math.max(32, Math.round(unit * .29)))
    sliders[1](style, Math.max(8, Math.round(unit / 16)))
    sliders[2](style, 100)

    const shown = style.frame !== 'none'
    if (shown) lastFrame = style.frame
    frame.setAttribute('aria-checked', String(shown))
    $('frame-controls').hidden = !shown
    frames.forEach(button => pressed(button, button.dataset.frame === style.frame))
    if (address.value !== style.address) address.value = style.address
  }
}
