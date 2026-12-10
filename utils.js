const Utils={
  price:v=>Number.isFinite(v)?v.toFixed(2):"--",
  time:v=>v?new Date(v).toLocaleTimeString("es-PY",{hour12:false}):"--",
  dateTime:v=>v?new Date(v).toLocaleString("es-PY"):"--",
  logSafe:v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),
  interval:tf=>({H1:3600,M30:1800,M15:900,M5:300}[tf]||900),
  average:(a)=>a.length?a.reduce((s,v)=>s+v,0)/a.length:0,
  clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),
  parseTime:v=>{if(typeof v==="number")return v>1e12?Math.floor(v/1000):Math.floor(v);const n=Date.parse(v);return Number.isFinite(n)?Math.floor(n/1000):NaN;},
  rr:(entry,sl,tp)=>Math.abs(entry-sl)>0?Math.abs(tp-entry)/Math.abs(entry-sl):0,
  last:(a,n)=>a.slice(Math.max(0,a.length-n)),
  sma:(bars,n)=>Utils.average(Utils.last(bars,n).map(x=>x.close)),
  atr:(bars,n=14)=>{const a=Utils.last(bars,n+1);if(a.length<2)return 0;const tr=[];for(let i=1;i<a.length;i++)tr.push(Math.max(a[i].high-a[i].low,Math.abs(a[i].high-a[i-1].close),Math.abs(a[i].low-a[i-1].close)));return Utils.average(tr);},
  escapeError:e=>String(e?.message||e||"Error desconocido").slice(0,220)
};
