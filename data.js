const DataStore={
 candles:[],timeframe:CONFIG.APP.defaultTimeframe,
 setCandles(rows){this.candles=rows.slice(-CONFIG.API.historyLimit)},
 setTimeframe(tf){this.timeframe=tf},
 updateTick(tick){
  if(!this.candles.length)return null;
  const seconds=Utils.interval(this.timeframe),stamp=Math.floor(tick.timestamp/1000),bucket=Math.floor(stamp/seconds)*seconds;
  let last=this.candles[this.candles.length-1];
  if(bucket<last.time)return null;
  if(bucket>last.time){last={time:bucket,open:tick.mid,high:tick.mid,low:tick.mid,close:tick.mid,volume:0};this.candles.push(last);if(this.candles.length>CONFIG.API.historyLimit)this.candles.shift();}
  else{last.high=Math.max(last.high,tick.mid);last.low=Math.min(last.low,tick.mid);last.close=tick.mid;}
  return last;
 }
};