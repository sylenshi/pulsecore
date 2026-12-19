// Project a rippling torus and its network stream onto a transparent canvas.
function orbit(canvas, read) {
  const ctx = canvas.getContext('2d'), tau = Math.PI * 2
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let last = 0, phase = 0, flow = 0, yaw = 0, tilt = 0, visible = true
  new IntersectionObserver(([e]) => visible = e.isIntersecting).observe(canvas)
  canvas.onpointermove = e => {
    yaw = e.offsetX / canvas.clientWidth - .5
    tilt = e.offsetY / canvas.clientHeight - .5
  }
  canvas.onpointerleave = () => yaw = tilt = 0
  function frame(now) {
    requestAnimationFrame(frame)
    const m = read()
    const dt = now - last
    if (!visible || dt < (reduce.matches || m.pause ? 500 : 42)) return
    last = now
    const w = canvas.clientWidth, h = canvas.clientHeight
    const scale = Math.min(w,h) * .365, ratio = Math.min(devicePixelRatio,2)
    if (canvas.width !== Math.round(w*ratio) || canvas.height !== Math.round(h*ratio)) {
      canvas.width = Math.round(w*ratio)
      canvas.height = Math.round(h*ratio)
    }
    ctx.setTransform(ratio,0,0,ratio,w*ratio/2,h*ratio/2)
    ctx.clearRect(-w/2,-h/2,w,h)
    const step = reduce.matches || m.pause ? 0 : Math.min(dt,80)/1000
    phase += step * (.32 + m.cpu*.018)
    flow += step * (.23 + Math.log10(1 + m.net)*.18)
    const angle = .83 + .14*Math.sin(phase) + tilt*.65
    const ca = Math.cos(angle), sa = Math.sin(angle), b = -.51 + yaw*.75
    ctx.rotate(b)
    const count = w < 480 ? 132 : 208
    for (let stream=0; stream<2; stream++) {
      const rows = stream ? 17 : 76
      for(let i=0;i<count;i++) {
        const u = tau*i/count + (stream ? flow : phase*.19)
        const cu = Math.cos(u), su = Math.sin(u)
        const wave = Math.sin(3*u+phase)
        const major = .78 + .072*wave
        const tube = .33 + .0011*m.mem + .07*Math.cos(2*u-phase) + .032*Math.sin(4*phase)
        const lift = .23*Math.sin(2*u+phase) + .09*wave
        for(let j=0;j<rows;j++){
          const v = stream ? 2*u - flow*1.7 + j*.037 : j*tau/rows + 2*u + phase*.35
          const r = stream ? tube+.083+.035*Math.sin(4*u+flow) : tube
          const radius = major + r*Math.cos(v)
          const x = radius*cu, y = radius*su, z = lift + r*Math.sin(v)
          const depth = y*sa+z*ca
          const p = scale/(1-depth*.12)
          const size = Math.max(.72,scale*.0084)*(1.18+depth*.42)*(stream?1.18:1)
          ctx.fillStyle = stream ? (m.alert?'#dc2910':'#fa5019') : (depth>.38?'#151815':depth>-.2?'#343933ce':'#666b6385')
          ctx.fillRect(x*p,(y*ca-z*sa)*p,size,size)
        }
      }
    }
  }
  requestAnimationFrame(frame)
}
