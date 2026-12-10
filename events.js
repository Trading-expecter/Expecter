const Events = {
    resizeTimeout: null,

    init() {
        this.bindTimeframes();
        this.bindWindowResize();
    },

    bindTimeframes() {
        const buttons = document.querySelectorAll('.tf-btn');
        
        buttons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                const target = e.currentTarget;
                if (target.classList.contains('active')) return;

                buttons.forEach(b => b.classList.remove('active'));
                target.classList.add('active');

                const timeframe = target.getAttribute('data-tf');
                
                if (window.Main && typeof window.Main.changeTimeframe === 'function') {
                    window.Main.changeTimeframe(timeframe);
                }
            });
        });
    },

    bindWindowResize() {
        window.addEventListener('resize', () => {
            clearTimeout(this.resizeTimeout);
            this.resizeTimeout = setTimeout(() => {
                if (window.Chart) {
                    window.Chart.resize();
                }
                if (window.Main && typeof window.Main.redrawChart === 'function') {
                    window.Main.redrawChart();
                }
            }, 200);
        });
    }
};