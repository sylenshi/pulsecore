// Regenerate static fallbacks from beacon.js with the same browser as test-pulse.cjs.
const fs=require('node:fs')
const {chromium}=require('playwright-core')
;(async()=>{
  const browser=await chromium.launch({channel:process.env.PULSE_BROWSER||'msedge'})
  try{
    const page=await browser.newPage()
    await page.addScriptTag({path:'frontend/beacon.js'})
    fs.writeFileSync('frontend/favicon.svg',await page.evaluate(()=>coreMark())+'\n')
    async function png(size){
      const data=await page.evaluate(async size=>{
        const img=new Image(),c=document.createElement('canvas')
        c.width=c.height=size
        img.src='data:image/svg+xml,'+encodeURIComponent(coreMark())
        await img.decode()
        c.getContext('2d').drawImage(img,0,0,size,size)
        return c.toDataURL().split(',')[1]
      },size)
      return Buffer.from(data,'base64')
    }
    fs.writeFileSync('frontend/favicon.png',await png(64))
    fs.writeFileSync('frontend/apple-touch-icon.png',await png(180))
    const sizes=[16,32,48],header=Buffer.alloc(6+16*sizes.length),images=[]
    header[2]=1
    header[4]=sizes.length
    let offset=header.length
    for(const size of sizes){
      const buf=await png(size),entry=6+16*images.length
      header[entry]=header[entry+1]=size
      header[entry+4]=1
      header[entry+6]=32
      header.writeUInt32LE(buf.length,entry+8)
      header.writeUInt32LE(offset,entry+12)
      offset+=buf.length
      images.push(buf)
    }
    fs.writeFileSync('frontend/favicon.ico',Buffer.concat([header,...images]))
  }finally{await browser.close()}
})()
