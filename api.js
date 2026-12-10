const API={
 baseUrl:CONFIG.API.baseUrl,hubUrl:CONFIG.API.hubUrl,connection:null,isConnected:false,lastTick:null,
 async fetchOHLC(symbol,interval,limit=300){
  const url=`${this.baseUrl}/api/${encodeURIComponent(symbol)}/ohlc?interval=${encodeURIComponent(interval)}&limit=${limit}`;
  const r=await fetch(url,{cache:"no-store"});if(!r.ok)throw new Error(`Historial HTTP ${r.status}`);
  const raw=await r.json();if(!Array.isArray(raw)||!raw.length)throw new Error("El proveedor no devolvió velas");
  return raw.map(x=>({time:Math.floor((typeof x.time==="number"?(x.time<1e12?x.time*1000:x.time):Date.parse(x.time))/1000),open:+x.open,high:+x.high,low:+x.low,close:+x.close,volume:+(x.volume||0)}))
   .filter(x=>[x.time,x.open,x.high,x.low,x.close].every(Number.isFinite)).sort((a,b)=>a.time-b.time);
 },
 async connect(symbol,onTick){
  if(typeof signalR==="undefined")throw new Error("No se pudo cargar SignalR");
  this.connection=new signalR.HubConnectionBuilder().withUrl(this.hubUrl).withAutomaticReconnect().build();
  this.connection.on("ReceiveTick",tick=>{
   if(tick?.symbol!==symbol)return;
   const bid=+tick.bid,ask=+tick.ask,mid=Number.isFinite(+tick.mid)?+tick.mid:(bid+ask)/2;
   if(!Number.isFinite(mid)||mid<=0)return;
   const normalized={symbol,bid,ask,mid,timestamp:tick.timestamp?Date.parse(tick.timestamp):Date.now()};
   this.lastTick=normalized;onTick(normalized);
  });
  this.connection.onreconnecting(()=>{this.isConnected=false;UI.setConnectionStatus(false);UI.log("Reconectando al proveedor…","warning");});
  this.connection.onreconnected(()=>{this.connection.invoke("Subscribe",[symbol]).then(()=>{this.isConnected=true;UI.setConnectionStatus(true);}).catch(e=>UI.log(e.message,"error"));});
  await this.connection.start();await this.connection.invoke("Subscribe",[symbol]);this.isConnected=true;
 },
 async disconnect(){this.isConnected=false;if(this.connection){await this.connection.stop();this.connection=null;}},
 isFresh(){return !!this.lastTick&&Date.now()-this.lastTick.timestamp<CONFIG.SMC.validTickAgeMs}
};