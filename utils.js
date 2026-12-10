const Utils = {
    formatPrice(price) {
        if (price === null || price === undefined || isNaN(price)) return "--";
        return Number(price).toFixed(2);
    },

    formatTime(timestamp) {
        if (!timestamp) return "00:00:00";
        const date = new Date(timestamp);
        const hours = String(date.getUTCHours()).padStart(2, '0');
        const minutes = String(date.getUTCMinutes()).padStart(2, '0');
        const seconds = String(date.getUTCSeconds()).padStart(2, '0');
        return `${hours}:${minutes}:${seconds}`;
    },

    formatDate(timestamp) {
        if (!timestamp) return "--/--";
        const date = new Date(timestamp);
        const day = String(date.getUTCDate()).padStart(2, '0');
        const month = String(date.getUTCMonth() + 1).padStart(2, '0');
        return `${day}/${month}`;
    },

    calculatePips(priceA, priceB) {
        const diff = Math.abs(priceA - priceB);
        return diff / 0.1;
    },

    calculateRiskReward(entry, sl, tp) {
        const risk = Math.abs(entry - sl);
        const reward = Math.abs(tp - entry);
        if (risk === 0) return 0;
        return reward / risk;
    },

    mapRange(value, inMin, inMax, outMin, outMax) {
        if (inMax === inMin) return outMin;
        const clampedValue = Math.min(Math.max(value, inMin), inMax);
        return ((clampedValue - inMin) * (outMax - outMin)) / (inMax - inMin) + outMin;
    },

    getCurrentSession() {
        const now = new Date();
        const hour = now.getUTCHours();
        
        const isLondon = hour >= 8 && hour < 16;
        const isNewYork = hour >= 13 && hour < 21;
        
        if (isLondon && isNewYork) {
            return { name: "LONDRES/NY (OVERLAP)", active: true, isKillzone: true };
        }
        if (isLondon) {
            return { name: "LONDRES", active: true, isKillzone: false };
        }
        if (isNewYork) {
            return { name: "NUEVA YORK", active: true, isKillzone: false };
        }
        return { name: "ASIA/CERRADO", active: false, isKillzone: false };
    },

    isKillzone() {
        return this.getCurrentSession().isKillzone;
    },

    generateId() {
        return Math.random().toString(36).substring(2, 11);
    }
};