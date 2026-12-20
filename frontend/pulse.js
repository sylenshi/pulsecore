const {ref,shallowRef,computed,watch,onMounted,createApp}=Vue

const names={cpu:'CPU',mem:'内存',disk:'磁盘',net:'网络',service:'服务'}
const scenes={'':'脉搏',cpu:'CPU + 内存',disk:'磁盘',net:'网络',service:'服务'}
const sequence=Object.keys(scenes)
const heads={cpu:'内存占用前 3 项',disk:'磁盘 I/O',net:'网络连接',service:'系统服务'}
const tracks={
  cpu:{label:'CPU 使用率',mode:'cpu'}, load1:{label:'1 分钟负载',mode:'cpu'},
  mem:{label:'内存使用率',mode:'cpu'}, swap:{label:'Swap 使用率',mode:'cpu'},
  disk:{label:'磁盘使用率',mode:'disk'}, disk_r:{label:'磁盘读取',mode:'disk'},
  disk_w:{label:'磁盘写入',mode:'disk'}, net_in:{label:'网络接收',mode:'net'},
  net_out:{label:'网络发送',mode:'net'}, service:{label:'服务与容器变化',mode:'service'}
}
const windows={'30m':'30 分钟','2h':'2 小时','6h':'6 小时'}
const overview=['cpu','mem','disk','net']
const modals={host:'主机信息',cpu:'负载与处理器',mem:'内存占用前 10 项',disk:'磁盘详情',net:'端口监听',service:'Docker 容器',events:'变化记录',ai:'Pico · 快照解读'}
const p=n=>String(n).padStart(2,'0')
// Times follow the viewer's clock, like the UTC+8 label next to them.
const date=t=>{if(!t)return '—';const d=new Date(t*1000),p=n=>String(n).padStart(2,'0');return p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds())}
const zone=(()=>{const o=-new Date().getTimezoneOffset(),h=Math.trunc(o/60),m=Math.abs(o%60);return 'UTC'+(o<0?'-':'+')+h+(m?':'+p(m):'')})()
function bytes(n){
  if(n==null)return '—'
  const k=Math.min(4,Math.floor(Math.log(Math.max(n,1))/Math.log(1024)))
  return +(n/1024**k).toFixed(1)+' '+['B','KB','MB','GB','TB'][k]
}
function value(key,p){
  const n=p?.[key]
  if(key==='service')return p?.events==null?'无快照':p.events.length+' 次'
  if(n==null)return '—'
  if(key==='load1')return n
  return key.includes('_')?bytes(n)+'/s':n+'%'
}
function path(list,key,width,height){
  if(!list.length)return ''
  const read=p=>key==='service'?p.events?.length:p[key]
  const max=Math.max(1,...list.map(p=>read(p)??0))
  const duration=list.at(-1).ts-list[0].ts || 1
  let line='',connected=false
  for(const p of list){
    const v=read(p)
    if(v==null){connected=false;continue}
    const x=(p.ts-list[0].ts)*width/duration
    const y=height-3-(height-6)*v/max
    line+=(connected&&!p.gap?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)
    connected=true
  }
  return line
}
async function api(url,signal){
  const timeout=url.startsWith('analyze')?46000:15000
  const resp=await fetch('api/'+url,{cache:'no-store',signal:signal||AbortSignal.timeout(timeout)})
  const data=await resp.json()
  if(!resp.ok)throw Error(data.error||'接口暂不可用')
  return data
}
function changeList(list){
  const result=[]
  for(const p of list){
    for(const text of p.events||[])result.push({p,text,mode:'service',track:'service'})
    if(p.gap)result.push({p,text:'采样中断后恢复'})
    for(const [k,prev] of Object.entries(p.changes||{})){
      result.push({p,mode:tracks[k].mode,track:k,text:tracks[k].label+' '+prev+'% → '+value(k,p)})
    }
  }
  return result
}

// The model answers in a small Markdown subset. Every node is built from text,
// so links or HTML outside the subset stay literal instead of becoming markup.
const levels={normal:'正常',watch:'需关注',alert:'异常'}
function inline(text){
  const nodes=[],re=/\*\*(.+?)\*\*|`([^`]+)`/g
  let last=0,m
  while((m=re.exec(text))){
    if(m.index>last)nodes.push(text.slice(last,m.index))
    nodes.push(m[1]===undefined?Vue.h('code',m[2]):Vue.h('strong',m[1]))
    last=re.lastIndex
  }
  return nodes.concat(text.slice(last))
}
function reportBlocks(text){
  const blocks=[]
  let list
  for(const raw of String(text||'').split('\n')){
    const line=raw.trim()
    if(!line){list=null;continue}
    const heading=/^#{1,6}\s+(.+)/.exec(line),item=/^[-*•]\s+(.+)/.exec(line)
    if(heading){
      blocks.push({tag:'h3',text:heading[1].split(/[：:]/)[0].trim()});list=null
    }else if(item){
      if(!list)list={tag:'ul',items:[]},blocks.push(list)
      list.items.push(item[1])
    }else if(list||blocks.at(-1)?.tag!=='p'){
      blocks.push({tag:'p',text:line});list=null
    }else{
      const p=blocks.at(-1),space=/[A-Za-z0-9]$/.test(p.text)&&/^[A-Za-z0-9]/.test(line)
      p.text+=space?' '+line:line
    }
  }
  return blocks
}
const AiReport={
  props:{text:String,level:String},
  setup(props){return()=>{
    const blocks=reportBlocks(props.text),lead=blocks[0]?.tag==='p'?blocks.shift():null,verdict=[]
    if(levels[props.level])verdict.push(Vue.h('span',{class:'level','data-level':props.level},levels[props.level]))
    if(lead)verdict.push(Vue.h('p',{class:'conclusion'},inline(lead.text)))
    return [Vue.h('div',{class:'verdict','data-level':props.level},verdict),
      Vue.h('div',{class:'md'},blocks.map((b,i)=>Vue.h(b.tag,{style:'--i:'+i},
        b.items?b.items.map(item=>Vue.h('li',inline(item))):inline(b.text))))]
  }}
}

createApp({components:{PulseUnit,AiReport},setup(){
  const live=shallowRef(null),points=shallowRef([]),selected=shallowRef(null),frame=shallowRef(null)
  const mode=ref(''),hover=ref(''),track=ref('cpu'),range=ref('30m'),resolution=ref(1)
  const shape=ref(),dialog=ref(),modal=ref(''),answer=ref(''),aiTime=ref(''),busy=ref(false),level=ref('')
  const scan=ref([])
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  const playing=ref(false),water=ref(),pilot=ref(),cue=ref({id:0})
  const pet={hover:false,focus:false,seek:0}
  const error=ref(''),frameMsg=ref(''),loading=ref(false),now=ref(Date.now())
  const point=computed(()=>selected.value || points.value.at(-1) || {})
  const d=computed(()=>selected.value?frame.value:live.value)
  const index=computed(()=>Math.max(0,points.value.findIndex(p=>p.ts===point.value.ts)))
  const readingFrame=ref(false)
  const services=computed(()=>readingFrame.value?Object.keys(live.value?.systemd||{}).map(k=>[k,null]):Object.entries(d.value?.systemd||{}))
  const failed=computed(()=>services.value.filter(([,s])=>s!=null&&s!=='active').length)
  const serviceText=computed(()=>d.value?(services.value.length-failed.value)+' / '+services.value.length:'—')
  const status=computed(()=>{
    if(error.value)return '连接异常'
    if(!live.value)return '正在连接'
    const state=coreState(live.value,false,now.value)
    if(state==='offline')return '采样延迟'
    if(failed.value)return '服务异常'
    return state==='alarm'?'资源使用率过高':state==='warm'?'负载较高':'实时在线'
  })
  const warning=computed(()=>status.value!=='实时在线')
  const uptime=computed(()=>{
    const n=d.value?.uptime_seconds||0
    return Math.floor(n/86400)+' 天 '+Math.floor(n/3600%24)+' 时 '+Math.floor(n/60%60)+' 分'
  })
  const interval=computed(()=>live.value?.sample_interval||60)
  const cycling=ref(false),period=4000
  let auto=!reduce.matches,carouselTimer
  const nextScene=computed(()=>sequence[(sequence.indexOf(mode.value)+1)%sequence.length])
  const lead=computed(()=>{
    const s=d.value,p=point.value
    switch(mode.value){
      case 'cpu':return ['CPU · '+(s?.cpu.cores||'—')+' 核',value('cpu',p),s?'负载 · 1 / 5 / 15 分':'1 分钟负载',s?Object.values(s.load).join(' / '):value('load1',p)]
      case 'disk':return ['可用空间',bytes(s?.disk.free),'已用 / 总容量',bytes(s?.disk.used)+' / '+bytes(s?.disk.total)]
      case 'net':return ['累计接收 ↓',bytes(s?.network.bytes_recv),'累计发送 ↑',bytes(s?.network.bytes_sent)]
      case 'service':return ['运行中的容器',Array.isArray(s?.docker)?s.docker.filter(c=>c.state==='running').length+' / '+s.docker.length:'—','已停止',Array.isArray(s?.docker)?s.docker.filter(c=>c.state!=='running').map(c=>c.name).join('、')||'无':'—']
      default:return []
    }
  })
  const cores=computed(()=>readingFrame.value?live.value.cpu.per_core.map(()=>null):d.value?.cpu.per_core||[])
  const rows=computed(()=>{
    const s=d.value
    if(!s)return []
    switch(mode.value){
      case 'cpu':return s.processes.slice(0,3).map(p=>[p.name,p.mem+'%',p.mem])
      case 'net':return [['已建立 TCP 连接',s.tcp.established],['监听',s.tcp.listen],['TIME_WAIT',s.tcp.time_wait]]
      case 'disk':return [['读取',value('disk_r',point.value)],['写入',value('disk_w',point.value)],['累计读取',bytes(s.disk_io.read_bytes)]]
      case 'service':return services.value.map(([n,v])=>[n,({active:'● 运行中',inactive:'○ 已停止',failed:'⚠ 失败'})[v]||v])
    }
    return []
  })
  const summary=computed(()=>{
    const s=d.value
    if(!s)return ''
    switch(mode.value){
      case 'cpu':return '可用 '+bytes(s.memory.available)+' · Swap '+s.swap.percent+'%'
      case 'net':return 'CLOSE_WAIT  '+s.tcp.close_wait
      case 'service':return failed.value?failed.value+' 项服务异常':'服务均在运行'
      case 'disk':return '累计写入 '+bytes(s.disk_io.write_bytes)
    }
  })
  const moreLabel=computed(()=>({cpu:'进程详情',net:'端口监听',service:'Docker',disk:'磁盘详情'})[mode.value])
  const title=computed(()=>modals[modal.value])
  const table=computed(()=>{
    const s=d.value
    if(!s)return
    switch(modal.value){
      case 'host':return [['主机','信息'],[['主机名',s.sysinfo.hostname],['运行时间',uptime.value],['操作系统',s.sysinfo.os],['内核',s.sysinfo.kernel],['处理器',s.sysinfo.cpu_model],['内存',bytes(s.memory.total)],['Swap',bytes(s.swap.used)+' / '+bytes(s.swap.total)],['磁盘',bytes(s.disk.total)]]]
      case 'cpu':return [['处理器','数值'],[['型号',s.sysinfo.cpu_model],['逻辑核心',s.cpu.cores],...Object.entries(s.load).map(([k,v])=>[k+' 平均负载',v])]]
      case 'disk':return [['磁盘 /','容量'],[['总量',bytes(s.disk.total)],['已用',bytes(s.disk.used)],['可用',bytes(s.disk.free)],['累计读取',bytes(s.disk_io.read_bytes)],['累计写入',bytes(s.disk_io.write_bytes)]]]
      case 'mem':return [['进程','用户','PID','内存','CPU'],s.processes.map(p=>[p.name,p.user,p.pid,p.mem+'%',p.cpu+'%'])]
      case 'service':return [['容器','状态','CPU','内存 / 限制','详情','镜像'],Array.isArray(s.docker)?s.docker.map(c=>[c.name,c.state,c.cpu_percent==null?'—':c.cpu_percent+'%',bytes(c.mem_usage)+' / '+bytes(c.mem_limit),c.status,c.image]):[]]
      case 'net':return [['端口','进程','监听数'],s.tcp.listen_ports.map(p=>[p.port,p.proc,p.count])]
    }
  })
  const events=computed(()=>changeList(points.value))
  const markers=computed(()=>Array.from(new Set(events.value.filter(e=>!e.track||e.track===track.value).map(e=>e.p))))
  const peak=computed(()=>{
    if(track.value==='service'||!points.value.length)return null
    return points.value.reduce((a,b)=>b[track.value]>a[track.value]?b:a)
  })
  const curve=computed(()=>path(points.value,track.value,1200,84))
  const mini=computed(()=>Object.fromEntries(overview.slice(0,3).map(k=>[k,path(points.value,k,144,25)])))
  const start=computed(()=>points.value[0]?.ts||0)
  const span=computed(()=>points.value.at(-1)?.ts-start.value||1)
  const shortDate=t=>date(t).slice(6,-3)
  const tick=n=>points.value.length?shortDate(start.value+span.value*(n-1)/4):'—'
  const pos=p=>p.ts?(p.ts-start.value)/span.value*100:0

  // Rebuild buckets on each refresh: the live bucket and peak positions
  // can change, so appending raw deltas would gradually undo downsampling.
  let pending
  async function refresh(next=range.value){
    pending?.abort()
    const ctrl=new AbortController()
    pending=ctrl
    const timeout=setTimeout(()=>ctrl.abort(),15000)
    loading.value=!live.value||next!==range.value
    try{
      const h=await api('history?window='+next+'&include_live=true',ctrl.signal)
      if(ctrl!==pending)return
      const list=h.points,p=selected.value
      if(!list.length||list.at(-1).ts!==h.live.ts)throw Error('快照与曲线不同步')
      if(p){
        if(p.ts<list[0].ts||p.ts>h.live.ts)goLive()
        else{
          // Keep the exact frame under the cursor even between bucket boundaries.
          const i=list.findIndex(v=>v.ts>=p.ts)
          if(list[i].ts!==p.ts)list.splice(i,0,{...p,changes:null,gap:false})
        }
      }
      points.value=list
      live.value=h.live
      range.value=next
      resolution.value=h.step_seconds/60
      error.value=''
    }catch{if(ctrl===pending)error.value='更新失败，稍后自动重试'}
    finally{
      clearTimeout(timeout)
      if(ctrl===pending){loading.value=false;pending=null}
    }
  }
  function change(k){if(k!==range.value||loading.value){hold();refresh(k)}}
  let timer
  function stop(){clearInterval(timer);playing.value=false}
  function goLive(){stop();selected.value=null;pet.seek=0;focus('')}
  function choose(p){
    hold()
    selected.value=p||null
    pet.seek=performance.now()
  }
  function step(n){choose(points.value[Math.max(0,Math.min(points.value.length-1,index.value+n))])}
  function play(){
    suspend()
    if(playing.value)return stop()
    if(index.value===points.value.length-1)selected.value=points.value[0]
    playing.value=true
    timer=setInterval(()=>{
      if(!points.value[index.value+1])return stop()
      selected.value=points.value[index.value+1]
    },1100)
  }
  const cache=new Map()
  watch(selected,(p,_,cleanup)=>{
    readingFrame.value=false
    frame.value=null
    if(!p)return
    if(p.events==null){frameMsg.value='这个时段仅有资源曲线，尚无系统快照。';return}
    if(p.ts===live.value?.ts){frame.value=live.value;return}
    if(cache.has(p.ts)){frame.value=cache.get(p.ts);return}
    frameMsg.value='正在读取快照…'
    readingFrame.value=true
    const ctrl=new AbortController()
    const timeout=setTimeout(()=>ctrl.abort(),10000)
    const t=setTimeout(async()=>{
      try{
        const f=await api('frame?ts='+p.ts,ctrl.signal)
        if(selected.value!==p)return
        if(f.ts!==p.ts)throw Error('快照时间不匹配')
        cache.set(p.ts,f)
        if(cache.size>90)cache.delete(cache.keys().next().value)
        frame.value=f
      }catch{if(selected.value===p)frameMsg.value='该时刻的快照暂不可用'}
      finally{clearTimeout(timeout);if(selected.value===p)readingFrame.value=false}
    },90)
    cleanup(()=>{clearTimeout(t);clearTimeout(timeout);ctrl.abort()})
  },{flush:'sync'})
  function drag(e){
    e.currentTarget.setPointerCapture(e.pointerId)
    move(e)
  }
  function move(e){
    if(!e.currentTarget.hasPointerCapture(e.pointerId)||!points.value.length)return
    const box=e.currentTarget.getBoundingClientRect()
    const ts=start.value+span.value*(e.clientX-box.left)/box.width
    choose(points.value.reduce((a,b)=>Math.abs(a.ts-ts)<Math.abs(b.ts-ts)?a:b))
  }
  const pointer={x:0,y:0,width:0,height:0,inside:false}
  function tilt(e){
    if(e.pointerType==='touch')return
    const r=e.currentTarget.getBoundingClientRect()
    pointer.inside=true
    pointer.width=r.width;pointer.height=r.height
    pointer.x=(e.clientX-r.left)/r.width-.5
    pointer.y=(e.clientY-r.top)/r.height-.5
  }
  function relax(){pointer.inside=false;pointer.x=pointer.y=0}
  // A background tab suspends the clock but preserves the user's choice.
  function updateClock(){
    clearInterval(carouselTimer)
    cycling.value=auto&&!document.hidden&&!!live.value
    if(cycling.value)carouselTimer=setInterval(()=>focus(nextScene.value,true),period)
  }
  function suspend(){
    auto=false
    updateClock()
  }
  function hold(){suspend();stop()}
  function focus(key,automatic=false){
    if(!automatic)hold()
    mode.value=key==='mem'?'cpu':key
    hover.value=''
    if(!automatic)relax()
    track.value=key==='net'?'net_in':key||'cpu'
  }
  function toggleCycle(){
    if(!live.value)return
    stop()
    auto=!cycling.value
    updateClock()
    cue.value={id:cue.value.id+1,run:auto}
    pet.seek=0
  }
  reduce.addEventListener('change',e=>{if(e.matches)hold()})
  watch(track,k=>{if(mode.value&&tracks[k].mode!==mode.value)mode.value=tracks[k].mode})
  function open(key){hold();modal.value=key;dialog.value.showModal()}
  function escape(){if(!dialog.value.open)goLive()}
  function jump(e){
    dialog.value.close()
    choose(e.p)
    if(e.mode){focus(e.mode);track.value=e.track}
  }
  async function analyze(){
    if(!d.value||busy.value)return
    scan.value=['cpu','mem','disk'].map(key=>({key,amount:point.value[key]}))
    aiTime.value=d.value.time;answer.value='Pico 正在解读这次采样…';level.value='';busy.value=true
    open('ai')
    try{
      const r=await api('analyze'+(selected.value?'?ts='+point.value.ts:''))
      answer.value=r.analysis;level.value=r.level||'watch'
    }
    catch(e){answer.value=e.message;level.value='error'}
    finally{busy.value=false}
  }

  const nodeStyle=(i,count)=>pulseNode(mode.value,i,count)
  onMounted(()=>{
    let poll,revision=0
    const beacon=createBeacon()
    watch([live,error,now],()=>{
      if(!document.hidden)beacon(coreState(live.value,error.value,now.value))
    },{immediate:true})
    async function sync(){
      const run=++revision
      clearTimeout(poll)
      // Hidden tabs need only the latest metrics. Never overwrite the replay cursor.
      if(document.hidden){
        let snap
        try{snap=await api('metrics')}catch{}
        if(run!==revision)return
        beacon(coreState(snap,!snap,Date.now()))
        poll=setTimeout(sync,snap?interval.value*1000:15000)
        return
      }
      now.value=Date.now()
      if(!loading.value)await refresh()
      if(run!==revision)return
      if(auto&&!cycling.value)updateClock()
      clearTimeout(poll)
      if(!document.hidden)poll=setTimeout(sync,error.value?10000:interval.value*1000)
    }
    sync()
    watch(()=>!!live.value,updateClock)
    document.addEventListener('visibilitychange',()=>{
      updateClock()
      if(document.hidden)stop()
      sync()
    })
    const tide=createTide(water.value)
    const companion=createCompanion(pilot.value,pet)
    orbit(shape.value,tide,companion,()=>({
      mode:mode.value,hover:hover.value,pointer,cycling:cycling.value,cue:cue.value,
      playing:playing.value,history:!!selected.value,position:pos(point.value)/100,
      failed:failed.value,peak:peak.value?.ts===point.value.ts,point:point.value,
      cores:cores.value,services:services.value
    }))
  })
  return {shape,mode,hover,track,windows,range,resolution,water,pilot,pet,cue,period,playing,scan,dialog,modal,answer,aiTime,busy,level,loading,error,frameMsg,zone,
    names,heads,overview,tracks,live,selected,point,points,d,index,status,warning,uptime,failed,services,
    serviceText,cores,interval,scenes,lead,cycling,toggleCycle,hold,summary,rows,moreLabel,title,table,events,markers,peak,curve,mini,tick,pos,shortDate,
    date,bytes,value,focus,change,choose,step,play,goLive,refresh:()=>refresh(),drag,move,tilt,relax,escape,open,jump,analyze,nodeStyle}
}}).mount('#app')
