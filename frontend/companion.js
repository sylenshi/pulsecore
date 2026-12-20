// Each joint has its own pivot. The small display and shoulder servos
// remain in the same coordinate system when the chassis changes direction.
const PulseUnit={
  template:`<svg viewBox="0 0 104 112" class="unit" aria-hidden="true" fill="none" stroke="#20241f"
    stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6">
    <ellipse class="shadow" cx="52" cy="106" rx="24" ry="3" stroke="none" fill="#34392d" opacity=".15"/>
    <g class="chassis">
      <g v-for="(side,i) in ['near','far']" :transform="i?'translate(104 0) scale(-1 1)':''">
        <g :class="['leg',side]">
          <path d="M43 74L40 88" stroke-width="11"/>
          <circle cx="40" cy="86" r="5" fill="#aeb3ac"/>
          <path d="M34 87H46L45 98H28Q26 92 34 87Z" fill="#fafaf2"/>
          <path d="M28 98H45M36 92H32" stroke-width="4"/>
          <path d="M40 91H42" stroke="#ff5914"/>
          <g class="jet" stroke="none"><path d="M30 101L36 115L43 101" fill="#ff691f"/><path d="M32 101L36 108L40 101" fill="#fff4c5"/></g>
        </g>
      </g>
      <rect x="36" y="54" width="32" height="26" rx="10" fill="#222620"/>
      <path d="M31 54H73L66 73Q52 81 38 73Z" fill="#f8f9f1"/>
      <path d="M36 58H68L64 63H40Z" stroke="none" fill="#a5a69e"/>
      <path d="M40 61L52 66L64 61V71L52 67L40 71Z" fill="#252821"/>
      <circle cx="52" cy="66" r="3.8" fill="#ff641f" stroke-width="1.4"/>
      <g v-for="(side,i) in ['near','far']" :transform="i?'translate(104 0) scale(-1 1)':''">
        <g :class="['arm',side]">
          <path d="M32 59L26 72" stroke-width="10"/>
          <path d="M25 64Q25 54 35 56L36 64L29 68Z" fill="#ff6a20"/>
          <g class="wrist">
            <circle cx="24" cy="82" r="6" fill="#363a34"/>
            <path d="M19 82L17 87M25 84L24 89" stroke-width="4"/>
            <rect x="17" y="69" width="14" height="13" rx="5" fill="#fcfcf5"/>
            <path d="M20 76H24" stroke="#fb651f"/>
          </g>
        </g>
      </g>
      <g class="helmet">
        <path d="M75 22L85 6M25 25L21 14" stroke-width="4"/>
        <circle class="signal" cx="85" cy="6" r="4.4" fill="#ff6220"/>
        <path d="M11 27H23V48H12L7 42V30Z M93 27H81V48H92L97 42V30Z" fill="#ff6a1c"/>
        <path d="M16 34Q16 10 43 10H61Q88 10 88 34V39Q88 58 62 58H42Q16 58 16 39Z" fill="#fcfcf6" stroke-width="3.3"/>
        <path d="M21 43Q26 55 47 55H63Q80 55 84 42Q78 48 64 48Z" stroke="none" fill="#bbbfb6"/>
        <path d="M24 21L32 16M72 16L78 20" stroke="#fc6a20" stroke-width="3.5"/>
        <rect x="20" y="19" width="62" height="33" rx="15" fill="#181e1a"/>
        <path d="M25 32Q27 23 38 23H68Q54 24 45 32Z" fill="#424a43" stroke="none"/>
        <g class="gaze" stroke="#ff853c" stroke-width="5.5">
          <path class="eyes" d="M39 31V40M61 31V40"/>
          <path class="happy" d="M33 38Q39 27 45 38M55 38Q61 27 67 38" stroke-width="4"/>
          <path class="alert" d="M39 29V36M61 29V36M39 43V43.2M61 43V43.2" stroke="#ff5832"/>
          <path d="M47 43Q50 46 53 43" stroke-width="2"/>
        </g>
        <path d="M89 36V49L74 53" stroke-width="3.5"/>
        <rect x="67" y="50" width="10" height="5" rx="2.5" fill="#ff6825" stroke-width="2"/>
      </g>
    </g>
  </svg>`
}

function createCompanion(button,pet){
  const app=button.parentElement,scene=app.querySelector('.scene'),tape=app.querySelector('.timeline')
  const body=button.querySelector('.chassis'),head=button.querySelector('.helmet')
  const gaze=button.querySelector('.gaze'),shadow=button.querySelector('.shadow')
  const arms=button.querySelectorAll('.arm'),legs=button.querySelectorAll('.leg')
  let x,y,vx=0,vy=0,t=0,walk=0,look=0,wave=0,turn=0,previous='',lastTap=-10
  let hand=0,layout,dirty=true,landedAt=-1,wasRiding=false,observed
  const observer=new ResizeObserver(()=>dirty=true)
  for(const node of [app,scene,tape,app.querySelector('.tools'),button])observer.observe(node)
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))
  const mix=(a,b,k)=>a+(b-a)*k
  const rot=(node,a,cx,cy)=>node.setAttribute('transform','rotate('+a.toFixed(1)+' '+cx+' '+cy+')')
  function measure(){
    const origin=app.getBoundingClientRect(),r=scene.getBoundingClientRect(),line=tape.getBoundingClientRect()
    layout={ox:r.left-origin.left,oy:r.top-origin.top,top:line.top-r.top,th:line.height,size:button.offsetWidth}
    dirty=false
  }
  // Anchor positions are relative to the scene, not the browser window.
  // A critically damped servo handles interrupted trips and seek reversals.
  return function update(m,dt,w,h,S,tide,reduced,now){
    if(dirty)measure()
    const {ox,oy,top,th,size}=layout
    const small=w<=700,edge=size*.58,cx=w/2,cy=h/2
    const tracking=m.history&&(m.playing||now-pet.seek<2950&&pet.seek>0)
    const locked=pet.hover||pet.focus&&button.matches(':focus-visible')
    if(!locked)t+=dt
    const cycle=t%19
    const alarm=m.failed&&!m.history
    const onRail=!reduced&&tracking
    let action='patrol',dx,dy,scale=1
    const side=cycle<8||cycle>16?1:-1
    const target=alarm&&m.mode==='service'?
      locations('service',m.services.length)[m.services.findIndex(([,state])=>state&&state!=='active')]:null
    const reach=Math.min(S*(m.mode?.50:.455),w*.233-size*.26)
    const upper=small?-5:Math.max(5,h*.09)
    const dock=small?Math.max(0,w*.5-size*1.55):w*.187
    if(onRail){
      action='rail'
      scale=Math.min(.8,(th-10)/size)
      dx=clamp(w*m.position+(m.position>.5?-1:1)*size*scale*.59,edge,w-edge)
      dy=top+th-size*scale*.52-4
    }else if(alarm){
      action='alert'
      const direction=target&&target.x<-.1?-1:1
      dx=cx+direction*(small?Math.min(S*.43,w*.5-edge):w*.198)
      dy=target?cy+S*(target.y>.1?.19:-.19):small?cy:cy*.48
    }else if(reduced){
      dx=cx+(small?0:dock);dy=upper
    }else if((cycle>2.05&&cycle<5.55)||(cycle>10.6&&cycle<13.8)){
      action='inspect'
      dx=cx+side*(small?Math.min(S*.437,w*.5-edge):reach)
      dy=cy+(m.mode==='service'?-.2*S:small||m.mode?0:Math.sin(t*1.75)*S*.094)
    }else if(cycle>=5.55&&cycle<=10.6){
      action='run'
      // On a phone the unobstructed track is between the top readings.
      const u=clamp((cycle-(small?6.9:6.4))/(small?1.95:3),0,1)
      const track=small?Math.min(w*.16,104):dock
      dx=cx+track*Math.cos(Math.PI*u)
      dy=small?-5:['service','net'].includes(m.mode)?0:h-size*.45
    }else{
      dx=cx+(small?side*Math.min(w*.058,dock):dock*side)
      dy=upper
      if(cycle>13.8&&cycle<16)action='rest'
    }
    if(locked&&!reduced&&x!=null&&!onRail&&y<h+4){
      dx=x;dy=y;vx=vy=0;action='greet'
    }
    if(action!==previous){previous=action;turn=t}
    const running=action==='run',inspect=action==='inspect'
    if(!reduced&&!locked&&!running&&!onRail){
      dy+=Math.sin(t*3.3)*4
      dx+=Math.sin(t*1.98)*4
    }
    const k=onRail?14:inspect?7:6
    if(x==null||reduced){x=dx;y=dy;vx=vy=0}
    const z=tide.heightAt(x,y)
    if(!locked&&!onRail){
      vx+=z*(x>cx?1:-1)*dt*1140;vy-=Math.abs(z)*dt*660
    }
    const decay=Math.exp(-k*dt)
    const ax=vx+(x-dx)*k,ay=vy+(y-dy)*k
    x=dx+(x-dx+ax*dt)*decay;y=dy+(y-dy+ay*dt)*decay
    vx=(vx-k*ax*dt)*decay;vy=(vy-k*ay*dt)*decay
    x=clamp(x,edge,w-edge);y=clamp(y,-20,top+th-edge*.6)
    const ground=running&&Math.abs(y-dy)<7
    const ride=onRail&&Math.abs(y-dy)<12
    const event=ride&&(m.peak||m.point.events?.length)
    if(ride&&(!wasRiding||event&&observed!==m.point.ts))landedAt=t
    wasRiding=ride
    observed=m.point.ts
    const bounce=clamp((t-landedAt)*2.4,0,1)
    const speed=clamp(Math.hypot(vx,vy)/280,0,1)
    const gazeX=m.pointer.inside?cx+m.pointer.x*m.pointer.width:ride?m.position*w:cx
    const gazeY=m.pointer.inside?cy+m.pointer.y*m.pointer.height:ride?top+th:cy
    const follow=1-Math.exp(-dt*10)
    look=mix(look,locked?0:clamp((gazeX-x)/85,-1,1),follow)
    walk+=dt*(6+speed*15)
    wave=mix(wave,locked?1:0,follow)
    const stretch=inspect&&Math.hypot(x-dx,y-dy)<size*.55
    hand=mix(hand,stretch?.86+.14*Math.cos(5*t):0,follow)
    const gait=ground?Math.sin(walk)*38*Math.min(1,Math.abs(vx)/135):0
    const lean=clamp(vx*.044,-17,17)
    const bob=ground?-Math.abs(gait)*.13:ride?Math.sin(walk)*1.5-(event?13:6)*Math.sin(Math.PI*bounce):0
    button.style.transform='translate3d('+(ox+x-size/2).toFixed(2)+'px,'+(oy+y-size*.54+bob).toFixed(2)+'px,0) scale('+scale+')'
    if(button.dataset.pose!==action)button.dataset.pose=action
    button.classList.toggle('thrust',!ground&&!ride&&action!=='rest'&&!reduced)
    button.classList.toggle('landed',ground||ride)
    button.classList.toggle('sprinting',ground&&Math.abs(vx)>27)
    button.classList.toggle('reading',onRail||y>h+5)
    button.classList.toggle('noticing',!!event)
    button.classList.toggle('west',x>cx)
    button.classList.toggle('friendly',!!(locked||stretch||ground||event))
    rot(body,lean+z*6,52,70)
    rot(head,-lean*.65+look*6+wave*5,52,50)
    const blink=!reduced&&(t%3.73<.115||action==='rest')
    gaze.setAttribute('transform','translate('+look*4+' '+clamp((gazeY-y)*.028,-3,3)+') translate(0 36) scale(1 '+(blink?.12:1)+') translate(0 -36)')
    shadow.setAttribute('rx',ground?21:14+Math.sin(t*3)*3)
    for(let i=0;i<2;i++){
      const front=(x>cx)===(i===0)
      rot(legs[i],ground?gait:ride?32:8+speed*16+(i?-1:1)*lean+Math.sin(4*t+i)*5,43,76)
      rot(arms[i],-gait*.83+4+Math.sin(t*3+i)*7+speed*20+
        (front?(target?68:hand*72):event?106:wave*(110+Math.sin(now*.014)*16)),32,59)
    }
    let tap=null
    const hx=x+(x>cx?-1:1)*size*.46,hy=y-size*.05
    if(stretch&&t-turn>.55&&t-lastTap>1.26){lastTap=t;tap={x:hx,y:hy}}
    return {x:hx,y:hy,pull:hand,tap,side:x>cx?-1:1,target}
  }
}
