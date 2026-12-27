// Usage: node bench/compare.mjs path/to/v1.0.0.html [results.json]
import { chromium } from 'playwright-core'
import { writeFile, stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

if (!process.argv[2]) throw new Error('Provide a local v1.0.0 HTML file for comparison')
const urls=[pathToFileURL(process.argv[2]).href,new URL('../dist/Shotloom.html',import.meta.url).href]
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'})})
async function run(url) {
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  await page.route(/^https?:/,route=>route.abort())
  await page.addInitScript(()=>{
    const observer=new MutationObserver(()=>{
      if (!document.getElementById('dimensions')?.textContent) return
      observer.disconnect()
      document.getElementById('art').getContext('2d').getImageData(1,1,1,1)
      window.firstPreview=performance.now()
    })
    observer.observe(document,{subtree:true,childList:true})
  })
  await page.goto(url)
  await page.waitForFunction(()=>window.firstPreview)
  await page.evaluate(async()=>{
    const source=document.createElement('canvas')
    source.width=3840; source.height=2160
    const c=source.getContext('2d')
    for(let i=0;i<2160;i+=30){
      c.fillStyle=i%60===0 ? '#f5f5ff':'#909ab9'
      c.fillRect(0,i,3840,30)
      c.fillStyle='#283169'
      c.fillRect(400,i+6,2000,18)
    }
    const blob=await new Promise(resolve=>source.toBlob(resolve))
    const data=new DataTransfer()
    data.items.add(new File([blob],'test.png',{type:'image/png'}))
    document.dispatchEvent(new DragEvent('drop',{dataTransfer:data}))
  })
  await page.waitForFunction(()=>document.querySelector('#dimensions').textContent.startsWith('4704'))
  await page.locator('[data-tool=redact]').click()
  const box=await page.locator('#art').boundingBox()
  await page.mouse.move(box.x+box.width*.34,box.y+box.height*.32)
  await page.mouse.down()
  const result=await page.evaluate(({x,y,width,height})=>{
    const canvas=document.querySelector('#art'), ctx=canvas.getContext('2d')
    const viewport=document.getElementById('viewport')
    const original=window.requestAnimationFrame
    // Manually drain one animation callback per pointer move, excluding vsync
    // and automation round trips. Read one pixel to flush pending commands.
    const queue=[]
    window.requestAnimationFrame=f=>queue.push(f)
    function batch() {
      const t=performance.now()
      for(let i=0;i<48;i++){
        viewport.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,isPrimary:true,pointerType:'mouse',
          buttons:1,clientX:x+width*(.45+i*.004),clientY:y+height*(.45+i*.003)}))
        if(!queue.length) throw Error('Expected an active drag and preview request')
        while(queue.length)queue.shift()(performance.now())
        ctx.getImageData(canvas.width/2,canvas.height/2,1,1)
      }
      return +(performance.now()-t).toFixed(2)
    }
    batch()
    const samples=[batch(),batch(),batch()]
    window.requestAnimationFrame=original
    const pixel=Array.from(ctx.getImageData(canvas.width/2,canvas.height/2,1,1).data)
    return {start:+window.firstPreview.toFixed(2),drag:samples.sort((a,b)=>a-b)[1],pixel}
  },box)
  assert.deepEqual(result.pixel,[0,0,0,255])
  await page.mouse.up()
  await page.close()
  return {start:result.start,drag:result.drag}
}

try {
  const samples=[[],[]]
  for(let i=0;i<10;i++){
    for(const n of i%2?[1,0]:[0,1]){
      const r=await run(urls[n])
      if (i) samples[n].push(r)
    }
  }
  const median=(rows,key)=>rows.map(r=>r[key]).sort((a,b)=>a-b)[4]
  const results={browser:browser.version(),viewport:[1440,900],source:[3840,2160],updates:48,results:[]}
  for (const [i,rows] of samples.entries()){
    results.results.push({version:i?'1.1.0':'1.0.0',bytes:(await stat(new URL(urls[i]))).size,
      medianFirstPreviewMs:median(rows,'start'),medianDragMs:median(rows,'drag'),samples:rows})
  }
  console.log(JSON.stringify(results,null,2))
  if(process.argv[3]) await writeFile(process.argv[3],JSON.stringify(results,null,2)+'\n')
} finally { await browser.close() }
