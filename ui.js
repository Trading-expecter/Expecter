const UI={
 init(){this.el={};["signal-badge","signal-reason","val-entry","val-sl","val-tp1","val-tp2","val-rr","val-price","console-output","conn-status","last-price","last-update","chart-meta","chart-empty","ctx-h1","ctx-structure","ctx-liquidity","ctx-fvg"].forEach(id=>this.el[id]=document.getElementById(id));},
 setConnectionStatus(on){const e=this.el["conn-status"];e.className="status "+(on?"online":"offline");e.querySelector("span").textContent=on?"CONECTADO":"DESCONECTADO";},
 log(msg,type=""){const e=document.createElement("div");e.className="log-line "+(type?"log-"+type:"");e.innerHTML=`<span class="log-time">[${Utils.time(Date.now())}]</span>${Utils.logSafe(msg)}`;this.el["console-output"].prepend(e);while(this.el["console-output"].children.length>60)this.el["console-output"].lastChild.remove();},
 wait(reason){this.el["signal-badge"].className="signal-badge";this.el["signal-badge"].textContent="ESPERAR";this.el["signal-reason"].textContent=reason;["entry","sl","tp1","tp2","rr"].forEach(k=>this.el["val-"+k].textContent="--");},
 render(c,stats,connected){
  const last=c[c.length-1];this.el["chart-empty"].style.display=c.length?"none":"grid";this.el["last-price"].textContent=Utils.price(last?.close);this.el["val-price"].textContent=Utils.price(last?.close);this.el["last-update"].textContent=last?new Date(last.time*1000).toLocaleString("es-PY"):"--";
  this.el["chart-meta"].textContent=connected?"Feed en vivo activo":"Historial recibido · feed no confirmado";
  this.el["ctx-h1"].textContent=stats.trend;this.el["ctx-structure"].textContent=stats.structure;this.el["ctx-liquidity"].textContent=stats.liquidity;this.el["ctx-fvg"].textContent=stats.fvg;
 },
 signal(s){const b=this.el["signal-badge"];b.className="signal-badge "+(s.side==="BUY"?"buy":"sell");b.textContent=s.side==="BUY"?"COMPRA":"VENTA";this.el["signal-reason"].textContent=s.reason;this.el["val-entry"].textContent=Utils.price(s.entry);this.el["val-sl"].textContent=Utils.price(s.sl);this.el["val-tp1"].textContent=Utils.price(s.tp);this.el["val-tp2"].textContent="--";this.el["val-rr"].textContent="1:"+s.rr.toFixed(1);}
};