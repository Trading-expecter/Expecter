const Alerts = {
    audioCtx: null,

    initAudio() {
        if (!this.audioCtx) {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if (AudioContext) {
                this.audioCtx = new AudioContext();
            }
        }
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
            this.audioCtx.resume();
        }
    },

    playWarningSound() {
        this.initAudio();
        if (!this.audioCtx) return;

        const now = this.audioCtx.currentTime;
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.3, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

        osc.connect(gain);
        gain.connect(this.audioCtx.destination);

        osc.start(now);
        osc.stop(now + 0.35);
    },

    playActionSound() {
        this.initAudio();
        if (!this.audioCtx) return;

        const now = this.audioCtx.currentTime;
        const playBeep = (freq, startTime, duration) => {
            const osc = this.audioCtx.createOscillator();
            const gain = this.audioCtx.createGain();
            
            osc.type = 'square';
            osc.frequency.setValueAtTime(freq, now + startTime);
            
            gain.gain.setValueAtTime(0.0001, now + startTime);
            gain.gain.exponentialRampToValueAtTime(0.2, now + startTime + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + startTime + duration);
            
            osc.connect(gain);
            gain.connect(this.audioCtx.destination);
            
            osc.start(now + startTime);
            osc.stop(now + startTime + duration + 0.05);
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

        try {
            const options = {
                body: body,
                requireInteraction: isUrgent,
                silent: false
            };
            new Notification(title, options);
        } catch (error) {
            console.warn("Error al enviar notificación nativa:", error);
        }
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