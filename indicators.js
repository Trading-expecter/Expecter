const Indicators={
 analyze(c){
  if(c.length<20)return {trend:"Datos insuficientes",structure:"Sin confirmar",liquidity:"--",fvg:"--",setup:null};
  const recent=c.slice(-40),last=c[c.length-1],prev=c[c.length-2];
  const highs=recent.slice(0,-3).map(x=>x.high),lows=recent.slice(0,-3).map(x=>x.low);
  const hi=Math.max(...highs),lo=Math.min(...lows),range=hi-lo;
  const ema=(arr,n)=>arr.slice(-n).reduce((s,x)=>s+x.close,0)/Math.min(n,arr.length);
  const trend=ema(c,20)>ema(c,50)?"Alcista":ema(c,20)<ema(c,50)?"Bajista":"Lateral";
  const bullish=last.close>prev.high&&last.close>last.open,bearish=last.close<prev.low&&last.close<last.open;
  const sweepLow=last.low<lo&&last.close>lo,sweepHigh=last.high>hi&&last.close<hi;
  const fvgBull=c.length>3&&c[c.length-1].low>c[c.length-3].high;
  const fvgBear=c.length>3&&c[c.length-1].high<c[c.length-3].low;
  let setup=null;
  if(sweepLow&&bullish&&fvgBull){const entry=(last.low+c[c.length-3].high)/2,sl=last.low-(range*.03),tp=entry+(entry-sl)*2;setup={side:"BUY",entry,sl,tp,rr:2,reason:"Barrido de mínimos + desplazamiento alcista + FVG"};}
  if(sweepHigh&&bearish&&fvgBear){const entry=(last.high+c[c.length-3].low)/2,sl=last.high+(range*.03),tp=entry-(sl-entry)*2;setup={side:"SELL",entry,sl,tp,rr:2,reason:"Barrido de máximos + desplazamiento bajista + FVG"};}
  return {trend,structure:bullish?"BOS alcista":bearish?"BOS bajista":"Sin ruptura confirmada",liquidity:sweepLow?"Barrido de mínimos":sweepHigh?"Barrido de máximos":"Sin barrido reciente",fvg:fvgBull?"FVG alcista":fvgBear?"FVG bajista":"No detectado",setup};
 }
};