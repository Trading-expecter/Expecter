const Main = {
    currentSetup: null,
    isAlertActive: false,
    simPrice: 3780.00,
    simInterval: null,

    async init() {
        UI.init();
        Chart.init('chart-canvas');
        Events.init();
        Alerts.requestNotificationPermission();
        
        UI.log("Iniciando sistema de auditoría (MODO SIMULADOR)...", "warning");
        
        await this.loadData();
        this.startSimulator();
    },

    async loadData() {
        UI.log(`Generando historial de prueba...`);
        const mockData = [];
        let currentPrice = 3750.00;
        const now = Math.floor(Date.now() / 1000);
        const interval = 900;

        for (let i = 100; i > 0; i--) {
            const time = now - (i * interval);
            const open = currentPrice;
            const change = (Math.random() - 0.5) * 15;
            const close = open + change;
            const high = Math.max(open, close) + (Math.random() * 5);
            const low = Math.min(open, close) - (Math.random() * 5);
            
            mockData.push({ time, open, high, low, close, volume: 1000 });
            currentPrice = close;
        }
        
        DataStore.setCandles(mockData);
        this.simPrice = currentPrice;
        UI.log(`Historial cargado: ${mockData.length} velas.`, "success");
        this.runEngine();
    },

    startSimulator() {
        UI.setConnectionStatus(true);
        UI.log("Conexión simulada establecida. Recibiendo ticks...", "success");
        
        this.simInterval = setInterval(() => {
            const change = (Math.random() - 0.5) * 2;
            this.simPrice += change;
            
            const tick = {
                symbol: CONFIG.API.symbol,
                mid: this.simPrice,
                timestamp: Date.now()
            };

            DataStore.updateTick(tick);
            this.runEngine();
        }, 1000);
    },

    async changeTimeframe(tf) {
        UI.stopCountdown();
        this.currentSetup = null;
        this.isAlertActive = false;
        
        DataStore.setTimeframe(tf);
        Chart.resize();
        UI.updateSignal('ESPERAR');
        UI.updateTradeDetails(null, null, null, null, null);
        
        UI.log(`Cambiando timeframe a ${tf}...`);
        await this.loadData();
    },

    runEngine() {
        const candles = DataStore.getCandles();
        if (candles.length === 0) return;

        const indicators = Indicators.analyze(candles);
        
        Chart.draw(candles, indicators);
        
        this.evaluateSetup(candles, indicators);
    },

    evaluateSetup(candles, indicators) {
        const lastCandle = candles[candles.length - 1];
        const currentPrice = lastCandle.close;

        const recentSweeps = indicators.liquidity.sweeps.filter(s => lastCandle.time - s.time < 3600);
        const recentChoch = indicators.structure.choch.filter(c => lastCandle.time - c.time < 3600);
        
        if (recentSweeps.length > 0 && recentChoch.length > 0) {
            const lastSweep = recentSweeps[recentSweeps.length - 1];
            const lastChoch = recentChoch[recentChoch.length - 1];

            if (lastSweep.type === "BULLISH" && lastChoch.type === "BULLISH") {
                const fvgBull = indicators.fvg.bullish.find(f => !f.mitigated && f.top > currentPrice);
                if (fvgBull) {
                    const entry = fvgBull.bottom;
                    const sl = lastSweep.price;
                    const tp1 = entry + ((entry - sl) * 2);
                    const tp2 = indicators.fibonacci.level0786;

                    if (tp1 > entry) {
                        this.setupTrade('BUY', entry, sl, tp1, tp2, currentPrice);
                        return;
                    }
                }
            }

            if (lastSweep.type === "BEARISH" && lastChoch.type === "BEARISH") {
                const fvgBear = indicators.fvg.bearish.find(f => !f.mitigated && f.bottom < currentPrice);
                if (fvgBear) {
                    const entry = fvgBear.top;
                    const sl = lastSweep.price;
                    const tp1 = entry - ((sl - entry) * 2);
                    const tp2 = indicators.fibonacci.level0618;

                    if (tp1 < entry) {
                        this.setupTrade('SELL', entry, sl, tp1, tp2, currentPrice);
                        return;
                    }
                }
            }
        }

        if (!this.isAlertActive) {
            UI.updateSignal('ESPERAR', "Buscando confluencia estructural");
        }
    },

    setupTrade(direction, entry, sl, tp1, tp2, currentPrice) {
        const rr = Utils.calculateRiskReward(entry, sl, tp1);
        
        if (rr < CONFIG.SMC_PARAMS.riskRewardMin) {
            UI.updateSignal('ESPERAR', "R:R insuficiente");
            return;
        }

        this.currentSetup = { direction, entry, sl, tp1, tp2, rr };

        UI.updateSignal(direction, `Setup detectado. R:R 1:${rr.toFixed(1)}`);
        UI.updateTradeDetails(entry, sl, tp1, tp2, rr);

        const distanceToEntry = Math.abs(currentPrice - entry);
        
        if (distanceToEntry <= 1.5 && !this.isAlertActive) {
            this.isAlertActive = true;
            
            UI.log(`Precio muy cerca de la entrada. Iniciando cuenta atrás.`, "warning");
            Alerts.triggerEntryAlert(direction, entry);
            UI.startCountdown(10, direction);

            setTimeout(() => {
                Alerts.triggerExecuteAlert(direction, entry);
                this.isAlertActive = false;
            }, 10000);
        }
    },

    redrawChart() {
        const candles = DataStore.getCandles();
        const indicators = Indicators.analyze(candles);
        Chart.draw(candles, indicators);
    }
};

window.Main = Main;

document.addEventListener('DOMContentLoaded', () => {
    Main.init();
});