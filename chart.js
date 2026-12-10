const Chart={
  canvas:null,ctx:null,w:0,h:0,dpr:1,
  visibleBars:CONFIG.CHART.defaultBars,offsetFromRight:0,priceZoom:1,
  pointers:new Map(),gesture:null,pinchStart:null,
  showFvg:true,showFib:true,showSwings:true,showPlan:true,
  layout:null,
  init(id){
    this.canvas=document.getElementById(id);this.ctx=this.canvas.getContext("2d");
    this.canvas.style.touchAction="none";
    if("ResizeObserver"in window)new ResizeObserver(()=>this.resize()).observe(this.canvas.parentElement);
    window.addEventListener("resize",()=>this.resize());
    this.canvas.addEventListener("pointerdown",e=>this.pointerDown(e));
    this.canvas.addEventListener("pointermove",e=>this.pointerMove(e));
    this.canvas.addEventListener("pointerup",e=>this.pointerUp(e));
    this.canvas.addEventListener("pointercancel",e=>this.pointerUp(e));
    this.canvas.addEventListener("wheel",e=>{e.preventDefault();e.deltaY<0?this.zoomIn():this.zoomOut();},{passive:false});
    this.canvas.addEventListener("dblclick",e=>{const r=this.canvas.getBoundingClientRect();if(e.clientX-r.left>this.w-CONFIG.CHART.axisWidth)this.resetPriceScale();});
    this.resize();
  },
  resize(){
    const r=this.canvas.parentElement.getBoundingClientRect();this.dpr=Math.max(1,window.devicePixelRatio||1);this.w=r.width;this.h=r.height;
    this.canvas.width=Math.round(this.w*this.dpr);this.canvas.height=Math.round(this.h*this.dpr);this.ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
    this.draw(DataStore.chartRows());
  },
  getLayout(){
    const axis=CONFIG.CHART.axisWidth,left=12,right=this.w-axis,top=14,bottom=34;
    return {left,right,top,bottom,plotW:Math.max(30,right-left),plotH:Math.max(30,this.h-top-bottom),axis};
  },
  visibleData(rows){
    const end=Math.max(0,rows.length-this.offsetFromRight),start=Math.max(0,end-this.visibleBars);
    return {data:rows.slice(start,end),start,end,blank:Math.max(0,this.visibleBars-(end-start))};
  },
  draw(rows){
    if(!this.ctx||!this.w||!this.h)return;
    const c=this.ctx,L=this.getLayout();this.layout=L;
    c.clearRect(0,0,this.w,this.h);
    c.fillStyle="#0a1423";c.fillRect(0,0,this.w,this.h);
    c.fillStyle=CONFIG.COLORS.axis;c.fillRect(L.right,0,L.axis,this.h);
    c.strokeStyle=CONFIG.COLORS.grid;c.lineWidth=1;c.beginPath();c.moveTo(L.right+.5,0);c.lineTo(L.right+.5,this.h);c.stroke();
    if(!rows?.length){c.fillStyle=CONFIG.COLORS.text;c.font="12px sans-serif";c.fillText("Esperando velas…",L.left+10,L.top+24);return;}
    const view=this.visibleData(rows),data=view.data;
    if(!data.length)return;
    const allPrices=[];data.forEach(b=>allPrices.push(b.high,b.low));
    const quote=DataStore.quote;
    if(quote){if(quote.bid)allPrices.push(quote.bid);if(quote.ask)allPrices.push(quote.ask);allPrices.push(quote.mid);}
    let lo=Math.min(...allPrices),hi=Math.max(...allPrices),raw=Math.max(hi-lo,Math.abs(hi)*0.0001,.01);
    const center=(hi+lo)/2,half=(raw*1.12)/(2*this.priceZoom),min=center-half,max=center+half;
    const py=p=>L.top+(max-p)/(max-min)*L.plotH;
    const step=L.plotW/this.visibleBars,barX=i=>L.left+(view.blank+i+.5)*step;
    const nice=this.niceStep(max-min);
    c.font="10px ui-monospace,monospace";c.textAlign="left";c.textBaseline="middle";c.lineWidth=1;
    const firstTick=Math.ceil(min/nice)*nice;
    for(let p=firstTick;p<=max+nice*.001;p+=nice){
      const y=py(p);if(y<L.top-1||y>L.top+L.plotH+1)continue;
      c.strokeStyle=CONFIG.COLORS.grid;c.beginPath();c.moveTo(L.left,y+.5);c.lineTo(L.right,y+.5);c.stroke();
      c.fillStyle="#a9b7ca";c.fillText(p.toFixed(2),L.right+8,y);
    }
    const timeCount=4;
    for(let k=0;k<timeCount;k++){
      const idx=Math.min(data.length-1,Math.max(0,Math.round(k*(data.length-1)/(timeCount-1))));
      const x=barX(idx);c.strokeStyle="#1d2b3e";c.beginPath();c.moveTo(x,L.top);c.lineTo(x,L.top+L.plotH);c.stroke();
    }
    const closedData=data.filter(b=>!b.isOpen);
    if(this.showFvg)this.drawFvg(closedData,barX,py,L);
    if(this.showSwings)this.drawSwings(closedData,barX,py,L);
    if(this.showFib)this.drawFib(closedData,py,L);
    data.forEach((b,i)=>{
      const cx=barX(i),up=b.close>=b.open,color=up?CONFIG.COLORS.up:CONFIG.COLORS.down;
      const bodyW=Math.max(2,Math.min(12,step*.68));
      c.strokeStyle=color;c.lineWidth=Math.max(1,Math.min(2,step*.13));c.beginPath();c.moveTo(cx,py(b.high));c.lineTo(cx,py(b.low));c.stroke();
      const y=Math.min(py(b.open),py(b.close)),h=Math.max(1.2,Math.abs(py(b.open)-py(b.close)));
      c.fillStyle=color;c.fillRect(cx-bodyW/2,y,bodyW,h);
    });
    this.drawQuote(quote,py,L,min,max);
    if(this.showPlan)this.drawTradePlan(py,L,min,max);
    this.drawTimeAxis(data,barX,L);
    this.drawGestureHint(L);
  },
  niceStep(range){
    const raw=range/6,pow=Math.pow(10,Math.floor(Math.log10(raw||1))),n=raw/pow;
    const base=n<=1?1:n<=2?2:n<=5?5:10;return base*pow;
  },
  drawFvg(data,barX,py,L){
    const zones=[];
    for(let i=2;i<data.length;i++){
      const a=data[i-2],b=data[i];
      if(b.low>a.high)zones.push({i,low:a.high,high:b.low,up:true});
      else if(b.high<a.low)zones.push({i,low:b.high,high:a.low,up:false});
    }
    zones.slice(-CONFIG.CHART.maxFvgZones).forEach(z=>{
      const y1=py(z.high),y2=py(z.low),x1=barX(Math.max(0,z.i-1)),x2=L.right-3;
      if(y2<L.top||y1>L.top+L.plotH)return;
      const color=z.up?CONFIG.COLORS.fvgBull:CONFIG.COLORS.fvgBear;
      this.ctx.save();this.ctx.globalAlpha=.12;this.ctx.fillStyle=color;this.ctx.fillRect(x1,Math.max(L.top,y1),Math.max(0,x2-x1),Math.min(L.top+L.plotH,y2)-Math.max(L.top,y1));
      this.ctx.globalAlpha=.75;this.ctx.strokeStyle=color;this.ctx.setLineDash([4,4]);this.ctx.strokeRect(x1,Math.max(L.top,y1),Math.max(0,x2-x1),Math.min(L.top+L.plotH,y2)-Math.max(L.top,y1));this.ctx.setLineDash([]);
      this.ctx.fillStyle=color;this.ctx.font="9px sans-serif";this.ctx.textAlign="left";this.ctx.fillText(z.up?"FVG ↑":"FVG ↓",x1+3,Math.max(L.top+10,y1+11));this.ctx.restore();
    });
  },
  drawSwings(data,barX,py,L){
    if(data.length<12||typeof Indicators==="undefined")return;
    const p=Indicators.pivots(data),levels=[];
    p.highs.slice(-2).forEach(v=>levels.push({price:v.price,label:"SWING H",color:CONFIG.COLORS.swing}));
    p.lows.slice(-2).forEach(v=>levels.push({price:v.price,label:"SWING L",color:CONFIG.COLORS.swing}));
    const zone=Indicators.zone(data);if(zone?.near&&Number.isFinite(zone.level))levels.push({price:zone.level,label:"KEY LEVEL",color:CONFIG.COLORS.fib});
    const atr=Utils.atr(data,14),tolerance=Math.max(.08,atr*.15);
    for(let i=Math.max(0,p.highs.length-5);i<p.highs.length;i++)for(let j=i+1;j<p.highs.length;j++){
      if(Math.abs(p.highs[i].price-p.highs[j].price)<=tolerance)levels.push({price:(p.highs[i].price+p.highs[j].price)/2,label:"EQH",color:CONFIG.COLORS.down});
    }
    for(let i=Math.max(0,p.lows.length-5);i<p.lows.length;i++)for(let j=i+1;j<p.lows.length;j++){
      if(Math.abs(p.lows[i].price-p.lows[j].price)<=tolerance)levels.push({price:(p.lows[i].price+p.lows[j].price)/2,label:"EQL",color:CONFIG.COLORS.up});
    }
    this.drawPreviousDayLevels(py,L);
    levels.slice(-8).forEach(v=>{
      const y=py(v.price);if(y<L.top||y>L.top+L.plotH)return;
      this.ctx.save();this.ctx.strokeStyle=v.color;this.ctx.globalAlpha=.7;this.ctx.setLineDash([5,4]);this.ctx.beginPath();this.ctx.moveTo(L.left,y);this.ctx.lineTo(L.right-2,y);this.ctx.stroke();this.ctx.setLineDash([]);
      this.ctx.fillStyle=v.color;this.ctx.font="9px sans-serif";this.ctx.textAlign="left";this.ctx.fillText(`${v.label} ${v.price.toFixed(2)}`,L.left+5,Math.max(L.top+9,Math.min(L.top+L.plotH-5,y-5)));this.ctx.restore();
    });
    const structure=Indicators.structure(data);
    if(structure.direction==="BULL"&&structure.lastHigh)this.drawStructureLine(structure.lastHigh.price,"BOS ↑",CONFIG.COLORS.up,py,L);
    if(structure.direction==="BEAR"&&structure.lastLow)this.drawStructureLine(structure.lastLow.price,"BOS ↓",CONFIG.COLORS.down,py,L);
  },
  drawPreviousDayLevels(py,L){
    const h1=DataStore.get("H1");if(h1.length<30)return;
    const reference=DataStore.quote?.timestamp?Math.floor(DataStore.quote.timestamp/1000):h1[h1.length-1].time;
    const currentDay=new Date(reference*1000).toISOString().slice(0,10),days=new Map();
    h1.forEach(b=>{const key=new Date(b.time*1000).toISOString().slice(0,10);if(!days.has(key))days.set(key,{high:-Infinity,low:Infinity});const d=days.get(key);d.high=Math.max(d.high,b.high);d.low=Math.min(d.low,b.low);});
    const previous=[...days.keys()].filter(k=>k<currentDay).sort().pop();if(!previous)return;
    const d=days.get(previous);this.drawStructureLine(d.high,"PDH UTC",CONFIG.COLORS.down,py,L);this.drawStructureLine(d.low,"PDL UTC",CONFIG.COLORS.up,py,L);
  },
  drawStructureLine(price,label,color,py,L){
    const y=py(price);if(y<L.top||y>L.top+L.plotH)return;
    this.ctx.save();this.ctx.strokeStyle=color;this.ctx.setLineDash([2,3]);this.ctx.beginPath();this.ctx.moveTo(L.left,y);this.ctx.lineTo(L.right,y);this.ctx.stroke();this.ctx.setLineDash([]);
    this.ctx.fillStyle=color;this.ctx.font="9px sans-serif";this.ctx.textAlign="left";this.ctx.fillText(label,L.left+6,Math.max(L.top+9,y-5));this.ctx.restore();
  },
  drawFib(data,py,L){
    if(data.length<20||typeof Indicators==="undefined")return;
    const fib=Indicators.fib(data);if(!fib)return;
    const levels=[[.5,fib.mid,"50.0%"],[.618,fib["618"],"61.8%"],[.786,fib["786"],"78.6%"]];
    levels.forEach(([ratio,price,label])=>{
      const y=py(price);if(!Number.isFinite(y)||y<L.top||y>L.top+L.plotH)return;
      this.ctx.save();this.ctx.strokeStyle=CONFIG.COLORS.fib;this.ctx.globalAlpha=.72;this.ctx.setLineDash([3,5]);this.ctx.beginPath();this.ctx.moveTo(L.left,y);this.ctx.lineTo(L.right-2,y);this.ctx.stroke();this.ctx.setLineDash([]);
      this.ctx.fillStyle=CONFIG.COLORS.fib;this.ctx.font="9px sans-serif";this.ctx.textAlign="right";this.ctx.fillText(`FIB ${label}`,L.right-5,y-5);this.ctx.restore();
    });
  },
  drawTradePlan(py,L,min,max){
    const setup=typeof Main!=="undefined"&&Main.lastAudit?.setup?Main.lastAudit.setup:null;
    if(!setup)return;
    const levels=[{price:setup.entry,label:"ENTRADA",color:"#8bb8ff"},{price:setup.sl,label:"STOP",color:CONFIG.COLORS.down},{price:setup.tp1,label:"TP1",color:CONFIG.COLORS.up},{price:setup.tp2,label:"TP2",color:CONFIG.COLORS.up}];
    levels.forEach(v=>{
      if(!Number.isFinite(v.price)||v.price<min||v.price>max)return;
      const y=py(v.price);this.ctx.save();this.ctx.strokeStyle=v.color;this.ctx.globalAlpha=.95;this.ctx.setLineDash(v.label==="ENTRADA"?[]:[7,4]);this.ctx.lineWidth=1.4;this.ctx.beginPath();this.ctx.moveTo(L.left,y);this.ctx.lineTo(L.right,y);this.ctx.stroke();this.ctx.setLineDash([]);
      this.ctx.fillStyle=v.color;this.ctx.font="bold 9px sans-serif";this.ctx.textAlign="left";this.ctx.fillText(`${v.label} ${v.price.toFixed(2)}`,L.left+5,Math.max(L.top+9,Math.min(L.top+L.plotH-5,y-5)));this.ctx.restore();
    });
  },
  drawQuote(q,py,L,min,max){
    if(!q)return;
    const c=this.ctx,items=[];
    if(Number.isFinite(q.ask)&&q.ask>=min&&q.ask<=max)items.push({price:q.ask,color:CONFIG.COLORS.down,realY:py(q.ask),tagY:py(q.ask)});
    if(Number.isFinite(q.bid)&&q.bid>=min&&q.bid<=max)items.push({price:q.bid,color:CONFIG.COLORS.up,realY:py(q.bid),tagY:py(q.bid)});
    if(!items.length&&Number.isFinite(q.mid)&&q.mid>=min&&q.mid<=max)items.push({price:q.mid,color:"#8bb8ff",realY:py(q.mid),tagY:py(q.mid)});
    if(items.length===2&&Math.abs(items[0].realY-items[1].realY)<21){
      const center=(items[0].realY+items[1].realY)/2;items[0].tagY=center-10;items[1].tagY=center+10;
    }
    items.forEach(v=>{
      c.save();c.strokeStyle=v.color;c.globalAlpha=.82;c.setLineDash([6,3]);c.beginPath();c.moveTo(L.left,v.realY);c.lineTo(L.right,v.realY);c.stroke();c.setLineDash([]);
      if(Math.abs(v.tagY-v.realY)>3){c.globalAlpha=.7;c.beginPath();c.moveTo(L.right+2,v.realY);c.lineTo(L.right+2,v.tagY);c.stroke();}
      c.globalAlpha=1;c.fillStyle=v.color;c.fillRect(L.right+1,v.tagY-8,L.axis-2,16);c.fillStyle="#06101c";c.font="bold 10px ui-monospace,monospace";c.textAlign="center";c.textBaseline="middle";c.fillText(v.price.toFixed(2),L.right+L.axis/2,v.tagY);c.restore();
    });
  },
  drawTimeAxis(data,barX,L){
    const c=this.ctx;c.strokeStyle=CONFIG.COLORS.grid;c.beginPath();c.moveTo(L.left,L.top+L.plotH);c.lineTo(L.right,L.top+L.plotH);c.stroke();
    c.font="9px ui-monospace,monospace";c.fillStyle=CONFIG.COLORS.text;c.textAlign="center";c.textBaseline="top";
    const picks=[0,Math.floor((data.length-1)/2),data.length-1];
    picks.forEach(i=>{const d=new Date(data[i].time*1000),label=d.toLocaleString("es-PY",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}),x=this.clamp(barX(i),L.left+34,L.right-34);c.fillText(label,x,L.top+L.plotH+6);});
  },
  drawGestureHint(L){
    const c=this.ctx;c.save();c.fillStyle="#71849c";c.font="9px sans-serif";c.textAlign="left";c.fillText("Desliza a la derecha para retroceder · pellizca para zoom",L.left+3,this.h-5);c.restore();
  },
  pointerDown(e){
    e.preventDefault();this.canvas.setPointerCapture?.(e.pointerId);
    const r=this.canvas.getBoundingClientRect(),p={x:e.clientX-r.left,y:e.clientY-r.top};this.pointers.set(e.pointerId,p);
    if(this.pointers.size===2){
      const pts=[...this.pointers.values()];this.gesture={type:"pinch",baseBars:this.visibleBars,baseDistance:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)};
    }else{
      const L=this.getLayout(),axis=p.x>=L.right;
      this.gesture={type:axis?"axis":"pan",startX:p.x,startY:p.y,startOffset:this.offsetFromRight,startZoom:this.priceZoom};
    }
  },
  pointerMove(e){
    if(!this.pointers.has(e.pointerId))return;
    const r=this.canvas.getBoundingClientRect();this.pointers.set(e.pointerId,{x:e.clientX-r.left,y:e.clientY-r.top});
    if(this.pointers.size>=2&&this.gesture?.type==="pinch"){
      const pts=[...this.pointers.values()],distance=Math.max(1,Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y));
      this.visibleBars=this.clamp(Math.round(this.gesture.baseBars*this.gesture.baseDistance/distance),CONFIG.CHART.minBars,CONFIG.CHART.maxBars);this.clampOffset();this.draw(DataStore.chartRows());return;
    }
    if(!this.gesture)return;
    const p=this.pointers.get(e.pointerId),L=this.getLayout();
    if(this.gesture.type==="pan"){
      const step=L.plotW/this.visibleBars,delta=p.x-this.gesture.startX;
      this.offsetFromRight=this.gesture.startOffset+Math.round(delta/Math.max(1,step));this.clampOffset();
    }else if(this.gesture.type==="axis"){
      const dy=p.y-this.gesture.startY;this.priceZoom=this.clamp(this.gesture.startZoom*Math.exp(-dy*.006),.45,8);
    }
    this.draw(DataStore.chartRows());
  },
  pointerUp(e){
    this.pointers.delete(e.pointerId);
    if(this.pointers.size===0)this.gesture=null;
    else if(this.pointers.size===1)this.gesture=null;
  },
  clamp(v,min,max){return Math.max(min,Math.min(max,v));},
  clampOffset(){const total=DataStore.chartRows().length;this.offsetFromRight=this.clamp(this.offsetFromRight,0,Math.max(0,total-CONFIG.CHART.minBars));},
  zoomIn(){this.visibleBars=this.clamp(Math.round(this.visibleBars*.78),CONFIG.CHART.minBars,CONFIG.CHART.maxBars);this.clampOffset();this.draw(DataStore.chartRows());},
  zoomOut(){this.visibleBars=this.clamp(Math.round(this.visibleBars*1.28),CONFIG.CHART.minBars,CONFIG.CHART.maxBars);this.clampOffset();this.draw(DataStore.chartRows());},
  goLive(){this.offsetFromRight=0;this.draw(DataStore.chartRows());},
  resetPriceScale(){this.priceZoom=1;this.draw(DataStore.chartRows());},
  toggleOverlay(name,on){if(name==="fvg")this.showFvg=on;if(name==="fib")this.showFib=on;if(name==="swings")this.showSwings=on;if(name==="plan")this.showPlan=on;this.draw(DataStore.chartRows());}
};
