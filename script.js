'use strict';

/*
 * SHADOW TERMINAL — XAUUSD SHORT
 * Feed: Biquote public indicative quotes.
 * Strategy: Donchian 12 / EMA 50 / EMA 200 / ADX 14 / ATR 14, H4.
 * No broker execution. No API secrets. All trade plans are simulated.
 */

const CFG = {
  symbol: 'XAUUSD',
  base: 'https://biquote.io/api',
  timeframe: '4h',
  riskPct: 0.005,
  donchian: 12,
  emaFast: 50,
  emaSlow: 200,
  adxPeriod: 14,
  atrPeriod: 14,
  adxMin: 18,
  stopAtr: 1.5,
  targetAtr: 2,
  maxChartBars: 100,
  tickPollMs: 5000,
  candlePollMs: 60000,
  dbName: 'shadow-xauusd-terminal',
  dbVersion: 1
};

const $ = id => document.getElementById(id);
const state = {
  db: null, bars: [], ticks: 0, tick: null, indicators: null,
  sound: false, signalR: null, lastPreAlert: null, lastConfirmed: null,
  plan: null, chartFit: true, lastStoredAt: null, timer: null
};

function fmt(n, d=2) { return Number.isFinite(n) ? n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}) : '—'; }
function isoNow() { return new Date().toISOString(); }
function toast(msg) { const el=$('toast'); el.textContent=msg; el.classList.add('show'); setTimeout(()=>el.classList.remove('show'),2600); }
function say(msg) {
  if (!state.sound || !('speechSynthesis' in window)) return;
  try { speechSynthesis.cancel(); const u=new SpeechSynthesisUtterance(msg); u.lang='es-ES'; u.rate=1.03; u.pitch=0.95; speechSynthesis.speak(u); } catch {}
}
function logAlert(title, detail) {
  const log=$('alertLog');
  if (log.querySelector('.log-empty')) log.innerHTML='';
  const item=document.createElement('div'); item.className='log-item';
  const t=new Date().toLocaleTimeString('es-PY',{hour12:false});
  item.innerHTML=`<b>${t}</b> ${escapeHtml(title)} — ${escapeHtml(detail)}`;
  log.prepend(item);
  while(log.children.length>12) log.lastChild.remove();
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function openDB() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(CFG.dbName,CFG.dbVersion);
    req.onupgradeneeded=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains('candles')) db.createObjectStore('candles',{keyPath:'openTime'});
      if(!db.objectStoreNames.contains('ticks')) db.createObjectStore('ticks',{keyPath:'id',autoIncrement:true});
      if(!db.objectStoreNames.contains('meta')) db.createObjectStore('meta',{keyPath:'key'});
    };
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  });
}
function txStore(name,mode='readonly') { return state.db.transaction(name,mode).objectStore(name); }
function dbGetAll(name) {
  return new Promise((resolve,reject)=>{const r=txStore(name).getAll();r.onsuccess=()=>resolve(r.result||[]);r.onerror=()=>reject(r.error);});
}
function dbPutMany(name,items) {
  return new Promise((resolve,reject)=>{
    const tx=state.db.transaction(name,'readwrite'), store=tx.objectStore(name);
    items.forEach(x=>store.put(x)); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error);
  });
}
function dbAdd(name,item) {
  return new Promise((resolve,reject)=>{const r=txStore(name,'readwrite').add(item);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
}
async function hydrateDB() {
  const saved=await dbGetAll('candles');
  state.bars=saved.sort((a,b)=>Date.parse(a.openTime)-Date.parse(b.openTime));
  const ticks=await dbGetAll('ticks'); state.ticks=ticks.length;
  updateStorage();
}

async function fetchJSON(url) {
  const r=await fetch(url,{cache:'no-store'});
  if(!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
  return r.json();
}
function normalizeBar(b) {
  return {openTime:new Date(b.openTime).toISOString(),open:+b.open,high:+b.high,low:+b.low,close:+b.close,
    volume:+(b.volume||0),tickVolume:+(b.tickVolume||0),isOpen:!!b.isOpen};
}
async function refreshCandles() {
  const data=await fetchJSON(`${CFG.base}/${CFG.symbol}/ohlc?interval=${CFG.timeframe}&limit=1000`);
  if(!Array.isArray(data.bars)) throw new Error('Respuesta OHLC inesperada: no existe data.bars');
  const incoming=data.bars.map(normalizeBar).filter(b=>Number.isFinite(b.open)&&Number.isFinite(b.close));
  const map=new Map(state.bars.map(b=>[b.openTime,b]));
  for(const b of incoming) {
    const old=map.get(b.openTime);
    // Do not overwrite a completed candle with a later "open" flag.
    if(!old || (old.isOpen && !b.isOpen) || b.isOpen) map.set(b.openTime,b);
  }
  state.bars=[...map.values()].sort((a,b)=>Date.parse(a.openTime)-Date.parse(b.openTime));
  await dbPutMany('candles',incoming);
  state.lastStoredAt=isoNow();
  calculateAndRender();
  updateStorage();
}
async function acceptTick(t) {
  if(!t || t.symbol && t.symbol!==CFG.symbol || !Number.isFinite(+t.mid)) return;
  state.tick=t;
  $('price').textContent=fmt(t.mid,2);
  $('spread').textContent=`Bid ${fmt(t.bid,2)} · Ask ${fmt(t.ask,2)} · Spread ${fmt(t.spread,3)}`;
  $('dayChange').textContent=Number.isFinite(t.dayDiffPercent)?`${t.dayDiffPercent>=0?'+':''}${fmt(t.dayDiffPercent,2)}%`:'—';
  $('dayChange').style.color=(t.dayDiffPercent||0)>=0?'var(--green)':'var(--red)';
  $('quoteTime').textContent=`${t.source||'Feed'} · ${new Date(t.timestamp).toLocaleTimeString('es-PY',{hour12:false})}`;
  await dbAdd('ticks',{time:t.timestamp,mid:t.mid,bid:t.bid,ask:t.ask});
  state.ticks++;
  if(state.ticks>12000) pruneOldTicks().catch(console.warn);
  updateStorage(); updatePreAlert(); drawChart();
}
async function refreshTick() {
  const t=await fetchJSON(`${CFG.base}/${CFG.symbol}?allowStale=false`);
  await acceptTick(t);
}
async function connectLiveHub() {
  if(!window.signalR) throw new Error('SignalR CDN no disponible');
  const conn=new signalR.HubConnectionBuilder().withUrl('https://biquote.io/hubs/tick').withAutomaticReconnect().build();
  conn.on('ReceiveTick',t=>{if(t.symbol===CFG.symbol)acceptTick(t).catch(console.warn);});
  conn.on('ReceiveCandle',c=>{
    if(c.symbol===CFG.symbol && c.interval===CFG.timeframe) refreshCandles().catch(console.warn);
  });
  conn.onreconnected(async()=>{
    await conn.invoke('Subscribe',[CFG.symbol]);
    await conn.invoke('SubscribeCandles',[CFG.symbol],CFG.timeframe);
    setConnection(true,'STREAM ACTIVO');
  });
  await conn.start();
  await conn.invoke('Subscribe',[CFG.symbol]);
  await conn.invoke('SubscribeCandles',[CFG.symbol],CFG.timeframe);
  state.signalR=conn; setConnection(true,'STREAM ACTIVO');
}
function setConnection(ok,msg) {
  $('connectionDot').classList.toggle('on',ok);
  $('connectionText').textContent=msg;
}
function calculateEMA(values,period) {
  const out=Array(values.length).fill(null), alpha=2/(period+1);
  let seed=0,count=0,ema=null;
  for(let i=0;i<values.length;i++){
    const v=values[i]; if(!Number.isFinite(v)) continue;
    if(ema===null){seed+=v;count++;if(count===period){ema=seed/period;out[i]=ema;}}
    else {ema=alpha*v+(1-alpha)*ema;out[i]=ema;}
  }
  return out;
}
function calculateATR(bars,p=14) {
  const tr=bars.map((b,i)=>i===0?b.high-b.low:Math.max(b.high-b.low,Math.abs(b.high-bars[i-1].close),Math.abs(b.low-bars[i-1].close)));
  const out=Array(bars.length).fill(null); let seed=0,atr=null;
  for(let i=0;i<tr.length;i++){if(i<p){seed+=tr[i];if(i===p-1){atr=seed/p;out[i]=atr;}}else{atr=((atr*(p-1))+tr[i])/p;out[i]=atr;}}
  return out;
}
function calculateADX(bars,p=14) {
  const n=bars.length, tr=Array(n).fill(0), plus=Array(n).fill(0), minus=Array(n).fill(0);
  for(let i=1;i<n;i++){
    const up=bars[i].high-bars[i-1].high, down=bars[i-1].low-bars[i].low;
    plus[i]=up>down&&up>0?up:0; minus[i]=down>up&&down>0?down:0;
    tr[i]=Math.max(bars[i].high-bars[i].low,Math.abs(bars[i].high-bars[i-1].close),Math.abs(bars[i].low-bars[i-1].close));
  }
  const sm=(arr)=>{const o=Array(n).fill(null);let s=0,v=null;for(let i=1;i<n;i++){if(i<=p){s+=arr[i];if(i===p){v=s;o[i]=v;}}else{v=v-v/p+arr[i];o[i]=v;}}return o;};
  const st=sm(tr), sp=sm(plus), sn=sm(minus), dx=Array(n).fill(null);
  for(let i=0;i<n;i++) if(st[i]>0&&sp[i]!==null&&sn[i]!==null){const pdi=100*sp[i]/st[i],mdi=100*sn[i]/st[i];dx[i]=100*Math.abs(pdi-mdi)/(pdi+mdi||1);}
  const adx=Array(n).fill(null); let seed=0,count=0,v=null;
  for(let i=0;i<n;i++){if(dx[i]===null)continue;if(v===null){seed+=dx[i];count++;if(count===p){v=seed/p;adx[i]=v;}}else{v=((v*(p-1))+dx[i])/p;adx[i]=v;}}
  return adx;
}
function buildIndicators(bars) {
  const closes=bars.map(b=>b.close), ema50=calculateEMA(closes,CFG.emaFast), ema200=calculateEMA(closes,CFG.emaSlow);
  const atr=calculateATR(bars,CFG.atrPeriod), adx=calculateADX(bars,CFG.adxPeriod);
  const dcLow=Array(bars.length).fill(null), dcHigh=Array(bars.length).fill(null);
  for(let i=CFG.donchian;i<bars.length;i++){
    const prev=bars.slice(i-CFG.donchian,i);
    dcLow[i]=Math.min(...prev.map(x=>x.low)); dcHigh[i]=Math.max(...prev.map(x=>x.high));
  }
  return bars.map((b,i)=>({...b,ema50:ema50[i],ema200:ema200[i],atr:atr[i],adx:adx[i],dcLow:dcLow[i],dcHigh:dcHigh[i]}));
}
function signalFor(bar,ind) {
  if(!bar||!ind||![ind.ema50,ind.ema200,ind.atr,ind.adx,ind.dcLow].every(Number.isFinite)) return {ready:false,checks:[]};
  const checks=[
    bar.close<ind.dcLow,
    bar.close<ind.ema200,
    ind.ema50<ind.ema200,
    ind.adx>=CFG.adxMin
  ];
  return {ready:true,checks,valid:checks.every(Boolean),count:checks.filter(Boolean).length};
}
function calculateAndRender() {
  const closed=state.bars.filter(b=>!b.isOpen);
  state.indicators=buildIndicators(closed);
  const last=state.indicators.at(-1);
  if(last) {
    const sig=signalFor(last,last);
    $('ema50').textContent=fmt(last.ema50,2); $('ema200').textContent=fmt(last.ema200,2);
    $('adx').textContent=fmt(last.adx,2); $('atr').textContent=fmt(last.atr,2); $('donchian').textContent=fmt(last.dcLow,2);
    $('ema50State').textContent=last.ema50<last.ema200?'Bajo EMA 200':'Sobre EMA 200';
    $('ema200State').textContent=last.close<last.ema200?'Precio debajo':'Precio encima';
    $('adxState').textContent=last.adx>=CFG.adxMin?'Filtro activo':'Por debajo de 18';
    $('conditions').textContent=`${sig.count??0} / 4`;
    $('conditionState').textContent=sig.ready?'Última vela cerrada':'Calentando indicadores';
    sig.checks?.forEach((v,i)=>{const el=$(`rule${i+1}`);el.textContent=v?'✓':'○';el.classList.toggle('pass',v);});
    if(!sig.ready) setSignal('warm','CALENTANDO INDICADORES','Necesitamos suficientes velas cerradas para EMA 200.');
    else if(sig.valid) setSignal('good','CONDICIONES SHORT CONFIRMADAS','La última vela cerrada cumple las cuatro reglas. Entrada teórica: siguiente apertura H4.');
    else setSignal('neutral','SIN SEÑAL SHORT',`${sig.count}/4 condiciones cumplidas. Esperando confirmación completa.`);
    if(sig.valid && state.lastConfirmed!==last.openTime) {
      const entry=state.bars.find(b=>b.openTime===new Date(Date.parse(last.openTime)+4*3600000).toISOString());
      const entryPrice=entry?.open;
      if(Number.isFinite(entryPrice)) {
        state.lastConfirmed=last.openTime;
        state.plan={entry:entryPrice,sl:entryPrice+CFG.stopAtr*last.atr,tp:entryPrice-CFG.targetAtr*last.atr,atr:last.atr,time:last.openTime};
        renderPlan();
        $('alertBox').className='alert-box good';$('alertBox').innerHTML='<span>▼</span><div><b>VENTA SHORT CONFIRMADA</b><small>Señal confirmada al cierre. Entrada teórica en la apertura siguiente.</small></div>';
        logAlert('SHORT CONFIRMADO',`Entrada ${fmt(entryPrice)} · SL ${fmt(state.plan.sl)} · TP ${fmt(state.plan.tp)}`);
        say(`Venta confirmada. Precio de entrada ${fmt(entryPrice)}. Stop loss ${fmt(state.plan.sl)}. Take profit ${fmt(state.plan.tp)}.`);
      }
    }
  }
  $('barsCount').textContent=`${closed.length} velas cerradas · ${state.bars.length} almacenadas`;
  $('lastCandle').textContent=`Última vela: ${last?new Date(last.openTime).toLocaleString('es-PY'):'—'}`;
  $('chartEmpty').style.display=closed.length?'none':'grid';
  drawChart();
}
function setSignal(kind,title,detail) {
  $('signalLight').className='signal-light'+(kind==='good'?' good':kind==='warm'?' warn':'');
  $('signalTitle').textContent=title;$('signalDetail').textContent=detail;
  $('orderType').textContent=kind==='good'?'SHORT CONFIRMADO':'SIN SEÑAL';
}
function renderPlan() {
  if(!state.plan)return;
  $('planType').textContent='SELL · siguiente apertura';
  $('entryPrice').textContent=fmt(state.plan.entry,2);
  $('stopPrice').textContent=fmt(state.plan.sl,2);
  $('targetPrice').textContent=fmt(state.plan.tp,2);
  $('riskValue').textContent='0.5% equity (teórico)';
  $('rrValue').textContent='1 : 1.33';
}
function updatePreAlert() {
  const now=Date.now(), next=Math.ceil(now/(4*3600000))*(4*3600000), remain=next-now;
  const seconds=Math.ceil(remain/1000);
  $('countdown').textContent=new Date(remain).toISOString().slice(11,19);
  $('candleState').textContent='Cierre H4 UTC';
  $('signalCountdown').textContent=`${seconds}s`;
  if(seconds<=3 && seconds>=1) {
    const key=new Date(next).toISOString();
    if(state.lastPreAlert!==key) {
      state.lastPreAlert=key;
      const forming=state.bars.find(b=>b.isOpen);
      const closed=state.indicators||[];
      const last=closed.at(-1);
      if(forming&&last&&[last.ema50,last.ema200,last.atr,last.adx,last.dcLow].every(Number.isFinite)) {
        // Provisional only: current mid is not a closed candle and cannot authorize an entry.
        const px=state.tick?.mid??forming.close;
        const provisional={...forming,close:px};
        const checks=[px<last.dcLow,px<last.ema200,last.ema50<last.ema200,last.adx>=CFG.adxMin];
        if(checks.every(Boolean)) {
          $('alertBox').className='alert-box warn';
          $('alertBox').innerHTML='<span>!</span><div><b>PREALERTA: POSIBLE VENTA EN 3 SEGUNDOS</b><small>No confirmada. Esperando cierre real de la vela H4.</small></div>';
          logAlert('PREALERTA SHORT','Posible ruptura. Aún no es una orden.');
          say('Atención. Posible venta en tres segundos. Señal todavía no confirmada.');
        }
      }
    }
  }
}
function updateStorage() {
  $('storedBars').textContent=state.bars.length.toLocaleString('es-PY');
  $('storedTicks').textContent=state.ticks.toLocaleString('es-PY');
  $('storedAt').textContent=state.lastStoredAt?new Date(state.lastStoredAt).toLocaleTimeString('es-PY'):'—';
}
function drawChart() {
  const canvas=$('priceCanvas'), rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const dpr=Math.min(window.devicePixelRatio||1,2);
  canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);
  const W=rect.width,H=rect.height;
  ctx.clearRect(0,0,W,H);ctx.fillStyle='#0b121b';ctx.fillRect(0,0,W,H);
  const bars=(state.indicators||[]).slice(-CFG.maxChartBars);
  if(bars.length<2)return;
  const pad={l:12,r:72,t:18,b:24},cw=W-pad.l-pad.r,ch=H-pad.t-pad.b;
  const vals=bars.flatMap(b=>[b.high,b.low]).filter(Number.isFinite);
  const overlays=bars.flatMap(b=>[b.ema50,b.ema200,b.dcLow]).filter(Number.isFinite);
  let min=Math.min(...vals,...overlays),max=Math.max(...vals,...overlays);
  if(state.plan){min=Math.min(min,state.plan.tp);max=Math.max(max,state.plan.sl);}
  const margin=(max-min)*.08||1;min-=margin;max+=margin;
  const y=v=>pad.t+(max-v)/(max-min)*ch, x=i=>pad.l+(i+.5)*cw/bars.length;
  ctx.strokeStyle='#1a2735';ctx.lineWidth=1;ctx.font='9px DM Mono, monospace';ctx.fillStyle='#718397';
  for(let k=0;k<=5;k++){const yy=pad.t+k*ch/5;ctx.beginPath();ctx.moveTo(pad.l,yy);ctx.lineTo(W-pad.r,yy);ctx.stroke();const p=max-k*(max-min)/5;ctx.fillText(p.toFixed(2),W-pad.r+7,yy+3);}
  const bodyW=Math.max(2,Math.min(9,cw/bars.length*.62));
  bars.forEach((b,i)=>{
    const xx=x(i),up=b.close>=b.open;ctx.strokeStyle=up?'#20c58a':'#ef5d69';ctx.fillStyle=up?'#20c58a':'#ef5d69';
    ctx.beginPath();ctx.moveTo(xx,y(b.high));ctx.lineTo(xx,y(b.low));ctx.stroke();
    const top=Math.min(y(b.open),y(b.close)),height=Math.max(1,Math.abs(y(b.open)-y(b.close)));
    ctx.fillRect(xx-bodyW/2,top,bodyW,height);
  });
  const line=(key,color,dash=[])=>{ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=1.4;ctx.setLineDash(dash);let started=false;bars.forEach((b,i)=>{if(!Number.isFinite(b[key]))return;const xx=x(i),yy=y(b[key]);if(!started){ctx.moveTo(xx,yy);started=true;}else ctx.lineTo(xx,yy);});ctx.stroke();ctx.setLineDash([]);};
  line('ema50','#e8b75b');line('ema200','#b28cff');line('dcLow','#65a9ff',[4,4]);
  if(state.plan){drawLevel(ctx,W,pad,y,state.plan.entry,'#21c58b','ENTRY');drawLevel(ctx,W,pad,y,state.plan.sl,'#f05b67','SL');drawLevel(ctx,W,pad,y,state.plan.tp,'#5dd5a7','TP');}
  const last=bars.at(-1);ctx.fillStyle='#dce7f2';ctx.fillText(new Date(last.openTime).toLocaleDateString('es-PY',{day:'2-digit',month:'2-digit'}),pad.l+3,H-6);
}
function drawLevel(ctx,W,pad,y,value,color,label){
  const yy=y(value);ctx.strokeStyle=color;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(pad.l,yy);ctx.lineTo(W-pad.r,yy);ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle=color;ctx.fillRect(W-pad.r+2,yy-8,54,16);ctx.fillStyle='#081018';ctx.font='9px DM Mono';ctx.fillText(`${label} ${value.toFixed(1)}`,W-pad.r+5,yy+3);
}
function updateClock(){updatePreAlert();}
async function start() {
  try {
    state.db=await openDB();await hydrateDB();
    setConnection(false,'CARGANDO FEED');
    await refreshCandles();await refreshTick();
    try { await connectLiveHub(); }
    catch(e) { console.warn('SignalR no disponible; se usará REST:',e); setConnection(true,'REST · 5S'); setInterval(()=>refreshTick().catch(err=>{setConnection(false,'SIN COTIZACIÓN');console.warn(err);}),CFG.tickPollMs); }
    setInterval(()=>refreshCandles().catch(e=>console.warn(e)),CFG.candlePollMs);
    setInterval(updateClock,250);
  } catch(e) {
    console.error(e);setConnection(false,'ERROR DE CONEXIÓN');
    $('signalTitle').textContent='NO SE PUDO CARGAR EL FEED';
    $('signalDetail').textContent=e.message;
    $('chartEmpty').textContent='No se pudo conectar a Biquote. Comprueba tu conexión.';
    toast('Error al iniciar: '+e.message);
  }
}
$('soundToggle').addEventListener('click',()=>{
  state.sound=!state.sound;
  $('soundToggle').textContent=state.sound?'🔊 Voz activada':'🔇 Voz desactivada';
  $('soundToggle').setAttribute('aria-pressed',String(state.sound));
  $('voiceStatus').textContent=state.sound?'VOZ ON':'VOZ OFF';
  if(state.sound)say('Voz activada.');
});
$('fitChart').addEventListener('click',()=>{state.chartFit=true;drawChart();});
$('exportData').addEventListener('click',async()=>{
  const candles=await dbGetAll('candles'),ticks=await dbGetAll('ticks');
  const blob=new Blob([JSON.stringify({symbol:CFG.symbol,exportedAt:isoNow(),candles,ticks},null,2)],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='shadow-xauusd-data.json';a.click();URL.revokeObjectURL(a.href);
});
$('clearData').addEventListener('click',async()=>{
  if(!confirm('¿Borrar todas las velas y ticks guardados en este navegador?'))return;
  for(const name of ['candles','ticks']) await new Promise((res,rej)=>{const tx=state.db.transaction(name,'readwrite');tx.objectStore(name).clear();tx.oncomplete=res;tx.onerror=()=>rej(tx.error);});
  state.bars=[];state.ticks=0;state.lastConfirmed=null;state.plan=null;calculateAndRender();updateStorage();toast('Memoria local borrada.');
});
window.addEventListener('resize',drawChart);
start();