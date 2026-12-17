const {chromium}=require('playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const b=await chromium.launch()
 try{for(const width of [390,1366]){
 const p=await b.newPage({viewport:{width,height:800}})
 await p.route('https://emergia.test/**',r=>r.request().url().endsWith('/api/admin')?r.fulfill({json:{settings:{mode:'closed',limit:1},online:2,queue:0,arenas:[{id:'abcdefgh',players:2,tanks:7,speed:.999,p95:1,p99:2}],events:[],load:[.2],free:1e9,diskFree:22e9,memory:22e6,users:[{name:'Test',uid:'abc',total:7,tech:1}],cohorts:[{players:2,delivered:1}]}}):r.fulfill({path:'public/admin.html',contentType:'text/html'}))
 await p.goto('https://emergia.test/admin.html')
 await p.fill('#token','mock')
 await p.click('form button')
 await p.waitForSelector('#arenas .good',{timeout:3000})
 assert.equal(await p.locator('#summary article b').nth(2).innerText(),'7')
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await p.click('#users button')
 assert.equal(await p.inputValue('#uid'),'abc')
 console.log(width,'ok')
 }}finally{await b.close()}
})()
