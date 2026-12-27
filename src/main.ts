import { editor } from './editor.ts'
import { connectFiles } from './exchange.ts'
import { makeInspector } from './inspector.ts'
import { History, project, type Project } from './model.ts'
import { makeSample } from './sample.ts'
import { $, button, input, setupUI, toast } from './ui.ts'
import { View } from './view.ts'
import { enablePinch } from './pinch.ts'
import { connectPanels } from './panels.ts'
import { connectPremium } from './premium.ts'

function start(initial: Project) {
  const history = new History(initial)
  let group: string | undefined
  const get = () => history.state
  const view = new View(initial)
  const title = input('title')
  const edits = editor(view,get,commit)
  view.canZoom = () => !edits.busy
  enablePinch(view,edits)
  const inspect = makeInspector(get,(patch,key) => {
    const p = get()
    if (Object.entries(patch).every(([k,v]) => p.style[k as keyof typeof p.style] === v)) return
    commit({...p,style:{...p.style,...patch}}, key)
  },toast)

  let displayedTitle: string | undefined
  function sync() {
    const p = get()
    if (document.activeElement !== title && (displayedTitle !== p.title || title.value !== p.title)) {
      title.value = displayedTitle = p.title
      title.style.width = Math.ceil(measure.measureText(title.value).width) + 10 + 'px'
    }
    if (button('undo').disabled !== !history.past.length) button('undo').disabled = !history.past.length
    if (button('redo').disabled !== !history.future.length) button('redo').disabled = !history.future.length
    inspect()
    syncFiles()
    syncPanels()
    view.project = p
    view.schedule()
  }

  function commit(next: Project, key?: string) {
    if (key && key === group) history.state = next
    else history.record(next)
    group = key
    sync()
  }
  function travel(action: 'undo'|'redo'|number) {
    if (edits.busy) return toast('Finish the current edit first.')
    group = undefined
    const previous = get()
    if (typeof action === 'number') history.go(action)
    else history[action]()
    const changed = previous.source !== get().source
    if (changed || previous.crop !== get().crop) view.reset()
    edits.reset(changed)
    sync()
  }
  $('undo').onclick = () => travel('undo')
  $('redo').onclick = () => travel('redo')
  $('plain').onclick = () => {
    const p = get()
    const s = p.style
    if (!s.ratio && !s.radius && !s.padding && !s.shadow && s.frame==='none' && s.background==='transparent') return
    commit({...p,style:{...s,background:'transparent',padding:0,radius:0,shadow:0,ratio:0,frame:'none'}})
    view.reset()
  }
  const measure = document.createElement('canvas').getContext('2d')!
  measure.font = '510 14px "Inter Variable", sans-serif'
  title.oninput = () => {
    title.style.width = Math.max(50, Math.ceil(measure.measureText(title.value).width) + 10) + 'px'
  }
  title.onfocus = () => title.select()
  title.onblur = () => {
    displayedTitle = undefined
    const next = title.value.trim() || get().title
    if (next !== get().title) commit({...get(),title:next})
    else sync()
  }
  title.onkeydown = e => {
    if (e.key === 'Escape') title.value = get().title
    if (e.key === 'Enter' || e.key === 'Escape') title.blur()
  }

  // A live drag is a preview until pointerup. Never export the previous state
  // while a user is still drawing, especially during a redaction.
  for (const id of ['copy', 'export', 'import', 'save-project', 'premium']) {
    $(id).addEventListener('click', event => {
      if (!edits.busy) return
      event.stopImmediatePropagation()
      event.preventDefault()
      toast('Finish the current edit first.')
    },true)
  }
  const syncPanels = connectPanels(history, travel, edits.syncLayers)
  const premium = connectPremium()
  const syncFiles = connectFiles(get,next => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    history.record(next)
    group = undefined
    edits.reset(true)
    view.reset()
    sync()
  },toast,premium,() => edits.busy)

  document.addEventListener('keydown',e => {
    if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return
    const target = e.target as HTMLElement
    const key = e.key.toLowerCase()
    const command = e.ctrlKey || e.metaKey
    if (e.altKey) return
    if (target.matches('input:not([type=range]):not([type=color]),textarea,select')) {
      if (!command || !['s','o'].includes(key)) return
      target.blur()
    }
    if (command) {
      if (key === 'z') travel(e.shiftKey ? 'redo' : 'undo')
      else if (key === 'y') travel('redo')
      else if (key === 'o') $('import').click()
      else if (key === 's') $(e.shiftKey ? 'save-project' : 'export').click()
      else if (key === 'c' && e.shiftKey) $('copy').click()
      else if (!edits.key(e)) return
    } else {
      if (target.matches('input[type=range]') && key.startsWith('arrow')) return
      if (target.closest('button') && ['enter',' '].includes(key)) return
      if (edits.busy) { edits.key(e); e.preventDefault(); return }
      if (key === '?') $('help').click()
      else if (key === 'f') $('focus-mode').click()
      else if (key === '+' || key === '=') $('plus').click()
      else if (key === '-') $('minus').click()
      else if (key === '0') $('fit').click()
      else if (key === '1') $('zoom').click()
      else if (!edits.key(e)) return
    }
    e.preventDefault()
  })
  document.addEventListener('keyup',e => { if (e.code === 'Space') edits.release() })
  edits.reset(true)
  sync()
}

setupUI()
makeSample().then(source => start(project(source,'Dolomites',true)))
  .catch(error => {
    console.error(error)
    toast('Could not start Shotloom. Please reload in a modern browser.')
  })
