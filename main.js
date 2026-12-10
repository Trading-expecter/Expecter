const Main={
 async init(){
  UI.init();Chart.init("chart-canvas");Events.init();UI.wait("Conectando con el proveedor de datos reales…");
  if("Notification"in window&&Notification.permission==="default")Notification.requestPermission().catch(()=>{});
  await this.load();
  try{await API.connect(CONFIG.API.symbol,tick=>this.onTick(tick));UI.setConnectionStatus(true);UI.log("Feed en tiempo real conectado.","success");this.evaluate();}
  catch(e){UI.setConnectionStatus(false);UI.wait("SIN CONEXIÓN EN VIVO. Las señales están deshabilitadas.");UI.log("No se pudo conectar al feed: "+e.message,"error");}
 },
 async load(){
  try{UI.log("Solicitando historial real "+DataStore.timeframe+"…");const rows=await API.fetchOHLC(CONFIG.API.symbol,CONFIG.TIMEFRAMES[DataStore.timeframe],CONFIG.API.historyLimit);if(rows.length<20)throw new Error("Historial insuficiente para analizar");DataStore.setCandles(rows);Chart.draw(DataStore.candles);UI.render(DataStore.candles,Indicators.analyze(DataStore.candles),false);UI.log(`Historial recibido: ${rows.length} velas.`,"success");}
  catch(e){DataStore.setCandles([]);Chart.draw([]);UI.wait("No hay historial verificable. Revisa el proveedor/API.");UI.log(e.message,"error");}
 },
 onTick(tick){DataStore.updateTick(tick);Chart.draw(DataStore.candles);this.evaluate();},
 evaluate(){
  const c=DataStore.candles;if(!API.isConnected||!API.isFresh()){UI.wait("Feed sin tick reciente. No se emiten señales.");return;}
  if(c.length<20){UI.wait("Esperando suficientes velas reales.");return;}
  const stats=Indicators.analyze(c);UI.render(c,stats,true);
  if(stats.setup&&stats.setup.rr>=CONFIG.SMC.minRR){UI.signal(stats.setup);UI.log("Setup detectado: "+stats.setup.side+" · confirmar manualmente.","warning");}
  else UI.wait("Sin confluencia completa. NO TRADE.");
 },
 async changeTimeframe(tf){DataStore.setTimeframe(tf);UI.wait("Cargando "+tf+"…");await this.load();},
};
document.addEventListener("DOMContentLoaded",()=>Main.init());