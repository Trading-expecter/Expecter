const Alerts={
  lastKey:null,
  notify(title,body,key){
    if(key&&key===this.lastKey)return;this.lastKey=key||null;
    if("Notification"in window&&Notification.permission==="granted")new Notification(title,{body});
  }
};
