const Chart={
  canvas:null,ctx:null,w:0,h:0,dpr:1,
  init(id){
    this.canvas=document.getElementById(id);this.ctx=this.canvas.getContext("2d");
    if("ResizeObserver"in window)new ResizeObserver(()=>this.resize()).observe(this.canvas.parentElement);
    window.addEventListener("resize",()=>this.resize());this.resize();
  },
  resize(){
    const r=this.canvas.parentElement.getBoundingClientRect();this.dpr=Math.max(1,window.devicePixelRatio||1);this.w=r.width;this.h=r.height;
    this.canvas.width=Math.round(this.w*this.dpr);this.canvas.height=Math.round(this.h*this.dpr);this.ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
    if(DataStore.chartRows().length)this.draw(DataStore.chartRows());
  },
  draw(rows){
    const x=this.ctx;x.clearRect(0,0,this.w,this.h);if(!rows?.length)return;
    const data=rows.slice(-100),lo=Math.min(...data.map(v=>v.low)),hi=Math.max(...data.map(v=>v.high)),pad=(hi-lo)*.1||1,min=lo-pad,max=hi+pad;
    const left=12,right=65,top=18,bottom=24,cw=(this.w-left-right)/data.length,ch=this.h-top-bottom;
    x.font="10px monospace";x.strokeStyle=CONFIG.COLORS.grid;x.fillStyle=CONFIG.COLORS.text;x.lineWidth=1;
    for(let i=0;i<=5;i++){const y=top+ch*i/5,p=max-(max-min)*i/5;x.beginPath();x.moveTo(left,y);x.lineTo(this.w-right,y);x.stroke();x.fillText(p.toFixed(2),this.w-right+6,y+3);}
    const py=p=>top+(max-p)/(max-min)*ch;
    data.forEach((c,i)=>{const cx=left+i*cw+cw/2,up=c.close>=c.open,color=up?CONFIG.COLORS.up:CONFIG.COLORS.down;x.strokeStyle=color;x.fillStyle=color;x.beginPath();x.moveTo(cx,py(c.high));x.lineTo(cx,py(c.low));x.stroke();const y=Math.min(py(c.open),py(c.close)),h=Math.max(1,Math.abs(py(c.open)-py(c.close)));x.fillRect(cx-Math.max(1,cw*.3),y,Math.max(2,cw*.6),h);});
  }
};
