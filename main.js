const Main={
  loading:false,lastSignalKey:null,historyTimer:null,
  async init(){
    UI.init();Chart.init("chart-canvas");Events.init();UI.wait("Validando conexión y cargando historial multi-temporal…");
    UI.log("Expecter 3.1: auditoría multi-temporal iniciada.");
    if("Notification"in window&&Notification.permission==="default")Notification.requestPermission().catch(()=>{});
    await this.loadAll(false);
    this.startHistoryRefresh();
    try{
      const tick=await API.connect(t=>this.onTick(t));
      if(tick&&API.isFresh()){
        UI.setConnectionStatus(true,API.mode==="rest"?"REST ACTIVO":"FEED ACTIVO");
        DataStore.setQuote(tick);UI.renderQuote(tick);
        UI.log(API.mode==="rest"?"Cotización XAUUSD verificada por REST; actualización automática cada 5 segundos.":"SignalR conectado por WebSocket; suscripción XAUUSD validada.","success");
        this.evaluate();
      }else{
        UI.setConnectionStatus(false,"SIN DATOS");
        UI.wait("No se recibió una cotización fresca. El respaldo seguirá reintentando; NO TRADE.");
      }
    }catch(e){
      API.isConnected=false;UI.setConnectionStatus(false,"SIN DATOS");UI.wait("SIN COTIZACIÓN VERIFICABLE. Señales bloqueadas.");
      UI.log("No se pudo iniciar el feed: "+Utils.escapeError(e),"error");
    }
  },
  startHistoryRefresh(){
    if(this.historyTimer)clearInterval(this.historyTimer);
    this.historyTimer=setInterval(()=>{
      if(!this.loading)this.loadAll(true);
    },CONFIG.SMC.historyRefreshMs);
  },
  async loadAll(silent=false){
    this.loading=true;const tfs=["H1","M30","M15","M5"];
    const results=await Promise.all(tfs.map(async tf=>{
      try{
        const rows=await API.fetchOHLC(CONFIG.API.symbol,CONFIG.TIMEFRAMES[tf],CONFIG.API.historyLimit[tf]);
        DataStore.setSeries(tf,rows);
        if(!silent)UI.log(`${tf}: ${rows.length} velas cerradas recibidas.`,"success");
        return {tf,ok:true};
      }catch(e){
        DataStore.setSeries(tf,[]);
        if(!silent)UI.log(`${tf}: ${Utils.escapeError(e)}`,"error");
        return {tf,ok:false,error:e};
      }
    }));
    this.loading=false;
    const failed=results.filter(x=>!x.ok);
    if(failed.length){
      UI.wait("Faltan datos de una o más temporalidades. NO TRADE.");
      UI.el["audit-state"].textContent="DATOS INCOMPLETOS";
    }
    this.draw();
    if(!silent&&failed.length===0)UI.log("Historial H1/M30/M15/M5 listo. Se actualizará cada minuto.","success");
    if(silent&&failed.length)UI.log("No se pudo actualizar el historial: "+failed.map(x=>x.tf).join(", "),"warning");
    if(API.isFresh())this.evaluate();
    return failed.length===0;
  },
  draw(){Chart.draw(DataStore.chartRows());UI.el["chart-empty"].style.display=DataStore.chartRows().length?"none":"grid";},
  onTick(tick){
    DataStore.setQuote(tick);UI.renderQuote(tick);
    const fresh=API.isFresh();
    UI.setConnectionStatus(fresh,API.mode==="rest"?(fresh?"REST ACTIVO":"REST SIN DATOS"):(fresh?"FEED ACTIVO":"SIN DATOS"));
    this.draw();
    if(fresh)this.evaluate();
    else UI.wait("Cotización cerrada, vencida o no verificable. NO TRADE.");
  },
  evaluate(){
    if(this.loading)return;
    const missing=["H1","M30","M15","M5"].filter(tf=>DataStore.get(tf).length<30);
    if(missing.length){UI.wait("Historial incompleto: "+missing.join(", ")+". NO TRADE.");return;}
    if(!API.isFresh()){UI.wait("Cotización ausente o vencida. NO TRADE.");return;}
    const audit=Indicators.analyzeMulti(DataStore.series,DataStore.quote);UI.renderAudit(audit);
    if(audit.setup){
      UI.signal(audit.setup);
      const key=[audit.setup.side,audit.setup.entry.toFixed(2),DataStore.get("M15").slice(-1)[0].time].join("-");
      if(key!==this.lastSignalKey){
        this.lastSignalKey=key;
        UI.log("Setup técnico detectado. Confirmar manualmente; no se ejecutan órdenes.","warning");
        Alerts.notify("EXPECTER · Setup XAUUSD",`${audit.setup.side} · Entrada ${Utils.price(audit.setup.entry)} · SL ${Utils.price(audit.setup.sl)}`,key);
      }
    }else UI.wait("Sin confluencia completa. NO TRADE. "+(audit.notes[0]||"Esperando confirmación."));
  },
  async changeTimeframe(tf){
    if(!CONFIG.TIMEFRAMES[tf])return;DataStore.setTimeframe(tf);this.draw();
    if(DataStore.get(tf).length){UI.log("Gráfico cambiado a "+tf+".");return;}
    UI.wait("Temporalidad sin historial. Recargando datos…");await this.loadAll(false);this.evaluate();
  }
};
document.addEventListener("DOMContentLoaded",()=>Main.init());
