// Summed |ΔRGB| above which a pixel counts as different, and the fewest
// counted pixels a row or column needs before its fraction is read.
const STRONG_DIFFERENCE=64
const MIN_LINE_PIXELS=8
// Compare native vs preparation shots: `mean` is mean |ΔRGB| (0-255);
// `worstLine` is peak strong-delta row/col share outside `exclude`.
//
// Background outside a clip dilutes a line's score, so this metric alone
// cannot establish placement. The native and riding boxes are compared too.
export async function pixels(page,native,preparing,exclude=[],cssWidth=0){
  return page.evaluate(async({native,preparing,exclude,cssWidth,strong,minLine})=>{
    const decode=async data=>{const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'})),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const size=[bitmap.width,bitmap.height];bitmap.close();return {data:ctx.getImageData(0,0,canvas.width,canvas.height).data,size}}
    const a=await decode(native),b=await decode(preparing)
    if(a.data.length!==b.data.length)throw new Error('The comparison viewport changed')
    const [width,height]=a.size,k=cssWidth?width/cssWidth:1
    const skip=exclude.map(r=>[Math.floor(r.x*k),Math.floor(r.y*k),Math.ceil((r.x+r.width)*k),Math.ceil((r.y+r.height)*k)])
    const rows=Array.from({length:height},()=>[0,0]),cols=Array.from({length:width},()=>[0,0])
    const edge=new Uint8Array(width*height)
    const contrast=(i,j)=>Math.abs(a.data[i]-a.data[j])+Math.abs(a.data[i+1]-a.data[j+1])+Math.abs(a.data[i+2]-a.data[j+2])
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const at=y*width+x,i=at*4
      if(x>0&&contrast(i,i-4)>strong){edge[at]=1;edge[at-1]=1}
      if(y>0&&contrast(i,i-width*4)>strong){edge[at]=1;edge[at-width]=1}
    }
    const nearEdge=(x,y)=>{
      if(x<1||y<1||x>=width-1||y>=height-1)return true
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(edge[(y+dy)*width+x+dx])return true
      return false
    }
    let error=0,unexpectedPixels=0,referenceFillPixels=0
    for(let i=0;i<a.data.length;i+=4){
      let d=0;for(let c=0;c<4;c++)error+=Math.abs(a.data[i+c]-b.data[i+c])
      const x=(i/4)%width,y=Math.floor(i/4/width)
      if(skip.some(([x0,y0,x1,y1])=>x>=x0&&x<x1&&y>=y0&&y<y1))continue
      for(let c=0;c<3;c++)d+=Math.abs(a.data[i+c]-b.data[i+c])
      const hit=d>strong?1:0
      if(Math.abs(a.data[i]-230)+Math.abs(a.data[i+1]-20)+Math.abs(a.data[i+2]-20)<strong)referenceFillPixels++
      if(hit&&!nearEdge(x,y))unexpectedPixels++
      rows[y][0]+=hit;rows[y][1]++;cols[x][0]+=hit;cols[x][1]++
    }
    const worst=lines=>lines.reduce((m,[hits,n])=>n>=minLine?Math.max(m,hits/n):m,0)
    return {mean:error/a.data.length,worstLine:Math.max(worst(rows),worst(cols)),unexpectedPixels,referenceFillPixels}
  },{native,preparing,exclude,cssWidth,strong:STRONG_DIFFERENCE,minLine:MIN_LINE_PIXELS})
}
