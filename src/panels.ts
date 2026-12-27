import type { History, Project, Style } from './model.ts'
import type { MarkKind } from './marks.ts'
import { $, button } from './ui.ts'

const names: Record<MarkKind,string> = {
  arrow:'arrow', rect:'rectangle', ellipse:'ellipse', pen:'drawing',
  highlight:'highlight', text:'text', number:'number', redact:'redaction',
}
const settings: Record<keyof Style,string> = {
  background:'background', wallpaper:'background', color:'background', photo:'background',
  padding:'padding', radius:'corners', ratio:'aspect ratio', shadow:'shadow',
  frame:'window frame', address:'address bar',
}

// Only describe the action. Never copy a file name, address or annotation into the timeline.
export function describeEdit(before: Project | undefined, after: Project) {
  if (!before) return 'Starting point'
  if (before.source !== after.source) return 'Opened file'
  if (before.title !== after.title) return 'Renamed file'
  if (before.crop !== after.crop) return after.crop.w === after.source.width && after.crop.h === after.source.height
    ? 'Restored full image' : 'Cropped image'
  const a = before.marks, b = after.marks
  if (a !== b) {
    const index = a.findIndex((mark,i) => mark !== b[i])
    if (b.length > a.length) return 'Added ' + names[b[index < 0 ? a.length : index].kind]
    if (b.length < a.length) return 'Deleted ' + names[a[index].kind]
    if (index >= 0) return a.includes(b[index]) ? 'Reordered layers' : 'Edited ' + names[b[index].kind]
  }
  const changes = new Set((Object.keys(settings) as (keyof Style)[])
    .filter(key => before.style[key] !== after.style[key]).map(key => settings[key]))
  return changes.size === 1 ? 'Changed ' + [...changes][0] : 'Changed appearance'
}

export function connectPanels(history: History, go: (index: number) => void, syncLayers: () => void) {
  const tabs = ['appearance','layers','history'].map(name => button(name + '-tab'))
  const panels = tabs.map(tab => $(tab.getAttribute('aria-controls')!))
  const scroller = $('panel-tabs').parentElement!
  const list = $('snapshots')
  const rows: HTMLButtonElement[] = []
  const positions = [0,0,0]
  let selected = 0

  function sync() {
    syncLayers()
    if (selected !== 2) return
    const snapshots = [...history.past, history.state, ...history.future.slice().reverse()]
    const current = history.past.length
    while (rows.length > snapshots.length) rows.pop()!.parentElement!.remove()
    snapshots.forEach((state,i) => {
      if (!rows[i]) {
        const li = document.createElement('li')
        const step = document.createElement('button')
        step.onclick = () => { if (i !== history.past.length) go(i) }
        li.append(step)
        list.append(li)
        rows.push(step)
      }
      const row = rows[i]
      const label = describeEdit(snapshots[i-1],state)
      if (row.textContent !== label) row.textContent = label
      if (i === current) {
        if (!row.hasAttribute('aria-current')) row.setAttribute('aria-current','step')
      } else row.removeAttribute('aria-current')
      row.toggleAttribute('data-future',i > current)
    })
    if (!scroller.hidden) rows[current].scrollIntoView({block:'nearest'})
  }
  list.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const index = rows.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    let next = index
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = rows.length - 1
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1)
    else if (event.key === 'ArrowDown') next = Math.min(rows.length - 1, index + 1)
    else return
    event.preventDefault()
    rows[next].focus()
  }
  function show(index: number) {
    if (selected === index) return
    positions[selected] = scroller.scrollTop
    selected = index
    tabs.forEach((tab,i) => {
      tab.setAttribute('aria-selected', String(i === selected))
      tab.tabIndex = i === selected ? 0 : -1
      panels[i].hidden = i !== selected
    })
    scroller.scrollTop = positions[selected]
    sync()
  }
  tabs.forEach((tab,i) => {
    tab.onclick = () => show(i)
    tab.onkeydown = event => {
      let next = i
      if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = tabs.length - 1
      else if (event.key === 'ArrowLeft') next = (i + tabs.length - 1) % tabs.length
      else if (event.key === 'ArrowRight') next = (i + 1) % tabs.length
      else return
      event.preventDefault()
      show(next)
      tabs[next].focus({preventScroll:true})
    }
  })
  return sync
}
