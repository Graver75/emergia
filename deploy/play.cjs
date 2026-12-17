// Temporary DNS fallback. Keep the original HTTPS origin and certificate checks.
const {spawn}=require('node:child_process')
const path=require('node:path')
const {readFileSync}=require('node:fs')
const {chromium}=require('playwright')
const home=process.env.USERPROFILE
const url=readFileSync(path.join(home,'EmergiaBackups','Start.txt'),'utf8').trim()
if(!/^https:\/\/emergia\.(?:online|ru)\/#invite=[\w-]+$/.test(url))throw Error('Check Start.txt')
const ssh=spawn('ssh.exe',['-o','BatchMode=yes','-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=30','-o','ConnectTimeout=10','-i',path.join(home,'.ssh','emergia_admin'),'-L','127.0.0.1:19443:127.0.0.1:443','emergia-admin@170.168.119.18','echo ready; cat >/dev/null'],{windowsHide:true})
ssh.stderr.pipe(process.stderr)
let context
ssh.once('exit',code=>{if(code)process.exitCode=1;context?.close().catch(()=>{})})
ssh.stdout.once('data',async()=>{
 try {
 const check=process.argv.includes('--check')
 const yandex=process.argv.includes('--yandex')
 const executablePath=yandex?path.join(process.env.ProgramFiles,'Yandex','YandexBrowser','Application','browser.exe'):undefined
 context=await chromium.launchPersistentContext(check?'':path.join(home,'EmergiaBackups',yandex?'YandexGameProfile':'GameProfile'),{executablePath,chromiumSandbox:true,headless:check,viewport:null,timeout:15000,args:['--host-resolver-rules=MAP emergia.online 127.0.0.1:19443, MAP emergia.ru 127.0.0.1:19443','--no-proxy-server']})
 context.on('close',()=>ssh.stdin.end())
 const page=context.pages()[0]
 await page.goto(check?'https://emergia.ru/':url,{waitUntil:'domcontentloaded'})
 if(check){
 await page.waitForSelector('body.public #intro',{timeout:8000})
 console.log('HTTPS OK')
 await context.close()
 }
 }catch(e){console.error(process.argv.includes('--check')?e.message.slice(0,320):'Could not launch Emergia');process.exitCode=1;await context?.close();ssh.stdin.end()}
})
