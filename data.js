const DataStore = {
    candles: [],
    currentSymbol: CONFIG.API.symbol,
    currentTimeframe: CONFIG.TIMEFRAMES[CONFIG.APP.defaultTimeframe],

    setCandles(data) {
        this.candles = data;
    },

    getCandles() {
        return this.candles;
    },

    getLastCandle() {
        return this.candles.length > 0 ? this.candles[this.candles.length - 1] : null;
    },

    setTimeframe(tf) {
        this.currentTimeframe = CONFIG.TIMEFRAMES[tf];
        this.candles = [];
    },

    getIntervalMs() {
        const tf = this.currentTimeframe;
        if (tf === "1h") return 3600000;
        if (tf === "30m") return 1800000;
        if (tf === "15m") return 900000;
        if (tf === "5m") return 300000;
        return 60000;
    },

    updateTick(tick) {
        if (this.candles.length === 0) return;

        const price = tick.mid;
        const tickTime = tick.timestamp ? new Date(tick.timestamp).getTime() : Date.now();
        const intervalMs = this.getIntervalMs();
        const candleTime = Math.floor(tickTime / intervalMs) * intervalMs;
        
        const lastCandle = this.candles[this.candles.length - 1];
        const lastCandleTime = lastCandle.time * 1000;

        if (candleTime > lastCandleTime) {
            const newCandle = {
                time: candleTime / 1000,
                open: price,
                high: price,
                low: price,
                close: price,
                volume: 0,
                isOpen: true
            };
            this.candles.push(newCandle);
        } else if (candleTime === lastCandleTime) {
            lastCandle.high = Math.max(lastCandle.high, price);
            lastCandle.low = Math.min(lastCandle.low, price);
            lastCandle.close = price;
        }
        
        return this.candles[this.candles.length - 1];
    },

    clear() {
        this.candles = [];
    }
};