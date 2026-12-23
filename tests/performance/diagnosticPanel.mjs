// Run with BETA_DIST pointing at the built client. BASELINE_DIST can point at an earlier build.
import { launch } from '../integration/launch.mjs'
const current=process.env.BETA_DIST??'dist'
for (const build of [process.env.BASELINE_DIST,current].filter(Boolean)){
 process.env.BETA_DIST=build
 const {browser,url,close}=await launch()
 try{
  for(const count of [4,50]){
   const page=await browser.newPage({viewport:{width:1280,height:800}})
   page.setDefaultTimeout(12000)
   await page.goto(url)
   await page.waitForSelector('#toggle:enabled')
   await page.evaluate(n=>{
    const ingest=window.arena.ingest
    window.arena.ingest=s=>{window.current=s;ingest(s)}
    for(let i=0;i<3;i++){
     const value=Math.max(0,Math.min(20,n-i*20))
     window.worldSend({op:'cap',index:i,value})
     window.worldSend({op:'quota',index:i,value})
    }
    window.worldSend({op:'start'})
   }, count)
   await page.waitForFunction(n=>window.current?.tanks.length===n,count)
   const profile=()=>page.evaluate(async()=>{
    const times=[]
    let last=performance.now()
    const begin=last
    while(last-begin<1900){
     await new Promise(resolve=>requestAnimationFrame(resolve))
     const t=performance.now()
     times.push(t-last);last=t
    }
    times.sort((a,b)=>a-b)
    return {p95ms:+times[Math.floor(.95*times.length)].toFixed(2),frames:times.length,MiB:+(performance.memory.usedJSHeapSize/1048576).toFixed(1)}
   })
   await page.waitForTimeout(600)
   const normal=await profile()
   const open=await page.evaluate(async()=>{
    const start=performance.now()
    window.studio.openNet('tank',window.current.tanks[0].id)
    while(!document.querySelector('#monitor .neuron')&&performance.now()-start<5000)await new Promise(r=>requestAnimationFrame(r))
    return Math.round(performance.now()-start)
   })
   const monitor=await profile()
   const data={build,count,normal,open,monitor}
   if(build===current){
    await page.click('.decision-launch')
    await page.click('.dl-diagnose')
    await page.click('.dx-modal nav button:nth-child(3)')
    await page.locator('.dx-trials select').first().selectOption('standard')
    await page.locator('.dx-trials input').fill('60')
    await page.locator('.dx-trials input').press('Tab')
    await page.locator('.dx-trials button.chosen').click()
    data.duringRun=await profile()
    data.progress=await page.locator('.dx-trials b').innerText()
   }
   console.log(JSON.stringify(data))
   await page.close()
  }
 }finally{await close()}
}
