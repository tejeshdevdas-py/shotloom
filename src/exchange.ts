import { copyImage, readImage } from './files.ts'
import { connectExport } from './export-dialog.ts'
import { project, type Project } from './model.ts'
import { decodeProject } from './project-file.ts'
import { connectProjectSave } from './project-dialog.ts'
import type { PremiumAccess } from './premium.ts'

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
    ?? items.find(file => /\.(png|jpe?g|webp|gif|avif|bmp|shotloom)$/i.test(file.name))
    ?? items[0]
}

export function connectFiles(get: () => Project, replace: (project: Project) => void,
  toast: (text: string) => void, premium: PremiumAccess, editing = () => false) {
  const pick = document.querySelector<HTMLButtonElement>('#import')!
  const input = document.querySelector<HTMLInputElement>('#image-file')!
  const drop = document.querySelector<HTMLElement>('#drop')!
  const copy = document.querySelector<HTMLButtonElement>('#copy')!
  const openExport = document.querySelector<HTMLButtonElement>('#export')!
  const projectSave = document.querySelector<HTMLButtonElement>('#save-project')!
  let reading: AbortController | undefined
  let copying = false
  function updateButtons() {
    copy.disabled = !!reading || copying
    openExport.disabled = !!reading
    projectSave.disabled = !!reading
    input.setAttribute('aria-busy', String(!!reading))
    pick.setAttribute('aria-busy', String(!!reading))
    copy.setAttribute('aria-busy', String(copying))
  }

  async function openImage(file: File) {
    if (modalOpen()) return
    if (editing()) return toast('Finish the current edit first.')
    reading?.abort()
    const request = new AbortController()
    const previous = get().source
    reading = request
    updateButtons()
    try {
      const editable = /\.shotloom$/i.test(file.name) || file.type === 'application/x-shotloom'
      const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 80) || 'Screenshot'
      const next = editable ? await decodeProject(file, request.signal)
        : project(await readImage(file, request.signal), name)
      if (reading !== request || previous !== get().source || modalOpen() || editing()) {
        next.source.width = next.source.height = 0
        if (next.style.photo) next.style.photo.width = next.style.photo.height = 0
        if (reading === request && modalOpen()) toast('Close the dialog and open the file again.')
        else if (reading === request && editing()) toast('Finish editing and open the file again.')
        return
      }
      replace(next)
      if (editable) toast('Editable project opened')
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

  connectProjectSave(get, toast)
  return connectExport(openExport, get, toast, premium)
}
