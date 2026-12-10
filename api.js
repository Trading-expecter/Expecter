const API = {
    baseUrl: "https://biquote.io",
    hubUrl: "https://biquote.io/hubs/tick",
    connection: null,
    isConnected: false,
    onTickCallback: null,

    async fetchOHLC(symbol, interval, limit = 500) {
        const url = `${this.baseUrl}/api/${symbol}/ohlc?interval=${interval}&limit=${limit}`;
        try {
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            const data = await response.json();
            if (!Array.isArray(data)) {
                throw new Error("Formato de datos inválido: se esperaba un array.");
            }
            return data.map(bar => ({
                time: new Date(bar.time).getTime() / 1000,
                open: bar.open,
                high: bar.high,
                low: bar.low,
                close: bar.close,
                volume: bar.volume || 0,
                isOpen: bar.isOpen || false
            }));
        } catch (error) {
            console.error("Error fetching OHLC:", error);
            return [];
        }
    },

    async connectWebSocket(symbol, onTick) {
        if (this.isConnected) return;

        if (typeof signalR === 'undefined') {
            console.error("SignalR no está cargado. Añade el script en el index.html.");
            return;
        }

        this.onTickCallback = onTick;

        try {
            this.connection = new signalR.HubConnectionBuilder()
                .withUrl(this.hubUrl)
                .withAutomaticReconnect()
                .build();

            this.connection.on("ReceiveTick", (tick) => {
                if (tick.symbol === symbol && this.onTickCallback) {
                    this.onTickCallback({
                        symbol: tick.symbol,
                        bid: tick.bid,
                        ask: tick.ask,
                        mid: tick.mid,
                        spread: tick.spread,
                        timestamp: tick.timestamp
                    });
                }
            });

            await this.connection.start();
            await this.connection.invoke("Subscribe", [symbol]);
            
            this.isConnected = true;
            console.log(`WebSocket conectado para ${symbol}`);
        } catch (error) {
            console.error("Error WebSocket:", error);
            this.isConnected = false;
        }
    },

    disconnectWebSocket() {
        if (this.connection) {
            this.connection.stop();
            this.isConnected = false;
            this.connection = null;
        }
    },

    async fetchLatestTick(symbol) {
        const url = `${this.baseUrl}/api/latest?symbols=${symbol}`;
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            return data[symbol] || null;
        } catch (error) {
            console.error("Error fetching latest tick:", error);
            return null;
        }
    }
};