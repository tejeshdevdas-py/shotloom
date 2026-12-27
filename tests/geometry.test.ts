import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addSample, clampTo, constrained, duplicateMark, handleAt, handles, moveWithin, nextNumber,
  placeLabel, rectangle, reorder, resizeMark,
} from '../src/geometry.ts'
import { bounds, hitTest, type Mark, type MarkKind } from '../src/marks.ts'

const crop = { x:10, y:20, w:200, h:120 }
const a = {x:30,y:40}, b = {x:110,y:80}
function mark(kind: MarkKind, ...points: Mark['points']): Mark {
  return { kind, points, size:4, color:'#c04411' }
}

test('reverse crop drags round both edges and stay inside a previous crop', () => {
  const end = clampTo({x:-10, y:4},crop)
  assert.deepEqual(rectangle({x:100.6,y:65.3},end), {x:10,y:20,w:91,h:45})
})

test('square drawing stays square even when the pointer leaves the crop', () => {
  assert.deepEqual(constrained(a,{x:290,y:41},crop,false), {x:130,y:140})
  assert.deepEqual(constrained(b,{x:-70,y:-35},crop,false), {x:50,y:20})
})

test('constrained arrows and straight pen strokes snap to the nearest 45 degrees', () => {
  assert.deepEqual(constrained(a,{x:100,y:46},crop,true), {x:100,y:40})
  assert.deepEqual(constrained(a,{x:28,y:180},crop,true), {x:30,y:140})
  assert.deepEqual(constrained(a,b,crop,true), {x:90,y:100})
  assert.deepEqual(constrained(a,{x:-99,y:190},crop,true), {x:10,y:60})
})

test('box grips are screen-relative and edge grips disappear when zoomed out', () => {
  const rect = mark('rect',a,b)
  assert.equal(handles(rect,1).length,8)
  assert.equal(handles(rect,.25).length,4)
  assert.equal(handles(rect,2)[0]!.x,26)
  assert.equal(handles(rect,1)[0]!.x,24)
  assert.equal(handleAt(rect,{x:116,y:86},1,false)?.grip,'se')
})

test('touch enlarges grip targets but keeps the center of small marks draggable', () => {
  const dot = mark('pen',a)
  assert.equal(handleAt(dot,a,1,true),undefined)
  assert.equal(handleAt(dot,{x:14,y:34},1,false),undefined)
  assert.equal(handleAt(dot,{x:14,y:34},1,true)?.grip,'nw')
})

test('arrow grips track their real endpoints and leave the other end fixed', () => {
  const arrow = mark('arrow',a,b)
  assert.deepEqual(handles(arrow,.5).map(({x,y}) => ({x,y})), [a,b])
  assert.deepEqual(resizeMark(arrow,'start',-80,-80,crop).points, [{x:10,y:20},b])
  assert.deepEqual(resizeMark(arrow,'end',0,-32,crop,true).points, [a,{x:110,y:40}])
  assert.equal(resizeMark(arrow,'end',-80,-40,crop),arrow)
})

test('corner resizing works for reverse-drawn rectangles and preserves stroke thickness', () => {
  const shape = mark('rect',b,a)
  const resized = resizeMark(shape,'nw',10,20,crop)
  assert.deepEqual(resized.points,[{x:40,y:60},b])
  assert.equal(resized.size,4)
  assert.deepEqual(shape.points,[b,a])
})

test('edge grips stretch only their own axis and prevent inversion', () => {
  const shape = mark('ellipse',a,b)
  assert.deepEqual(resizeMark(shape,'e',150,50,crop).points,[a,{x:210,y:80}])
  assert.deepEqual(resizeMark(shape,'n',36,78,crop).points,[{x:30,y:79},b])
  assert.equal(resizeMark(shape,'s',13,0,crop),shape)
})

test('Shift corner resizing preserves aspect and stops at the crop boundary', () => {
  const shape = mark('highlight',a,b)
  const box = bounds(resizeMark(shape,'se',400,20,crop,true))
  assert.deepEqual(box,{x:30,y:40,w:180,h:90})
})

test('resizing and moving redactions retain whole-pixel edges', () => {
  const mask = mark('redact',a,b)
  assert.deepEqual(resizeMark(mask,'se',3.6,2.1,crop).points,[a,{x:114,y:82}])
  assert.deepEqual(bounds(moveWithin(mask,3.8,-1.7,crop)),{x:34,y:38,w:80,h:40})
})

test('pen resizing scales intermediate points without mutating the original stroke', () => {
  const pen = mark('pen',a,{x:70,y:50},b)
  const next = resizeMark(pen,'se',80,40,crop)
  assert.deepEqual(next.points,[a,{x:110,y:60},{x:190,y:120}])
  assert.deepEqual(pen.points[1],{x:70,y:50})
})

test('straight strokes and single pen taps resize without invalid coordinates', () => {
  const line = mark('pen',a,{x:70,y:40})
  assert.deepEqual(resizeMark(line,'se',40,70,crop).points,[a,{x:110,y:40}])
  const dot = resizeMark(mark('pen',a),'se',6,6,crop)
  assert.equal(dot.size,10)
  assert.deepEqual(bounds(dot),{x:28,y:38,w:10,h:10})
})

test('text and badge resizing retain their opposite corner and change type size', () => {
  for (const kind of ['text','number'] as const) {
    const label = { ...mark(kind,{ x:110, y:90 }), text:'12', size:6 }
    const box = bounds(label)
    const resized = resizeMark(label,'nw',-box.w,-box.h,crop)
    const next = bounds(resized)
    assert.equal(resized.size,12)
    assert.ok(Math.abs(next.x + next.w - box.x - box.w) < 1e-6)
    assert.ok(Math.abs(next.y + next.h - box.y - box.h) < 1e-6)
  }
})

test('badge resizing stops before the opposite corner slides or the top is clipped', () => {
  const badge = { ...mark('number',b), text:'7', size:6 }
  const enlarged = resizeMark(badge,'nw',-90,-90,crop)
  assert.equal(enlarged.size,11)
  assert.ok(bounds(enlarged).y >= crop.y)
})

test('text insertion in the bottom right protects all lines', () => {
  const label = { ...mark('text',{x:207,y:139}), text:'one\ntwo', size:20 }
  assert.deepEqual(bounds(placeLabel(label,crop)),{x:174,y:90,w:36,h:50})
})

test('nudges and large drags stop at the edge including the stroke, without extra edits', () => {
  const shape = mark('rect',a,b)
  const moved = moveWithin(shape,900,-900,crop)
  assert.deepEqual(bounds(moved),{x:126,y:20,w:84,h:44})
  assert.equal(moveWithin(moved,1,-1,crop),moved)
})

test('axis lock moves only along the dominant axis', () => {
  const shape = mark('highlight',a,b)
  assert.deepEqual(moveWithin(shape,13,5,crop,true).points[0],{x:43,y:40})
  assert.deepEqual(moveWithin(shape,-2,-19,crop,true).points[0],{x:30,y:21})
})

test('moving an already cropped mark does not jump or push it farther outside', () => {
  const partial = mark('highlight',{x:1,y:3},b)
  assert.equal(moveWithin(partial,-28,-4,crop),partial)
  assert.deepEqual(moveWithin(partial,1,1,crop).points[0],{x:2,y:4})
})

test('duplicate offsets reverse near crop edges and numbered copies advance', () => {
  const badge = {...mark('number',{x:196,y:126}), text:'7'}
  const copy = duplicateMark(badge,[badge],crop,16)
  assert.equal(copy.text,'8')
  assert.deepEqual(copy.points,[{x:180,y:110}])
  assert.equal(badge.text,'7')
})

test('automatic numbering ignores bad labels and finds a gap at the badge limit', () => {
  const badges = ['bad','1','3','9999'].map(text => ({ ...mark('number',a),text }))
  assert.equal(nextNumber(badges.slice(0,3)),'4')
  assert.equal(nextNumber(badges),'2')
  assert.equal(nextNumber([]),'1')
})

test('layer moves preserve every other relative order and ignore unavailable destinations', () => {
  const list = [mark('pen',a),mark('text',b),mark('arrow',a,b)]
  assert.deepEqual(reorder(list,0,2),[list[1],list[2],list[0]])
  assert.deepEqual(reorder(list,1,0),[list[1],list[0],list[2]])
  assert.equal(reorder(list,0,-1),list)
  assert.equal(reorder(list,1,1),list)
  assert.equal(list[0]!.kind,'pen')
})

test('pen filtering keeps taps, short strokes, sharp turns and the exact final point', () => {
  const points = [a]
  assert.equal(addSample(points,a,1),false)
  assert.equal(addSample(points,{x:30.2,y:40},1),false)
  assert.equal(addSample(points,{x:30.2,y:40},1,true),true)
  addSample(points,{x:30.2,y:43},1)
  assert.deepEqual(points,[a,{x:30.2,y:40},{x:30.2,y:43}])
})

test('collinear pen samples compact while diagonal hit testing stays accurate', () => {
  const points = [a]
  for (let i=1; i<=60; i++) addSample(points,{x:30+i,y:40+i},1)
  assert.ok(points.length < 20)
  const pen = mark('pen',...points)
  assert.equal(hitTest(pen,{x:60,y:70},0),true)
  assert.equal(hitTest(pen,{x:30,y:90},2),false)
  assert.equal(hitTest(pen,{x:1000,y:1000},2),false)
})
