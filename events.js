const Events = {
    init() {
        this.bindTimeframes();
        this.bindWindowResize();
    },

    bindTimeframes() {
        const buttons = document.querySelectorAll('.tf-btn');
        
        buttons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                if (btn.classList.contains('active')) return;

                buttons.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');

                const timeframe = btn.getAttribute('data-tf');
                
                if (window.Main && typeof window.Main.changeTimeframe === 'function') {
                    window.Main.changeTimeframe(timeframe);
                }
            });
        });
    },

    bindWindowResize() {
        let resizeTimeout;
        
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(() => {
                if (window.Chart) {
                    window.Chart.resize();
                    if (window.Main && typeof window.Main.redrawChart === 'function') {
                        window.Main.redrawChart();
                    }
                }
            }, 150);
        });
    }
};