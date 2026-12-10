const Main={
  loading:false,lastSignalKey:null,lastAudit:null,historyTimer:null,staleTimer:null,
  async init(){
    UI.init();Chart.init("chart-canvas");Events.init();UI.wait("Validando conexión y cargando historial multi-temporal…");
    UI.log("Expecter 3.2: gráfico interactivo y flujo de ticks.");
    if("Notification"in window&&Notification.permission==="default")Notification.requestPermission().catch(()=>{});
    await this.loadAll(false);this.startHistoryRefresh();this.startFreshnessMonitor();
    try{
      const tick=await API.connect(t=>this.onTick(t));
      if(tick&&API.isFresh()){
        UI.setConnectionStatus(true,API.mode==="rest"?"REST · 1 S":"EN VIVO");
        DataStore.setQuote(tick);UI.renderQuote(tick,API.mode);UI.log(API.mode==="rest"?"Cotización verificada por REST cada 1 segundo; es respaldo con retardo potencial.":"SignalR activo: ticks en vivo y velas cerradas suscritas.","success");
        this.evaluate();
      }else{UI.setConnectionStatus(false,"SIN DATOS");UI.wait("No se recibió cotización fresca. NO TRADE.");}
    }catch(e){API.isConnected=false;UI.setConnectionStatus(false,"SIN DATOS");UI.wait("SIN COTIZACIÓN VERIFICABLE. NO TRADE.");UI.log("No se pudo iniciar el feed: "+Utils.escapeError(e),"error");}
  },
  startHistoryRefresh(){
    if(this.historyTimer)clearInterval(this.historyTimer);
    this.historyTimer=setInterval(()=>{if(!this.loading)this.loadAll(true);},CONFIG.SMC.historyRefreshMs);
  },
  startFreshnessMonitor(){
    if(this.staleTimer)clearInterval(this.staleTimer);
    this.staleTimer=setInterval(()=>{
      if(API.lastTick&&!API.isFresh()){
        API.isConnected=false;this.lastAudit=null;this.draw();UI.setConnectionStatus(false,API.mode==="rest"?"REST SIN DATOS":"SIN DATOS");
        UI.wait("No llega una cotización nueva dentro del límite de frescura. NO TRADE.");
      }
    },1000);
  },
  async loadAll(silent=false){
    this.loading=true;const tfs=["H1","M30","M15","M5"];
    const results=await Promise.all(tfs.map(async tf=>{
      try{const rows=await API.fetchOHLC(CONFIG.API.symbol,CONFIG.TIMEFRAMES[tf],CONFIG.API.historyLimit[tf]);DataStore.setSeries(tf,rows);if(!silent)UI.log(`${tf}: ${rows.length} velas cerradas recibidas.`,"success");return {tf,ok:true};}
      catch(e){if(!DataStore.get(tf).length)DataStore.setSeries(tf,[]);if(!silent)UI.log(`${tf}: ${Utils.escapeError(e)}`,"error");return {tf,ok:false,error:e};}
    }));
    this.loading=false;const failed=results.filter(x=>!x.ok);
    if(failed.length){UI.wait("Faltan datos de una o más temporalidades. NO TRADE.");UI.el["audit-state"].textContent="DATOS INCOMPLETOS";}
    this.draw();
    if(!silent&&failed.length===0)UI.log("Historial H1/M30/M15/M5 sincronizado.","success");
    if(silent&&failed.length)UI.log("No se pudo actualizar el historial: "+failed.map(x=>x.tf).join(", "),"warning");
    if(API.isFresh())this.evaluate();return failed.length===0;
  },
  draw(){Chart.draw(DataStore.chartRows());UI.el["chart-empty"].style.display=DataStore.chartRows().length?"none":"grid";},
  onTick(tick){
    DataStore.setQuote(tick);UI.renderQuote(tick,API.mode);this.draw();
    const fresh=API.isFresh();UI.setConnectionStatus(fresh,API.mode==="rest"?(fresh?"REST · 1 S":"REST SIN DATOS"):(fresh?"EN VIVO":"SIN DATOS"));
    if(fresh)this.evaluate();else UI.wait("Cotización cerrada, vencida o no verificable. NO TRADE.");
  },
  onCandle(result){
    if(result.added&&Chart.offsetFromRight>0)Chart.offsetFromRight=Math.min(Chart.offsetFromRight+1,Math.max(0,DataStore.chartRows().length-1));
    if(result.tf===DataStore.timeframe)this.draw();
    if(API.isFresh())this.evaluate();
  },
  evaluate(){
    if(this.loading)return;
    const missing=["H1","M30","M15","M5"].filter(tf=>DataStore.get(tf).length<30);
    if(missing.length){UI.wait("Historial incompleto: "+missing.join(", ")+". NO TRADE.");return;}
    if(!API.isFresh()){UI.wait("Cotización ausente o vencida. NO TRADE.");return;}
    const audit=Indicators.analyzeMulti(DataStore.series,DataStore.quote);this.lastAudit=audit;UI.renderAudit(audit);this.draw();
    if(audit.setup){
      UI.signal(audit.setup);
      const key=[audit.setup.side,audit.setup.entry.toFixed(2),DataStore.get("M15").slice(-1)[0].time].join("-");
      if(key!==this.lastSignalKey){this.lastSignalKey=key;UI.log("Setup técnico detectado. Confirmar manualmente; no se ejecutan órdenes.","warning");Alerts.notify("EXPECTER · Setup XAUUSD",`${audit.setup.side} · Entrada ${Utils.price(audit.setup.entry)} · SL ${Utils.price(audit.setup.sl)}`,key);}
    }else UI.wait("Sin confluencia completa. NO TRADE. "+(audit.notes[0]||"Esperando confirmación."));
  },
  async changeTimeframe(tf){
    if(!CONFIG.TIMEFRAMES[tf])return;DataStore.setTimeframe(tf);Chart.goLive();this.draw();
    if(DataStore.get(tf).length){UI.log("Gráfico cambiado a "+tf+".");return;}
    UI.wait("Temporalidad sin historial. Recargando datos…");await this.loadAll(false);this.evaluate();
  }
};
document.addEventListener("DOMContentLoaded",()=>Main.init());
