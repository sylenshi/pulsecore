// Offline browser regression. Requires playwright-core and Edge (or set
// PULSE_BROWSER=chrome, or PULSE_EXECUTABLE to a Chromium binary). Run with
// node test-pulse.cjs from the repo root.
const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const path=require('node:path')
const ts=Math.floor(Date.now()/1000)
// Answers in request order: a plain one without level, a structured one that
// smuggles in markup, and an alert.
const answers=[
  {analysis:'Fixture response'},
  {level:'watch',analysis:'内存偏高。\n\n## 概览\nCPU 平稳，**内存 73%** 高于均值。\n\n## 需要关注\n- 内存 **73%**\n- <img src=x onerror=alert(1)>\n\n## 建议\n无需处理。'},
  {level:'alert',analysis:'服务异常。\n\n## 概览\ncache 已停止。\n\n## 需要关注\n- cache 未运行\n\n## 建议\n- 重启 cache'},
]
const points=[18,24,78,32,15].map((cpu,i)=>({
  ts:ts-(4-i)*60,cpu,mem:35,disk:68,load1:.22,swap:0,
  disk_r:40,disk_w:100,net_in:2048,net_out:1024,events:[],
}))
function frame(t){
  return {
    ts:t,time:new Date(t*1000).toISOString(),sample_interval:60,uptime_seconds:46001,
    sysinfo:{hostname:'test'},cpu:{cores:4,per_core:[25,4,3,8]},load:{load1:.22},
    memory:{available:12345},swap:{percent:0},processes:[],disk_io:{read_bytes:400},
    disk:{used:68,total:100,free:32},network:{bytes_recv:123,bytes_sent:244},
    tcp:{listen:2,established:3,time_wait:0,close_wait:0},docker:[],
    systemd:{api:'active',cache:'failed',web:'active',worker:'active'}
  }
}
async function test(browser,width,reduced){
  const page=await browser.newPage({viewport:{width,height:820},hasTouch:width<400,
    reducedMotion:reduced?'reduce':'no-preference'})
  const errors=[],analyses=[]
  let usage=80
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.route('**/*',route=>{
    const {pathname,searchParams}=new URL(route.request().url())
    if(pathname==='/api/history')return route.fulfill({json:{points,live:frame(ts),step_seconds:60}})
    if(pathname==='/api/metrics')return route.fulfill({json:{...frame(ts),systemd:{api:'active'},cpu:{percent:usage}}})
    if(pathname==='/api/frame')return route.fulfill({json:{...frame(+searchParams.get('ts')),systemd:{api:'active'}}})
    if(pathname==='/api/analyze'){
      analyses.push(searchParams.get('ts'))
      return route.fulfill({json:answers[analyses.length-1]})
    }
    const file=pathname==='/'?'index.html':pathname.slice(1)
    return route.fulfill({path:path.join(__dirname,'frontend',file)})
  })
  const find=s=>page.locator(s)
  const tap=async()=>width<400?find('.orb').tap():find('.orb').click()
  const active=()=>find('nav [aria-pressed=true]').innerText()
  const isCycling=async()=>!!await find('.stage.cycling').count()
  await page.goto('http://localhost/')
  await find('.pilot[data-pose=alert]').waitFor()
  assert.equal(await page.title(),'PulseCore · 服务器监控')
  const check=state=>page.waitForFunction(s=>document.querySelector('#beacon').dataset.state===s,state)
  await check('alarm')
  const initial=await find('#beacon').getAttribute('href')
  assert.ok(initial.startsWith('data:image/png'))
  if(!reduced)await page.waitForFunction(url=>document.querySelector('#beacon').href!==url,initial)
  assert.equal(await isCycling(),!reduced)
  assert.equal(await active(),'脉搏')
  if(!reduced){
    await page.waitForSelector('.core .ram')
    await tap()
    assert.equal(await isCycling(),false)
    assert.equal(await active(),'CPU + 内存')
    await tap()
    assert.equal(await isCycling(),true)
    assert.equal(await active(),'CPU + 内存')
  }
  await find('.peak').click()
  assert.equal(await isCycling(),false)
  assert.equal(await find('.timeline').getAttribute('aria-valuenow'),'2')
  if(!reduced)await find('.pilot.noticing').waitFor()
  const stamp=await find('.strip time').textContent()
  await tap()
  assert.equal(await isCycling(),true)
  assert.equal(await find('.strip time').textContent(),stamp)
  await find('.timeline').press('ArrowLeft')
  assert.equal(await isCycling(),false)
  assert.equal(await find('.timeline').getAttribute('aria-valuenow'),'1')
  assert.deepEqual(analyses,[])
  await find('.pilot[aria-disabled=false]').waitFor()
  await check('alarm') // Healthy historical frame must not clear the live alarm.
  if(reduced){
    assert.equal(await find('#beacon').getAttribute('href'),initial)
    const visibility=hidden=>page.evaluate(hidden=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:hidden})
      document.dispatchEvent(new Event('visibilitychange'))
    },hidden)
    for(const [value,state] of [[80,'warm'],[95,'alarm'],[20,'normal']]){
      usage=value
      await visibility(true)
      await check(state)
    }
    await page.route('**/api/metrics',r=>r.abort())
    await visibility(true)
    await check('offline')
    await visibility(false)
    await check('alarm')
    assert.equal(await find('.timeline').getAttribute('aria-valuenow'),'1')
  }
  const ask=async()=>{await find('.pilot[aria-disabled=false]').waitFor();await find('.pilot').press('Enter')}
  const report=()=>find('.report').innerText()
  await ask()
  await find('.report .level').waitFor()
  assert.match(await report(),/需关注\s+Fixture response/) // No level in the answer means "watch".
  assert.equal(await find('#modalTitle').innerText(),'Pico · 快照解读')
  assert.deepEqual(analyses,[String(ts-180)])
  await find('dialog button').click()
  await ask()
  await find('.report .md li').nth(1).waitFor()
  assert.deepEqual(await find('.report .md h3').allInnerTexts(),['概览','需要关注','建议'])
  assert.equal(await find('.report strong').count(),2)
  assert.ok((await report()).includes('<img src=x onerror=alert(1)>')) // Markup stays literal text.
  assert.equal(await find('.report img').count(),0)
  assert.equal(/\*\*|##/.test(await report()),false)
  await find('dialog button').click()
  await ask()
  await find('.brief[data-level=alert] .level[data-level=alert]').waitFor()
  assert.equal(await find('.report .level').innerText(),'异常')
  assert.equal(await find('.brief .unit[data-pose=alert]').count(),1)
  assert.deepEqual(analyses,[String(ts-180),String(ts-180),String(ts-180)])
  await find('dialog button').click()
  await find('.live').click()
  await find('nav button').last().click()
  await find('.node .warn').waitFor()
  await find('.pilot[data-pose=alert]').waitFor()
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),width)
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS',width,reduced?'reduced':'normal')
}
;(async()=>{
  const browser=await chromium.launch(process.env.PULSE_EXECUTABLE?
    {executablePath:process.env.PULSE_EXECUTABLE}:{channel:process.env.PULSE_BROWSER||'msedge'})
  try{
    await test(browser,390,false)
    await test(browser,1370,true)
  }finally{await browser.close()}
})()
