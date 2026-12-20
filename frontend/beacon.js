// Original PulseCore ECG, with extra stroke weight at tab size.
// Only the peaks move, keeping the baseline fixed.
function coreMark(state='normal',power=.55){
  const color={normal:'#df4309',warm:'#da9100',alarm:'#e20b37',offline:'#7e8682'}[state]
  const beat=power-.55
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#f6f6ef"/>
  <path d="M4 34H17L24 ${18-7*beat} 33 ${48+6*beat} 41 ${24-4*beat} 47 34H60"
        fill="none" stroke="${color}" stroke-width="7" stroke-linejoin="round"/>
</svg>`
}

function coreState(snapshot,failed,now){
  if(failed||!snapshot||now-snapshot.ts*1000>Math.max(90,2*(snapshot.sample_interval||60))*1000)return 'offline'
  const usage=Math.max(...['cpu','memory','disk'].map(k=>snapshot[k]?.percent??0))
  if(usage>=95||Object.values(snapshot.systemd||{}).some(s=>s!=null&&s!=='active'))return 'alarm'
  return usage>=80?'warm':'normal'
}

function createBeacon(){
  const icon=document.querySelector('#beacon'),reduce=matchMedia('(prefers-reduced-motion: reduce)')
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
  canvas.width=canvas.height=64
  const cache=new Map()
  let timer,state,version=0
  // Rasterize each distinct frame only once. Browsers that reject dynamic icons
  // still have static SVG, PNG and ICO links.
  function frame(key,power){
    const id=key+power
    if(!cache.has(id)){
      const img=new Image()
      img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(coreMark(key,power))
      cache.set(id,img.decode().then(()=>{
        ctx.clearRect(0,0,64,64)
        ctx.drawImage(img,0,0)
        return canvas.toDataURL()
      }))
    }
    return cache.get(id)
  }
  function start(){
    clearTimeout(timer)
    const run=++version
    const pattern=state==='offline'||reduce.matches?[.55]:
      state==='alarm'?[1,.55,.12,1,.55,.12,.12,.12,.12,.12]:
      [.12,.25,.55,.8,1,.8,.55,.25]
    let i=0
    async function tick(){
      const url=await frame(state,pattern[i])
      if(version!==run)return
      if(icon.href!==url)icon.href=url
      icon.dataset.state=state
      if(pattern.length>1){
        i=(i+1)%pattern.length
        timer=setTimeout(tick,state==='normal'?400:state==='warm'?190:140)
      }
    }
    tick().catch(()=>{icon.href='favicon.png?v=4.4'})
  }
  reduce.addEventListener('change',start)
  return next=>{if(next!==state){state=next;start()}}
}
