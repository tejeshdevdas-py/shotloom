import { copyImage, download, readImage, type Format } from './files.ts'
import { ExportEncoder, type Settings } from './encoding.ts'
import { canRender, layout, project, type Project } from './model.ts'

function editingText(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable ||
    target.matches('textarea, input:not([type]), input:is([type=text],[type=search],[type=email],[type=url],[type=tel],[type=password])'))
}

function modalOpen() {
  return !!document.querySelector('dialog[open]')
}

function pickImage(files: FileList) {
  const items = Array.from(files)
  return items.find(file => /^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(file.type))
    ?? items.find(file => /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name))
    ?? items[0]
}

export function connectFiles(get: () => Project, replace: (project: Project) => void, toast: (text: string) => void): void {
  const pick = document.querySelector<HTMLButtonElement>('#import')!
  const input = document.querySelector<HTMLInputElement>('#image-file')!
  const drop = document.querySelector<HTMLElement>('#drop')!
  const copy = document.querySelector<HTMLButtonElement>('#copy')!
  const openExport = document.querySelector<HTMLButtonElement>('#export')!
  let reading: AbortController | undefined
  let copying = false
  function updateButtons() {
    copy.disabled = !!reading || copying
    openExport.disabled = !!reading
    input.setAttribute('aria-busy', String(!!reading))
    pick.setAttribute('aria-busy', String(!!reading))
    copy.setAttribute('aria-busy', String(copying))
  }

  async function openImage(file: File) {
    if (modalOpen()) return
    reading?.abort()
    const request = new AbortController()
    const previous = get().source
    reading = request
    updateButtons()
    try {
      const source = await readImage(file, request.signal)
      if (reading !== request || previous !== get().source || modalOpen()) {
        source.width = source.height = 0
        if (reading === request && modalOpen()) toast('Close the dialog and open the image again.')
        return
      }
      const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 80) || 'Screenshot'
      replace(project(source, name))
    } catch (error) {
      if (reading === request) toast(error instanceof Error ? error.message : 'Could not open this image.')
    } finally {
      if (reading === request) {
        reading = undefined
        updateButtons()
      }
    }
  }

  pick.addEventListener('click', () => {
    if (!modalOpen()) input.click()
  })
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    input.value = '' // Allow selecting the same file again.
    if (file) void openImage(file)
  })
  document.addEventListener('paste', event => {
    if (modalOpen() || editingText(event.target) || !event.clipboardData?.files.length) return
    event.preventDefault()
    void openImage(pickImage(event.clipboardData.files))
  })

  function drag(event: DragEvent) {
    const transfer = event.dataTransfer
    if (!transfer) return
    if (!transfer.types.includes('Files')) {
      // Do not navigate away from unsaved work when a browser supplies a URL.
      if (transfer.types.includes('text/uri-list') && !editingText(event.target)) event.preventDefault()
      return
    }
    event.preventDefault()
    drop.hidden = modalOpen()
    transfer.dropEffect = drop.hidden ? 'none' : 'copy'
  }
  document.addEventListener('dragenter', drag)
  document.addEventListener('dragover', drag)
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) drop.hidden = true
  })
  document.addEventListener('dragend', () => { drop.hidden = true })
  window.addEventListener('blur', () => { drop.hidden = true })
  document.addEventListener('drop', event => {
    drop.hidden = true
    const transfer = event.dataTransfer
    if (!transfer) return
    if (!transfer.types.includes('Files')) {
      if (transfer.types.includes('text/uri-list') && !editingText(event.target)) {
        event.preventDefault()
        if (!modalOpen()) toast('Drop an image file from your device.')
      }
      return
    }
    event.preventDefault()
    if (modalOpen()) return
    const file = pickImage(transfer.files)
    if (file) void openImage(file)
    else toast('Drop an image file from your device.')
  })

  copy.addEventListener('click', async () => {
    if (modalOpen() || copy.disabled) return
    const current = get()
    copying = true
    updateButtons()
    try {
      await copyImage(current)
      if (current.source === get().source) toast('PNG copied to clipboard')
    } catch (error) {
      if (current.source === get().source) toast(error instanceof Error ? error.message : 'Could not copy this image.')
    } finally {
      copying = false
      updateButtons()
    }
  })

  connectExport(openExport, get, toast)
}

function readableSize(bytes: number) {
  if (bytes < 1000) return bytes + ' B'
  if (bytes < 1_000_000) return (bytes / 1000).toFixed(1) + ' kB'
  return (bytes / 1_000_000).toFixed(2) + ' MB'
}

function connectExport(open: HTMLButtonElement, get: () => Project, toast: (text: string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#export-dialog')!
  const title = document.querySelector<HTMLInputElement>('#export-title')!
  const format = document.querySelector<HTMLSelectElement>('#format')!
  const scale = document.querySelector<HTMLSelectElement>('#scale')!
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

  function busy(value: boolean) {
    save.disabled = title.disabled = format.disabled = scale.disabled = quality.disabled = value
    save.setAttribute('aria-busy', String(value))
    label.textContent = value ? 'Preparing…' : 'Download'
  }

  function stop() {
    clearTimeout(timer)
    active = undefined
    encoder.close()
    busy(false)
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
    const { width, height } = layout(project)
    const options = Array.from(scale.options)
    for (const option of options) {
      const factor = Number(option.value)
      const w = Math.round(width * factor), h = Math.round(height * factor)
      option.disabled = !canRender(w, h)
    }
    const available = options.filter(option => !option.disabled)
    save.disabled = scale.disabled = !available.length
    if (!available.length) {
      fileSize.setAttribute('aria-busy', 'false')
      encoder.close()
      size.textContent = 'Too large to export. Crop the image or reduce the padding.'
      return
    }
    if (!available.some(option => option.selected)) {
      scale.value = (available.find(option => option.value === '1') ?? available[0]).value
    }
    const factor = Number(scale.value)
    const matte = format.value === 'jpeg' && project.style.background === 'transparent' ? ' · White background' : ''
    size.textContent = `${Math.round(width * factor)} × ${Math.round(height * factor)} px${matte}`
    fileSize.value = 'Calculating…'
    fileSize.setAttribute('aria-busy', 'true')
    const job = active = {
      project, format: format.value as Format, scale: factor, quality: quality.valueAsNumber / 100,
    }
    // Avoid rendering intermediate slider values. Download bypasses this delay.
    timer = window.setTimeout(() => prepare(job, false), 180)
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
      if (job.project !== get()) {
        refresh()
        if (saving) toast('The image changed. Check the new size and download again.')
        return
      }
      fileSize.setAttribute('aria-busy', 'false')
      fileSize.value = readableSize(blob.size)
      fileSize.title = blob.size.toLocaleString() + ' bytes'
      if (saving) {
        download(blob, title.value.trim() || job.project.title)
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
    if (modalOpen() || open.disabled) return
    stop()
    title.value = get().title
    dialog.showModal()
    refresh()
  })
  dialog.addEventListener('close', () => { if (!dialog.open) stop() })
  format.addEventListener('change', refresh)
  scale.addEventListener('change', refresh)
  quality.addEventListener('input', refresh)
  title.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    save.click()
  })
  save.addEventListener('click', () => {
    if (active && !save.disabled) void prepare(active, true)
  })
}
