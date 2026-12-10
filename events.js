const Events={
  init(){
    document.querySelectorAll("[data-tf]").forEach(b=>b.addEventListener("click",()=>{
      document.querySelectorAll("[data-tf]").forEach(x=>x.classList.toggle("active",x===b));
      Main.changeTimeframe(b.dataset.tf);
    }));
    document.getElementById("clear-log").addEventListener("click",()=>document.getElementById("console-output").replaceChildren());
    document.getElementById("chart-zoom-in").addEventListener("click",()=>Chart.zoomIn());
    document.getElementById("chart-zoom-out").addEventListener("click",()=>Chart.zoomOut());
    document.getElementById("chart-now").addEventListener("click",()=>Chart.goLive());
    document.getElementById("chart-reset-axis").addEventListener("click",()=>Chart.resetPriceScale());
    document.querySelectorAll("[data-overlay]").forEach(b=>b.addEventListener("click",()=>{
      const enabled=!b.classList.contains("off");
      b.classList.toggle("off",enabled);b.setAttribute("aria-pressed",String(!enabled));
      Chart.toggleOverlay(b.dataset.overlay,!enabled);
    }));
  }
};
