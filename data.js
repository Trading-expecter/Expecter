const DataStore={
  series:{H1:[],M30:[],M15:[],M5:[]},
  liveCandle:null,
  timeframe:CONFIG.APP.defaultTimeframe,
  quote:null,
  setSeries(tf,rows){this.series[tf]=rows.slice();},
  get(tf){return this.series[tf]||[];},
  setQuote(tick){this.quote=tick;this.updateLiveCandle(tick);},
  updateLiveCandle(tick){
    const tf=this.timeframe,seconds=Utils.interval(tf),stamp=Math.floor(tick.timestamp/1000),bucket=Math.floor(stamp/seconds)*seconds;
    const closed=this.get(tf);const current=this.liveCandle;
    if(current&&current.time===bucket){current.high=Math.max(current.high,tick.mid);current.low=Math.min(current.low,tick.mid);current.close=tick.mid;return;}
    if(current&&bucket<current.time)return;
    const last=closed[closed.length-1];
    if(last&&bucket<=last.time)return;
    this.liveCandle={time:bucket,open:tick.mid,high:tick.mid,low:tick.mid,close:tick.mid,volume:0,tickVolume:0,isOpen:true};
  },
  chartRows(){return [...this.get(this.timeframe),...(this.liveCandle?[this.liveCandle]:[])];},
  setTimeframe(tf){this.timeframe=tf;this.liveCandle=null;if(this.quote)this.updateLiveCandle(this.quote);}
};
