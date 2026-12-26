(function(){
  var $=function(id){return document.getElementById(id)};
  var bot=$('nonHero'),guide=$('nonGuide'),pop=$('nonPop');
  var calm=window.matchMedia('(prefers-reduced-motion:reduce)');
  function setOpen(open,refocus){
    pop.hidden=!open;
    bot.setAttribute('aria-expanded',String(open));
    if(open)pop.scrollIntoView({block:'nearest',behavior:calm.matches?'auto':'smooth'});
    else if(refocus)bot.focus();
  }
  bot.addEventListener('click',function(){setOpen(pop.hidden)});
  $('nonClose').addEventListener('click',function(){setOpen(false,true)});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!pop.hidden){e.preventDefault();setOpen(false,true)}});
  document.addEventListener('pointerdown',function(e){if(!pop.hidden&&!guide.contains(e.target))setOpen(false)});
  function syncLang(){
    var l=(document.documentElement.lang||'').toLowerCase().indexOf('en')===0?'en':'vi';
    guide.querySelectorAll('[data-vi]').forEach(function(n){n.textContent=n.getAttribute('data-'+l)});
    guide.querySelectorAll('[data-vi-label]').forEach(function(n){n.setAttribute('aria-label',n.getAttribute('data-'+l+'-label'))});
  }
  new MutationObserver(syncLang).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  syncLang();
  var ring=$('ring');
  function syncRing(){
    var h=document.documentElement.scrollHeight-window.innerHeight;
    ring.style.strokeDashoffset=163.36*(1-(h>0?Math.min(1,window.scrollY/h):0));
  }
  window.addEventListener('scroll',syncRing,{passive:true});
  syncRing();
})();
