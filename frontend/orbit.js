// Both the label layer and particle layer use coordinates in the same square.
function locations(mode,n) {
  return Array.from({length:n},(_,i)=>{
    const a=(i-(mode==='cpu' ? .5:0))*Math.PI*2/n
    const r=mode==='cpu' ? .346:.306
    return {x:r*Math.sin(a),y:-r*Math.cos(a)}
  })
}
function pulseNode(mode,i,n) {
  const {x,y}=locations(mode,n)[i]
  return {left:(50+100*x)+'%',top:(50+100*y)+'%'}
}

function orbit(canvas,tide,companion,read) {
  const ctx=canvas.getContext('2d'),tau=Math.PI*2
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  const columns=canvas.clientWidth<680?144:216,rows=48,N=columns*rows
  // Persistent slots: x, y, size, ink, warmth, opacity. Re-target from what
  // is actually on screen, including partially completed transitions.
  const stride=6,current=new Float32Array(N*stride),source=new Float32Array(N*stride)
  const ranks=new Float32Array(N),spin=new Float32Array(N)
  for(let i=0;i<N;i++){
    ranks[i]=i/N
    spin[i]=Math.sin(i*1.736)
  }
  const palettes=[]
  for(let a=0;a<16;a++){
    const t=a/15
    for(let b=0;b<12;b++){
      const shade=25+b*16
      palettes.push('rgb('+[246,78,20].map(c=>Math.round(shade*(1-t)+c*t)).join(',')+')')
    }
  }
  // Batch all dots in a colour bucket to minimise Canvas state changes.
  const heads=new Int32Array(palettes.length),next=new Int32Array(N)
  let mode,started=0,last=0,phase=0,flow=0,yaw=0,pitch=0,visible=true,active=''
  let w=0,h=0,ratio=0,mid=0,S=0,overviewScale=0
  let p={},cores=[],services=[],nodes=[],nodeKey='',geometry
  let pet,beat=0,px=0,py=0,magnet=0,pullRadius=0,elapsed=0,reducedFrame=false
  let cpu=0,mem=0,rateIn=0,rateOut=0,turn=0
  let rx=0,tx=0,ioPhase=0,emphasis=0
  const clusterPhase=[]
  const mix=(a,b,t)=>a+(b-a)*t
  const clamp=x=>Math.min(1,Math.max(0,x))
  const ease=t=>t*t*t*(10+t*(6*t-15))
  const axis=t=>Math.log10(1+(t||0))
  new IntersectionObserver(([e])=>visible=e.isIntersecting).observe(canvas.closest('#app'))

  // Source is frozen only during a morph. Destination geometry keeps breathing.
  function dot(i,x,y,size,grey,heat,opacity=1) {
    const j=i*stride
    x=mid+x*S
    y=h/2+y*S
    if(turn<1){
      const t=ease(clamp((turn-.095*ranks[i])/.905))
      const arc=t*(1-t)*(.30+.12*spin[i])
      const dx=x-source[j],dy=y-source[j+1]
      x=source[j]+dx*t-dy*arc
      y=source[j+1]+dy*t+dx*arc
      size=mix(source[j+2],size,t)
      grey=mix(source[j+3],grey,t)
      heat=mix(source[j+4],heat,t)
      opacity=mix(source[j+5],opacity,t)
    }
    // Keep the instrument geometry calibrated. Only the living form and
    // the free outer particles bend toward a hand or the pointer.
    if(beat){
      const b=beat*(mode?.18:1)
      x+=(x-mid)*b;y+=(y-h/2)*b
    }
    if(magnet>.01&&(!mode||i%6===1)){
      const dx=px-x,dy=py-y,d2=dx*dx+dy*dy
      if(d2<pullRadius*pullRadius){
        const a=magnet*(1-d2/(pullRadius*pullRadius))**2
        x+=(dx*.5-dy*.36)*a;y+=(dy*.5+dx*.36)*a
        heat+=a*.78;size*=1+a*.68
      }
    }
    if(pet.pull>.02&&i%3===0){
      const dx=pet.x-x,dy=pet.y-y,r=0.29*S
      const t=1-(dx*dx+dy*dy)/(r*r)
      if(t>0){
        const a=pet.pull*t
        x+=a*(dx+dy*.39);y+=a*(dy-dx*.39)
        heat+=a;size+=a*.84
      }
    }
    current[j]=x;current[j+1]=y;current[j+2]=size
    current[j+3]=grey;current[j+4]=heat;current[j+5]=opacity
    if(opacity<=.02)return
    const key=Math.round(clamp(heat)*15)*12+Math.round(clamp(grey)*11)
    next[i]=heads[key];heads[key]=i
  }
  function torus() {
    const a=.84+.15*Math.sin(phase)+pitch*.65
    const b=-.51+yaw*.8,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b)
    const radius=.29+mem*.0014+.031*Math.sin(4*phase)
    for(let col=0;col<columns;col++){
      const u=tau*col/columns+phase*.16,cu=Math.cos(u),su=Math.sin(u)
      const wave=Math.sin(3*u+phase),major=.79+.07*wave
      const lift=.23*Math.sin(2*u+phase)+.09*wave,tube=radius+.07*Math.cos(2*u-phase)
      for(let j=0;j<rows;j++){
        const stream=j>=40
        const v=stream?2*u-flow+(j-40)*.08:tau*j/40+2*u+phase*.35
        const r=stream?tube+.085+.035*Math.sin(4*u+flow):tube
        const R=major+r*Math.cos(v),x=R*cu,y=R*su,z=lift+r*Math.sin(v)
        const depth=y*sa+z*ca,up=y*ca-z*sa
        const scale=overviewScale/(1-depth*.11)
        const sz=Math.max(.85,S*.0038)*(1.1+depth*.43)*(stream?1.15:1)
        dot(col*rows+j,(x*cb-up*sb)*scale,(x*sb+up*cb)*scale,sz,.35-depth*.49,
          stream?1:0,stream?1:.83+depth*.12-emphasis*.48)
      }
    }
  }
  function gauge() {
    const disk=mode==='disk'
    const percentage=disk?(p.disk||0)/100:0
    const size=Math.max(1,S*.0044)
    for(let i=0;i<N;i++){
      const band=i%16,angle=tau*(Math.floor(i/16)+(band%2)*.5)/(N/16)
      const internal=disk&&band<5
      const radius=internal ? .253+band*.005 : .313+band*.0049
      const lit=angle<tau*percentage
      const pos=angle+(internal?ioPhase:0)
      const opacity=internal ? .2+.7*(.5+.5*Math.sin(angle*4)) : lit?1:.65
      dot(i,radius*Math.sin(pos),-radius*Math.cos(pos),size,internal ? .2 : .96,
        !internal&&lit?1:0,opacity)
    }
  }
  function clusters() {
    const svc=mode==='service',count=svc?services.length:cores.length
    // Reserve a stable group for the memory pie even if an older record
    // only has totals. The remaining particles become the CPU spheres.
    const pie=svc?0:count?Math.floor(N*.34):N
    for(let i=0;i<pie;i++){
      const r=.193*Math.sqrt((i+.5)/pie),a=(i*2.399963)%tau
      const lit=a<tau*mem/100
      dot(i,r*Math.sin(a),-r*Math.cos(a),Math.max(.94,S*.0045),lit ? .25:.78,lit?1:0,lit ? .96:.69)
    }
    if(!count){
      if(svc)gauge()
      return
    }
    const key=mode+count
    if(key!==nodeKey){nodes=locations(mode,count);nodeKey=key}
    for(let i=pie;i<N;i++){
      const f=(i-pie)*count/(N-pie),k=Math.floor(f),center=nodes[k]
      const bad=svc&&services[k][1]!=null&&services[k][1]!=='active'
      const intensity=svc?(bad?1:.12):cores[k]/100
      const a=i*2.399963+clusterPhase[k]
      const u=(f-k)*2-1
      const r=Math.sqrt(1-u*u),x=r*Math.cos(a),z=r*Math.sin(a)
      const radius=(svc ? .121 : Math.min(.125,.94/count))*
        (1+(.025+intensity*.09)*Math.sin(4*phase+k)+(bad ? .09*spin[i]*Math.sin(phase*10) : 0))
      const Y=u*.84-z*.542,D=u*.542+z*.84
      const lit=svc?bad:((Y+1)*.5>1-intensity)
      const alpha=svc&&!bad ? .52 : .85
      dot(i,center.x+radius*x,center.y+radius*Y,Math.max(.82,S*.0032)*(1+.45*D),
          .45-D*.4,lit?1:svc ? .02 : .12,alpha)
    }
  }
  function streams(){
    for(let i=0;i<N;i++){
      const side=i<N/2?1:-1,rate=side>0?rateIn:rateOut
      const f=(i%(N/2))/(N/2),row=i%32
      const x=((Math.floor(f*N/64)/(N/64)+(side>0?rx:-tx))%1+1)%1
      const y=.041*Math.sin(x*tau*1.65+row*.09-flow*side)+
        (.045+.005*rate)*Math.sin(x*tau+.06*row+phase)*Math.cos(x*tau*2+phase)+.002*(row-16)
      dot(i,(x-.5)*.93,-side*.15+y,Math.max(.9,S*.0037),.08+row*.012,side>0?1:0,Math.min(1,12*x,12*(1-x)))
    }
  }
  function frame(now){
    requestAnimationFrame(frame)
    if(!visible||document.hidden)return
    const m=read()
    const width=canvas.clientWidth,height=canvas.clientHeight,dpr=Math.min(devicePixelRatio,2)
    if(!width||!height)return
    const resized=w!==width||h!==height||dpr!==ratio
    if(resized){
      w=width;h=height;ratio=dpr
      canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio)
      ctx.setTransform(ratio,0,0,ratio,0,0)
    }
    const nextGeometry=m.mode+(m.mode==='cpu'?m.cores.length:m.mode==='service'?m.services.length:'')
    const changed=geometry!==nextGeometry
    if(changed){
      started=geometry===undefined?now-1000:now
      source.set(current)
      mode=m.mode
      geometry=nextGeometry
    }
    const dt=now-last,still=reduce.matches
    turn=reduce.matches?1:clamp((now-started)/730)
    const settled=turn===1&&(reduce.matches||last>=started+730)
    const unchanged=p===m.point&&cores===m.cores&&services===m.services
    if(!changed&&!resized&&settled&&unchanged&&
      (still&&reducedFrame||!still&&dt<20))return
    reducedFrame=still
    last=now
    const delta=Math.min(dt,64)/1000
    const step=still?0:delta*(m.cycling?1:.215)
    const follow=still?1:1-Math.exp(-Math.min(dt,120)/110)
    p=m.point;cores=m.cores;services=m.services;active=m.hover
    cpu=mix(cpu,p.cpu||0,follow);mem=mix(mem,p.mem||0,follow)
    rateIn=mix(rateIn,axis(p.net_in),follow);rateOut=mix(rateOut,axis(p.net_out),follow)
    yaw=mix(yaw,still?0:m.pointer.x,follow);pitch=mix(pitch,still?0:m.pointer.y,follow)
    emphasis=mix(emphasis,active==='net'?1:0,follow)
    phase+=step*(.43+cpu*.033)
    flow+=step*(.45+(rateIn+rateOut)*.135)
    rx+=step*(.025+.034*rateIn)
    tx+=step*(.025+.034*rateOut)
    ioPhase+=step*(.18+.17*axis(p.disk_r+p.disk_w))
    for(let i=0;i<Math.max(cores.length,services.length);i++){
      const drive=mode==='cpu'?(cores[i]||0)/100:.12
      clusterPhase[i]=(clusterPhase[i]||0)+step*(.23+drive)
    }
    const mobile=w<=700
    mid=w*.5
    S=Math.min(h,mode&&!mobile?w*.49:w)
    overviewScale=mobile ? .312 : Math.min(.358,.205*w/S)
    elapsed+=delta
    px=mid+m.pointer.x*m.pointer.width;py=h*.5+m.pointer.y*m.pointer.height
    magnet=mix(magnet,!still&&m.pointer.inside?1:0,follow)
    pullRadius=S*.295
    pet=companion(m,still?0:delta,w,h,S,tide,still,now)
    beat=tide.evolve(delta,m,still,pet.tap)
    tide.paint(delta)
    heads.fill(-1)
    if(!mode)torus()
    else if(mode==='cpu'||mode==='service')clusters()
    else if(mode==='net')streams()
    else gauge()
    ctx.clearRect(0,0,w,h)
    if(mode==='service'&&nodes.length&&services.length){
      ctx.globalAlpha=ease(turn)*.5;ctx.strokeStyle='#8c8e83';ctx.setLineDash([3,5])
      ctx.beginPath()
      for(const n of nodes)ctx.lineTo(mid+n.x*S,h*.5+n.y*S)
      ctx.closePath();ctx.stroke()
    }
    if(pet.target){
      const tx=mid+pet.target.x*S,ty=h/2+pet.target.y*S
      const a=Math.atan2(ty-pet.y,tx-pet.x)
      ctx.globalAlpha=.76;ctx.strokeStyle='#ef551b'
      ctx.setLineDash([2,4]);ctx.lineDashOffset=still?0:-elapsed*25
      ctx.beginPath();ctx.moveTo(pet.x,pet.y)
      ctx.lineTo(tx-S*.122*Math.cos(a),ty-S*.122*Math.sin(a))
      ctx.stroke()
      ctx.setLineDash([]);ctx.lineDashOffset=0
    }
    if(pet.pull>.03&&!still){
      // Tapered stream of loose sparks orbits the palm and falls back.
      ctx.fillStyle='#f95e19'
      for(let i=0;i<58;i++){
        const u=(elapsed*1.4+i*.618)%1,a=i*7.1+elapsed*5
        const radius=5+u*S*.056
        ctx.globalAlpha=pet.pull*(1-u)
        ctx.beginPath()
        ctx.arc(pet.x+pet.side*u*S*.122+Math.cos(a)*radius,
          pet.y+Math.sin(a)*radius,1+i%4*.36,0,tau)
        ctx.fill()
      }
    }
    for(let key=0;key<heads.length;key++){
      if(heads[key]===-1)continue
      ctx.fillStyle=palettes[key]
      for(let i=heads[key];i!==-1;i=next[i]){
        const j=i*stride,size=current[j+2]
        ctx.globalAlpha=Math.min(1,current[j+5])
        ctx.fillRect(current[j]-size/2,current[j+1]-size/2,size,size)
      }
    }
  }
  requestAnimationFrame(frame)
}
