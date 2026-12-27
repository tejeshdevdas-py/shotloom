import { download, type Format } from './files.ts'
import { ExportEncoder, samePixels, type Settings } from './encoding.ts'
import { canRender, layout, type Project } from './model.ts'

function readableSize(bytes: number) {
  if (bytes < 1000) return bytes + ' B'
  if (bytes < 1_000_000) return (bytes / 1000).toFixed(1) + ' kB'
  return (bytes / 1_000_000).toFixed(2) + ' MB'
}

export function connectExport(open: HTMLButtonElement, get: () => Project, toast: (text: string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#export-dialog')!
  const title = document.querySelector<HTMLInputElement>('#export-title')!
  const format = document.querySelector<HTMLSelectElement>('#format')!
  const scale = document.querySelector<HTMLSelectElement>('#scale')!
  const custom = document.querySelector<HTMLElement>('#custom-size')!
  const pixelWidth = document.querySelector<HTMLInputElement>('#pixel-width')!
  const pixelHeight = document.querySelector<HTMLInputElement>('#pixel-height')!
  const options = Array.from(scale.options).filter(option => option.value !== 'custom')
  const quality = document.querySelector<HTMLInputElement>('#quality')!
  const qualityWrap = document.querySelector<HTMLElement>('#quality-wrap')!
  const qualityValue = document.querySelector<HTMLOutputElement>('#quality-value')!
  const size = document.querySelector<HTMLElement>('#export-size')!
  const fileSize = document.querySelector<HTMLOutputElement>('#file-size')!
  const save = document.querySelector<HTMLButtonElement>('#download')!
  const label = document.querySelector<HTMLElement>('#download-label')!
  const encoder = new ExportEncoder()
  type Job = Settings & { result?: Promise<Blob> }
  let active: Job | undefined
  let timer = 0
  let axis: HTMLInputElement | undefined
  let lastScale = 1

  const presets = document.createElement('div')
  presets.className = 'size-presets'
  presets.setAttribute('role', 'group')
  presets.setAttribute('aria-label', 'Set long edge')
  presets.innerHTML = '<div>Long edge <small>Aspect ratio locked</small></div>'
  const buttons = [720, 1080, 1440, 1920].map(pixels => {
    const button = document.createElement('button')
    button.textContent = pixels + ' px'
    button.value = String(pixels)
    button.onclick = () => {
      const { width, height } = layout(get())
      axis = width >= height ? pixelWidth : pixelHeight
      axis.valueAsNumber = pixels
      refresh()
    }
    presets.append(button)
    return button
  })
  custom.append(presets)
  size.setAttribute('aria-live', 'polite')

  function busy(value: boolean) {
    save.disabled = title.disabled = format.disabled = scale.disabled = quality.disabled = value
    pixelWidth.disabled = pixelHeight.disabled = value
    for (const button of buttons) button.disabled = value
    save.setAttribute('aria-busy', String(value))
    label.textContent = value ? 'Preparing…' : 'Download'
  }

  function stop() {
    clearTimeout(timer)
    active = undefined
    encoder.close()
    title.value = ''
    busy(false)
  }

  function invalid(message: string, field?: HTMLInputElement) {
    save.disabled = true
    fileSize.setAttribute('aria-busy', 'false')
    size.classList.add('error')
    size.textContent = message
    if (!custom.hidden) {
      for (const input of [pixelWidth, pixelHeight]) {
        if (!field || input === field) input.setAttribute('aria-invalid', 'true')
      }
    }
    encoder.close()
  }

  function showBytes(blob: Blob) {
    fileSize.setAttribute('aria-busy', 'false')
    fileSize.value = readableSize(blob.size)
    fileSize.title = blob.size.toLocaleString() + ' bytes'
  }

  function refresh() {
    clearTimeout(timer)
    encoder.invalidate()
    active = undefined
    busy(false)
    qualityWrap.hidden = format.value === 'png'
    qualityValue.value = quality.value + '%'
    quality.setAttribute('aria-valuetext', qualityValue.value)
    quality.style.setProperty('--fill', (quality.valueAsNumber - 1) / 99 * 100 + '%')
    fileSize.value = fileSize.title = ''
    const project = get()
    encoder.sync(project)
    const { width, height } = layout(project)
    const isCustom = scale.value === 'custom'
    custom.hidden = !isCustom
    size.classList.remove('error')
    // At 16,384 px Chrome silently trims a row or column from WebP exports.
    const side = format.value === 'webp' ? 16383 : 16384
    for (const field of [pixelWidth, pixelHeight]) {
      field.max = String(side)
      field.removeAttribute('aria-invalid')
    }
    for (const option of options) {
      const factor = Number(option.value)
      const w = Math.round(width * factor), h = Math.round(height * factor)
      option.disabled = !canRender(w, h) || Math.max(w, h) > side
    }
    const available = options.filter(option => !option.disabled)
    let factor = lastScale
    if (!isCustom) {
      axis = undefined
      if (!available.length) {
        lastScale = 1920 / Math.max(width, height)
        return invalid('No preset fits. Choose Custom to set a smaller size.')
      }
      if (!available.some(option => option.selected)) {
        scale.value = (available.find(option => option.value === '1') ?? available[0]).value
      }
      factor = lastScale = Number(scale.value)
    } else if (axis) {
      const value = axis.valueAsNumber
      if (!Number.isInteger(value) || value <= 0) {
        const other = axis === pixelWidth ? pixelHeight : pixelWidth
        other.value = ''
        for (const button of buttons) button.setAttribute('aria-pressed', 'false')
        return invalid('Enter a whole number of pixels greater than zero.', axis)
      }
      // Only the edited side drives the scale. Never feed a rounded companion
      // dimension back into the calculation when quality or format changes.
      const base = axis === pixelWidth ? width : height
      const other = axis === pixelWidth ? height : width
      factor = value / base
      // Round half pixels up even if the division lost a bit of precision
      // (82 / 100 * 75, for example, is slightly below 61.5).
      if (Math.round(factor * other) < Math.round(value * other / base)) factor *= 1 + Number.EPSILON
      if (!Number.isFinite(factor * Math.max(width, height))) {
        return invalid('Choose smaller dimensions.', axis)
      }
    }
    const w = Math.round(width * factor), h = Math.round(height * factor)
    if (isCustom) {
      if (axis !== pixelWidth) pixelWidth.valueAsNumber = w
      if (axis !== pixelHeight) pixelHeight.valueAsNumber = h
      for (const button of buttons) button.setAttribute('aria-pressed', String(+button.value === Math.max(w, h)))
    }
    if (!w || !h) return invalid('Increase the size to keep both dimensions at least 1 px.', axis)
    if (Math.max(w, h) > side) {
      return invalid(side === 16383 ? 'WebP supports up to 16,383 px per side. Reduce the size or choose PNG.'
        : 'Choose dimensions up to 16,384 px per side.')
    }
    if (!canRender(w, h)) return invalid('Reduce the dimensions to stay within 32 megapixels.')
    const matte = format.value === 'jpeg' && project.style.background === 'transparent' ? ' · White background' : ''
    size.textContent = `${w} × ${h} px${matte}`
    const job: Job = {
      project, format: format.value as Format, scale: factor, quality: quality.valueAsNumber / 100,
    }
    active = job
    const cached = encoder.cached(job)
    if (cached) {
      job.result = Promise.resolve(cached)
      showBytes(cached)
      return
    }
    fileSize.value = 'Calculating…'
    fileSize.setAttribute('aria-busy', 'true')
    // Avoid rendering intermediate slider values. Download bypasses this delay.
    timer = window.setTimeout(() => prepare(job, false), 160)
  }

  async function prepare(job: Job, saving: boolean) {
    if (job !== active || !dialog.open) return
    if (saving) {
      clearTimeout(timer)
      busy(true)
    }
    const valid = () => dialog.open && job === active && (saving || !save.disabled)
    try {
      // The preview and download share a single encode, even while it is in flight.
      const blob = await (job.result ??= encoder.encode(job))
      if (!valid()) return
      if (!samePixels(job.project, get())) {
        refresh()
        if (saving) toast('The image changed. Check the new size and download again.')
        return
      }
      showBytes(blob)
      if (saving) {
        download(blob, title.value.trim() || get().title)
        dialog.close()
        stop()
      }
    } catch (error) {
      if (!valid()) return
      job.result = undefined
      encoder.close()
      busy(false)
      fileSize.setAttribute('aria-busy', 'false')
      fileSize.value = fileSize.title = ''
      size.textContent = error instanceof Error ? error.message : 'Could not prepare this image.'
      label.textContent = 'Retry download'
    }
  }

  open.addEventListener('click', () => {
    if (document.querySelector('dialog[open]') || open.disabled) return
    stop()
    title.value = get().title
    dialog.showModal()
    refresh()
  })
  dialog.addEventListener('close', () => { if (!dialog.open) stop() })
  format.addEventListener('change', refresh)
  scale.addEventListener('change', refresh)
  quality.addEventListener('input', refresh)
  for (const field of [title, pixelWidth, pixelHeight]) {
    if (field !== title) {
      field.setAttribute('aria-describedby', 'export-size')
      field.addEventListener('input', () => { axis = field; refresh() })
    }
    field.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return
      event.preventDefault()
      save.click()
    })
  }
  save.addEventListener('click', () => {
    if (active && !save.disabled) void prepare(active, true)
  })
  return () => {
    const project = get()
    encoder.sync(project)
    if (active && !samePixels(active.project, project)) {
      if (dialog.open) refresh()
      else stop()
    }
  }
}
