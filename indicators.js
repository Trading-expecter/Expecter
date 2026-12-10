const Indicators = {
    analyze(candles) {
        if (!candles || candles.length < 20) {
            return this.getEmptyResult();
        }

        const swings = this.detectSwings(candles);
        const structure = this.detectStructure(candles, swings);
        const fvg = this.detectFVG(candles);
        const orderBlocks = this.detectOrderBlocks(candles, fvg);
        const liquidity = this.detectLiquidity(candles, swings);
        const fibonacci = this.calculateFibonacci(candles, swings);

        return {
            swings,
            structure,
            fvg,
            orderBlocks,
            liquidity,
            fibonacci
        };
    },

    getEmptyResult() {
        return {
            swings: { highs: [], lows: [] },
            structure: { bos: [], choch: [], trend: "NEUTRAL" },
            fvg: { bullish: [], bearish: [] },
            orderBlocks: { demand: [], supply: [] },
            liquidity: { sweeps: [], eqh: [], eql: [] },
            fibonacci: { level050: 0, level0618: 0, level0786: 0, start: 0, end: 0 }
        };
    },

    detectSwings(candles) {
        const lookback = CONFIG.SMC_PARAMS.swingLookback;
        const highs = [];
        const lows = [];

        for (let i = lookback; i < candles.length - lookback; i++) {
            let isHigh = true;
            let isLow = true;

            for (let j = 1; j <= lookback; j++) {
                if (candles[i].high <= candles[i - j].high || candles[i].high <= candles[i + j].high) {
                    isHigh = false;
                }
                if (candles[i].low >= candles[i - j].low || candles[i].low >= candles[i + j].low) {
                    isLow = false;
                }
            }

            if (isHigh) highs.push({ index: i, time: candles[i].time, price: candles[i].high });
            if (isLow) lows.push({ index: i, time: candles[i].time, price: candles[i].low });
        }

        return { highs, lows };
    },

    detectStructure(candles, swings) {
        const bos = [];
        const choch = [];
        let trend = "NEUTRAL";
        let lastHigh = null;
        let lastLow = null;

        for (let i = 0; i < candles.length; i++) {
            const highSwing = swings.highs.find(s => s.index === i);
            const lowSwing = swings.lows.find(s => s.index === i);

            if (highSwing) lastHigh = highSwing;
            if (lowSwing) lastLow = lowSwing;

            if (lastHigh && candles[i].close > lastHigh.price) {
                if (trend === "BEARISH") {
                    choch.push({ type: "BULLISH", time: candles[i].time, price: lastHigh.price, index: i });
                } else {
                    bos.push({ type: "BULLISH", time: candles[i].time, price: lastHigh.price, index: i });
                }
                trend = "BULLISH";
                lastHigh = null;
            }

            if (lastLow && candles[i].close < lastLow.price) {
                if (trend === "BULLISH") {
                    choch.push({ type: "BEARISH", time: candles[i].time, price: lastLow.price, index: i });
                } else {
                    bos.push({ type: "BEARISH", time: candles[i].time, price: lastLow.price, index: i });
                }
                trend = "BEARISH";
                lastLow = null;
            }
        }

        return { bos, choch, trend };
    },

    detectFVG(candles) {
        const bullish = [];
        const bearish = [];
        const minSize = CONFIG.SMC_PARAMS.fvgMinSizePips;

        for (let i = 2; i < candles.length; i++) {
            const c1 = candles[i - 2];
            const c2 = candles[i - 1];
            const c3 = candles[i];

            if (c1.high < c3.low && c2.close > c2.open) {
                const gapSize = c3.low - c1.high;
                if (gapSize >= minSize) {
                    bullish.push({
                        top: c3.low,
                        bottom: c1.high,
                        startIndex: i - 2,
                        startTime: c1.time,
                        endTime: candles[candles.length - 1].time,
                        mitigated: false
                    });
                }
            }

            if (c1.low > c3.high && c2.close < c2.open) {
                const gapSize = c1.low - c3.high;
                if (gapSize >= minSize) {
                    bearish.push({
                        top: c1.low,
                        bottom: c3.high,
                        startIndex: i - 2,
                        startTime: c1.time,
                        endTime: candles[candles.length - 1].time,
                        mitigated: false
                    });
                }
            }
        }

        const lastPrice = candles[candles.length - 1].close;
        bullish.forEach(gap => {
            if (lastPrice < gap.bottom) gap.mitigated = true;
        });
        bearish.forEach(gap => {
            if (lastPrice > gap.top) gap.mitigated = true;
        });

        return { bullish, bearish };
    },

    detectOrderBlocks(candles, fvg) {
        const demand = [];
        const supply = [];

        fvg.bullish.forEach(gap => {
            const obCandle = candles[gap.startIndex];
            if (obCandle && obCandle.close < obCandle.open) {
                demand.push({
                    top: obCandle.high,
                    bottom: obCandle.low,
                    time: obCandle.time,
                    mitigated: false
                });
            }
        });

        fvg.bearish.forEach(gap => {
            const obCandle = candles[gap.startIndex];
            if (obCandle && obCandle.close > obCandle.open) {
                supply.push({
                    top: obCandle.high,
                    bottom: obCandle.low,
                    time: obCandle.time,
                    mitigated: false
                });
            }
        });

        return { demand, supply };
    },

    detectLiquidity(candles, swings) {
        const sweeps = [];
        const eqh = [];
        const eql = [];
        const tolerance = CONFIG.SMC_PARAMS.liquidityTolerancePips;
        const lookbackSweep = 20;

        for (let i = 1; i < swings.highs.length; i++) {
            const prev = swings.highs[i - 1];
            const curr = swings.highs[i];
            if (Math.abs(prev.price - curr.price) <= tolerance) {
                eqh.push({ time: curr.time, price: (prev.price + curr.price) / 2 });
            }
        }

        for (let i = 1; i < swings.lows.length; i++) {
            const prev = swings.lows[i - 1];
            const curr = swings.lows[i];
            if (Math.abs(prev.price - curr.price) <= tolerance) {
                eql.push({ time: curr.time, price: (prev.price + curr.price) / 2 });
            }
        }

        for (let i = 10; i < candles.length; i++) {
            const candle = candles[i];
            const prevHighs = swings.highs.filter(s => s.index < i && s.index > i - lookbackSweep);
            const prevLows = swings.lows.filter(s => s.index < i && s.index > i - lookbackSweep);

            prevHighs.forEach(sh => {
                if (candle.high > sh.price && candle.close < sh.price) {
                    sweeps.push({ type: "BEARISH", time: candle.time, price: candle.high, sweptLevel: sh.price });
                }
            });

            prevLows.forEach(sl => {
                if (candle.low < sl.price && candle.close > sl.price) {
                    sweeps.push({ type: "BULLISH", time: candle.time, price: candle.low, sweptLevel: sl.price });
                }
            });
        }

        return { sweeps, eqh, eql };
    },

    calculateFibonacci(candles, swings) {
        const recentHighs = swings.highs.slice(-5);
        const recentLows = swings.lows.slice(-5);

        if (recentHighs.length === 0 || recentLows.length === 0) {
            return { level050: 0, level0618: 0, level0786: 0, start: 0, end: 0 };
        }

        const lastHigh = recentHighs.reduce((max, s) => s.price > max.price ? s : max, recentHighs[0]);
        const lastLow = recentLows.reduce((min, s) => s.price < min.price ? s : min, recentLows[0]);

        const range = lastHigh.price - lastLow.price;
        const isUpTrend = lastHigh.index > lastLow.index;

        let level050, level0618, level0786;

        if (isUpTrend) {
            level050 = lastHigh.price - (range * 0.5);
            level0618 = lastHigh.price - (range * 0.618);
            level0786 = lastHigh.price - (range * 0.786);
        } else {
            level050 = lastLow.price + (range * 0.5);
            level0618 = lastLow.price + (range * 0.618);
            level0786 = lastLow.price + (range * 0.786);
        }

        return {
            level050,
            level0618,
            level0786,
            start: lastLow.time,
            end: lastHigh.time,
            startPrice: lastLow.price,
            endPrice: lastHigh.price
        };
    }
};