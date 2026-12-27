import { copyImage, download, exportImage, readImage } from './files.ts'
import { canRender, layout, project, type Project } from './model.ts'

function editingText(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable ||
    target.matches('textarea, input:not([type]), input:is([type=text],[type=search],[type=email],[type=url],[type=tel],[type=password])'))
}

function modalOpen() {
  return !!document.querySelector('dialog[open]')
}

export function connectFiles(get: () => Project, replace: (project: Project) => void, toast: (text: string) => void): void {
  const input = document.querySelector<HTMLInputElement>('#image-file')!
  const drop = document.querySelector<HTMLElement>('#drop')!
  const copy = document.querySelector<HTMLButtonElement>('#copy')!
  const openExport = document.querySelector<HTMLButtonElement>('#export')!
  const dialog = document.querySelector<HTMLDialogElement>('#export-dialog')!
  const title = document.querySelector<HTMLInputElement>('#export-title')!
  const format = document.querySelector<HTMLSelectElement>('#format')!
  const scale = document.querySelector<HTMLSelectElement>('#scale')!
  const size = document.querySelector<HTMLElement>('#export-size')!
  const save = document.querySelector<HTMLButtonElement>('#download')!

  let reading = false, copying = false, request = 0
  function updateButtons() {
    copy.disabled = reading || copying
    openExport.disabled = reading
  }

  async function openImage(file: File) {
    if (modalOpen()) return
    const id = ++request
    const previous = get().source
    reading = true
    updateButtons()
    try {
      const source = await readImage(file)
      // Another selection can finish while this one is still decoding.
      if (id !== request || previous !== get().source) return
      if (modalOpen()) {
        toast('Close the dialog and open the image again.')
        return
      }
      const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 80) || 'Screenshot'
      replace(project(source, name))
    } catch (error) {
      if (id === request) toast(error instanceof Error ? error.message : 'Could not open this image.')
    } finally {
      if (id === request) {
        reading = false
        updateButtons()
      }
    }
  }

  document.querySelector('#import')!.addEventListener('click', () => {
    if (!modalOpen()) input.click()
  })
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    input.value = '' // Allow selecting the same file again.
    if (file) void openImage(file)
  })
  document.addEventListener('paste', event => {
    if (modalOpen() || editingText(event.target) || !event.clipboardData?.files.length) return
    const files = Array.from(event.clipboardData.files)
    event.preventDefault()
    void openImage(files.find(f => f.type.startsWith('image/')) ?? files[0])
  })

  function drag(event: DragEvent) {
    const transfer = event.dataTransfer
    if (!transfer?.types.includes('Files')) return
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
  document.addEventListener('drop', event => {
    drop.hidden = true
    const transfer = event.dataTransfer
    if (!transfer?.types.includes('Files')) return
    event.preventDefault()
    if (modalOpen()) return
    const files = Array.from(transfer.files)
    const file = files.find(f => f.type.startsWith('image/')) ?? files[0]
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

  function updateSize() {
    const { width, height } = layout(get())
    const options = Array.from(scale.options)
    for (const option of options) {
      const factor = Number(option.value)
      const w = Math.round(width * factor), h = Math.round(height * factor)
      option.disabled = w < 1 || h < 1 || !canRender(w, h)
    }
    const available = options.filter(option => !option.disabled)
    save.disabled = scale.disabled = !available.length
    if (!available.length) {
      size.textContent = 'Too large to export. Crop the image or reduce the padding.'
      return
    }
    if (!available.some(option => option.selected)) {
      scale.value = (available.find(option => option.value === '1') ?? available[0]).value
    }
    const factor = Number(scale.value)
    const matte = format.value === 'jpeg' ? ' · Transparent areas become white' : ''
    size.textContent = `${Math.round(width * factor)} × ${Math.round(height * factor)} px${matte}`
  }

  // Closing and reopening the dialog invalidates any encode still in flight.
  let session = 0
  function ready() {
    title.disabled = format.disabled = false
    save.removeAttribute('aria-busy')
    updateSize()
  }
  openExport.addEventListener('click', () => {
    if (modalOpen() || reading) return
    session++
    title.value = get().title
    ready()
    dialog.showModal()
  })
  format.addEventListener('change', updateSize)
  scale.addEventListener('change', updateSize)
  save.addEventListener('click', async () => {
    if (!dialog.open || save.disabled) return
    const id = session, current = get()
    const type = format.value as Parameters<typeof exportImage>[1]
    const name = title.value.trim() || current.title
    save.disabled = title.disabled = format.disabled = scale.disabled = true
    save.setAttribute('aria-busy', 'true')
    try {
      const blob = await exportImage(current, type, Number(scale.value))
      if (!dialog.open || id !== session) return
      if (get().source !== current.source) {
        dialog.close()
        toast('The image changed. Open Export again.')
        return
      }
      download(blob, name)
      dialog.close()
    } catch (error) {
      if (dialog.open && id === session) toast(error instanceof Error ? error.message : 'Could not download this image.')
    } finally {
      if (id === session) ready()
    }
  })
}
