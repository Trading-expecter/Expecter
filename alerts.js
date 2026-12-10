const Alerts = {
    audioCtx: null,

    initAudio() {
        if (!this.audioCtx) {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            this.audioCtx = new AudioContext();
        }
        if (this.audioCtx.state === 'suspended') {
            this.audioCtx.resume();
        }
    },

    playWarningSound() {
        this.initAudio();
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, this.audioCtx.currentTime);
        
        gain.gain.setValueAtTime(0.1, this.audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.3);
        
        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        
        osc.start();
        osc.stop(this.audioCtx.currentTime + 0.3);
    },

    playActionSound() {
        this.initAudio();
        
        const playBeep = (freq, startTime, duration) => {
            const osc = this.audioCtx.createOscillator();
            const gain = this.audioCtx.createGain();
            osc.type = 'square';
            osc.frequency.setValueAtTime(freq, this.audioCtx.currentTime + startTime);
            gain.gain.setValueAtTime(0.15, this.audioCtx.currentTime + startTime);
            gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + startTime + duration);
            osc.connect(gain);
            gain.connect(this.audioCtx.destination);
            osc.start(this.audioCtx.currentTime + startTime);
            osc.stop(this.audioCtx.currentTime + startTime + duration);
        };

        playBeep(1046.50, 0, 0.1);
        playBeep(1046.50, 0.15, 0.2);
    },

    async requestNotificationPermission() {
        if (!("Notification" in window)) return;
        if (Notification.permission === "default") {
            await Notification.requestPermission();
        }
    },

    sendNotification(title, body, isUrgent = false) {
        if (!("Notification" in window) || Notification.permission !== "granted") return;

        const options = {
            body: body,
            icon: isUrgent ? 'https://cdn-icons-png.flaticon.com/512/564/564619.png' : undefined,
            requireInteraction: isUrgent
        };

        new Notification(title, options);
    },

    triggerEntryAlert(direction, price) {
        this.playWarningSound();
        this.sendNotification(
            "⏱️ AVISO DE ENTRADA (10s)",
            `Prepárate para ${direction} en ${Utils.formatPrice(price)}`,
            false
        );
    },

    triggerExecuteAlert(direction, price) {
        this.playActionSound();
        this.sendNotification(
            `🚨 EJECUTAR ${direction} AHORA`,
            `Precio de entrada: ${Utils.formatPrice(price)}`,
            true
        );
    }
};