import type { Point } from './marks.ts'
import type { View } from './view.ts'
import { $ } from './ui.ts'

/** One finger still draws. In select/pan, a second finger transitions to pinch. */
export function enablePinch(view:View, edits:{ readonly allowsZoom:boolean, interrupt():void }) {
  const viewport = $('viewport')
  const fingers = new Map<number,Point>()
  let active = false
  function span() {
    const [a,b] = fingers.values()
    return { point:{x:(a.x+b.x)/2,y:(a.y+b.y)/2}, distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)) }
  }
  viewport.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch' || !edits.allowsZoom) return
    if (fingers.size === 2) { e.stopImmediatePropagation(); return }
    fingers.set(e.pointerId, {x:e.clientX,y:e.clientY})
    if (fingers.size !== 2) return
    e.stopImmediatePropagation()
    edits.interrupt()
    active = true
    for (const id of fingers.keys()) {
      try { viewport.setPointerCapture(id) } catch { fingers.clear(); active=false; break }
    }
  },true)
  viewport.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return
    const before = active && fingers.size === 2 ? span() : null
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if (!active) return
    e.stopImmediatePropagation()
    if (!before) return
    const after = span()
    view.zoom(view.scale * after.distance/before.distance,before.point,after.point)
  },true)
  function release(e:PointerEvent) {
    if (!fingers.delete(e.pointerId)) return
    if (active) e.stopImmediatePropagation()
    if (!fingers.size) active=false
  }
  viewport.addEventListener('pointerup',release,true)
  viewport.addEventListener('pointercancel',release,true)
  window.addEventListener('blur', () => { fingers.clear(); active=false })
}
