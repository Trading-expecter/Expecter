const API={
  connection:null,isConnected:false,lastTick:null,lastError:null,
  async request(url){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),CONFIG.API.requestTimeoutMs);
    try{
      const response=await fetch(url,{cache:"no-store",signal:controller.signal,headers:{Accept:"application/json"}});
      if(!response.ok){
        let detail="";try{const j=await response.json();detail=j.message||j.error||"";}catch(_){}
        throw new Error(`HTTP ${response.status}${detail?": "+detail:""}`);
      }
      return await response.json();
    }catch(e){
      if(e.name==="AbortError")throw new Error("Tiempo de espera agotado al consultar el proveedor");
      if(e instanceof TypeError)throw new Error("No se pudo acceder al servidor (red, DNS o CORS). Comprueba https://biquote.io/health");
      throw e;
    }finally{clearTimeout(timer);}
  },
  async health(){
    const data=await this.request(`${CONFIG.API.baseUrl}/health`);
    return data;
  },
  async fetchOHLC(symbol,interval,limit=200){
    const url=`${CONFIG.API.baseUrl}/api/${encodeURIComponent(symbol)}/ohlc?interval=${encodeURIComponent(interval)}&limit=${limit}`;
    const payload=await this.request(url);
    const source=Array.isArray(payload)?payload:payload?.bars;
    if(!Array.isArray(source)||!source.length)throw new Error("El endpoint respondió, pero no contiene el arreglo bars esperado");
    const rows=source.map(x=>({
      time:Utils.parseTime(x.openTime??x.time),
      open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close),
      volume:Number(x.volume??0),tickVolume:Number(x.tickVolume??0),isOpen:Boolean(x.isOpen)
    })).filter(x=>Number.isFinite(x.time)&&[x.open,x.high,x.low,x.close].every(Number.isFinite)&&x.high>=x.low&&x.high>=Math.max(x.open,x.close)&&x.low<=Math.min(x.open,x.close));
    rows.sort((a,b)=>a.time-b.time);
    const closed=CONFIG.SMC.requireClosedBars?rows.filter(x=>!x.isOpen):rows;
    if(closed.length<30)throw new Error(`Historial insuficiente: ${closed.length} velas cerradas`);
    return closed;
  },
  normalizeTick(t){
    if(!t||t.symbol!==CONFIG.API.symbol)throw new Error("Tick recibido para un símbolo distinto");
    const bid=Number(t.bid),ask=Number(t.ask),mid=Number(t.mid);
    const price=Number.isFinite(mid)&&mid>0?mid:(bid>0&&ask>0?(bid+ask)/2:NaN);
    const stamp=Utils.parseTime(t.timestamp);
    if(!Number.isFinite(price)||price<=0)throw new Error("Cotización inválida del proveedor");
    if(!Number.isFinite(stamp))throw new Error("Timestamp de cotización inválido");
    const age=(Date.now()/1000)-stamp;
    if(age>CONFIG.SMC.maxQuoteAgeSeconds||age< -30)throw new Error(`Cotización vencida o con reloj incorrecto (${Math.round(age)} s)`);
    return {symbol:t.symbol,bid,ask,mid:price,timestamp:stamp*1000,ageSeconds:Math.max(0,age),source:t.source||"Biquote"};
  },
  async connect(onTick){
    if(typeof signalR==="undefined")throw new Error("No cargó la biblioteca SignalR. Revisa conexión al CDN.");
    if(this.connection)await this.disconnect();
    const connection=new signalR.HubConnectionBuilder().withUrl(CONFIG.API.hubUrl).withAutomaticReconnect([0,2000,5000,10000,20000]).configureLogging(signalR.LogLevel.Warning).build();
    this.connection=connection;
    connection.on("ReceiveTick",raw=>{
      try{const tick=this.normalizeTick(raw);this.lastTick=tick;this.isConnected=true;onTick(tick);}
      catch(e){UI.log("Tick descartado: "+Utils.escapeError(e),"warning");}
    });
    connection.onreconnecting(()=>{this.isConnected=false;UI.setConnectionStatus(false,"RECONECTANDO");UI.wait("Conexión interrumpida. Señales bloqueadas.");});
    connection.onreconnected(async()=>{
      try{await connection.invoke("Subscribe",[CONFIG.API.symbol]);const raw=await connection.invoke("GetLatestTick",CONFIG.API.symbol);const tick=this.normalizeTick(raw);this.lastTick=tick;this.isConnected=true;onTick(tick);UI.log("Feed restablecido y suscripción renovada.","success");}
      catch(e){this.isConnected=false;UI.log("No se pudo revalidar el feed: "+Utils.escapeError(e),"error");}
    });
    connection.onclose(e=>{this.isConnected=false;UI.setConnectionStatus(false,"DESCONECTADO");if(e)UI.log("SignalR cerrado: "+Utils.escapeError(e),"error");});
    await connection.start();
    await connection.invoke("Subscribe",[CONFIG.API.symbol]);
    const raw=await connection.invoke("GetLatestTick",CONFIG.API.symbol);
    const tick=this.normalizeTick(raw);
    this.lastTick=tick;this.isConnected=true;onTick(tick);
    return tick;
  },
  async disconnect(){
    this.isConnected=false;this.lastTick=null;
    if(this.connection){const c=this.connection;this.connection=null;try{await c.stop();}catch(_){}}
  },
  isFresh(){
    return this.isConnected&&!!this.lastTick&&(Date.now()-this.lastTick.timestamp)<CONFIG.SMC.maxTickAgeMs;
  }
};