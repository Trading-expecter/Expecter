const Main = {
    currentSetup: null,
    isAlertActive: false,

    async init() {
        UI.init();
        Chart.init('chart-canvas');
        Events.init();
        Alerts.requestNotificationPermission();
        
        UI.log("Iniciando sistema de auditoría...", "warning");
        
        await this.loadData();
        this.startWebSocket();
    },

    async loadData() {
        UI.log(`Descargando historial para ${DataStore.currentTimeframe}...`);
        const data = await API.fetchOHLC(CONFIG.API.symbol, DataStore.currentTimeframe, CONFIG.API.maxHistoryCandles);
        
        if (data.length > 0) {
            DataStore.setCandles(data);
            UI.log(`Historial cargado: ${data.length} velas.`, "success");
            this.runEngine();
        } else {
            UI.log("Error al cargar datos históricos.", "error");
        }
    },

    startWebSocket() {
        API.connectWebSocket(CONFIG.API.symbol, (tick) => {
            DataStore.updateTick(tick);
            this.runEngine();
        }).then(() => {
            if (API.isConnected) {
                UI.setConnectionStatus(true);
                UI.log("Conexión en tiempo real establecida.", "success");
            } else {
                UI.setConnectionStatus(false);
                UI.log("Error de conexión WebSocket.", "error");
            }
        });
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