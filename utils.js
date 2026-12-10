const Utils={
 price:v=>Number.isFinite(v)?v.toFixed(2):"--",
 time:v=>v?new Date(v).toLocaleTimeString("es-PY",{hour12:false}):"--",
 logSafe:v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),
 rr:(e,s,t)=>Math.abs(e-s)>0?Math.abs(t-e)/Math.abs(e-s):0,
 interval:tf=>({H1:3600,M30:1800,M15:900,M5:300}[tf]||900)
};