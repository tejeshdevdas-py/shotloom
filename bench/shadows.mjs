// Run from the repository root. No network, screenshots or host clipboard access.
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { writeFile } from 'node:fs/promises'

const app = await build({ entryPoints:['src/render.ts'], bundle:true, write:false, format:'iife', globalName:'render' })
const browser = await chromium.launch({headless:true,
  ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'})})
try {
  const page = await browser.newPage()
  await page.addScriptTag({content:app.outputFiles[0].text})
  const result = await page.evaluate(() => {
    const fixtures = [[1440,810,45,20],[1024,1760,85,80],[1920,1080,100,100],[1800,1200,12,16]]
    const cases = fixtures.map(([w,h,shadow,radius],i) => {
      const source = document.createElement('canvas')
      source.width=w
      source.height=h
      const c=source.getContext('2d')
      c.fillStyle='#2671b2'
      c.fillRect(0,0,w,h)
      if(i===2) {
        c.clearRect(340,200,500,700)
        c.clearRect(860,300,770,400)
      }
      const style={shadow,padding:Math.round(w*.22),radius,background:'solid',color:'#f5efec',frame:'none',ratio:0}
      const project={style,source,crop:{x:0,y:0,w,h},marks:[]}
      const scale=730/(Math.max(w,h)+2*style.padding)
      const canvas=document.createElement('canvas')
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      function trial(options) {
        const t=performance.now()
        window.render.paint(canvas,project,scale,false,options)
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data
        return {ms:performance.now()-t,pixels}
      }
      return {trial,ref:trial().pixels}
    })
    const median = a => a.sort((x,y)=>x-y)[Math.floor(a.length/2)]
    const report=[]
    let best
    function evaluate(edge,padding,rep=3) {
      let sum=0,count=0,max=0
      const times=[]
      for(let i=0;i<rep;i++) {
        let elapsed=0
        for(const {ref,trial} of cases) {
          const {pixels,ms}=trial({edge,padding})
          elapsed+=ms
          if(i) continue
          // Measure every output color channel, including holes in source alpha.
          for(let k=0;k<ref.length;k+=4)for(let j=0;j<3;j++){
            const diff=Math.abs(pixels[k+j]-ref[k+j])
            sum+=diff*diff
            if(diff>max)max=diff
            count++
          }
        }
        times.push(elapsed)
      }
      const rmse=Math.sqrt(sum/count), ms=median(times)
      const accepted=rmse<=.65 && max<=8
      const row={iteration:report.length,edge,padding,rmse:+rmse.toFixed(5),max,medianMs:+ms.toFixed(3),accepted}
      if(accepted && (!best || row.medianMs<best.medianMs)) best=row
      row.bestIteration=best?.iteration
      report.push(row)
      return row
    }
    const baseline=evaluate(1200,.19,7)
    // Keep a balanced sample of mask sizes and margins across the whole run.
    for(let i=0;i<120;i++) {
      const k=(i*47)%120
      evaluate(224+64*(k%12), (10+Math.floor(k/12))/100)
    }
    const shortlist=report.slice(1).filter(o=>o.accepted).sort((a,b)=>a.medianMs-b.medianMs).slice(0,6)
    best=null
    const confirmed=shortlist.map(x=>evaluate(x.edge,x.padding,11))
    return {baseline,report:report.slice(1,121),confirmed,best}
  })
  console.log(result.baseline,result.confirmed,result.best)
  await writeFile(process.argv[2]||'shadow-results.json',JSON.stringify(result,null,2))
} finally { await browser.close() }
