import assert from 'node:assert/strict'
import test from 'node:test'
import { canRender, defaults, History, layout, project } from '../src/model.ts'

// The model reads only the dimensions of its source. No DOM is needed here.
function source(width = 1200, height = 900) {
  return { width, height } as HTMLCanvasElement
}

test('opening an image starts with the whole source and no sample browser frame', () => {
  const image = source()
  const opened = project(image, 'Diagram')
  assert.equal(opened.source, image)
  assert.equal(opened.title, 'Diagram')
  assert.deepEqual(opened.crop, { x: 0, y: 0, w: 1200, h: 900 })
  assert.deepEqual(opened.marks, [])
  assert.deepEqual(opened.style, {
    background: 'gradient', wallpaper: 0, color: '#f8dfcd', ratio: 0,
    frame: 'none', address: '', padding: 150, radius: 20, shadow: 45,
  })
  assert.deepEqual(layout(opened), { width: 1500, height: 1200, x: 150, y: 150, bar: 0 })
})

test('sample frame settings stay local to the sample', () => {
  const sample = project(source(), 'Dolomites', true)
  assert.equal(sample.style.frame, 'light')
  assert.equal(sample.style.address, 'alto.travel')
  sample.style.padding = 0
  const imported = project(source(), 'Screenshot')
  assert.equal(imported.style.padding, 150)
  assert.equal(imported.style.frame, 'none')
  assert.equal(imported.style.address, '')
})

test('default spacing scales with width but stays modest for panoramas', () => {
  const portrait = defaults(480, 1200)
  assert.equal(portrait.padding, 60)
  assert.equal(portrait.radius, 8)
  const panorama = defaults(3200, 500)
  assert.equal(panorama.padding, 100)
  assert.equal(panorama.radius, 13)
})

test('a crop determines frame size independently of its position in the source', () => {
  const opened = project(source(), 'Screenshot')
  const crop = { x: 170, y: 94, w: 1000, h: 400 }
  for (const frame of ['light', 'dark', 'glass'] as const) {
    const style = { ...opened.style, padding: 25, frame }
    const result = layout({ style, crop })
    assert.deepEqual(result, { width: 1050, height: 502, x: 25, y: 77, bar: 52 })
    assert.deepEqual(layout({ style, crop: { ...crop, x: 0, y: 0 } }), result)
  }
  assert.deepEqual(opened.crop, { x: 0, y: 0, w: 1200, h: 900 })
})

test('fixed ratios add space instead of trimming the image or its padding', () => {
  const crop = { x: 14, y: 9, w: 503, h: 333 }
  const style = { ...defaults(1200, 900), padding: 10 }
  assert.deepEqual(layout({ crop, style: { ...style, ratio: 16 / 9 } }),
    { width: 628, height: 353, x: 62, y: 10, bar: 0 })
  assert.deepEqual(layout({ crop, style: { ...style, ratio: 4 / 5 } }),
    { width: 523, height: 654, x: 10, y: 160, bar: 0 })
})

test('the browser bar is centered together with the image on a square canvas', () => {
  const crop = { x: 0, y: 30, w: 1000, h: 401 }
  const style = { ...defaults(1200, 900, true), padding: 25, ratio: 1 }
  const { width, height, x, y, bar } = layout({ crop, style })
  assert.equal(width, 1050)
  assert.equal(height, width)
  assert.equal(x, 25)
  assert.equal(y - bar, 298)
  assert.equal(height - y - crop.h, 299)
})

test('render limits include the exact side and pixel caps in both orientations', () => {
  assert.equal(canRender(0, 1), false)
  assert.equal(canRender(1, -1), false)
  assert.equal(canRender(16_384, 1), true)
  assert.equal(canRender(1, 16_384), true)
  assert.equal(canRender(16_385, 1), false)
  assert.equal(canRender(1, 16_385), false)
  assert.equal(canRender(8000, 4000), true)
  assert.equal(canRender(4000, 8001), false)
  assert.equal(canRender(8000, 4001), false)
})

test('bitmap history counts repeated images once and drops older imports first', () => {
  const first = project(source(8000,4000), 'First')
  const history = new History(first)
  const second = project(source(8000,4000), 'Second')
  history.record(second)
  history.record({ ...second, title:'Renamed' })
  assert.equal(history.past.length, 2)
  history.record({ ...second, style:{ ...second.style, photo:source(1,1) } })
  assert.equal(history.past.length, 2)
  history.undo()
  history.undo()
  history.undo()
  assert.equal(history.state, second)
})

test('undo and redo restore crops and styles while sharing the source pixels', () => {
  const opened = project(source(), 'Screenshot')
  const cropped = { ...opened, crop: { x: 64, y: 32, w: 800, h: 600 } }
  const styled = { ...cropped, style: { ...cropped.style, padding: 0 } }
  const history = new History(opened)
  history.record(cropped)
  history.record(styled)
  history.undo()
  assert.equal(history.state, cropped)
  history.undo()
  assert.equal(history.state, opened)
  history.redo()
  assert.equal(history.state, cropped)
  history.redo()
  assert.equal(history.state, styled)
  assert.equal(history.state.source, opened.source)
})

test('no-op edits preserve redo, and a new branch discards the old future', () => {
  const opened = project(source(), 'A')
  const history = new History(opened)
  const second = { ...opened, title: 'B' }
  history.record(second)
  history.undo()
  history.record(history.state)
  assert.equal(history.past.length, 0)
  history.redo()
  assert.equal(history.state, second)
  history.undo()
  const alternative = { ...opened, title: 'C' }
  history.record(alternative)
  history.redo()
  assert.equal(history.state, alternative)
  history.undo()
  assert.equal(history.state, opened)
})

test('only the last 75 edits can be undone and replayed', () => {
  const initial = project(source(), '0')
  const history = new History(initial)
  for (let i = 1; i <= 90; i++) history.record({ ...initial, title: String(i) })
  assert.equal(history.past.length, 75)
  for (let i = 0; i < 90; i++) history.undo()
  assert.equal(history.state.title, '15')
  assert.equal(history.future.length, 75)
  for (let i = 0; i < 90; i++) history.redo()
  assert.equal(history.state.title, '90')
  assert.equal(history.past.length, 75)
  assert.equal(history.future.length, 0)
})

test('history can jump repeatedly across the retained window and branch from any step', () => {
  const start = project(source(), '0')
  const history = new History(start)
  const states = Array.from({length: 100}, (_, i) => ({ ...start, title: String(i+1) }))
  for (const state of states) history.record(state)
  const retained = states.slice(-76)
  for (let i = 0; i < 152; i++) {
    const index = i * 31 % retained.length
    history.go(index)
    assert.equal(history.state, retained[index])
    assert.deepEqual(history.past, retained.slice(0,index))
    assert.deepEqual(history.future, retained.slice(index+1).reverse())
  }
  history.go(24)
  history.record(start)
  assert.equal(history.future.length,0)
  history.go(24)
  assert.equal(history.state,retained[24])
  history.redo()
  assert.equal(history.state,start)
})

test('invalid history indices leave the document and redo stack alone', () => {
  const start = project(source(), 'A')
  const history = new History(start)
  history.record({ ...start, title:'B' })
  history.record({ ...start, title:'C' })
  history.undo()
  for (const index of [-1, 0.1, 3, Infinity, NaN]) {
    history.go(index)
    assert.equal(history.state.title,'B')
    assert.deepEqual(history.past,[start])
    assert.equal(history.future[0].title,'C')
  }
})
