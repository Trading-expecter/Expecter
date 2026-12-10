const API={
  connection:null,
  isConnected:false,
  mode:"offline",
  lastTick:null,
  lastError:null,
  onTickHandler:null,
  pollingTimer:null,
  pollingBusy:false,
  pollDelay:CONFIG.API.restPollMs,

  async request(url){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),CONFIG.API.requestTimeoutMs);
    try{
      const response=await fetch(url,{cache:"no-store",signal:controller.signal,headers:{Accept:"application/json"}});
      if(!response.ok){
        let detail="";
        try{const j=await response.json();detail=j.message||j.error||"";}catch(_){}
        const retry=response.headers?.get?.("Retry-After");
        throw new Error(`HTTP ${response.status}${detail?": "+detail:""}${retry?` (reintentar en ${retry}s)`:""}`);
      }
      return await response.json();
    }catch(e){
      if(e.name==="AbortError")throw new Error("Tiempo de espera agotado al consultar el proveedor");
      if(e instanceof TypeError)throw new Error("No se pudo acceder al servidor (red, DNS o CORS). Comprueba https://biquote.io/health");
      throw e;
    }finally{clearTimeout(timer);}
  },

  async health(){return this.request(`${CONFIG.API.baseUrl}/health`);},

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
    if(!t||String(t.symbol||"").toUpperCase()!==CONFIG.API.symbol)throw new Error("Tick recibido para un símbolo distinto");
    const bid=Number(t.bid),ask=Number(t.ask),mid=Number(t.mid);
    const price=Number.isFinite(mid)&&mid>0?mid:(bid>0&&ask>0?(bid+ask)/2:NaN);
    const stamp=Utils.parseTime(t.timestamp??t.lastQuoteAt);
    if(!Number.isFinite(price)||price<=0)throw new Error("Cotización inválida del proveedor");
    if(!Number.isFinite(stamp))throw new Error("Timestamp de cotización inválido");
    const computedAge=(Date.now()/1000)-stamp;
    const reportedAge=Number(t.quoteAgeSeconds);
    const age=Number.isFinite(reportedAge)?Math.max(computedAge,reportedAge):computedAge;
    if(age>CONFIG.SMC.maxQuoteAgeSeconds||age< -30)throw new Error(`Cotización vencida o con reloj incorrecto (${Math.round(age)} s)`);
    return {
      symbol:CONFIG.API.symbol,bid:Number.isFinite(bid)?bid:null,ask:Number.isFinite(ask)?ask:null,
      mid:price,timestamp:stamp*1000,ageSeconds:Math.max(0,age),source:t.source||"Biquote",
      marketState:String(t.marketState||"open").toLowerCase(),stale:t.stale===true
    };
  },

  acceptTick(raw,onTick){
    const tick=this.normalizeTick(raw);
    this.lastTick=tick;
    this.isConnected=this.quoteIsFresh(tick);
    if(typeof onTick==="function")onTick(tick);
    return tick;
  },

  async connectSignalR(skipNegotiation,onTick){
    if(typeof signalR==="undefined")throw new Error("No cargó la biblioteca SignalR del CDN");
    const options=skipNegotiation
      ? {transport:signalR.HttpTransportType.WebSockets,skipNegotiation:true}
      : {};
    const builder=new signalR.HubConnectionBuilder()
      .withUrl(CONFIG.API.hubUrl,options)
      .withAutomaticReconnect([0,2000,5000,10000,20000])
      .configureLogging(signalR.LogLevel.Warning);
    const connection=builder.build();
    this.connection=connection;
    this.mode="connecting";

    connection.on("ReceiveTick",raw=>{
      try{
        const tick=this.acceptTick(raw,onTick);
        if(this.isConnected)UI.setConnectionStatus(true,"FEED ACTIVO");
      }catch(e){UI.log("Tick SignalR descartado: "+Utils.escapeError(e),"warning");}
    });
    connection.onreconnecting(()=>{
      if(this.mode!=="signalr")return;
      this.isConnected=false;
      UI.setConnectionStatus(false,"RECONECTANDO");
      UI.wait("Conexión interrumpida. Señales bloqueadas hasta recibir otra cotización.");
      UI.log("SignalR perdió conexión; intentando reconectar…","warning");
    });
    connection.onreconnected(async()=>{
      if(this.mode!=="signalr")return;
      try{
        await connection.invoke("Subscribe",[CONFIG.API.symbol]);
        const raw=await connection.invoke("GetLatestTick",CONFIG.API.symbol);
        this.acceptTick(raw,onTick);
        UI.setConnectionStatus(this.isFresh(),"FEED ACTIVO");
        UI.log("SignalR reconectado; suscripción XAUUSD renovada.","success");
      }catch(e){
        UI.log("No se pudo renovar SignalR; activando respaldo REST: "+Utils.escapeError(e),"error");
        this.startRestPolling(onTick);
      }
    });
    connection.onclose(e=>{
      if(this.mode==="signalr"){
        UI.log("SignalR se cerró; activando respaldo REST"+(e?": "+Utils.escapeError(e):"."),"warning");
        this.startRestPolling(onTick);
      }
    });

    try{
      await connection.start();
      await connection.invoke("Subscribe",[CONFIG.API.symbol]);
      const raw=await connection.invoke("GetLatestTick",CONFIG.API.symbol);
      const tick=this.normalizeTick(raw);
      this.mode="signalr";
      this.lastTick=tick;
      this.isConnected=this.quoteIsFresh(tick);
      if(typeof onTick==="function")onTick(tick);
      if(!this.isConnected)throw new Error("SignalR conectó, pero la cotización no está fresca o el mercado está cerrado");
      return tick;
    }catch(e){
      this.mode="connecting";
      this.connection=null;
      try{await connection.stop();}catch(_){}
      throw e;
    }
  },

  clearPolling(){
    if(this.pollingTimer){clearTimeout(this.pollingTimer);this.pollingTimer=null;}
    this.pollingBusy=false;
  },

  async startRestPolling(onTick){
    this.mode="rest";
    this.isConnected=false;
    const previousConnection=this.connection;
    this.connection=null;
    if(previousConnection){try{await previousConnection.stop();}catch(_){}}
    this.clearPolling();
    this.pollDelay=CONFIG.API.restPollMs;
    const readOnce=async()=>{
      const url=`${CONFIG.API.baseUrl}/api/${encodeURIComponent(CONFIG.API.symbol)}?allowStale=false`;
      const raw=await this.request(url);
      const tick=this.acceptTick(raw,onTick);
      if(tick.marketState!=="open"||tick.stale){
        this.isConnected=false;
        UI.setConnectionStatus(false,"MERCADO CERRADO");
        UI.wait("El proveedor indica mercado cerrado o cotización marcada como antigua. NO TRADE.");
      }else{
        this.isConnected=this.quoteIsFresh(tick);
        UI.setConnectionStatus(this.isConnected,this.isConnected?"REST ACTIVO":"REST SIN DATOS");
      }
      return tick;
    };
    const poll=async()=>{
      if(this.pollingBusy||this.mode!=="rest")return;
      this.pollingBusy=true;
      try{
        await readOnce();
        this.pollDelay=CONFIG.API.restPollMs;
        this.lastError=null;
      }catch(e){
        this.isConnected=false;
        UI.setConnectionStatus(false,"REST SIN DATOS");
        UI.wait("No hay cotización REST fresca. Las señales permanecen bloqueadas.");
        const message=Utils.escapeError(e);
        if(message!==this.lastError){UI.log("Respaldo REST: "+message,"error");this.lastError=message;}
        this.pollDelay=Math.min(CONFIG.API.restMaxBackoffMs,Math.max(CONFIG.API.restPollMs,this.pollDelay*2));
      }finally{
        this.pollingBusy=false;
        if(this.mode==="rest")this.pollingTimer=setTimeout(poll,this.pollDelay);
      }
    };
    await poll();
    return this.lastTick;
  },

  async connect(onTick){
    this.onTickHandler=onTick;
    this.clearPolling();
    this.lastTick=null;
    this.isConnected=false;
    const errors=[];
    if(typeof signalR!=="undefined"){
      try{
        UI.log("Probando SignalR directo por WebSocket (sin negociación HTTP)…");
        return await this.connectSignalR(true,onTick);
      }catch(e){errors.push("WebSocket directo: "+Utils.escapeError(e));UI.log(errors[errors.length-1],"warning");}
      try{
        UI.log("Probando SignalR con negociación estándar…");
        return await this.connectSignalR(false,onTick);
      }catch(e){errors.push("Negociación SignalR: "+Utils.escapeError(e));UI.log(errors[errors.length-1],"warning");}
    }else{
      errors.push("Biblioteca SignalR no disponible");
    }
    UI.log("SignalR no está disponible. Se activa cotización REST de respaldo cada 5 segundos.","warning");
    if(errors.length)UI.log(errors.join(" | "),"warning");
    return this.startRestPolling(onTick);
  },

  async disconnect(){
    this.mode="offline";
    this.isConnected=false;
    this.lastTick=null;
    this.clearPolling();
    if(this.connection){const c=this.connection;this.connection=null;try{await c.stop();}catch(_){}}
  },

  quoteIsFresh(t=this.lastTick){
    return !!t&&t.marketState==="open"&&!t.stale&&
      (Date.now()-t.timestamp)<=CONFIG.SMC.maxTickAgeMs&&
      ((Date.now()-t.timestamp)/1000)<=CONFIG.SMC.maxQuoteAgeSeconds;
  },

  isFresh(){return this.isConnected&&this.quoteIsFresh(this.lastTick);}
};
