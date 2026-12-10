const CONFIG = {
    APP: {
        name: "XAUUSD AUDITOR",
        version: "1.0.0",
        defaultTimeframe: "M15"
    },
    
    API: {
        symbol: "XAUUSD",
        baseUrl: "https://api.biquote.io/v1",
        wsUrl: "wss://stream.biquote.io/ws",
        maxHistoryCandles: 500
    },

    TIMEFRAMES: {
        H1: "1h",
        M30: "30m",
        M15: "15m",
        M5: "5m"
    },

    SMC_PARAMS: {
        swingLookback: 3,
        fvgMinSizePips: 2.0,
        obImpulseRatio: 1.5,
        liquidityTolerancePips: 3.0,
        riskRewardMin: 2.0
    },

    SESSIONS: {
        londonOpen: 7,
        londonClose: 16,
        nyOpen: 12,
        nyClose: 21,
        timezone: "UTC"
    },

    COLORS: {
        background: "#0D0D0D",
        panelBg: "#141414",
        gridLines: "#1F1F1F",
        textMain: "#E0E0E0",
        textMuted: "#888888",
        candleUp: "#00D4AA",
        candleDown: "#FF4757",
        fvgBullish: "rgba(0, 212, 170, 0.15)",
        fvgBearish: "rgba(255, 71, 87, 0.15)",
        obDemand: "rgba(0, 212, 170, 0.25)",
        obSupply: "rgba(255, 71, 87, 0.25)",
        liquidityLine: "#FFB300",
        entryZone: "rgba(255, 255, 255, 0.05)"
    },

    CHART: {
        candleWidth: 6,
        candleSpacing: 4,
        paddingRight: 80,
        paddingTop: 20,
        paddingBottom: 30,
        axisWidth: 60
    }
};