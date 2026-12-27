import assert from 'node:assert/strict'
import test from 'node:test'
import { bounds, drawMark, hitTest, translate, type Mark, type MarkKind } from '../src/marks.ts'

function mark(kind: MarkKind, ...coords: [number, number][]): Mark {
  return { kind, points: coords.map(([x, y]) => ({ x, y })), color: '#f45135', size: 4 }
}

test('outlines leave the center available to select marks underneath', () => {
  for (const kind of ['rect', 'ellipse'] as const) {
    const shape = mark(kind, [100, 60], [0, 0])
    assert.deepEqual(bounds(shape), { x: -2, y: -2, w: 104, h: 64 })
    assert.equal(hitTest(shape, { x: 50, y: 30 }, 3), false)
    assert.equal(hitTest(shape, { x: 50, y: 64 }, 1), false)
    assert.equal(hitTest(shape, { x: 50, y: 64 }, 3), true)
  }
  assert.equal(hitTest(mark('highlight', [0, 0], [100, 60]), { x: 50, y: 30 }, 0), true)
})

test('pen selection follows the whole stroke, including repeated points', () => {
  const pen = mark('pen', [0, 0], [50, 80], [50, 80], [100, 0])
  assert.deepEqual(bounds(pen), { x: -2, y: -2, w: 104, h: 84 })
  assert.equal(hitTest(pen, { x: 25, y: 40 }, 0), true)
  assert.equal(hitTest(pen, { x: 50, y: 0 }, 3), false)
  assert.equal(hitTest(mark('pen', [2, 1]), { x: 3, y: 1 }, 0), true)
})

test('arrow hit area includes its head and shaft in either direction', () => {
  const arrow = mark('arrow', [0, 0], [50, 80], [100, 0])
  const box = bounds(arrow)
  assert.ok(box.y < -7 && box.y + box.h > 7 && box.h < 20)
  assert.equal(hitTest(arrow, { x: 84, y: -6 }, 0), true)
  assert.equal(hitTest(arrow, { x: 60, y: 1 }, 0), true)
  assert.equal(hitTest(arrow, { x: 60, y: 6 }, 0), false)
  assert.equal(hitTest(mark('arrow', [100, 0], [0, 0]), { x: 16, y: 6 }, 0), true)
  assert.equal(hitTest(mark('arrow', [50, 50], [50, 50]), { x: 51, y: 50 }, 0), true)
})

test('text starts at the top left and blank lines keep their height', () => {
  const label = { ...mark('text', [30, 50]), text: 'one\r\n\r\nthree', size: 20 }
  const box = bounds(label)
  assert.equal(box.x, 30)
  assert.equal(box.y, 50)
  assert.equal(box.h, 75)
  assert.equal(hitTest(label, { x: 31, y: 120 }, 0), true)
  assert.equal(hitTest(label, { x: 31, y: 126 }, 0), false)
})

test('number badges are picked by radius around the first point', () => {
  const badge = { ...mark('number', [20, 20], [100, 100]), size: 5, text: '11' }
  assert.deepEqual(bounds(badge), { x: 3, y: 3, w: 34, h: 34 })
  assert.equal(hitTest(badge, { x: 20, y: 37 }, 0), true)
  assert.equal(hitTest(badge, { x: 4, y: 4 }, 0), false)
})

test('translating marks preserves previous history and shifts every point', () => {
  const original = mark('pen', [0, 0], [5, 6], [7, 8])
  const shifted = translate(original, 10, -20)
  assert.deepEqual(shifted, mark('pen', [10, -20], [15, -14], [17, -12]))
  assert.deepEqual(original, mark('pen', [0, 0], [5, 6], [7, 8]))
  assert.notEqual(shifted.points[1], original.points[1])
})

test('redactions override translucent styles and cover fractional pixels outward', () => {
  const redaction = mark('redact', [48.3, 25.9], [7.6, 8.1])
  const calls: unknown[] = []
  const ctx = {
    globalAlpha: 0.2,
    globalCompositeOperation: 'destination-over',
    fillStyle: '#ff00ff',
    filter: 'blur(3px)',
    save() { calls.push('save') },
    fillRect(...rect: number[]) {
      calls.push([this.globalAlpha, this.globalCompositeOperation, this.fillStyle, this.filter, ...rect])
    },
    restore() { calls.push('restore') },
  }
  drawMark(ctx as unknown as CanvasRenderingContext2D, redaction)
  assert.deepEqual(calls, ['save', [1, 'source-over', '#000000', 'none', 7, 8, 42, 18], 'restore'])
  assert.deepEqual(bounds(redaction), { x: 7, y: 8, w: 42, h: 18 })
})

test('empty marks have no ink and are never selected', () => {
  const empty = mark('pen')
  assert.deepEqual(bounds(empty), { x: 0, y: 0, w: 0, h: 0 })
  assert.equal(hitTest(empty, { x: 0, y: 0 }, 100), false)
})
