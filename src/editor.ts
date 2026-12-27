import {
  addSample, clampTo, constrained, duplicateMark, handleAt, moveWithin, nextNumber, placeLabel,
  rectangle, reorder, resizeMark, type Handle,
} from './geometry.ts'
import { bounds, hitTest, type Mark, type Point } from './marks.ts'
import { inheritLayerName, makeLayers } from './layers.ts'
import { clamp, type Project } from './model.ts'
import { $, button, dialog, input, toast, tools, type Tool } from './ui.ts'
import type { View } from './view.ts'

type Gesture = {
  id: number
  start: Point
  last: Point
  origin: Point
  initial: Project
  mode: 'move' | 'draw' | 'crop' | 'pan' | 'resize'
  mark?: Mark
  handle?: Handle
}

function changeMark(project: Project, index: number, mark: Mark): Project {
  const marks = [...project.marks]
  if (marks[index]) inheritLayerName(marks[index],mark)
  marks[index] = mark
  return { ...project, marks }
}

export function editor(
  view: View, get: () => Project, commit: (next: Project, group?: string) => void,
) {
  let tool: Tool = 'select'
  let selected = -1
  let gesture: Gesture | undefined
  let space = false
  let editId = 0
  let textAnchor: Mark | undefined
  const viewport = $('viewport')
  const ink = input('ink'), weight = input('weight')
  const text = $<HTMLTextAreaElement>('annotation')
  const textDialog = dialog('text-dialog')
  const toolButtons = document.querySelectorAll<HTMLElement>('[data-tool]')
  let stroke = 6, color = '#ff4c29', highlight = '#ffdc00', fontSize = 44

  const renderLayers = makeLayers((index,action) => {
    const mark = get().marks[index]
    if (gesture || !mark) return false
    if (action === 'delete') remove(index)
    else if (action === 'up' || action === 'down') layer(index + (action === 'up' ? 1 : -1),index)
    else {
      if (selected !== index) choose('select',index)
      if (action === 'edit' && (mark.kind === 'text' || mark.kind === 'number')) editText(mark)
    }
    return true
  })

  function syncLayers() {
    renderLayers(get(),selected)
  }

  function showSelection(mark?: Mark) {
    view.selectedMark = mark
    view.selection = mark && bounds(mark)
    view.cropping = false
  }

  function sync() {
    const {crop,source,marks} = get()
    const mark = selected < 0 ? undefined : marks[selected]
    const kind = mark?.kind ?? tool
    const noStyle = ['select','hand','crop','redact'].includes(kind)
    $('options').hidden = kind === 'select' || kind === 'hand'
    $('tool-name').textContent = kind === 'crop' ? 'Drag to crop' : tools[kind][0]
    $('ink-wrap').hidden = noStyle
    weight.hidden = noStyle || kind === 'highlight'
    weight.min = kind === 'text' ? '5' : '1'
    weight.max = kind === 'text' ? '180' : '32'
    weight.value = String(mark?.size ?? (kind === 'text' ? fontSize : stroke))
    weight.style.setProperty('--fill',100 * (+weight.value - +weight.min) / (+weight.max - +weight.min) + '%')
    weight.setAttribute('aria-label',kind === 'text' ? 'Font size' : kind === 'number' ? 'Badge size' : 'Stroke width')
    ink.value = mark?.color ?? (kind === 'highlight' ? highlight : color)
    $('delete').hidden = !mark
    $('duplicate').hidden = !mark
    button('front').hidden = button('back').hidden = !mark
    button('front').disabled = selected >= marks.length - 1
    button('back').disabled = selected <= 0
    const edit = $('edit-text')
    edit.hidden = mark?.kind !== 'text' && mark?.kind !== 'number'
    const label = mark?.kind === 'number' ? 'Edit number' : 'Edit text'
    edit.setAttribute('aria-label',label)
    edit.dataset.tip = label + ' · Enter'
    $('uncrop').hidden = kind !== 'crop' || (crop.w === source.width && crop.h === source.height)
    for (const btn of toolButtons) {
      btn.setAttribute('aria-pressed',String(btn.dataset.tool === tool))
    }
    viewport.style.cursor = space || tool === 'hand' ? 'grab' : tool === 'select' ? 'default' :
      tool === 'text' ? 'text' : 'crosshair'
    showSelection(mark)
    syncLayers()
    view.schedule()
  }

  function cancel(restorePan = false) {
    const previous = gesture
    gesture = undefined
    if (previous && viewport.hasPointerCapture(previous.id)) viewport.releasePointerCapture(previous.id)
    if (restorePan && previous?.mode === 'pan') view.move(previous.origin.x,previous.origin.y)
    view.project = get()
    showSelection()
    view.schedule()
  }

  function interrupt() {
    space = false
    cancel()
    sync()
  }

  function choose(next: Tool, index = -1) {
    cancel()
    tool = next
    selected = index
    editId++
    sync()
  }

  function updateInk() {
    if (gesture) cancel()
    const p = get(), current = selected < 0 ? undefined : p.marks[selected]
    const kind = current?.kind ?? tool
    if (kind === 'highlight') highlight = ink.value
    else color = ink.value
    if (kind === 'text') fontSize = +weight.value
    else if (!weight.hidden) stroke = +weight.value
    if (current && (current.color !== ink.value || current.size !== +weight.value)) {
      const styled = { ...current, color:ink.value, size:+weight.value }
      const next = kind === 'text' || kind === 'number' ? placeLabel(styled,p.crop) : styled
      commit(changeMark(p, selected, next), 'ink' + editId)
    }
    sync()
  }
  for (const field of [ink, weight]) {
    field.oninput = updateInk
    field.onchange = () => { editId++ }
  }
  $('tools').onclick = e => {
    const button = (e.target as Element).closest<HTMLElement>('[data-tool]')
    if (button) choose(button.dataset.tool as Tool)
  }
  $('done').onclick = () => choose('select')
  $('uncrop').onclick = () => {
    const p = get()
    commit({ ...p, crop:{x:0,y:0,w:p.source.width,h:p.source.height} })
    view.reset()
    choose('select')
  }
  function remove(index = selected) {
    if (index < 0 || gesture) return
    const p = get()
    const marks = p.marks.filter((_,i) => i !== index)
    if (selected === index) selected = -1
    else if (selected > index) selected--
    commit({...p, marks})
    choose('select',selected)
  }
  $('delete').onclick = () => remove()

  function duplicate() {
    const p = get(), mark = p.marks[selected]
    if (!mark || gesture) return
    const copy = duplicateMark(mark,p.marks,p.crop,Math.max(1,Math.round(16/view.scale)))
    commit({ ...p, marks:[...p.marks,copy] })
    choose('select',p.marks.length)
  }
  function layer(index: number, from = selected) {
    const p = get()
    const marks = reorder(p.marks,from,index)
    if (gesture || marks === p.marks) return
    selected = index
    commit({ ...p,marks })
    choose('select',index)
  }
  $('duplicate').onclick = duplicate
  $('front').onclick = () => layer(get().marks.length - 1)
  $('back').onclick = () => layer(0)

  function editText(mark: Mark) {
    if (gesture || !mark) return
    const number = mark.kind === 'number'
    textAnchor = mark
    $('text-heading').textContent = number ? 'Badge number' : 'Text annotation'
    $('apply-text').textContent = number ? 'Apply number' : 'Apply text'
    text.inputMode = number ? 'numeric' : 'text'
    text.rows = number ? 1 : 3
    text.placeholder = number ? '1–9999' : 'Enter text'
    text.setAttribute('aria-label',number ? 'Badge number' : 'Annotation')
    text.value = mark.text || ''
    textDialog.showModal()
    text.focus()
    text.select()
  }
  textDialog.onclose = () => {
    if (textDialog.open) return
    textAnchor = undefined
    text.value = ''
  }
  $('edit-text').onclick = () => editText(get().marks[selected])
  $('apply-text').onclick = () => {
    if (!textAnchor || !text.value.trim()) { text.focus(); return }
    const p = get()
    const number = textAnchor.kind === 'number'
    if (number && !/^[1-9]\d{0,3}$/.test(text.value.trim())) {
      toast('Enter a number from 1 to 9999.')
      text.select()
      return
    }
    const value = number ? text.value.trim() : text.value.trimEnd()
    if (selected >= 0 && value === textAnchor.text) { textDialog.close(); return }
    const mark = placeLabel({ ...textAnchor, text:value },p.crop)
    const index = selected < 0 ? p.marks.length : selected
    textDialog.close()
    commit(changeMark(p,index,mark))
    choose('select',index)
  }
  text.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey || textAnchor?.kind === 'number')) {
      e.preventDefault()
      $('apply-text').click()
    }
  }

  function find(point: Point, touch = false) {
    const margin = (touch ? 10 : 5) / view.scale
    return get().marks.findLastIndex(mark => hitTest(mark,point,margin))
  }
  viewport.ondblclick = e => {
    if (tool !== 'select' || gesture) return
    const index = find(view.point(e))
    const mark = get().marks[index]
    if (mark?.kind === 'text' || mark?.kind === 'number') {
      choose('select', index)
      editText(mark)
    }
  }

  viewport.onpointerdown = e => {
    if (gesture || !e.isPrimary || e.button > 1) return
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const p = get(), raw = view.point(e)
    let start = clampTo(raw, p.crop)
    const pan = tool === 'hand' || space || e.button === 1
    const outside = start.x !== raw.x || start.y !== raw.y
    const touch = e.pointerType === 'touch'
    if (outside && !pan && tool !== 'select' && tool !== 'crop') {
      toast('Start on the screenshot, inside the frame.')
      return
    }
    const current = p.marks[selected]
    const handle = !pan && current ? handleAt(current, raw, view.scale, touch) : undefined
    if (tool === 'select' && !pan && !handle) choose('select',outside ? -1 : find(start,touch))
    let mode: Gesture['mode'] = 'draw'
    let mark: Mark | undefined
    if (tool === 'hand' || pan || (tool === 'select' && selected === -1)) {
      mode = 'pan'
      start = {x:e.clientX, y:e.clientY}
      viewport.style.cursor = 'grabbing'
    } else if (tool === 'select') {
      mode = handle ? 'resize' : 'move'
      start = raw
      mark = p.marks[selected]
      viewport.style.cursor = handle?.cursor ?? 'move'
    } else if (tool === 'crop') {
      mode = 'crop'
      start = { x:Math.round(start.x), y:Math.round(start.y) }
    } else {
      mark = { kind:tool, points:[start], color:ink.value, size:+weight.value }
      if (tool === 'text') { editText(mark); return }
      if (tool === 'number') {
        mark.text = nextNumber(p.marks)
        commit({...p, marks:[...p.marks,placeLabel(mark,p.crop)]})
        syncLayers()
        return
      }
    }
    viewport.setPointerCapture(e.pointerId)
    gesture = {id:e.pointerId, mode, start, last:start, initial:p, mark, handle, origin:view.pan}
    if (mode === 'draw' && mark?.kind === 'pen') {
      view.project = { ...p, marks:[...p.marks,{...mark}] }
      view.schedule()
    }
  }

  function move(e: PointerEvent) {
    const g = gesture
    if (!g) {
      if (tool === 'select' && !space && e.pointerType === 'mouse') {
        const point = view.point(e), current = get().marks[selected]
        const handle = current && handleAt(current,point,view.scale,false)
        viewport.style.cursor = handle?.cursor ?? (find(point) < 0 ? 'default' : 'move')
      }
      return
    }
    if (g.id !== e.pointerId) return
    const {start, origin, mode, initial, mark} = g
    if (initial !== get()) { interrupt(); return }
    if (mode === 'pan') {
      view.move(e.clientX - start.x + origin.x, e.clientY - start.y + origin.y)
      return
    }
    const raw = view.point(e)
    const edit = mode === 'move' || mode === 'resize'
    const line = mark?.kind === 'pen' || mark?.kind === 'arrow'
    const end = edit ? raw : e.shiftKey ? constrained(start,raw,initial.crop,line) : clampTo(raw,initial.crop)
    g.last = end
    if (mode === 'crop') {
      view.selection = rectangle(start,end)
      view.cropping = true
    } else if (mark && edit) {
      const dx = end.x - start.x, dy = end.y - start.y
      const moved = g.handle ? resizeMark(mark,g.handle.grip,dx,dy,initial.crop,e.shiftKey)
        : moveWithin(mark,dx,dy,initial.crop,e.shiftKey)
      view.project = moved === mark ? initial : changeMark(initial,selected,moved)
      showSelection(moved)
    } else if (mark) {
      let points = [start,end]
      if (mark.kind === 'pen' && !e.shiftKey) {
        points = mark.points
        const unit = 1/view.scale
        let changed = false
        // Convert all high-frequency stylus samples with just one layout read.
        for (const sample of e.getCoalescedEvents?.() ?? []) {
          if (sample.clientX === e.clientX && sample.clientY === e.clientY) continue
          if (addSample(points,clampTo({
            x:raw.x + (sample.clientX - e.clientX)*unit,
            y:raw.y + (sample.clientY - e.clientY)*unit,
          },initial.crop),unit)) changed = true
        }
        if (addSample(points,end,unit,e.type === 'pointerup')) changed = true
        if (!changed && view.project.marks.at(-1)?.points === points) return
      }
      // The renderer compares object identities to detect which layer changed.
      view.project = { ...initial, marks:[...initial.marks,{ ...mark,points }] }
    }
    view.schedule()
  }

  viewport.onpointermove = move
  viewport.onpointerup = e => {
    const g = gesture
    if (!g || g.id !== e.pointerId) return
    move(e)
    if (gesture !== g) return
    gesture = undefined
    if (get() !== g.initial) { choose('select'); return }
    const dx = Math.abs(g.start.x - g.last.x), dy = Math.abs(g.start.y - g.last.y)
    if (g.mode === 'crop') {
      const crop = rectangle(g.start,g.last)
      if (crop.w > 0 && crop.h > 0 && (crop.w !== g.initial.crop.w || crop.h !== g.initial.crop.h)) {
        commit({...get(),crop})
        view.reset()
        choose('select')
        return
      }
    } else if (g.mode === 'draw' && g.mark) {
      const free = ['arrow','pen'].includes(g.mark.kind)
      if (g.mark.kind === 'pen' || (free ? dx + dy > 0 : dx > 0 && dy > 0)) commit(view.project)
      else toast('Drag to draw on the screenshot.')
    } else if ((g.mode === 'move' || g.mode === 'resize') && view.project !== g.initial) commit(view.project)
    view.project = get()
    sync()
  }
  viewport.onpointercancel = viewport.onlostpointercapture = e => {
    if (gesture?.id === e.pointerId) interrupt()
  }
  window.addEventListener('blur', () => { if (gesture || space) interrupt() })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (gesture || space)) interrupt()
  })

  return {
    sync,
    syncLayers,
    interrupt,
    get allowsZoom() {
      return (tool === 'select' || tool === 'hand') && (!gesture || gesture.mode === 'pan')
    },
    get busy() { return gesture !== undefined },
    reset(newSource = false) {
      if (newSource) {
        const unit = Math.min(get().source.width,get().source.height*1.6)
        stroke = clamp(Math.round(unit/216),1,32)
        fontSize = clamp(Math.round(unit/29),6,180)
      }
      choose('select')
    },
    key(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() !== 'd' || e.shiftKey || selected < 0) return false
        if (!e.repeat) duplicate()
        return true
      }
      if (e.key === 'Escape') {
        if (gesture) { cancel(true); sync() }
        else choose('select')
        return true
      }
      if (gesture) return true
      if (e.code === 'Space') {
        space = true
        viewport.style.cursor = 'grab'
        return true
      }
      if (selected >= 0) {
        if (e.key === 'Delete' || e.key === 'Backspace') { remove(); return true }
        const current = get().marks[selected]
        if (e.key === 'Enter' && (current.kind === 'text' || current.kind === 'number')) {
          editText(current)
          return true
        }
        if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
          const front = e.code === 'BracketRight'
          layer(e.shiftKey ? (front ? get().marks.length - 1 : 0) : selected + (front ? 1 : -1))
          return true
        }
        if (e.key.startsWith('Arrow')) {
          const step = e.shiftKey ? 10 : 1
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
          const moved = moveWithin(current,dx,dy,get().crop)
          if (!e.repeat) editId++
          if (moved !== current) {
            commit(changeMark(get(),selected,moved),'nudge'+editId)
            showSelection(moved)
            syncLayers()
          }
          return true
        }
      }
      const shortcut = Object.entries(tools).find(([,v]) => v[1] === e.key.toUpperCase())
      if (shortcut) { choose(shortcut[0] as Tool); return true }
      return false
    },
    release() {
      if (!space) return
      space = false
      if (!gesture) sync()
    },
  }
}
