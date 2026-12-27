import { bounds, hitTest, translate, type Box, type Mark, type Point } from './marks.ts'
import { clamp, type Project } from './model.ts'
import { $, dialog, input, toast, tools, type Tool } from './ui.ts'
import type { View } from './view.ts'

type Gesture = {
  id: number
  start: Point
  last: Point
  origin: Point
  initial: Project
  mode: 'move' | 'draw' | 'crop' | 'pan'
  mark?: Mark
}

function rectangle(start: Point, end: Point): Box {
  const x = Math.round(Math.min(start.x, end.x)), y = Math.round(Math.min(start.y, end.y))
  return {x, y, w:Math.round(Math.max(start.x, end.x)) - x, h:Math.round(Math.max(start.y, end.y)) - y}
}

function clampTo(p: Point, crop: Box): Point {
  return {x:clamp(p.x, crop.x, crop.x + crop.w), y:clamp(p.y, crop.y, crop.y + crop.h)}
}

function changeMark(project: Project, index: number, mark: Mark): Project {
  const marks = [...project.marks]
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
  let stroke = 6, color = '#ff4c29', highlight = '#ffdc00', fontSize = 44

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
    weight.setAttribute('aria-label',kind === 'text' ? 'Font size' : 'Stroke width')
    ink.value = mark?.color ?? (kind === 'highlight' ? highlight : color)
    $('delete').hidden = !mark
    $('edit-text').hidden = mark?.kind !== 'text'
    $('uncrop').hidden = kind !== 'crop' || (crop.w === source.width && crop.h === source.height)
    for (const btn of document.querySelectorAll<HTMLElement>('[data-tool]')) {
      btn.setAttribute('aria-pressed',String(btn.dataset.tool === tool))
    }
    viewport.style.cursor = space || tool === 'hand' ? 'grab' : tool === 'select' ? 'default' :
      tool === 'text' ? 'text' : 'crosshair'
    view.selection = mark && bounds(mark)
    view.cropping = false
    view.schedule()
  }

  function cancel() {
    gesture = undefined
    view.project = get()
    view.selection = undefined
    view.cropping = false
    view.schedule()
  }

  function choose(next: Tool, index = -1) {
    cancel()
    tool = next
    selected = index
    editId++
    sync()
  }

  function updateInk() {
    const p = get(), current = selected < 0 ? undefined : p.marks[selected]
    const kind = current?.kind ?? tool
    if (kind === 'highlight') highlight = ink.value
    else color = ink.value
    if (kind === 'text') fontSize = +weight.value
    else if (!weight.hidden) stroke = +weight.value
    if (current) {
      commit(changeMark(p, selected, { ...current, color:ink.value, size:+weight.value }), 'ink' + editId)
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
  function remove() {
    if (selected < 0) return
    const p = get()
    const marks = p.marks.filter((_,i) => i !== selected)
    selected = -1
    commit({...p, marks})
    choose('select')
  }
  $('delete').onclick = remove

  function editText(mark: Mark) {
    textAnchor = mark
    text.value = mark.text || ''
    textDialog.showModal()
    text.focus()
    text.select()
  }
  $('edit-text').onclick = () => editText(get().marks[selected])
  $('apply-text').onclick = () => {
    if (!textAnchor || !text.value.trim()) { text.focus(); return }
    const p = get()
    const mark = { ...textAnchor, text:text.value.trimEnd() }
    const index = selected < 0 ? p.marks.length : selected
    textDialog.close()
    commit(changeMark(p,index,mark))
    choose('select',index)
  }
  text.onkeydown = e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('apply-text').click()
  }

  function find(point: Point) {
    return get().marks.findLastIndex(mark => hitTest(mark,point,5 / view.scale))
  }
  viewport.ondblclick = e => {
    if (tool !== 'select' || gesture) return
    const index = find(view.point(e))
    if (get().marks[index]?.kind === 'text') {
      choose('select', index)
      editText(get().marks[index])
    }
  }

  viewport.onpointerdown = e => {
    if (gesture || !e.isPrimary || e.button > 1) return
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const p = get(), raw = view.point(e)
    const start = clampTo(raw, p.crop)
    const pan = tool === 'hand' || space || e.button === 1
    const outside = start.x !== raw.x || start.y !== raw.y
    if (outside && !pan && tool !== 'select' && tool !== 'crop') {
      toast('Start on the screenshot, inside the frame.')
      return
    }
    if (tool === 'select' && !pan) choose('select',outside ? -1 : find(start))
    let mode: Gesture['mode'] = 'draw'
    let mark: Mark | undefined
    if (tool === 'hand' || pan || (tool === 'select' && selected === -1)) {
      mode = 'pan'
      start.x = e.clientX
      start.y = e.clientY
      viewport.style.cursor = 'grabbing'
    } else if (tool === 'select') {
      mode = 'move'
      mark = p.marks[selected]
    } else if (tool === 'crop') {
      mode = 'crop'
    } else {
      mark = { kind:tool, points:[start], color:ink.value, size:+weight.value }
      if (tool === 'text') { editText(mark); return }
      if (tool === 'number') {
        const last = p.marks.reduce((num, m) => m.kind === 'number' ? Math.max(num,Number(m.text)) : num,0)
        mark.text = String(last+1)
        commit({...p, marks:[...p.marks,mark]})
        return
      }
    }
    viewport.setPointerCapture(e.pointerId)
    gesture = {id:e.pointerId, mode, start, last:start, initial:p, mark, origin:view.pan}
  }

  function move(e: PointerEvent) {
    const g = gesture
    if (!g) {
      if (tool === 'select' && !space && e.pointerType === 'mouse') {
        viewport.style.cursor = find(view.point(e)) < 0 ? 'default' : 'move'
      }
      return
    }
    if (g.id !== e.pointerId) return
    const {start, origin, mode, initial, mark} = g
    if (mode === 'pan') {
      view.move(e.clientX - start.x + origin.x, e.clientY - start.y + origin.y)
      return
    }
    const end = clampTo(view.point(e), initial.crop)
    g.last = end
    if (mode === 'crop') {
      view.selection = rectangle(start,end)
      view.cropping = true
    } else if (mark && mode === 'move') {
      const moved = translate(mark,end.x - start.x,end.y - start.y)
      view.project = changeMark(initial,selected,moved)
      view.selection = bounds(moved)
    } else if (mark) {
      if (mark.kind === 'pen') mark.points.push(end)
      else mark.points = [start,end]
      view.project = { ...initial, marks:[...initial.marks,mark] }
    }
    view.schedule()
  }

  viewport.onpointermove = move
  viewport.onpointerup = e => {
    const g = gesture
    if (!g || g.id !== e.pointerId) return
    move(e)
    gesture = undefined
    if (get() !== g.initial) { choose('select'); return }
    const dx = Math.abs(g.start.x - g.last.x), dy = Math.abs(g.start.y - g.last.y)
    if (g.mode === 'crop') {
      const crop = rectangle(g.start,g.last)
      if (crop.w > 0 && crop.h > 0) {
        commit({...get(),crop})
        view.reset()
        choose('select')
        return
      }
    } else if (g.mode === 'draw' && g.mark) {
      const free = ['arrow','pen'].includes(g.mark.kind)
      if (g.mark.kind === 'pen' || (free ? dx + dy > 0 : dx > 0 && dy > 0)) commit(view.project)
      else toast('Drag to draw on the screenshot.')
    } else if (g.mode === 'move' && (dx || dy)) commit(view.project)
    view.project = get()
    sync()
  }
  viewport.onlostpointercapture = e => {
    if (gesture?.id === e.pointerId) { cancel(); sync() }
  }

  return {
    sync,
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
      if (e.key === 'Escape') { choose('select'); return true }
      if (gesture) return true
      if (e.code === 'Space') {
        space = true
        viewport.style.cursor = 'grab'
        return true
      }
      if (selected >= 0) {
        if (e.key === 'Delete' || e.key === 'Backspace') { remove(); return true }
        const current = get().marks[selected]
        if (e.key === 'Enter' && current.kind === 'text') { editText(current); return true }
        if (e.key.startsWith('Arrow')) {
          const step = e.shiftKey ? 10 : 1
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
          commit(changeMark(get(),selected,translate(current,dx,dy)))
          sync()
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
