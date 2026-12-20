// Analytic travelling waves. The same surface displaces the printed grid,
// changes particle density and applies a kick at the companion's feet.
function createTide(canvas){
  const ctx=canvas.getContext('2d'),tau=Math.PI*2
  const waves=[],drops=[],trail=[]
  const pad=88
  let w=0,h=0,x=0,y=0,dpr=0,clock=0,beat=.85,seed=0
  let lastCue=0,kick=0,energy=0,amplitude=0,lastPointer=null,lastMode
  const bound=(n,a,b)=>Math.min(b,Math.max(a,n))
  const bell=t=>Math.exp(-t*t)
  const sound=(t,r)=>Math.sin(t*3+r)*.56+Math.sin(t*7-r*.63)*.27+Math.cos(t*11+r)*.17

  function emit(cx,cy,power,kind,reverse=false){
    const local=kind==='touch',reach=local?Math.min(158,h*.42):Math.hypot(w,h+2*pad)*.58
    waves.push({cx,cy,power,local,reach,reverse,age:0,phase:++seed*2.4,
      life:reverse?.5:local?.82:bound(reach/385,1.12,2.25)})
    if(waves.length>9)waves.shift()
    if(reverse)return
    const n=local?6:kind==='burst'?42:18
    for(let i=0;i<n;i++){
      const a=Math.random()*tau,r=local?0:Math.min(h*.22,w*.16),
        v=(.22+Math.random()*.55)*Math.min(h,560)*(local?.34:power)
      drops.push({x:cx+Math.cos(a)*r,y:cy+Math.sin(a)*r,
        vx:v*Math.cos(a),vy:v*Math.sin(a),z:0,lift:(36+Math.random()*112)*(local?.6:1),
        age:0,size:.65+Math.random()*1.6,hot:i%3!==0})
    }
  }
  function evolve(dt,m,reduced,tip){
    const width=canvas.clientWidth,height=canvas.clientHeight-2*pad,ratio=Math.min(1.5,devicePixelRatio)
    if(w!==width||h!==height||dpr!==ratio){
      w=width;h=height;dpr=ratio
      canvas.width=Math.round(w*ratio);canvas.height=Math.round((h+pad*2)*ratio)
      ctx.setTransform(ratio,0,0,ratio,0,pad*ratio)
      x=w/2;y=h/2
      waves.length=drops.length=trail.length=0
    }
    const load=bound((m.point.cpu||0)/100,0,1)
    const run=m.cycling&&!reduced
    clock+=dt
    kick*=Math.exp(-dt*5.8)
    if(lastCue!==m.cue.id){
      lastCue=m.cue.id
      if(!reduced){
        kick=run?1:-1
        if(!run){
          // Hold the crests in place for the pause cue, then let them
          // dissolve while the inward response reaches the core.
          for(const q of waves)q.frozen=clock
          drops.length=0
        }
        emit(x,y,1.4,'burst',!run)
        beat=run?0:.52
      }
    }
    if(m.mode!==lastMode){
      if(!reduced&&lastMode!==undefined)emit(x,y,.72,'scene')
      lastMode=m.mode
    }
    if(run){
      beat+=dt*(.64+.48*Math.sqrt(load))
      if(beat>=1){
        beat%=1
        emit(x,y,(m.mode?.54:.95)+load*.34,'beat')
      }
    }
    // Fast contraction, strong ejection, softer second beat, then diastole.
    const thump=run?(-.055*bell((beat-.026)/.032)+.104*bell((beat-.098)/.055)
      -.032*bell((beat-.18)/.037)+.047*bell((beat-.248)/.047)):.012*Math.sin(clock*2.1)
    energy+=(thump*(1+load*.45)-energy)*(1-Math.exp(-dt*29))
    amplitude=reduced?0:energy+.12*kick
    if(reduced){waves.length=drops.length=trail.length=0}
    if(tip&&!reduced)emit(tip.x,tip.y,.75,'touch')
    if(m.pointer.inside&&!reduced){
      const px=x+m.pointer.x*m.pointer.width,py=y+m.pointer.y*m.pointer.height
      if(!lastPointer||Math.hypot(px-lastPointer.x,py-lastPointer.y)>8){
        if(!lastPointer||clock-lastPointer.t>.14){
          emit(px,py,.56,'touch')
          lastPointer={x:px,y:py,t:clock}
        }
        trail.push({x:px,y:py,age:0})
      }
    }else lastPointer=null
    for(let i=waves.length-1;i>=0;i--){
      const q=waves[i]
      if(q.frozen){
        const elapsed=clock-q.frozen
        if(elapsed>.94)waves.splice(i,1)
        else if(elapsed>.28)q.alpha*=Math.exp(-dt*5)
        continue
      }
      q.age+=dt
      const t=q.age/q.life
      if(t>=1){waves.splice(i,1);continue}
      const u=q.reverse?1-t:t
      q.angle=q.phase+clock*2
      q.r=q.reach*u*(1.39-.39*u)
      q.alpha=q.power*Math.min(1,q.r/48)*Math.pow(1-u,1.33)
      q.rough=Math.min(q.r*.11, (q.local?4:13)*(1+u))
      q.band=(q.local?8:16)*(1+u)
    }
    return amplitude
  }
  function heightAt(px,py){
    let z=0
    for(const q of waves){
      const dx=px-q.cx,dy=py-q.cy,d=Math.sqrt(dx*dx+dy*dy)
      if(Math.abs(d-q.r)>q.band*3.6)continue
      const a=Math.atan2(dy,dx)
      const b=(d-q.r-q.rough*sound(a,q.angle))/q.band
      z+=q.alpha*Math.cos(b*2.55)*bell(b*.63)
    }
    return z
  }
  // Sample the normal of each rippled front. Ink on one flank and paper
  // highlights on the other give the surface a changing direction of light.
  function crest(q){
    if(q.alpha<.015)return
    const count=Math.ceil(Math.min(420,60+q.r*.72)),edge=[]
    for(let i=0;i<=count;i++){
      const a=tau*i/count,dx=Math.cos(a),dy=Math.sin(a)
      const r=q.r+sound(a,q.angle)*q.rough
      const lens=1+.29*Math.sin(4*a-q.phase+(q.frozen||clock)*3)+.18*Math.cos(9*a+(q.frozen||clock)*2)
      edge.push({dx,dy,r,lens})
    }
    ctx.save()
    ctx.translate(q.cx,q.cy)
    const light=ctx.createLinearGradient(-q.r,-q.r*.5,q.r,q.r*.5)
    light.addColorStop(0,'#7c7d6c')
    light.addColorStop(.22,'#f89c61')
    light.addColorStop(.45,'#fffefa')
    light.addColorStop(.66,'#b2b4a7')
    light.addColorStop(.85,'#ff732d')
    light.addColorStop(1,'#ffdfbb')
    function ring(delta,width,color,opacity){
      ctx.globalAlpha=Math.min(1,q.alpha*opacity)
      ctx.strokeStyle=color;ctx.lineWidth=width
      ctx.beginPath()
      for(const e of edge){
        const r=Math.max(0,e.r+delta*e.lens)
        ctx.lineTo(e.dx*r,e.dy*r)
      }
      ctx.closePath();ctx.stroke()
    }
    const b=q.band
    // Focusing of light at the inner lip forms moving, tapered caustics.
    for(let side=0;side<2;side++){
      ctx.beginPath()
      for(let j=0;j<2;j++){
        for(let i=0;i<=count;i++){
          const e=edge[j?count-i:i]
          const width=(e.lens-.53)**2
          const r=e.r+b*(side?.17:-.42)*e.lens-j*b*.7*width
          ctx.lineTo(e.dx*r,e.dy*r)
        }
      }
      ctx.globalAlpha=Math.min(1,q.alpha*(side?.88:.4))
      ctx.fillStyle=side?'#fff':light
      ctx.fill()
    }
    ring(-b*.15,b*1.8,light,.12)
    ring(-b*.17,b*.78,light,.24)
    ring(-b*.18,b*.32,light,.44)
    ring(-b*.34,1.15,'#ffffff',1.6)
    ring(b*.04,1.55,light,1.05)
    ring(b*.16,2.3,'#ffffff',1.2)
    ring(b*.32,1,light,.6)
    if(q.r>2*b){
      ring(-b*1.42,b*.32,light,.24)
      ring(-b*1.62,1,'#ffffff',1.45)
      ring(-b*1.26,1,light,.69)
    }
    ctx.restore()
  }
  function paint(dt){
    ctx.clearRect(0,-pad,w,h+pad*2)
    for(const wave of waves)crest(wave)
    const grid=w<700?16:19
    ctx.fillStyle='#484d43'
    for(let iy=y%grid-grid*4;iy<h+pad;iy+=grid){
      for(let ix=x%grid;ix<w;ix+=grid){
        const z=heightAt(ix,iy)
        // Slope, rather than radial distance from the heart, determines
        // refraction when multiple wave fronts meet under the cursor.
        const dx=z?(heightAt(ix+2,iy)-heightAt(ix-2,iy))*23:0
        const dy=z?(heightAt(ix,iy+2)-heightAt(ix,iy-2))*23:0
        const size=1.42+Math.abs(z)*2.3
        ctx.globalAlpha=bound(.16+z*.46,.055,.85)
        ctx.fillRect(ix+dx-size/2,iy+dy-size/2,size,size)
      }
    }
    for(let i=drops.length-1;i>=0;i--){
      const p=drops[i]
      p.age+=dt
      p.x+=dt*p.vx;p.y+=dt*p.vy
      p.vx*=Math.exp(-dt*1.05);p.vy*=Math.exp(-dt*1.05)
      p.z=p.age*(p.lift-155*p.age)
      if(p.z<0){drops.splice(i,1);continue}
      ctx.globalAlpha=Math.min(1,p.z/10)
      ctx.fillStyle=p.hot?'#f56020':'#33392f'
      ctx.beginPath()
      ctx.ellipse(p.x,p.y-p.z,p.size*1.6,p.size*.82,Math.atan2(p.vy+310*p.age-p.lift,p.vx),0,tau)
      ctx.fill()
    }
    for(let i=trail.length-1;i>=0;i--){
      const p=trail[i]
      p.age+=dt
      if(p.age>.38){trail.splice(i,1);continue}
      ctx.globalAlpha=(1-p.age/.38)*.68
      ctx.fillStyle='#ff581e'
      ctx.beginPath();ctx.arc(p.x,p.y,2*(1-p.age/.38),0,tau);ctx.fill()
    }
    ctx.globalAlpha=1
  }
  return {evolve,paint,heightAt}
}
