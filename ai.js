const ExpecterAI={
 keyName:"expecter_openrouter_key_v1",annotations:[],busy:false,
 init(){
  this.el=Object.fromEntries(["key","save","clear","run","erase","status","summary","details"].map(k=>[k,document.getElementById("ai-"+k)]));
  this.el.save.onclick=()=>this.save();this.el.clear.onclick=()=>this.clearKey();this.el.run.onclick=()=>this.analyze();this.el.erase.onclick=()=>this.clearDrawings();
  this.status(localStorage.getItem(this.keyName)?"CLAVE GUARDADA":"CONFIGURA LA IA");
  this.el.summary.textContent="La IA analizará datos reales y dibujará hallazgos sobre el gráfico.";
  const original=Chart.draw.bind(Chart);
  Chart.draw=(rows)=>{original(rows);this.draw(rows);};
 },
 status(s,c=""){this.el.status.textContent=s;this.el.status.className="ai-state "+c;},
 save(){const k=this.el.key.value.trim();if(!k.startsWith("sk-or-")||k.length<20){this.status("CLAVE NO VÁLIDA","error");return;}localStorage.setItem(this.keyName,k);this.el.key.value="";this.status("CLAVE GUARDADA EN ESTE NAVEGADOR","ok");},
 clearKey(){localStorage.removeItem(this.keyName);this.el.key.value="";this.status("CLAVE ELIMINADA","warning");},
 clearDrawings(){this.annotations=[];this.el.details.replaceChildren();this.el.summary.textContent="Dibujos de IA borrados.";Chart.draw(DataStore.chartRows());},
 bars(tf,n){return DataStore.get(tf).slice(-n).map(b=>({time:b.time,open:+b.open.toFixed(3),high:+b.high.toFixed(3),low:+b.low.toFixed(3),close:+b.close.toFixed(3),volume:b.volume||0}));},
 context(){
  if(!API.isFresh()||!DataStore.quote)throw Error("No hay cotización fresca y verificable.");
  const frames={H1:this.bars("H1",48),M30:this.bars("M30",64),M15:this.bars("M15",80),M5:this.bars("M5",80)};
  if(Object.values(frames).some(x=>x.length<30))throw Error("Faltan velas suficientes en alguna temporalidad.");
  return {symbol:CONFIG.API.symbol,quote:{bid:DataStore.quote.bid,ask:DataStore.quote.ask,mid:DataStore.quote.mid,timestamp:Math.floor(DataStore.quote.timestamp/1000),age_seconds:Math.round(DataStore.quote.ageSeconds)},chart_timeframe:DataStore.timeframe,chart_bars:this.bars(DataStore.timeframe,100),timeframes:frames,audit:Main.lastAudit?{trend:Main.lastAudit.trend,zone:Main.lastAudit.zone,structure:Main.lastAudit.structure,liquidity:Main.lastAudit.liquidity,fvg:Main.lastAudit.fvg,confirm:Main.lastAudit.confirm,setup:Main.lastAudit.setup,notes:Main.lastAudit.notes}:null};
 },
 parse(raw){const s=String(raw||"").replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,"");const a=s.indexOf("{"),b=s.lastIndexOf("}");if(a<0||b<=a)throw Error("La IA no devolvió JSON válido.");return JSON.parse(s.slice(a,b+1));},
 validate(r,c){
  const bars=c.chart_bars,known=new Set(bars.map(b=>Number(b.time))),prices=bars.flatMap(b=>[b.high,b.low]),min=Math.min(...prices),max=Math.max(...prices);
  const ok=p=>Number.isFinite(+p)&&+p>=min&&+p<=max,dir=d=>["bull","bear","neutral"].includes(String(d).toLowerCase())?String(d).toLowerCase():"neutral",out=[];
  for(const a of (Array.isArray(r.annotations)?r.annotations:[]).slice(0,14)){
   if(!a||!String(a.label||"").trim())continue;const kind=String(a.kind||"").toLowerCase(),label=String(a.label).slice(0,44);
   if(kind==="line"&&ok(a.price))out.push({kind,label,price:+a.price,direction:dir(a.direction)});
   else if(kind==="zone"&&known.has(+a.from_time)&&known.has(+a.to_time)&&+a.from_time<=+a.to_time&&ok(a.low)&&ok(a.high)&&+a.high>+a.low)out.push({kind,label,from_time:+a.from_time,to_time:+a.to_time,low:+a.low,high:+a.high,direction:dir(a.direction)});
   else if(["marker","arrow"].includes(kind)&&known.has(+a.time)&&ok(a.price))out.push({kind,label,time:+a.time,price:+a.price,direction:dir(a.direction)});
  }
  return {summary:String(r.summary||"Análisis recibido.").slice(0,1000),bias:["BULL","BEAR","NEUTRAL"].includes(String(r.bias||"").toUpperCase())?String(r.bias).toUpperCase():"NEUTRAL",annotations:out,watchlist:Array.isArray(r.watchlist)?r.watchlist.slice(0,6).map(x=>String(x).slice(0,180)):[]};
 },
 async analyze(){
  if(this.busy)return;const key=localStorage.getItem(this.keyName);if(!key){this.status("FALTA CLAVE","error");this.el.summary.textContent="Guarda una clave nueva de OpenRouter.";return;}
  let c;try{c=this.context();}catch(e){this.status("DATOS NO DISPONIBLES","warning");this.el.summary.textContent=e.message;return;}
  this.busy=true;this.el.run.disabled=true;this.status("ANALIZANDO…","busy");this.el.summary.textContent="Comparando estructura, liquidez y zonas en H1, M30, M15 y M5…";
  try{
   const system="Eres el analista técnico independiente de EXPECTER para XAUUSD. Analiza todas las velas OHLC H1/M30/M15/M5 y contrasta la auditoría mecánica. Detecta cuando esté justificado: FVG de tres velas, order blocks, BOS/CHOCH confirmados por cierre, barridos de liquidez, EQH/EQL, swings y soportes/resistencias. No fuerces marcas. Dibuja SOLO sobre chart_bars de chart_timeframe. Cada timestamp debe coincidir exactamente con uno suministrado; cada precio debe estar dentro del mínimo y máximo observados de chart_bars. No inventes precios, tiempos, velas ni noticias. Devuelve únicamente JSON: {summary:string,bias:'BULL'|'BEAR'|'NEUTRAL',annotations:[{kind:'line',price:number,label:string,direction:'bull'|'bear'|'neutral'},{kind:'zone',from_time:number,to_time:number,low:number,high:number,label:string,direction:'bull'|'bear'|'neutral'},{kind:'marker'|'arrow',time:number,price:number,label:string,direction:'bull'|'bear'|'neutral'}],watchlist:string[]}. Máximo 14 marcas. Explica motivos verificables en español. No reveles razonamiento interno paso a paso. No emitas órdenes ni operaciones.";
   const res=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","HTTP-Referer":location.href,"X-Title":"EXPECTER XAUUSD"},body:JSON.stringify({model:"openrouter/free",temperature:.15,max_tokens:2200,response_format:{type:"json_object"},messages:[{role:"system",content:system},{role:"user",content:"Analiza estos datos y prepara dibujos para el gráfico:\\n"+JSON.stringify(c)}]})});
   const body=await res.json().catch(()=>({}));if(!res.ok)throw Error(body?.error?.message||"OpenRouter HTTP "+res.status);
   const result=this.validate(this.parse(body?.choices?.[0]?.message?.content),c);this.annotations=result.annotations.map(a=>({...a,tf:c.chart_timeframe}));
   this.el.summary.textContent=result.summary;this.el.details.replaceChildren();(result.watchlist.length?result.watchlist:["Sin alertas adicionales."]).forEach(v=>{const p=document.createElement("p");p.className="ai-note";p.textContent="• "+v;this.el.details.appendChild(p);});
   this.status("LISTO · "+this.annotations.length+" MARCAS","ok");Chart.draw(DataStore.chartRows());UI.log("IA "+result.bias+": "+this.annotations.length+" marcas verificadas.","success");
  }catch(e){this.status("ERROR DE IA","error");this.el.summary.textContent=e.message;UI.log("IA: "+Utils.escapeError(e.message),"error");}
  finally{this.busy=false;this.el.run.disabled=false;}
 },
 draw(rows){
  if(!this.annotations.length||!Chart.ctx||!Chart.layout)return;
  const tf=DataStore.timeframe,active=this.annotations.filter(a=>a.tf===tf);if(!active.length)return;
  const view=Chart.visibleData(rows),data=view.data;if(!data.length)return;
  const L=Chart.layout,step=L.plotW/Chart.visibleBars,all=data.flatMap(b=>[b.high,b.low]);
  const q=DataStore.quote;if(q)all.push(q.mid);let lo=Math.min(...all),hi=Math.max(...all),raw=Math.max(hi-lo,Math.abs(hi)*.0001,.01),center=(hi+lo)/2,half=raw*1.12/(2*Chart.priceZoom),min=center-half,max=center+half;
  const py=p=>L.top+(max-p)/(max-min)*L.plotH,c=Chart.ctx,idx=new Map(data.map((b,i)=>[b.time,i]));
  c.save();c.font="bold 10px sans-serif";c.lineWidth=1.5;
  active.forEach(a=>{
   const color=a.direction==="bull"?"#21c995":a.direction==="bear"?"#ff657a":"#e6b85c";
   c.strokeStyle=color;c.fillStyle=color;
   if(a.kind==="line"&&a.price>=min&&a.price<=max){const y=py(a.price);c.setLineDash([5,4]);c.beginPath();c.moveTo(L.left,y);c.lineTo(L.right,y);c.stroke();c.setLineDash([]);c.fillText(a.label+" "+a.price.toFixed(2),L.left+5,Math.max(L.top+10,y-5));}
   if(a.kind==="zone"&&a.high>=min&&a.low<=max){
    const start=data.findIndex(b=>b.time===a.from_time),end=data.findIndex(b=>b.time===a.to_time);if(start<0&&end<0)return;
    const x1=L.left+(view.blank+Math.max(0,start<0?0:start))*step,x2=L.left+(view.blank+Math.min(data.length-1,end<0?data.length-1:end)+1)*step,y1=py(a.high),y2=py(a.low);
    c.globalAlpha=.16;c.fillRect(x1,Math.max(L.top,y1),Math.max(2,Math.min(L.right,x2)-x1),Math.max(2,Math.min(L.top+L.plotH,y2)-Math.max(L.top,y1)));c.globalAlpha=.95;c.setLineDash([4,3]);c.strokeRect(x1,Math.max(L.top,y1),Math.max(2,Math.min(L.right,x2)-x1),Math.max(2,Math.min(L.top+L.plotH,y2)-Math.max(L.top,y1)));c.setLineDash([]);c.fillText(a.label,Chart.clamp(x1+4,L.left,L.right-65),Math.max(L.top+10,y1+11));
   }
   if(["marker","arrow"].includes(a.kind)&&idx.has(a.time)&&a.price>=min&&a.price<=max){
    const i=idx.get(a.time),x=L.left+(view.blank+i+.5)*step,y=py(a.price),up=a.direction==="bull";c.beginPath();c.moveTo(x,y+(up?10:-10));c.lineTo(x,y+(up?-2:2));c.stroke();c.beginPath();c.moveTo(x-5,y+(up?3:-3));c.lineTo(x,y+(up?-3:3));c.lineTo(x+5,y+(up?3:-3));c.stroke();c.fillText(a.label,x+6,y+(up?-7:13));
   }
  });c.restore();
 }
};
document.addEventListener("DOMContentLoaded",()=>ExpecterAI.init());
