const Utils = {
    formatPrice(price) {
        if (price === null || price === undefined) return "--";
        return Number(price).toFixed(2);
    },

    formatTime(timestamp) {
        const date = new Date(timestamp);
        const hours = String(date.getUTCHours()).padStart(2, '0');
        const minutes = String(date.getUTCMinutes()).padStart(2, '0');
        const seconds = String(date.getUTCSeconds()).padStart(2, '0');
        return `${hours}:${minutes}:${seconds}`;
    },

    formatDate(timestamp) {
        const date = new Date(timestamp);
        const day = String(date.getUTCDate()).padStart(2, '0');
        const month = String(date.getUTCMonth() + 1).padStart(2, '0');
        return `${day}/${month}`;
    },

    calculatePips(priceA, priceB) {
        return Math.abs(priceA - priceB);
    },

    calculateRiskReward(entry, sl, tp) {
        const risk = Math.abs(entry - sl);
        const reward = Math.abs(tp - entry);
        if (risk === 0) return 0;
        return reward / risk;
    },

    mapRange(value, inMin, inMax, outMin, outMax) {
        if (inMax === inMin) return outMin;
        return ((value - inMin) * (outMax - outMin)) / (inMax - inMin) + outMin;
    },

    clamp(value, min, max) {
        return Math.min(Math.max(value, min), max);
    },

    getCurrentSession() {
        const now = new Date();
        const hour = now.getUTCHours();
        
        if (hour >= 7 && hour < 12) return { name: "LONDRES", active: true };
        if (hour >= 12 && hour < 16) return { name: "LONDRES/NY", active: true };
        if (hour >= 16 && hour < 21) return { name: "NUEVA YORK", active: true };
        return { name: "ASIA/CERRADO", active: false };
    },

    isKillzone() {
        const session = this.getCurrentSession();
        return session.active;
    },

    generateId() {
        return Math.random().toString(36).substr(2, 9);
    }
};