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

    getIntervalSeconds() {
        const tf = this.currentTimeframe;
        if (tf === "1h") return 3600;
        if (tf === "30m") return 1800;
        if (tf === "15m") return 900;
        if (tf === "5m") return 300;
        return 60;
    },

    updateTick(tick) {
        if (this.candles.length === 0) return null;

        const price = tick.mid;
        const tickTimeSeconds = tick.timestamp 
            ? Math.floor(new Date(tick.timestamp).getTime() / 1000) 
            : Math.floor(Date.now() / 1000);

        const interval = this.getIntervalSeconds();
        const bucketTime = Math.floor(tickTimeSeconds / interval) * interval;

        const lastCandle = this.candles[this.candles.length - 1];

        if (bucketTime > lastCandle.time) {
            const newCandle = {
                time: bucketTime,
                open: price,
                high: price,
                low: price,
                close: price,
                volume: 0,
                isOpen: true
            };
            this.candles.push(newCandle);
            return newCandle;
        } else if (bucketTime === lastCandle.time) {
            lastCandle.high = Math.max(lastCandle.high, price);
            lastCandle.low = Math.min(lastCandle.low, price);
            lastCandle.close = price;
            return lastCandle;
        }

        return lastCandle;
    },

    clear() {
        this.candles = [];
    }
};