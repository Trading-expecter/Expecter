const UI = {
    elements: {},
    countdownInterval: null,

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

        if (reason) {
            this.log(`Estado: ${type} - ${reason}`, type === 'BUY' ? 'success' : type === 'SELL' ? 'error' : '');
        }
    },

    updateTradeDetails(entry, sl, tp1, tp2, rr) {
        this.elements.valEntry.textContent = entry ? Utils.formatPrice(entry) : '--';
        this.elements.valSl.textContent = sl ? Utils.formatPrice(sl) : '--';
        this.elements.valTp1.textContent = tp1 ? Utils.formatPrice(tp1) : '--';
        this.elements.valTp2.textContent = tp2 ? Utils.formatPrice(tp2) : '--';
        this.elements.valRr.textContent = rr ? `1:${rr.toFixed(1)}` : '--';
    },

    log(message, type = '') {
        const time = Utils.formatTime(Date.now());
        const line = document.createElement('div');
        line.className = `log-line ${type ? 'log-' + type : ''}`;
        
        line.innerHTML = `<span class="log-time">[${time}]</span> ${message}`;
        
        this.elements.consoleOutput.appendChild(line);
        this.elements.consoleOutput.scrollTop = this.elements.consoleOutput.scrollHeight;

        if (this.elements.consoleOutput.children.length > 50) {
            this.elements.consoleOutput.removeChild(this.elements.consoleOutput.firstChild);
        }
    },

    startCountdown(seconds, actionText) {
        this.stopCountdown();
        
        this.elements.countdownContainer.style.display = 'block';
        let timeLeft = seconds;

        this.elements.countdownText.textContent = `⚠️ ${actionText} EN ${timeLeft}s`;

        this.countdownInterval = setInterval(() => {
            timeLeft--;
            if (timeLeft > 0) {
                this.elements.countdownText.textContent = `⚠️ ${actionText} EN ${timeLeft}s`;
            } else {
                this.elements.countdownText.textContent = `¡ EJECUTAR ${actionText} AHORA !`;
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
        if (hide) {
            this.elements.countdownContainer.style.display = 'none';
            this.elements.countdownText.textContent = '';
        }
    },

    setConnectionStatus(isConnected) {
        if (isConnected) {
            this.elements.connStatus.classList.add('connected');
            this.elements.connStatus.querySelector('.text').textContent = 'CONECTADO';
        } else {
            this.elements.connStatus.classList.remove('connected');
            this.elements.connStatus.querySelector('.text').textContent = 'DESCONECTADO';
        }
    }
};