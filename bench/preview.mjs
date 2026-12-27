import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { writeFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'

const bundle = await build({ stdin:{contents:`
  export { Preview, previewShadow } from './src/preview.ts'
  export { paint } from './src/render.ts'
  export { project } from './src/model.ts'
`, resolveDir:process.cwd()}, bundle:true, write:false, format:'iife', globalName:'bench' })
const browser = await chromium.launch({headless:true,
  ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'})})
try {
  const page = await browser.newPage()
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const result = await page.evaluate(checkOnly => {
    const { Preview, previewShadow, paint, project } = window.bench
    function surface(w=1,h=1) {
      const canvas = document.createElement('canvas')
      canvas.width=w; canvas.height=h
      return canvas.getContext('2d',{willReadFrequently:true})
    }
    function source(width,height) {
      const c=surface(width,height)
      const grad=c.createLinearGradient(0,0,width,height)
      grad.addColorStop(0,'#003bc2')
      grad.addColorStop(1,'#fedb24')
      c.fillStyle=grad
      c.fillRect(0,0,width,height)
      c.clearRect(width*.4,height*.5,120,100)
      for(let y=10;y<height;y+=70){
        c.fillStyle = '#ffffffce'
        c.fillRect(80,y,width*.5,12)
        c.fillRect(80,y+24,width*.32,7)
      }
      return project(c.canvas,'Synthetic',true)
    }
    const types=['arrow','highlight','pen','ellipse','text','rect','redact','number']
    function mark(i,dx=0) {
      const x=45+((i*73)%326)+dx, y=41+(i*47)%184
      return {kind:types[i%types.length],points:[{x,y},{x:x+52,y:y-12},{x:x+95,y:y+51}],
        size:i%8===4 ? 25 : 5,color:'#cb0f3b',text:i%8===4?'Edit\nlabel':'2'}
    }
    const subject=source(592,365)
    const preview=new Preview(), a=surface(), b=surface()
    let checks=0, maxError=0, changed=0, channels=0
    function check(p,scale) {
      preview.draw(a.canvas,p,scale)
      paint(b.canvas,p,scale,false,previewShadow)
      const pixels=c=>c.getImageData(0,0,c.canvas.width,c.canvas.height).data
      const one=pixels(a), two=pixels(b)
      for(let i=0;i<one.length;i++) if(one[i]!==two[i]){
        maxError=Math.max(maxError,Math.abs(one[i]-two[i]))
        changed++
      }
      checks++
      channels+=one.length
    }
    for (const [mode,frame,scale] of [['transparent','none',.67],['gradient','glass',.8],['solid','dark',1]]) {
      const p={...subject,style:{...subject.style,background:mode,frame},crop:{x:19,y:23,w:514,h:304}}
      check({...p},scale)
      for(let i=0;i<8;i++){
        p.marks=[...p.marks,mark(i)]
        check({...p},scale)
        for(const x of [37,-32,116]) {
          p.marks=[...p.marks.slice(0,-1),mark(i,x)]
          check({...p},scale)
        }
      }
      p.marks=[...p.marks].reverse()
      check({...p},scale)
      check({...p,style:{...p.style,radius:36}},scale)
      while(p.marks.length) {
        p.marks=p.marks.slice(1)
        check({...p},scale)
      }
    }
    const accuracy={checks,changed,channels,maxError}
    if (checkOnly) return {accuracy}
    const benchmarks=[]
    for(const [w,h] of [[1440,810],[3840,2160]]) {
      const p=source(w,h)
      const scale=960/(w+p.style.padding*2)
      const frames=Array.from({length:48},(_,i)=>({...p,marks:[mark(3),mark(5),mark(6,i*8)]}))
      const before=surface(), after=surface(), optimized=new Preview()
      function time(fast) {
        const c=fast?after:before
        const start=performance.now()
        for(const frame of frames){
          if(fast) optimized.draw(c.canvas,frame,scale)
          else paint(c.canvas,frame,scale)
          // Force work to finish even if the browser queues canvas commands.
          c.getImageData(c.canvas.width/2,c.canvas.height/2,1,1)
        }
        return +(performance.now()-start).toFixed(3)
      }
      time(false); time(true)
      const full=[], incremental=[]
      for(let trial=0;trial<9;trial++){
        if(trial%2===0){full.push(time(false));incremental.push(time(true))}
        else {incremental.push(time(true));full.push(time(false))}
      }
      const median=values=>[...values].sort((a,b)=>a-b)[4]
      benchmarks.push({source:[w,h],previewWidth:960,frames:frames.length,full,incremental,
        medianFullMs:median(full),medianIncrementalMs:median(incremental)})
    }
    return {accuracy,benchmarks}
  },process.argv.includes('--check'))
  console.log(result)
  if (process.argv[2] && process.argv[2]!=='--check') await writeFile(process.argv[2],JSON.stringify(result,null,2))
  assert.ok(result.accuracy.checks >= 120)
  assert.ok(result.accuracy.maxError <= 2 && result.accuracy.changed/result.accuracy.channels < .0005,
    'Incremental preview diverged from a clean render')
} finally { await browser.close() }
