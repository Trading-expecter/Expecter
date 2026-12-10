const UI = {
    elements: {},
    countdownInterval: null,
    currentSignal: null,
    currentReason: null,

    init() {
        this.elements = {
            signalBadge: document.getElementById('signal-badge'),
            valEntry: document.getElementById('val-entry'),
            valSl: document.getElementById('val-sl'),
            valTp1: document.getElementById('val-tp1'),
            valTp2: document.getElementById('val-tp2'),
            valRr: document.getElementById('val-rr'),
            consoleOutput: document.getElementById('console-output'),
            countdownContainer: document.getElementById('countdown-container'),
            countdownText: document.getElementById('countdown-text'),
            connStatus: document.getElementById('conn-status')
        };
    },

    updateSignal(type, reason = "") {
        const badge = this.elements.signalBadge;
        if (!badge) return;
        
        if (this.currentSignal !== type || this.currentReason !== reason) {
            badge.className = 'signal-badge';
            
            if (type === 'BUY') {
                badge.classList.add('buy');
                badge.textContent = 'COMPRAR';
            } else if (type === 'SELL') {
                badge.classList.add('sell');
                badge.textContent = 'VENDER';
            } else {
                badge.textContent = 'ESPERAR';
            }

            this.currentSignal = type;
            this.currentReason = reason;

            if (reason) {
                const logType = type === 'BUY' ? 'success' : type === 'SELL' ? 'error' : '';
                this.log(`Estado: ${type} - ${reason}`, logType);
            }
        }
    },

    updateTradeDetails(entry, sl, tp1, tp2, rr) {
        if (this.elements.valEntry) this.elements.valEntry.textContent = entry ? Utils.formatPrice(entry) : '--';
        if (this.elements.valSl) this.elements.valSl.textContent = sl ? Utils.formatPrice(sl) : '--';
        if (this.elements.valTp1) this.elements.valTp1.textContent = tp1 ? Utils.formatPrice(tp1) : '--';
        if (this.elements.valTp2) this.elements.valTp2.textContent = tp2 ? Utils.formatPrice(tp2) : '--';
        if (this.elements.valRr) this.elements.valRr.textContent = (rr && rr > 0) ? `1:${rr.toFixed(1)}` : '--';
    },

    log(message, type = '') {
        const output = this.elements.consoleOutput;
        if (!output) return;

        const time = Utils.formatTime(Date.now());
        const line = document.createElement('div');
        line.className = `log-line ${type ? 'log-' + type : ''}`;
        line.innerHTML = `<span class="log-time">[${time}]</span> ${message}`;
        
        output.appendChild(line);
        output.scrollTop = output.scrollHeight;

        if (output.children.length > 30) {
            output.removeChild(output.firstChild);
        }
    },

    startCountdown(seconds, actionText) {
        this.stopCountdown(false);
        
        const container = this.elements.countdownContainer;
        const textEl = this.elements.countdownText;
        if (!container || !textEl) return;

        container.style.display = 'block';
        let timeLeft = seconds;

        textEl.textContent = `⚠️ ${actionText} EN ${timeLeft}s`;

        this.countdownInterval = setInterval(() => {
            timeLeft--;
            if (timeLeft > 0) {
                textEl.textContent = `⚠️ ${actionText} EN ${timeLeft}s`;
            } else {
                textEl.textContent = `¡ EJECUTAR ${actionText} AHORA !`;
                this.stopCountdown(false);
                this.log(`Ejecución de ${actionText} disparada.`, 'warning');
            }
        }, 1000);
    },

    stopCountdown(hide = true) {
        if (this.countdownInterval) {
            clearInterval(this.countdownInterval);
            this.countdownInterval = null;
        }
        if (hide && this.elements.countdownContainer) {
            this.elements.countdownContainer.style.display = 'none';
            if (this.elements.countdownText) this.elements.countdownText.textContent = '';
        }
    },

    setConnectionStatus(isConnected) {
        const statusEl = this.elements.connStatus;
        if (!statusEl) return;

        if (isConnected) {
            statusEl.classList.add('connected');
            statusEl.querySelector('.text').textContent = 'CONECTADO';
        } else {
            statusEl.classList.remove('connected');
            statusEl.querySelector('.text').textContent = 'DESCONECTADO';
        }
    }
};