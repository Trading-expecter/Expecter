const DataStore={
  series:{H1:[],M30:[],M15:[],M5:[]},
  liveCandles:{H1:null,M30:null,M15:null,M5:null},
  timeframe:CONFIG.APP.defaultTimeframe,
  quote:null,
  setSeries(tf,rows){
    this.series[tf]=rows.slice().sort((a,b)=>a.time-b.time);
    const live=this.liveCandles[tf];
    if(live&&this.series[tf].length&&live.time<=this.series[tf][this.series[tf].length-1].time)this.liveCandles[tf]=null;
    if(this.quote)this.updateLiveCandle(tf,this.quote);
  },
  get(tf){return this.series[tf]||[];},
  setQuote(tick){this.quote=tick;Object.keys(CONFIG.TIMEFRAMES).forEach(tf=>this.updateLiveCandle(tf,tick));},
  updateLiveCandle(tf,tick){
    const seconds=Utils.interval(tf),stamp=Math.floor(tick.timestamp/1000),bucket=Math.floor(stamp/seconds)*seconds;
    const closed=this.get(tf),current=this.liveCandles[tf];
    if(current&&current.time===bucket){
      current.high=Math.max(current.high,tick.mid);current.low=Math.min(current.low,tick.mid);current.close=tick.mid;return;
    }
    if(current&&bucket<current.time)return;
    if(current&&bucket>current.time){
      const completed={...current,isOpen:false};this.upsertClosedCandle(tf,completed,false);
    }
    const last=this.get(tf).slice(-1)[0];
    if(last&&bucket<=last.time){this.liveCandles[tf]=null;return;}
    this.liveCandles[tf]={time:bucket,open:tick.mid,high:tick.mid,low:tick.mid,close:tick.mid,volume:0,tickVolume:0,isOpen:true};
  },
  upsertClosedCandle(tf,candle,fromServer=true){
    if(!this.series[tf])return false;
    const rows=this.series[tf],index=rows.findIndex(x=>x.time===candle.time);
    const clean={...candle,isOpen:false};
    if(index>=0)rows[index]=clean;
    else{rows.push(clean);rows.sort((a,b)=>a.time-b.time);}
    if(rows.length>CONFIG.API.historyLimit[tf])rows.splice(0,rows.length-CONFIG.API.historyLimit[tf]);
    const live=this.liveCandles[tf];
    if(live&&live.time===clean.time)this.liveCandles[tf]=null;
    if(fromServer&&live&&live.time<clean.time)this.liveCandles[tf]=null;
    return index<0;
  },
  addClosedCandle(interval,c){
    const tf=Object.keys(CONFIG.TIMEFRAMES).find(key=>CONFIG.TIMEFRAMES[key]===interval);
    if(!tf||String(c.symbol||CONFIG.API.symbol).toUpperCase()!==CONFIG.API.symbol)return null;
    const candle={time:Utils.parseTime(c.openTime??c.time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close),volume:Number(c.volume??0),tickVolume:Number(c.tickVolume??0),isOpen:false};
    if(!Number.isFinite(candle.time)||![candle.open,candle.high,candle.low,candle.close].every(Number.isFinite))return null;
    const added=this.upsertClosedCandle(tf,candle,true);
    return {tf,candle,added};
  },
  chartRows(){return [...this.get(this.timeframe),...(this.liveCandles[this.timeframe]?[this.liveCandles[this.timeframe]]:[])];},
  setTimeframe(tf){this.timeframe=tf;if(this.quote)this.updateLiveCandle(tf,this.quote);}
};
