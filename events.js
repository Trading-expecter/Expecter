const Events={
  init(){
    document.querySelectorAll("[data-tf]").forEach(b=>b.addEventListener("click",()=>{
      document.querySelectorAll("[data-tf]").forEach(x=>x.classList.toggle("active",x===b));
      Main.changeTimeframe(b.dataset.tf);
    }));
    document.getElementById("clear-log").addEventListener("click",()=>document.getElementById("console-output").replaceChildren());
  }
};
