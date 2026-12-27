import type { Project } from './model.ts'
import { downloadProject, encodeProject } from './project-file.ts'
import { button, dialog, input } from './ui.ts'

export function connectProjectSave(get: () => Project, toast: (text: string) => void) {
  const open = button('save-project'), save = button('project-download')
  const box = dialog('project-dialog'), name = input('project-title')
  const label = save.querySelector('span')!
  let revision = 0

  function busy(value: boolean) {
    save.disabled = name.disabled = value
    save.setAttribute('aria-busy',String(value))
    label.textContent = value ? 'Preparing project…' : 'Download project'
  }
  open.onclick = () => {
    if (open.disabled || document.querySelector('dialog[open]')) return
    revision++
    busy(false)
    name.value = get().title
    box.showModal()
    name.select()
  }
  box.onclose = () => {
    if (!box.open) {
      revision++
      busy(false)
      name.value = ''
    }
  }
  button('project-export').onclick = () => {
    box.close()
    button('export').click()
  }
  name.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      save.click()
    }
  }
  save.onclick = async () => {
    if (save.disabled || !box.open) return
    const id = ++revision
    const p = get()
    const title = name.value.trim() || p.title
    busy(true)
    try {
      const file = await encodeProject({ ...p, title })
      if (id !== revision || !box.open) return
      if (get() !== p) return toast('The image changed. Save the project again.')
      downloadProject(file,title)
      box.close()
    } catch (error) {
      if (id === revision && box.open) toast(error instanceof Error ? error.message : 'Could not save this project.')
    } finally {
      if (id === revision) busy(false)
    }
  }
}
