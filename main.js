const Main = {
    currentSetup: null,
    isAlertActive: false,
    simPrice: 3780.00,
    simInterval: null,
    useSimulator: true,
    lastEvaluatedCandleTime: 0,

    async init() {
        UI.init();
        Chart.init('chart-canvas');
        Events.init();
        Alerts.requestNotificationPermission();
        
        UI.log("Iniciando sistema de auditoría XAUUSD...", "warning");
        
        await this.loadData();
        
        if (this.useSimulator) {
            this.startSimulator();
        } else {
            this.startWebSocket();
        }
    },

    async loadData() {
        UI.log(`Descargando historial para ${DataStore.currentTimeframe}...`);
        
        let data;
        if (this.useSimulator) {
            data = this.generateMockData();
        } else {
            data = await API.fetchOHLC(CONFIG.API.symbol, DataStore.currentTimeframe, CONFIG.API.maxHistoryCandles);
        }
        
        if (data && data.length > 0) {
            DataStore.setCandles(data);
            this.simPrice = data[data.length - 1].close;
            UI.log(`Historial cargado: ${data.length} velas.`, "success");
            this.runEngine();
        } else {
            UI.log("Error al cargar datos históricos.", "error");
        }
    },

    generateMockData() {
        const mockData = [];
        let currentPrice = 3750.00;
        const now = Math.floor(Date.now() / 1000);
        const interval = DataStore.getIntervalSeconds();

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
        
        return mockData;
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

            const updatedCandle = DataStore.updateTick(tick);
            if (updatedCandle) {
                this.onTick(updatedCandle);
            }
        }, 1000);
    },

    async startWebSocket() {
        UI.log("Conectando WebSocket...", "warning");
        
        await API.connectWebSocket(CONFIG.API.symbol, (tick) => {
            const updatedCandle = DataStore.updateTick(tick);
            if (updatedCandle) {
                this.onTick(updatedCandle);
            }
        });

        if (API.isConnected) {
            UI.setConnectionStatus(true);
            UI.log("Conexión en tiempo real establecida.", "success");
        } else {
            UI.setConnectionStatus(false);
            UI.log("Error de conexión WebSocket.", "error");
        }
    },

    onTick(updatedCandle) {
        const candles = DataStore.getCandles();
        if (candles.length === 0) return;

        const lastCandle = candles[candles.length - 1];
        const shouldEvaluate = lastCandle.time !== this.lastEvaluatedCandleTime || 
                               candles.length < 10;

        Chart.draw(candles, Indicators.analyze(candles));

        if (shouldEvaluate) {
            this.lastEvaluatedCandleTime = lastCandle.time;
            this.runEngine();
        }
    },

    async changeTimeframe(tf) {
        UI.stopCountdown();
        this.currentSetup = null;
        this.isAlertActive = false;
        this.lastEvaluatedCandleTime = 0;
        
        if (this.simInterval) {
            clearInterval(this.simInterval);
            this.simInterval = null;
        }
        
        DataStore.setTimeframe(tf);
        Chart.resize();
        UI.updateSignal('ESPERAR');
        UI.updateTradeDetails(null, null, null, null, null);
        
        UI.log(`Cambiando timeframe a ${tf}...`);
        await this.loadData();
        
        if (this.useSimulator) {
            this.startSimulator();
        }
    },

    runEngine() {
        const candles = DataStore.getCandles();
        if (candles.length === 0) return;

        const indicators = Indicators.analyze(candles);
        
        Chart.draw(candles, indicators);
        
        this.evaluateSetup(candles, indicators);
    },

    evaluateSetup(candles, indicators) {
        if (this.isAlertActive) return;

        const lastCandle = candles[candles.length - 1];
        const currentPrice = lastCandle.close;

        const recentSweeps = indicators.liquidity.sweeps.filter(s => lastCandle.time - s.time < 3600);
        const recentChoch = indicators.structure.choch.filter(c => lastCandle.time - c.time < 3600);
        
        if (recentSweeps.length === 0 || recentChoch.length === 0) {
            UI.updateSignal('ESPERAR', "Buscando confluencia estructural");
            return;
        }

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

        UI.updateSignal('ESPERAR', "Sin setup válido. Esperando...");
    },

    setupTrade(direction, entry, sl, tp1, tp2, currentPrice) {
        const rr = Utils.calculateRiskReward(entry, sl, tp1);
        
        if (rr < CONFIG.SMC_PARAMS.riskRewardMin) {
            UI.updateSignal('ESPERAR', `R:R insuficiente (1:${rr.toFixed(1)})`);
            return;
        }

        this.currentSetup = { direction, entry, sl, tp1, tp2, rr };

        UI.updateSignal(direction, `Setup detectado. R:R 1:${rr.toFixed(1)}`);
        UI.updateTradeDetails(entry, sl, tp1, tp2, rr);

        const distanceToEntry = Math.abs(currentPrice - entry);
        
        if (distanceToEntry <= 1.5) {
            this.isAlertActive = true;
            
            UI.log(`Precio cerca de la entrada (${Utils.formatPrice(entry)}). Iniciando cuenta atrás de 10s.`, "warning");
            Alerts.triggerEntryAlert(direction, entry);
            UI.startCountdown(10, direction);

            setTimeout(() => {
                Alerts.triggerExecuteAlert(direction, entry);
                this.isAlertActive = false;
                this.currentSetup = null;
            }, 10000);
        }
    },

    redrawChart() {
        const candles = DataStore.getCandles();
        if (candles.length > 0) {
            Chart.draw(candles, Indicators.analyze(candles));
        }
    }
};

window.Main = Main;

document.addEventListener('DOMContentLoaded', () => {
    Main.init();
});