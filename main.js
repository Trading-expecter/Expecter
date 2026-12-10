const Main={
  loading:false,lastSignalKey:null,
  async init(){
    UI.init();Chart.init("chart-canvas");Events.init();UI.wait("Validando conexión y cargando historial multi-temporal…");
    UI.log("Expecter 3.0: auditoría multi-temporal iniciada.");
    if("Notification"in window&&Notification.permission==="default")Notification.requestPermission().catch(()=>{});
    await this.loadAll();
    try{
      const tick=await API.connect(t=>this.onTick(t));
      UI.setConnectionStatus(true,"FEED ACTIVO");DataStore.setQuote(tick);UI.renderQuote(tick);
      UI.log("SignalR conectado; suscripción XAUUSD validada con GetLatestTick.","success");
      this.evaluate();
    }catch(e){
      API.isConnected=false;UI.setConnectionStatus(false,"SIN DATOS");UI.wait("SIN FEED VERIFICABLE. Señales bloqueadas.");
      UI.log("No se pudo conectar al feed: "+Utils.escapeError(e),"error");
    }
  },
  async loadAll(){
    this.loading=true;const tfs=["H1","M30","M15","M5"];
    const results=await Promise.all(tfs.map(async tf=>{
      try{
        const rows=await API.fetchOHLC(CONFIG.API.symbol,CONFIG.TIMEFRAMES[tf],CONFIG.API.historyLimit[tf]);
        DataStore.setSeries(tf,rows);UI.log(`${tf}: ${rows.length} velas cerradas recibidas.`,"success");return {tf,ok:true};
      }catch(e){DataStore.setSeries(tf,[]);UI.log(`${tf}: ${Utils.escapeError(e)}`,"error");return {tf,ok:false,error:e};}
    }));
    this.loading=false;
    const failed=results.filter(x=>!x.ok);
    if(failed.length){UI.wait("Faltan datos de una o más temporalidades. NO TRADE.");UI.el["audit-state"].textContent="DATOS INCOMPLETOS";}
    this.draw();
    return failed.length===0;
  },
  draw(){Chart.draw(DataStore.chartRows());UI.el["chart-empty"].style.display=DataStore.chartRows().length?"none":"grid";},
  onTick(tick){
    DataStore.setQuote(tick);UI.renderQuote(tick);this.draw();this.evaluate();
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
      if(key!==this.lastSignalKey){this.lastSignalKey=key;UI.log("Setup técnico detectado. Confirmar manualmente; no se ejecutan órdenes.","warning");Alerts.notify("EXPECTER · Setup XAUUSD",`${audit.setup.side} · Entrada ${Utils.price(audit.setup.entry)} · SL ${Utils.price(audit.setup.sl)}`,key);}
    }else UI.wait("Sin confluencia completa. NO TRADE. "+(audit.notes[0]||"Esperando confirmación."));
  },
  async changeTimeframe(tf){
    if(!CONFIG.TIMEFRAMES[tf])return;DataStore.setTimeframe(tf);this.draw();
    if(DataStore.get(tf).length){UI.log("Gráfico cambiado a "+tf+".");return;}
    UI.wait("Temporalidad sin historial. Recargando datos…");await this.loadAll();this.evaluate();
  }
};
document.addEventListener("DOMContentLoaded",()=>Main.init());