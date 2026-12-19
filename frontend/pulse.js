const {ref,shallowRef,computed,watch,onMounted,createApp}=Vue

const names={cpu:'CPU',mem:'内存',disk:'磁盘',net:'网络',service:'服务'}
const heads={cpu:'CPU 与平均负载',mem:'内存占用最高的进程',disk:'容量与磁盘 I/O',net:'网络吞吐与连接',service:'系统服务'}
const tracks={
  cpu:{label:'CPU 使用率',mode:'cpu'}, load1:{label:'1 分钟负载',mode:'cpu'},
  mem:{label:'内存使用率',mode:'mem'}, swap:{label:'Swap 使用率',mode:'mem'},
  disk:{label:'磁盘使用率',mode:'disk'}, disk_r:{label:'磁盘读取',mode:'disk'},
  disk_w:{label:'磁盘写入',mode:'disk'}, net_in:{label:'网络接收',mode:'net'},
  net_out:{label:'网络发送',mode:'net'}, service:{label:'服务与容器变化',mode:'service'}
}
const overview=['cpu','mem','disk','net']
const modals={host:'主机信息',cpu:'负载与处理器',mem:'内存占用前 10 项',disk:'磁盘详情',net:'端口监听',service:'Docker 容器',events:'变化记录',ai:'✧ AI 解读'}
const date=t=>t?new Date(t*1000+28800000).toISOString().slice(5,19).replace('T',' '):'—'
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
  let line='',last=0
  for(const p of list){
    const v=read(p)
    if(v==null){last=0;continue}
    const x=(p.ts-list[0].ts)*width/duration
    const y=height-3-(height-6)*v/max
    line+=(p.ts-last<=90?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)
    last=p.ts
  }
  return line
}
async function api(url,signal){
  const resp=await fetch('api/'+url,{cache:'no-store',signal:signal||AbortSignal.timeout(url.startsWith('analyze')?46000:15000)})
  const data=await resp.json()
  if(!resp.ok)throw Error(data.error||'接口暂不可用')
  return data
}
function changeList(list){
  const result=[]
  for(let i=0;i<list.length;i++){
    const p=list[i],a=list[i-1]
    for(const text of p.events||[])result.push({p,text,mode:'service',track:'service'})
    if(!a)continue
    if(p.ts-a.ts>90){
      result.push({p,text:'采样中断后恢复'})
      continue
    }
    for(const k of ['cpu','mem','swap','disk']){
      if(Math.abs(p[k]-a[k])>=(k==='cpu'?30:10))
        result.push({p,mode:tracks[k].mode,track:k,text:tracks[k].label+' '+value(k,a)+' → '+value(k,p)})
    }
  }
  return result
}

createApp({setup(){
  const live=shallowRef(null),points=shallowRef([]),selected=shallowRef(null),frame=shallowRef(null)
  const mode=ref(''),hover=ref(''),track=ref('cpu'),hours=ref(1)
  const shape=ref(),dialog=ref(),modal=ref(''),answer=ref(''),aiTime=ref(''),busy=ref(false)
  const paused=ref(matchMedia('(prefers-reduced-motion: reduce)').matches),playing=ref(false)
  const error=ref(''),frameMsg=ref(''),loading=ref(false),now=ref(Date.now())
  const point=computed(()=>selected.value || points.value.at(-1) || {})
  const d=computed(()=>selected.value?frame.value:live.value)
  const index=computed(()=>Math.max(0,points.value.indexOf(point.value)))
  const services=computed(()=>Object.entries(d.value?.systemd||{}))
  const failed=computed(()=>services.value.filter(([,s])=>s!=='active').length)
  const serviceText=computed(()=>d.value?(services.value.length-failed.value)+' / '+services.value.length:'—')
  const status=computed(()=>{
    if(error.value)return '连接异常'
    if(!live.value)return '正在连接'
    if(now.value-live.value.ts*1000>90000)return '采样延迟'
    return failed.value?'服务异常':'实时在线'
  })
  const warning=computed(()=>status.value!=='实时在线')
  const uptime=computed(()=>{
    const n=d.value?.uptime_seconds||0
    return Math.floor(n/86400)+' 天 '+Math.floor(n/3600%24)+' 时 '+Math.floor(n/60%60)+' 分'
  })
  const capacity=computed(()=>mode.value==='mem'?d.value?.memory:d.value?.disk)
  const cores=computed(()=>d.value?.cpu.per_core||[])
  const rows=computed(()=>{
    const s=d.value
    if(!s)return []
    switch(mode.value){
      case 'cpu': return [['总使用率',s.cpu.percent+'%',s.cpu.percent],
        ...Object.entries(s.load).map(([k,v])=>[parseInt(k)+' 分钟平均负载',v])]
      case 'mem': return s.processes.slice(0,3).map(p=>[p.name,p.mem+'%',p.mem])
      case 'net': return [['↓ 接收',value('net_in',point.value)],['↑ 发送',value('net_out',point.value)],
        ['已建立 TCP 连接',s.tcp.established],['监听',s.tcp.listen]]
      case 'disk': return [['已用',bytes(s.disk.used)],['可用',bytes(s.disk.free)],['读取',value('disk_r',point.value)],['写入',value('disk_w',point.value)]]
      case 'service':return services.value.map(([n,v])=>[n,({active:'● 运行中',inactive:'○ 已停止',failed:'⚠ 失败'})[v]||v])
    }
    return []
  })
  const summary=computed(()=>{
    const s=d.value
    if(!s)return ''
    switch(mode.value){
      case 'cpu':return s.cpu.cores+' 个逻辑核心'
      case 'mem':return '可用 '+bytes(s.memory.available)+' · Swap '+s.swap.percent+'%'
      case 'net':return '累计 ↓ '+bytes(s.network.bytes_recv)+' ↑ '+bytes(s.network.bytes_sent)
      case 'service':return Array.isArray(s.docker)?'运行容器 '+s.docker.filter(c=>c.state==='running').length+' / '+s.docker.length:'容器数据不可用'
      case 'disk':return '累计写入 '+bytes(s.disk_io.write_bytes)
    }
  })
  const moreLabel=computed(()=>({cpu:'处理器',mem:'进程详情',net:'端口监听',service:'Docker',disk:'磁盘详情'})[mode.value])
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
  const mini=computed(()=>Object.fromEntries(overview.slice(0,3).map(k=>[k,path(points.value.slice(-60),k,144,25)])))
  const start=computed(()=>points.value[0]?.ts||0)
  const span=computed(()=>points.value.at(-1)?.ts-start.value||1)
  const shortDate=t=>date(t).slice(hours.value>6?0:6,-3)
  const tick=n=>points.value.length?shortDate(start.value+span.value*(n-1)/4):'—'
  const pos=p=>p.ts?(p.ts-start.value)/span.value*100:0

  // Publish the snapshot and matching curve together, even across a sampling boundary.
  let generation=0
  async function refresh(next=hours.value){
    const id=++generation
    const change=next!==hours.value
    const after=change?0:points.value.at(-1)?.ts||0
    loading.value=!after
    try{
      const [m,h]=await Promise.all([api('metrics'),api('history?window='+next+'h&after='+after)])
      if(id!==generation)return
      const cut=m.ts-next*3600
      const merged=(change?[]:points.value).concat(h.points.filter(p=>p.ts>after&&p.ts<=m.ts))
      if(merged.at(-1)?.ts!==m.ts)merged.push({ts:m.ts,cpu:m.cpu.percent,mem:m.memory.percent,
        disk:m.disk.percent,swap:m.swap.percent,load1:m.load['1m'],disk_r:m.disk_io.read_rate,disk_w:m.disk_io.write_rate,
        net_in:m.network.recv_rate,net_out:m.network.sent_rate,events:[]})
      const list=merged.filter(p=>p.ts>=cut)
      if(selected.value){
        const match=list.find(p=>p.ts===selected.value.ts)
        if(!match)goLive()
        else if(change)selected.value=match
      }
      points.value=list
      live.value=m
      hours.value=next
      error.value=''
    }catch{if(id===generation)error.value='更新失败，稍后自动重试'}
    finally{if(id===generation)loading.value=false}
  }
  function change(h){if(h!==hours.value){stop();refresh(h)}}
  let timer
  function stop(){clearInterval(timer);playing.value=false}
  function goLive(){stop();selected.value=null}
  function choose(p){stop();selected.value=p||null}
  function step(n){choose(points.value[Math.max(0,Math.min(points.value.length-1,index.value+n))])}
  function play(){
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
    frame.value=null
    if(!p)return
    if(p.events==null){frameMsg.value='这个时段仅有资源曲线，尚无系统快照。';return}
    if(p.ts===live.value?.ts){frame.value=live.value;return}
    if(cache.has(p.ts)){frame.value=cache.get(p.ts);return}
    frameMsg.value='正在读取快照…'
    const ctrl=new AbortController()
    const timeout=setTimeout(()=>ctrl.abort(),10000)
    const t=setTimeout(async()=>{
      try{
        const f=await api('frame?ts='+p.ts,ctrl.signal)
        if(selected.value!==p || f.ts!==p.ts)return
        cache.set(p.ts,f)
        if(cache.size>90)cache.delete(cache.keys().next().value)
        frame.value=f
      }catch{if(selected.value===p)frameMsg.value='该时刻的快照暂不可用'}
      finally{clearTimeout(timeout)}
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
  const pointer={x:0,y:0}
  function tilt(e){
    if(e.pointerType==='touch')return
    const r=e.currentTarget.getBoundingClientRect()
    pointer.x=(e.clientX-r.left)/r.width-.5
    pointer.y=(e.clientY-r.top)/r.height-.5
  }
  function relax(){pointer.x=pointer.y=0}
  function focus(key){
    mode.value=key;hover.value='';relax()
    if(key)track.value=key==='net'?'net_in':key
    else if(track.value==='service')track.value='cpu'
  }
  watch(track,k=>{if(mode.value&&tracks[k].mode!==mode.value)mode.value=tracks[k].mode})
  function open(key){stop();modal.value=key;dialog.value.showModal()}
  function escape(){if(!dialog.value.open)focus('')}
  function jump(e){
    dialog.value.close()
    choose(e.p)
    if(e.mode){focus(e.mode);track.value=e.track}
  }
  async function analyze(){
    aiTime.value=d.value.time;answer.value='正在解读这次采样…';busy.value=true
    open('ai')
    try{answer.value=(await api('analyze'+(selected.value?'?ts='+point.value.ts:''))).analysis}
    catch(e){answer.value=e.message}
    finally{busy.value=false}
  }

  const nodeStyle=(i,count)=>pulseNode(mode.value,i,count)
  onMounted(()=>{
    refresh()
    setInterval(()=>{now.value=Date.now();if(!document.hidden&&!loading.value)refresh()},30000)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();else stop()})
    orbit(shape.value,()=>({
      mode:mode.value,hover:hover.value,pointer,pause:paused.value,point:point.value,
      cores:cores.value,services:services.value
    }))
  })
  return {shape,mode,hover,track,hours,paused,playing,dialog,modal,answer,aiTime,busy,loading,error,frameMsg,
    names,heads,overview,tracks,live,selected,point,points,d,index,status,warning,uptime,failed,services,
    serviceText,cores,capacity,summary,rows,moreLabel,title,table,events,markers,peak,curve,mini,tick,pos,shortDate,
    date,bytes,value,focus,change,choose,step,play,goLive,refresh:()=>refresh(),drag,move,tilt,relax,escape,open,jump,analyze,nodeStyle}
}}).mount('#app')
