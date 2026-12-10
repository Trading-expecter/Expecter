const UI={
  el:{},
  init(){
    ["signal-badge","signal-reason","val-entry","val-sl","val-tp1","val-tp2","val-rr","val-price","console-output","conn-status","last-price","last-update","chart-meta","chart-empty","ctx-h1","ctx-zone","ctx-structure","ctx-liquidity","ctx-fvg","ctx-fib","audit-state","audit-h1","audit-m30","audit-m15","audit-m5","audit-notes"].forEach(id=>this.el[id]=document.getElementById(id));
  },
  setConnectionStatus(on,label){
    const e=this.el["conn-status"];e.className="status "+(on?"online":"offline");e.querySelector("span").textContent=label||(on?"CONECTADO":"SIN DATOS");
  },
  log(msg,type=""){
    const e=document.createElement("div");e.className="log-line "+(type?"log-"+type:"");
    e.innerHTML=`<span class="log-time">[${Utils.time(Date.now())}]</span>${Utils.logSafe(msg)}`;
    this.el["console-output"].prepend(e);while(this.el["console-output"].children.length>70)this.el["console-output"].lastChild.remove();
  },
  wait(reason){
    this.el["signal-badge"].className="signal-badge";this.el["signal-badge"].textContent="NO TRADE";this.el["signal-reason"].textContent=reason;
    ["entry","sl","tp1","tp2","rr"].forEach(k=>this.el["val-"+k].textContent="--");
  },
  renderQuote(q,mode="signalr"){
    this.el["last-price"].textContent=Utils.price(q?.mid);this.el["val-price"].textContent=Utils.price(q?.mid);
    this.el["last-update"].textContent=q?Utils.dateTime(q.timestamp):"--";
    this.el["chart-meta"].textContent=q?(mode==="rest"?`REST respaldo · 1 s · ${q.source}`:`EN VIVO · ${q.source} · ${Math.round(q.ageSeconds)} s`):"Sin cotización";
  },
  renderAudit(a){
    this.el["ctx-h1"].textContent=a.trend.label;this.el["ctx-zone"].textContent=a.zone.label;this.el["ctx-structure"].textContent=a.structure.label;
    this.el["ctx-liquidity"].textContent=a.liquidity.label;this.el["ctx-fvg"].textContent=a.fvg.label;
    this.el["ctx-fib"].textContent=a.fib?`50% ${Utils.price(a.fib.mid)} · 61.8% ${Utils.price(a.fib["618"])}`:"No disponible";
    this.el["audit-h1"].textContent=a.trend.label;this.el["audit-m30"].textContent=a.zone.label;this.el["audit-m15"].textContent=a.structure.label;
    this.el["audit-m5"].textContent=a.confirm.label;this.el["audit-notes"].textContent=a.notes.length?a.notes.join(" · "):"Confluencias técnicas alineadas; revisar spread, noticias y riesgo antes de operar.";
    this.el["audit-state"].textContent=a.setup?"SETUP DETECTADO":"FALTAN CONFLUENCIAS";
  },
  signal(s){
    const b=this.el["signal-badge"];b.className="signal-badge "+(s.side==="BUY"?"buy":"sell");b.textContent=s.side==="BUY"?"COMPRA":"VENTA";
    this.el["signal-reason"].textContent=s.reason;this.el["val-entry"].textContent=Utils.price(s.entry);this.el["val-sl"].textContent=Utils.price(s.sl);
    this.el["val-tp1"].textContent=Utils.price(s.tp1);this.el["val-tp2"].textContent=Utils.price(s.tp2);this.el["val-rr"].textContent="1:"+s.rr.toFixed(2);
  }
};
