const sharp = require('sharp'), fs = require('node:fs'), {createHash}=require('node:crypto')
const { performance }=require('node:perf_hooks')
sharp.concurrency(2)
function compare(a,b,w,h) {
  let total=0, n=0, error=0
  for(let y=0;y<h-7;y+=8)for(let x=0;x<w-7;x+=8) {
    let A=0,B=0,A2=0,B2=0,AB=0
    for(let i=0;i<8;i++)for(let j=0;j<8;j++){
      const p=((y+i)*w+x+j)*3
      const l=.2126*a[p]+.7152*a[p+1]+.0722*a[p+2], r=.2126*b[p]+.7152*b[p+1]+.0722*b[p+2]
      A+=l; B+=r; A2+=l*l; B2+=r*r; AB+=l*r
      error+=(a[p]-b[p])**2+(a[p+1]-b[p+1])**2+(a[p+2]-b[p+2])**2
    }
    A/=64;B/=64
    total+=((2*A*B+6.5025)*(2*(AB/64-A*B)+58.5225))/((A*A+B*B+6.5025)*(A2/64-A*A+B2/64-B*B+58.5225))
    n++
  }
  return {ssim:+(total/n).toFixed(6),rmse:+Math.sqrt(error/(n*64*3)).toFixed(4)}
}
async function run(){
 const w=1440,h=810
 const transform=(src,width,height)=>sharp(src).resize(width,height,{fit:'fill'}).removeAlpha().raw().toBuffer()
 const orig=fs.readFileSync('bench/fixtures/landscape.png')
 const reference=await transform(orig,w,h), small=await transform(orig,768,432)
 const master=sharp(reference,{raw:{width:w,height:h,channels:3}})
 const report=[], seen=new Set()
 let best
 async function score(bytes,config) {
   const id=createHash('sha256').update(bytes).digest('hex').slice(0,16)
   if(seen.has(id))return
   seen.add(id)
   const start=performance.now()
   const full=await transform(bytes,w,h), decodeMs=+(performance.now()-start).toFixed(2)
   const s=compare(reference,full,w,h), preview=compare(small,await transform(bytes,768,432),768,432)
   const row={iteration:report.length,...config,bytes:bytes.length,lumaSSIM:s.ssim,previewSSIM:preview.ssim,rgbRMSE:s.rmse,decodeMs,id}
   row.acceptable=s.ssim>=.975 && preview.ssim>=.988 && s.rmse<=6
   if(row.acceptable && (!best || row.bytes<best.bytes)) { best=row;fs.writeFileSync('selected.webp',bytes) }
   row.bestIteration=best?.iteration??null
   report.push(row)
   if(report.length%10===1)console.log(row.iteration,row.lumaSSIM,row.previewSSIM,row.rgbRMSE,best?.bytes)
   fs.writeFileSync('asset-sweep.json',JSON.stringify(report,null,2))
 }
 await score(await sharp(orig).webp({quality:91}).toBuffer(),{quality:91,effort:4,smartSubsample:false,preset:'original'})
 // Progressively tighten each encoding strategy around the lowest acceptable quality.
 for(const preset of ['default','photo','picture'])for(const effort of [3,5,6])for(const smartSubsample of [false,true]){
   let lo=55,hi=97
   const evaluated=new Set()
   for(let i=0;i<8;i++){
     let quality=i===0?91:Math.round((hi+lo)/2)
     if(evaluated.has(quality))quality=Array.from({length:44},(_,k)=>k+55).filter(q=>!evaluated.has(q)).sort((a,b)=>Math.abs(a-quality)-Math.abs(b-quality))[0]
     evaluated.add(quality)
     const options={quality,effort,smartSubsample,preset}
     await score(await master.clone().webp(options).toBuffer(),options)
     if(report.at(-1).acceptable)hi=quality-1;else lo=quality+1
     if(lo>hi){lo=Math.max(55,hi-4);hi=Math.min(97,hi+3)}
   }
 }
 console.log('unique',report.length-1,'best',best)
}
run().catch(e=>{console.error(e);process.exitCode=1})
