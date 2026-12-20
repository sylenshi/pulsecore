// PulseCore's mark uses the same geometry for the installed icon and tab frames.
function coreMark(state='normal',power=.55){
  const [color,light]={
    normal:['#ff621f','#ffcf80'],warm:['#ffbd09','#fff5a6'],
    alarm:['#ff2446','#ffa795'],offline:['#88928e','#dae0dc']
  }[state]
  const scale=.91+.16*power
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <defs>
    <radialGradient id="fire" cx=".36" cy=".29" r=".68">
      <stop stop-color="${light}"/><stop offset=".8" stop-color="${color}"/>
    </radialGradient>
    <radialGradient id="glow">
      <stop stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="64" height="64" rx="16" fill="#191e1b"/>
  <g transform="translate(32 32) rotate(-26)">
    <circle r="31" fill="url(#glow)" opacity="${.36+.48*power}"/>
    <g fill="none" stroke="${color}" stroke-linecap="round" transform="scale(${scale})">
      <path stroke-width="3.5" opacity="${.52+.46*power}" d="M-26 1C-26-16 -4-26 14-20M26-1C26 16 4 26-14 20"/>
      <path stroke-width="4.5" d="M-18 0C-18-17 18-21 18 0S-18 17-18 0Z"/>
    </g>
    <circle r="${7.4+3*power}" fill="url(#fire)"/>
    <circle cx="22" cy="-14" r="3" fill="${light}"/>
  </g>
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
    tick().catch(()=>{icon.href='favicon.png?v=4'})
  }
  reduce.addEventListener('change',start)
  return next=>{if(next!==state){state=next;start()}}
}
