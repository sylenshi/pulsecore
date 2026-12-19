const {ref,shallowRef,computed,watch,onMounted,createApp}=Vue
const bytes=n=>{
  if(n==null)return '—'
  const k=Math.min(4,Math.floor(Math.log(Math.max(n,1))/Math.log(1024)))
  return +(n/1024**k).toFixed(1)+' '+['B','KB','MB','GB','TB'][k]
}
const date=t=>t?new Date(t*1000+28800000).toISOString().slice(5,19).replace('T',' '):'—'
const tracks=Object.entries({cpu:'CPU',mem:'内存',disk:'磁盘',net_in:'网络 ↓',net_out:'网络 ↑',swap:'SWAP',load1:'负载 1M',disk_r:'读取',disk_w:'写入'}).map(([key,label])=>({key,label}))
function value({key},p){
  const v=p[key]
  if(v==null)return '—'
  if(key==='load1')return v
  return key.includes('_')?bytes(v)+'/s':v+'%'
}
async function api(url){
  const r=await fetch('api/'+url,{cache:'no-store',signal:AbortSignal.timeout(url.startsWith('analyze')?46000:10000)})
  const data=await r.json()
  if(!r.ok)throw Error(data.error || '接口异常')
  return data
}
createApp({setup(){
  const live=shallowRef(null), points=shallowRef([]), selected=shallowRef(null), frame=shallowRef(null)
  const hours=ref(1), tab=ref(0), focus=ref(''), playing=ref(false), paused=ref(false)
  const shape=ref(), dialog=ref(), answer=ref(''), aiTime=ref(''), busy=ref(false)
  const error=ref(''), frameMsg=ref(''), now=ref(Date.now())
  const point=computed(()=>selected.value || points.value.at(-1) || {})
  const d=computed(()=>selected.value?frame.value:live.value)
  const index=computed(()=>Math.max(0,points.value.indexOf(point.value)))
  const status=computed(()=>{
    if(error.value)return error.value
    if(selected.value)return '历史回放'
    if(!live.value)return '正在连接'
    if(now.value-live.value.ts*1000>90000)return '采样延迟'
    if(Object.values(live.value.systemd).some(s=>s!=='active'))return '服务异常'
    return '服务在线'
  })
  const warning=computed(()=>status.value!=='服务在线')
  const uptime=computed(()=>{
    const n=d.value?.uptime_seconds||0
    return Math.floor(n/86400)+' 天 '+Math.floor(n/3600%24)+' 时 '+Math.floor(n/60%60)+' 分'
  })
  const specs=computed(()=>{
    const s=d.value
    return [['CPU 各核',s.cpu.per_core.join('%  /  ')+'%'],['负载 1 / 5 / 15',Object.values(s.load).join(' / ')],
      ...['memory','swap','disk'].map((k,i)=>[['内存','Swap','磁盘'][i]+' 已用 / 总量',bytes(s[k].used)+' / '+bytes(s[k].total)]),
      ['磁盘剩余',bytes(s.disk.free)],['累计收 / 发',bytes(s.network.bytes_recv)+' / '+bytes(s.network.bytes_sent)],
      ['累计读 / 写',bytes(s.disk_io.read_bytes)+' / '+bytes(s.disk_io.write_bytes)],['TCP 连接',s.tcp.established]]
  })
  const tables=computed(()=>{
    const s=d.value
    return [['系统服务',['服务','状态'],Object.entries(s.systemd)],
      ['Docker',['容器','镜像','状态','CPU','内存 / 限制','详情'],Array.isArray(s.docker)?s.docker.map(c=>[c.name,c.image,c.state,c.cpu_percent==null?'—':c.cpu_percent+'%',bytes(c.mem_usage)+' / '+bytes(c.mem_limit),c.status]):[]],
      ['内存占用排行',['进程','用户','PID','内存','CPU'],s.processes.map(p=>[p.name,p.user,p.pid,p.mem+'%',p.cpu+'%'])],
      ['端口监听',['端口','进程','监听数'],s.tcp.listen_ports.map(p=>[p.port,p.proc,p.count])]]
  })
  const events=computed(()=>points.value.flatMap((p,i,all)=>{
    const list=[...(p.events||[])], a=all[i-1]
    if(a && p.ts-a.ts>90)list.push('采样中断后恢复')
    else if(a)for(const r of tracks.filter(r=>['cpu','mem','swap','disk'].includes(r.key))){
      if(Math.abs(p[r.key]-a[r.key])>=(r.key==='cpu'?30:10))list.push(r.label+' '+value(r,a)+' → '+value(r,p))
    }
    return list.length?[{p,text:list.join(' · ')}]:[]
  }))
  let generation=0
  async function refresh(){
    const id=++generation
    const after=points.value.at(-1)?.ts||0
    try{
      const [m,h]=await Promise.all([api('metrics'),api('history?window='+hours.value+'h&after='+after)])
      if(id!==generation)return
      live.value=m
      const merged=points.value.concat(h.points.filter(p=>p.ts>after))
      const cutoff=(merged.at(-1)?.ts||0)-hours.value*3600
      points.value=merged.filter(p=>p.ts>=cutoff)
      if(selected.value && selected.value.ts<cutoff)goLive()
      error.value=''
    }catch{if(id===generation)error.value='更新失败，等待重试'}
  }
  function change(h){
    if(hours.value===h)return
    goLive();hours.value=h;points.value=[];refresh()
  }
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
    },1000)
  }
  watch(selected,(p,_,cleanup)=>{
    frame.value=null
    if(!p)return
    if(p.events==null){frameMsg.value='这个时段只保留了资源曲线，尚无进程与服务快照。';return}
    frameMsg.value='正在读取快照…'
    const t=setTimeout(async()=>{
      try{
        const f=await api('frame?ts='+p.ts)
        if(selected.value===p)frame.value=f
      }catch{if(selected.value===p)frameMsg.value='此快照暂不可用'}
    },100)
    cleanup(()=>clearTimeout(t))
  })
  const start=computed(()=>points.value[0]?.ts||0)
  const span=computed(()=>points.value.at(-1)?.ts-start.value||1)
  const tick=n=>date(start.value+span.value*(n-1)/4).slice(hours.value>6?0:6,-3)
  const pos=p=>p.ts?(p.ts-start.value)/span.value*100:0
  function drag(e){
    e.currentTarget.setPointerCapture(e.pointerId)
    move(e)
  }
  function move(e){
    if(!e.currentTarget.hasPointerCapture(e.pointerId) || !points.value.length)return
    const box=e.currentTarget.getBoundingClientRect()
    const ts=start.value+span.value*(e.clientX-box.left)/box.width
    choose(points.value.reduce((a,b)=>Math.abs(a.ts-ts)<Math.abs(b.ts-ts)?a:b))
  }
  const paths=computed(()=>{
    const out={}
    for(const {key} of tracks){
      for(const mini of [true,false]){
        const list=mini?points.value.slice(-60):points.value
        const max=Math.max(1,...list.map(p=>p[key]))
        const w=mini?130:1200,h=mini?36:64
        out[key+mini]=list.map((p,i)=>{
          const x=mini?i*w/Math.max(1,list.length-1):pos(p)*12
          const y=h-3-(h-6)*p[key]/max
          return (i && p.ts-list[i-1].ts<90?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)
        }).join('')
      }
    }
    return out
  })
  const path=(key,w,h,mini=false)=>paths.value[key+mini]
  async function analyze(){
    stop();busy.value=true;dialog.value.showModal()
    aiTime.value=d.value.time;answer.value='正在解读这次采样…'
    try{answer.value=(await api('analyze'+(selected.value?'?ts='+point.value.ts:''))).analysis}
    catch(e){answer.value=e.message}
    finally{busy.value=false}
  }
  onMounted(()=>{
    refresh()
    setInterval(()=>{now.value=Date.now();if(!document.hidden)refresh()},30000)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();else stop()})
    orbit(shape.value,()=>({cpu:point.value.cpu||0,mem:point.value.mem||0,net:(point.value.net_in||0)+(point.value.net_out||0),pause:paused.value,alert:warning.value&&!selected.value}))
  })
  return {tab,hours,tracks,focus,paused,live,d,shape,dialog,busy,answer,aiTime,analyze,point,points,status,warning,error,date,bytes,value,uptime,events,selected,playing,frameMsg,index,change,step,play,choose,goLive,drag,move,pos,path,tick,tables,specs}
}}).mount('#app')
