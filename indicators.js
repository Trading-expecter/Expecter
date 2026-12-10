const Indicators={
  trend(bars){
    if(bars.length<55)return {bias:"NEUTRAL",label:"Datos H1 insuficientes"};
    const fast=Utils.sma(bars,20),slow=Utils.sma(bars,50),last=bars[bars.length-1].close;
    if(fast>slow&&last>fast)return {bias:"BULL",label:"Alcista (SMA20 > SMA50)"};
    if(fast<slow&&last<fast)return {bias:"BEAR",label:"Bajista (SMA20 < SMA50)"};
    return {bias:"NEUTRAL",label:"Mixta / lateral"};
  },
  pivots(bars,left=2,right=2){
    const highs=[],lows=[];
    for(let i=left;i<bars.length-right;i++){
      let isH=true,isL=true;
      for(let j=i-left;j<=i+right;j++){if(j===i)continue;if(bars[j].high>=bars[i].high)isH=false;if(bars[j].low<=bars[i].low)isL=false;}
      if(isH)highs.push({index:i,price:bars[i].high,time:bars[i].time});
      if(isL)lows.push({index:i,price:bars[i].low,time:bars[i].time});
    }
    return {highs,lows};
  },
  structure(bars){
    if(bars.length<30)return {direction:"NONE",label:"Datos insuficientes",lastHigh:null,lastLow:null};
    const p=this.pivots(bars),last=bars[bars.length-1],priorHigh=p.highs.filter(x=>x.index<bars.length-1).slice(-1)[0],priorLow=p.lows.filter(x=>x.index<bars.length-1).slice(-1)[0];
    if(priorHigh&&last.close>priorHigh.price)return {direction:"BULL",label:"BOS alcista por cierre",lastHigh:priorHigh,lastLow:priorLow};
    if(priorLow&&last.close<priorLow.price)return {direction:"BEAR",label:"BOS bajista por cierre",lastHigh:priorHigh,lastLow:priorLow};
    return {direction:"NONE",label:"Sin BOS confirmado",lastHigh:priorHigh,lastLow:priorLow};
  },
  liquidity(bars,lookback=CONFIG.SMC.swingLookback){
    if(bars.length<lookback+3)return {side:"NONE",label:"Datos insuficientes"};
    const last=bars[bars.length-1],window=bars.slice(-(lookback+1),-1);
    const high=Math.max(...window.map(x=>x.high)),low=Math.min(...window.map(x=>x.low));
    if(last.low<low&&last.close>low)return {side:"LOW",label:"Barrido de mínimos + recuperación",level:low};
    if(last.high>high&&last.close<high)return {side:"HIGH",label:"Barrido de máximos + rechazo",level:high};
    return {side:"NONE",label:"Sin barrido reciente",high,low};
  },
  fvg(bars){
    if(bars.length<3)return {side:"NONE",label:"Sin datos"};
    const a=bars[bars.length-3],c=bars[bars.length-1];
    if(c.low>a.high)return {side:"BULL",label:"FVG alcista",low:a.high,high:c.low};
    if(c.high<a.low)return {side:"BEAR",label:"FVG bajista",low:c.high,high:a.low};
    return {side:"NONE",label:"Sin FVG nuevo"};
  },
  fib(bars){
    const p=this.pivots(bars),h=p.highs.slice(-1)[0],l=p.lows.slice(-1)[0];
    if(!h||!l||h.index===l.index)return null;
    const top=Math.max(h.price,l.price),bottom=Math.min(h.price,l.price),range=top-bottom;
    return {top,bottom,mid:top-range*.5,618:top-range*.618,786:top-range*.786};
  },
  zone(bars){
    if(bars.length<25)return {label:"Datos insuficientes",near:false};
    const last=bars[bars.length-1],atr=Utils.atr(bars,14),p=this.pivots(bars),levels=[...p.highs.slice(-3).map(x=>x.price),...p.lows.slice(-3).map(x=>x.price)];
    if(!levels.length||!atr)return {label:"Sin zona clara",near:false};
    const nearest=levels.sort((a,b)=>Math.abs(a-last.close)-Math.abs(b-last.close))[0],distance=Math.abs(nearest-last.close);
    return {label:`Nivel ${Utils.price(nearest)} · ${distance<=atr*1.2?"cercano":"distante"}`,near:distance<=atr*1.2,level:nearest};
  },
  analyzeMulti(series,quote){
    const h1=series.H1||[],m30=series.M30||[],m15=series.M15||[],m5=series.M5||[];
    const trend=this.trend(h1),zone=this.zone(m30),structure=this.structure(m15),liquidity=this.liquidity(m15),fvg=this.fvg(m15),fib=this.fib(m15),confirm=this.structure(m5);
    const notes=[];
    if(trend.bias==="NEUTRAL")notes.push("H1 no ofrece dirección clara");
    if(!zone.near)notes.push("M30 no está cerca de un nivel relevante");
    if(structure.direction==="NONE")notes.push("M15 no confirma BOS");
    if(liquidity.side==="NONE")notes.push("M15 no confirma barrido de liquidez");
    if(fvg.side==="NONE")notes.push("No hay FVG reciente");
    let side=null;
    if(trend.bias==="BULL"&&structure.direction==="BULL"&&liquidity.side==="LOW"&&fvg.side==="BULL"&&confirm.direction==="BULL")side="BUY";
    if(trend.bias==="BEAR"&&structure.direction==="BEAR"&&liquidity.side==="HIGH"&&fvg.side==="BEAR"&&confirm.direction==="BEAR")side="SELL";
    if(!side&&confirm.direction==="NONE")notes.push("M5 todavía no confirma desplazamiento");
    let setup=null;
    if(side&&quote){
      const atr=Utils.atr(m15,14),last=m15[m15.length-1],entry=quote.mid;
      const structural=side==="BUY"?Math.min(last.low,liquidity.level??last.low):Math.max(last.high,liquidity.level??last.high);
      const buffer=Math.max(atr*.12,entry*.00015);
      const sl=side==="BUY"?structural-buffer:structural+buffer;
      const risk=Math.abs(entry-sl),tp1=side==="BUY"?entry+risk*2:entry-risk*2,tp2=side==="BUY"?entry+risk*3:entry-risk*3;
      const rr=Utils.rr(entry,sl,tp1);
      if(risk>0&&rr>=CONFIG.SMC.minRR&&((side==="BUY"&&sl<entry&&tp1>entry)||(side==="SELL"&&sl>entry&&tp1<entry))){
        setup={side,entry,sl,tp1,tp2,rr,reason:"Confluencia H1 + M30 + BOS M15 + barrido + FVG + BOS M5",invalid:"Cierre M15 contrario a la estructura o pérdida del nivel de invalidación."};
      }else notes.push("La relación riesgo/beneficio no cumple el mínimo");
    }
    return {trend,zone,structure,liquidity,fvg,fib,confirm,setup,notes};
  }
};
