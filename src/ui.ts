import {
  createElement, MousePointer2, Hand, Crop, MoveUpRight, Square, Circle,
  Pencil, Type, Highlighter, EyeOff, Undo2, Redo2, ImagePlus, Copy,
  Download, Keyboard, Minus, Plus, Scan, Trash2, Check, Palette, Shuffle,
  SquareDashed, RotateCcw, RectangleHorizontal, ChevronDown, PanelTop, Link2, X,
  Bookmark, BringToFront, SendToBack, CopyPlus, Moon, Sun, PanelRight, Eraser, Save, FolderOpen, LockKeyhole, Crown,
} from 'lucide'
import type { MarkKind } from './marks.ts'

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const input = (id: string) => $<HTMLInputElement>(id)
export const button = (id: string) => $<HTMLButtonElement>(id)
export const dialog = (id: string) => $<HTMLDialogElement>(id)
export type Tool = 'select' | 'hand' | 'crop' | MarkKind

const icons = {
  select:MousePointer2, hand:Hand, crop:Crop, arrow:MoveUpRight, rect:Square, ellipse:Circle, pen:Pencil,
  highlight:Highlighter, type:Type, text:Type, redact:EyeOff, undo:Undo2, redo:Redo2, pencil:Pencil,
  open:ImagePlus, copy:Copy, download:Download, keyboard:Keyboard, minus:Minus, plus:Plus, fit:Scan,
  trash:Trash2, check:Check, palette:Palette, shuffle:Shuffle, canvas:SquareDashed, reset:RotateCcw,
  ratio:RectangleHorizontal, down:ChevronDown, window:PanelTop, link:Link2, x:X,
  bookmark:Bookmark, duplicate:CopyPlus, front:BringToFront, back:SendToBack,
  moon:Moon, sun:Sun, panel:PanelRight, plain:Eraser,
  save:Save, folder:FolderOpen, private:LockKeyhole, crown:Crown,
  number: [...Circle, ['path', {d:'M10 10l2-2v8'}]] as typeof Circle,
}
export const tools: Record<Tool,[label:string, shortcut:string]> = {
  select:['Select','V'], hand:['Pan','H'], crop:['Crop','C'],
  arrow:['Arrow','A'], rect:['Rectangle','R'], ellipse:['Ellipse','O'],
  pen:['Draw','P'], highlight:['Highlight','M'], text:['Text','T'],
  number:['Number','N'], redact:['Redact','B'],
}

function icon(name: keyof typeof icons) {
  const svg = createElement(icons[name])
  svg.setAttribute('width','18')
  svg.setAttribute('height','18')
  svg.setAttribute('stroke-width','1.85')
  svg.setAttribute('aria-hidden','true')
  return svg
}
let timer = 0
export function toast(message: string) {
  const box = $('toast')
  const host = document.querySelector('dialog[open]') || document.body
  host.append(box)
  box.hidden = false
  box.textContent = message
  clearTimeout(timer)
  timer = window.setTimeout(() => box.hidden = true, 3300)
}

function tooltips() {
  const tip = $('tip')
  let pending = 0
  let last = 0
  function hide() {
    clearTimeout(pending)
    if (!tip.hidden) last = performance.now()
    tip.hidden = true
  }
  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse') return
    const target = (e.target as Element).closest<HTMLElement>('[data-tip]')
    if (!target || target.contains(e.relatedTarget as Node)) return
    pending = window.setTimeout(() => {
      if (!target.matches(':hover') || document.querySelector('dialog[open]')) return
      tip.textContent = (target.dataset.tip || '').replace('Ctrl',modifier)
      tip.hidden = false
      const box = target.getBoundingClientRect()
      const left = target.closest('#tools') ? box.right + 15 : box.left + (box.width - tip.offsetWidth) / 2
      const top = target.closest('#tools') ? box.top + (box.height - tip.offsetHeight) / 2
        : box.top < 70 ? box.bottom + 9 : box.top - tip.offsetHeight - 8
      tip.style.left = Math.max(5,Math.min(innerWidth-tip.offsetWidth-5,left)) + 'px'
      tip.style.top = top + 'px'
    }, last && performance.now()-last < 260 ? 10 : 450)
  })
  document.addEventListener('pointerout', e => {
    if (!(e.target instanceof Element) || !e.target.closest('[data-tip]')?.contains(e.relatedTarget as Node)) hide()
  })
  document.addEventListener('pointerdown', hide)
  document.addEventListener('keydown', hide)
  document.addEventListener('scroll',hide,true)
}

const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

export function setupUI() {
  document.querySelectorAll<HTMLElement>('[data-i]').forEach(node => {
    node.replaceWith(icon(node.dataset.i as keyof typeof icons))
  })
  const theme = $('theme')
  function applyTheme(dark:boolean) {
    document.documentElement.classList.toggle('dark',dark)
    document.querySelector('meta[name=theme-color]')?.setAttribute('content',dark ? '#202126' : '#ffffff')
    theme.setAttribute('aria-pressed',String(dark))
    theme.dataset.tip = dark ? 'Light mode' : 'Dark mode'
    theme.replaceChildren(icon(dark?'sun':'moon'))
  }
  try { applyTheme(localStorage.getItem('shotloom.theme') === 'dark') } catch { applyTheme(false) }
  theme.onclick = () => {
    const dark = !document.documentElement.classList.contains('dark')
    applyTheme(dark)
    try { localStorage.setItem('shotloom.theme',dark?'dark':'light') } catch { /* Tab-only setting. */ }
  }
  const focus = $('focus-mode')
  focus.onclick = () => {
    const hidden = document.body.classList.toggle('focused')
    focus.setAttribute('aria-pressed',String(hidden))
    focus.dataset.tip = (hidden?'Show':'Hide') + ' settings · F'
    focus.setAttribute('aria-label',(hidden?'Show':'Hide') + ' settings')
    document.querySelector('aside')!.hidden = hidden
  }
  for (const [tool, [label, key]] of Object.entries(tools)) {
    if (['arrow','redact'].includes(tool)) {
      const divider = document.createElement('span')
      divider.className = 'divider'
      $('tools').append(divider)
    }
    const el = document.createElement('button')
    el.dataset.tool = tool
    el.dataset.tip = label + ' · ' + key
    el.setAttribute('aria-label', label)
    el.setAttribute('aria-keyshortcuts', key)
    el.append(icon(tool as Tool))
    $('tools').append(el)
  }
  $('help').onclick = () => dialog('help-dialog').showModal()
  for (const [label, keys] of [
    ['Open / Paste', modifier+' O / V'],['Undo / Redo',modifier+' Z / ⇧ Z'],
    ['Copy / Export',modifier+' ⇧ C / '+modifier+' S'],
    ['Save editable project',modifier+' ⇧ S'],
    ['Select / Pan / Crop','V / H / C'],['Arrow / Rectangle / Ellipse','A / R / O'],
    ['Draw / Highlight / Text','P / M / T'],['Number / Redact','N / B'],
    ['Pan temporarily','Space + drag'],['Fit / Actual size','0 / 1'],['Delete selected','Del'],
    ['Constrain shape or angle','Shift + drag'],['Duplicate',modifier+' D'],
    ['Move layer down / up','[ / ]'],['Send to back / front','Shift + [ / ]'],
    ['Edit text or number','Enter'],['Show or hide settings','F'],
    ['Cancel / Deselect','Esc'],
  ]) {
    const dt = document.createElement('dt'), dd = document.createElement('dd')
    dt.textContent = label
    dd.textContent = keys
    $('shortcuts').append(dt,dd)
  }
  document.querySelectorAll<HTMLElement>('[data-close]').forEach(el => {
    el.onclick = () => el.closest('dialog')?.close()
  })
  tooltips()
}
