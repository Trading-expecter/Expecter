const Chart = {
    canvas: null,
    ctx: null,
    dpr: 1,
    width: 0,
    height: 0,
    minPrice: 0,
    maxPrice: 0,
    padding: CONFIG.CHART,

    init(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) {
            console.error("Canvas no encontrado:", canvasId);
            return;
        }
        this.ctx = this.canvas.getContext('2d');
        this.resize();
        window.addEventListener('resize', () => this.resize());
    },

    resize() {
        if (!this.canvas || !this.canvas.parentElement) return;
        const rect = this.canvas.parentElement.getBoundingClientRect();
        
        if (rect.width === 0 || rect.height === 0) return;

        this.dpr = window.devicePixelRatio || 1;
        this.width = rect.width;
        this.height = rect.height;

        this.canvas.width = Math.round(this.width * this.dpr);
        this.canvas.height = Math.round(this.height * this.dpr);
        this.canvas.style.width = `${this.width}px`;
        this.canvas.style.height = `${this.height}px`;

        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.scale(this.dpr, this.dpr);
    },

    align(value) {
        return Math.round(value * this.dpr) / this.dpr;
    },

    priceToY(price) {
        const chartHeight = this.height - this.padding.paddingTop - this.padding.paddingBottom;
        const range = this.maxPrice - this.minPrice;
        if (range === 0) return this.height / 2;
        const y = this.padding.paddingTop + chartHeight - ((price - this.minPrice) / range) * chartHeight;
        return this.align(y);
    },

    indexToX(index, total) {
        const chartWidth = this.width - this.padding.paddingRight - this.padding.axisWidth;
        const step = chartWidth / total;
        const x = this.padding.axisWidth + (index * step);
        return this.align(x);
    },

    draw(candles, indicators) {
        this.ctx.clearRect(0, 0, this.width, this.height);
        if (!candles || candles.length === 0) return;

        this.calculateBounds(candles);
        this.drawGrid();

        const total = candles.length;

        if (indicators) {
            this.drawFibonacci(indicators.fibonacci, total);
            this.drawFVGs(indicators.fvg, candles, total);
            this.drawOrderBlocks(indicators.orderBlocks, candles, total);
            this.drawLiquidity(indicators.liquidity, candles, total);
            this.drawStructure(indicators.structure, candles, total);
        }

        this.drawCandles(candles, total);
        this.drawPriceAxis();
    },

    calculateBounds(candles) {
        let min = Infinity;
        let max = -Infinity;

        candles.forEach(c => {
            if (c.low < min) min = c.low;
            if (c.high > max) max = c.high;
        });

        const range = max - min;
        const margin = range * 0.1;
        
        this.minPrice = min - margin;
        this.maxPrice = max + margin;
    },

    drawGrid() {
        this.ctx.strokeStyle = CONFIG.COLORS.gridLines;
        this.ctx.lineWidth = 1 / this.dpr;
        this.ctx.beginPath();

        const gridLines = 6;
        for (let i = 0; i <= gridLines; i++) {
            const y = this.align(this.padding.paddingTop + (this.height - this.padding.paddingTop - this.padding.paddingBottom) * (i / gridLines));
            this.ctx.moveTo(this.padding.axisWidth, y);
            this.ctx.lineTo(this.width - this.padding.paddingRight, y);
        }
        this.ctx.stroke();
    },

    drawCandles(candles, total) {
        const candleWidth = this.padding.candleWidth;
        const halfWidth = candleWidth / 2;

        candles.forEach((candle, i) => {
            const x = this.indexToX(i, total);
            const yOpen = this.priceToY(candle.open);
            const yClose = this.priceToY(candle.close);
            const yHigh = this.priceToY(candle.high);
            const yLow = this.priceToY(candle.low);
            const isBullish = candle.close >= candle.open;

            this.ctx.strokeStyle = isBullish ? CONFIG.COLORS.candleUp : CONFIG.COLORS.candleDown;
            this.ctx.lineWidth = 1 / this.dpr;
            this.ctx.beginPath();
            this.ctx.moveTo(x, yHigh);
            this.ctx.lineTo(x, yLow);
            this.ctx.stroke();

            this.ctx.fillStyle = isBullish ? CONFIG.COLORS.candleUp : CONFIG.COLORS.candleDown;
            const bodyHeight = Math.max(Math.abs(yClose - yOpen), 1);
            this.ctx.fillRect(x - halfWidth, Math.min(yOpen, yClose), candleWidth, bodyHeight);
        });
    },

    drawFVGs(fvg, candles, total) {
        if (!fvg) return;

        fvg.bullish.forEach(gap => {
            const x1 = this.indexToX(gap.startIndex, total);
            const x2 = this.width - this.padding.paddingRight;
            const y1 = this.priceToY(gap.top);
            const y2 = this.priceToY(gap.bottom);
            
            this.ctx.fillStyle = CONFIG.COLORS.fvgBullish;
            this.ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
        });

        fvg.bearish.forEach(gap => {
            const x1 = this.indexToX(gap.startIndex, total);
            const x2 = this.width - this.padding.paddingRight;
            const y1 = this.priceToY(gap.top);
            const y2 = this.priceToY(gap.bottom);
            
            this.ctx.fillStyle = CONFIG.COLORS.fvgBearish;
            this.ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
        });
    },

    drawOrderBlocks(obs, candles, total) {
        if (!obs) return;

        obs.demand.forEach(ob => {
            const index = candles.findIndex(c => c.time === ob.time);
            if (index === -1) return;
            
            const x = this.indexToX(index, total);
            const x2 = this.width - this.padding.paddingRight;
            const y1 = this.priceToY(ob.top);
            const y2 = this.priceToY(ob.bottom);
            
            this.ctx.fillStyle = CONFIG.COLORS.obDemand;
            this.ctx.fillRect(x, y1, x2 - x, y2 - y1);
            this.ctx.strokeStyle = CONFIG.COLORS.candleUp;
            this.ctx.lineWidth = 1 / this.dpr;
            this.ctx.strokeRect(x, y1, x2 - x, y2 - y1);
        });

        obs.supply.forEach(ob => {
            const index = candles.findIndex(c => c.time === ob.time);
            if (index === -1) return;
            
            const x = this.indexToX(index, total);
            const x2 = this.width - this.padding.paddingRight;
            const y1 = this.priceToY(ob.top);
            const y2 = this.priceToY(ob.bottom);
            
            this.ctx.fillStyle = CONFIG.COLORS.obSupply;
            this.ctx.fillRect(x, y1, x2 - x, y2 - y1);
            this.ctx.strokeStyle = CONFIG.COLORS.candleDown;
            this.ctx.lineWidth = 1 / this.dpr;
            this.ctx.strokeRect(x, y1, x2 - x, y2 - y1);
        });
    },

    drawLiquidity(liq, candles, total) {
        if (!liq) return;

        this.ctx.setLineDash([5, 5]);
        this.ctx.lineWidth = 1 / this.dpr;

        liq.eqh.forEach(eq => {
            const y = this.priceToY(eq.price);
            this.ctx.strokeStyle = CONFIG.COLORS.liquidityLine;
            this.ctx.beginPath();
            this.ctx.moveTo(this.padding.axisWidth, y);
            this.ctx.lineTo(this.width - this.padding.paddingRight, y);
            this.ctx.stroke();
        });

        liq.eql.forEach(eq => {
            const y = this.priceToY(eq.price);
            this.ctx.strokeStyle = CONFIG.COLORS.liquidityLine;
            this.ctx.beginPath();
            this.ctx.moveTo(this.padding.axisWidth, y);
            this.ctx.lineTo(this.width - this.padding.paddingRight, y);
            this.ctx.stroke();
        });

        this.ctx.setLineDash([]);
    },

    drawStructure(structure, candles, total) {
        if (!structure) return;

        this.ctx.lineWidth = 2 / this.dpr;

        structure.bos.forEach(bos => {
            const y = this.priceToY(bos.price);
            const x = this.indexToX(bos.index, total);
            this.ctx.strokeStyle = bos.type === "BULLISH" ? CONFIG.COLORS.candleUp : CONFIG.COLORS.candleDown;
            this.ctx.beginPath();
            this.ctx.moveTo(x - 30, y);
            this.ctx.lineTo(x, y);
            this.ctx.stroke();
        });

        structure.choch.forEach(choch => {
            const y = this.priceToY(choch.price);
            const x = this.indexToX(choch.index, total);
            this.ctx.strokeStyle = "#FFFFFF";
            this.ctx.beginPath();
            this.ctx.moveTo(x - 30, y);
            this.ctx.lineTo(x, y);
            this.ctx.stroke();
        });
    },

    drawFibonacci(fib, total) {
        if (!fib || !fib.level050) return;

        const levels = [
            { price: fib.level050, color: "rgba(255, 255, 255, 0.3)", label: "0.500" },
            { price: fib.level0618, color: "rgba(255, 179, 0, 0.5)", label: "0.618" },
            { price: fib.level0786, color: "rgba(255, 71, 87, 0.5)", label: "0.786" }
        ];

        this.ctx.setLineDash([2, 4]);
        this.ctx.lineWidth = 1 / this.dpr;
        this.ctx.font = "10px 'JetBrains Mono'";

        levels.forEach(level => {
            const y = this.priceToY(level.price);
            this.ctx.strokeStyle = level.color;
            this.ctx.fillStyle = level.color;
            
            this.ctx.beginPath();
            this.ctx.moveTo(this.padding.axisWidth, y);
            this.ctx.lineTo(this.width - this.padding.paddingRight, y);
            this.ctx.stroke();
            
            this.ctx.fillText(level.label, this.width - this.padding.paddingRight + 5, y + 3);
        });

        this.ctx.setLineDash([]);
    },

    drawPriceAxis() {
        this.ctx.fillStyle = CONFIG.COLORS.textMuted;
        this.ctx.font = "12px 'JetBrains Mono'";
        this.ctx.textAlign = "right";
        this.ctx.textBaseline = "middle";

        const lines = 6;
        for (let i = 0; i <= lines; i++) {
            const y = this.align(this.padding.paddingTop + (this.height - this.padding.paddingTop - this.padding.paddingBottom) * (i / lines));
            const price = this.maxPrice - ((this.maxPrice - this.minPrice) * (i / lines));
            this.ctx.fillText(Utils.formatPrice(price), this.width - 10, y);
        }
    }
};