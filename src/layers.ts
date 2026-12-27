import {
  ChevronDown, ChevronUp, Circle, createElement, Hash, Highlighter, Layers,
  MoveUpRight, Pencil, Square, SquareDashed, Trash2, Type,
} from 'lucide'
import { bounds, type Box, type Mark, type MarkKind } from './marks.ts'
import type { Project } from './model.ts'
import { $ } from './ui.ts'

type Action = 'select' | 'edit' | 'up' | 'down' | 'delete'

// Keep names stable across immutable edits, including edits made with the
// panel closed. The label is presentation state and never goes into a project.
const ids = new WeakMap<Mark,{serial?: number}>()
export function inheritLayerName(before: Mark, after: Mark) {
  let identity = ids.get(before)
  if (!identity) { identity = {}; ids.set(before,identity) }
  ids.set(after,identity)
}

const kinds: Record<MarkKind, [string, typeof Circle]> = {
  rect:['Rectangle',Square], ellipse:['Ellipse',Circle], arrow:['Arrow',MoveUpRight],
  pen:['Drawing',Pencil], text:['Text',Type], number:['Number',Hash],
  highlight:['Highlight',Highlighter], redact:['Redaction',SquareDashed],
}

function icon(shape: typeof Circle, size = 16) {
  const svg = createElement(shape)
  svg.setAttribute('width',String(size))
  svg.setAttribute('height',String(size))
  svg.setAttribute('stroke-width','1.8')
  svg.setAttribute('aria-hidden','true')
  return svg
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, text?: string) {
  const el = document.createElement(tag)
  el.className = name
  if (text) el.textContent = text
  return el
}

function cropState(mark: Mark, crop: Box) {
  const b = bounds(mark)
  const left = b.x - crop.x, top = b.y - crop.y
  const right = left + b.w, bottom = top + b.h
  if (right <= 0 || bottom <= 0 || left >= crop.w || top >= crop.h) return 'outside'
  if (left >= 0 && top >= 0 && right <= crop.w && bottom <= crop.h) return 'inside'
  return 'partial'
}

function createRow(index: number) {
  const row = element('li','layer-row')
  row.dataset.layerIndex = String(index)
  function control(action: Action, shape?: typeof Circle, tip?: string) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.layerAction = action
    if (tip) button.dataset.tip = tip
    if (shape) button.append(icon(shape))
    row.append(button)
    return button
  }
  const select = control('select')
  const glyph = element('span','layer-glyph')
  const copy = element('span','layer-copy')
  const name = element('span','layer-name'), note = element('span','layer-note')
  copy.append(name,note)
  select.append(glyph,copy)
  const up = control('up',ChevronUp,'Move up')
  const down = control('down',ChevronDown,'Move down')
  const remove = control('delete',Trash2,'Delete layer')
  return {row, select, glyph, name, note, up, down, remove}
}

type Row = ReturnType<typeof createRow>
function populate(r: Row, mark: Mark, name: string, crop: Box) {
  const state = cropState(mark,crop)
  r.row.dataset.crop = state
  if (r.row.dataset.kind !== mark.kind) {
    r.row.dataset.kind = mark.kind
    r.glyph.replaceChildren(icon(kinds[mark.kind][1]))
  }
  r.glyph.style.setProperty('--ink',mark.kind === 'redact' ? '#000000' : mark.color)
  if (r.name.textContent !== name) r.name.textContent = name
  const note = state === 'outside' ? 'Outside crop' : state === 'partial' ? 'Partly cropped' : ''
  if (r.note.textContent !== note) r.note.textContent = note
  r.note.hidden = !note
  r.select.setAttribute('aria-label','Select ' + name + (note ? ', ' + note : ''))
  if (mark.kind === 'text' || mark.kind === 'number') r.select.dataset.tip = 'Double-click to edit'
  else delete r.select.dataset.tip
  r.up.setAttribute('aria-label','Move ' + name + ' up')
  r.down.setAttribute('aria-label','Move ' + name + ' down')
  r.remove.setAttribute('aria-label','Delete ' + name)
}

export function makeLayers(act: (index: number, action: Action) => boolean) {
  const host = $('layers'), counter = $('layer-count'), panel = $('layers-panel')
  const empty = element('div','layers-empty')
  empty.append(icon(Layers,23), element('strong','','No annotations yet'),
    element('p','','Draw on the screenshot or add text to create your first layer.'))
  const heading = element('div','layers-heading')
  heading.append(element('h2','','Annotations'), element('span','','Front to back'))
  const list = document.createElement('ol')
  list.setAttribute('role','list')
  list.setAttribute('aria-label','Annotations, front to back')
  const status = element('span','layer-live')
  status.setAttribute('role','status')
  host.replaceChildren(empty,heading,list,status)

  // Rows occupy fixed positions, so moving a layer never tears down the list.
  // Each image has independent numbering that survives reordering and undo.
  const rows: Row[] = []
  const counters = new WeakMap<Project['source'],Map<MarkKind,number>>()
  let previous: Mark[] | undefined, previousCrop: Box | undefined
  let active = -1

  function focus(index: number, action: Action = 'select') {
    const row = rows[index]
    if (!row) { $('layers-tab').focus(); return }
    const btn = action === 'up' || action === 'down' ? row[action] : row.select
    const target = btn.disabled ? row.select : btn
    target.focus({preventScroll:true})
    row.row.scrollIntoView({block:'nearest'})
  }

  function invoke(index: number, action: Action) {
    const item = rows[index]
    if (!item) return
    const name = item.name.textContent
    const target = index + (action === 'up' ? 1 : -1)
    if ((action === 'up' || action === 'down') && !rows[target]) return
    if (!act(index,action)) return
    if (action === 'delete') {
      focus(Math.max(0,index-1))
      status.textContent = name + ' deleted.'
    } else if (action === 'up' || action === 'down') {
      focus(target,action)
      status.textContent = name + ' moved to position ' + (rows.length-target) + ' of ' + rows.length + '.'
    }
  }

  function control(event: Event) {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-layer-action]')
    if (!button || button.disabled) return
    return {index:Number(button.closest<HTMLElement>('[data-layer-index]')!.dataset.layerIndex),
      action:button.dataset.layerAction as Action}
  }
  list.onclick = e => {
    const target = control(e)
    if (target?.action === 'delete' && e.detail > 1) return
    if (target) invoke(target.index,target.action)
  }
  list.ondblclick = e => {
    const target = control(e)
    if (target?.action === 'select') invoke(target.index,'edit')
  }
  list.onkeydown = e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey) return
    const target = control(e)
    if (!target) return
    const {index,action} = target
    const key = e.key
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const up = key === 'ArrowUp'
      if (e.altKey) invoke(index,up ? 'up' : 'down')
      else {
        const next = index + (up ? 1 : -1)
        if (rows[next]) { invoke(next,'select'); focus(next) }
      }
    } else if (key === 'Home' || key === 'End') {
      const next = key === 'Home' ? rows.length - 1 : 0
      invoke(next,'select')
      focus(next)
    } else if (key === 'Delete' || key === 'Backspace') {
      if (!e.repeat) invoke(index,'delete')
    } else if (key === 'Enter' && action === 'select' && index === active) {
      if (!e.repeat) invoke(index,'edit')
    } else return
    e.preventDefault()
  }

  function setSelected(index: number, pressed: boolean) {
    const row = rows[index]
    if (!row) return
    row.select.setAttribute('aria-pressed',String(pressed))
    row.row.classList.toggle('is-selected',pressed)
  }

  return function syncLayers({marks, crop, source}: Project, selected: number) {
    const n = marks.length
    if (counter.textContent !== String(n)) counter.textContent = String(n)
    if (panel.hidden) {
      if (previous && previous !== marks) {
        previous = undefined
        rows.length = 0
        list.replaceChildren()
        status.textContent = ''
        active = -1
      }
      return
    }
    if (previous !== marks || previousCrop !== crop) {
      empty.hidden = n > 0
      heading.hidden = list.hidden = n === 0
      const lengthsChanged = n !== rows.length
      while (rows.length > n) rows.pop()!.row.remove()
      let next = counters.get(source)
      if (!next) { next = new Map(); counters.set(source,next) }
      for (let i=0; i<n; i++) {
        const mark = marks[i]!
        if (!rows[i]) {
          const item = createRow(i)
          rows.push(item)
          list.prepend(item.row)
          setSelected(i,false)
        }
        const row = rows[i]!
        if (lengthsChanged) {
          row.up.disabled = i === n-1
          row.down.disabled = i === 0
        }
        const old = previous?.[i]
        if (old === mark && previousCrop === crop) continue
        // Never put annotation text in the DOM, including labels and tooltips.
        const identity = ids.get(mark) ?? {}
        if (!identity.serial) {
          identity.serial = (next.get(mark.kind) ?? 0) + 1
          next.set(mark.kind,identity.serial)
          ids.set(mark,identity)
        }
        const label = mark.kind === 'number' && /^[1-9]\d{0,3}$/.test(mark.text ?? '') ? mark.text : identity.serial
        populate(row,mark,kinds[mark.kind][0] + ' ' + label,crop)
      }
      previous = marks
      previousCrop = crop
    }
    if (active !== selected || (selected >= 0 && !rows[selected]?.row.classList.contains('is-selected'))) {
      setSelected(active,false)
      active = selected
      setSelected(active,true)
      if (active >= 0) {
        // A keyboard shortcut such as Duplicate may have changed the selected
        // layer while focus was still on the original row.
        if (list.contains(document.activeElement) && !rows[active]?.row.contains(document.activeElement)) focus(active)
        else rows[active]?.row.scrollIntoView({block:'nearest'})
      }
    }
  }
}
