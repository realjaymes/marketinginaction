/* Inside the app: load the tour video when it scrolls into view, play it muted, pause it off screen. */
document.addEventListener('DOMContentLoaded',function(){
  var vids=[].slice.call(document.querySelectorAll('.appx video[data-appx-src]'));
  if(!vids.length)return;
  var calm=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function load(v){if(v.dataset.loaded)return;v.dataset.loaded='1';var s=document.createElement('source');s.src=v.dataset.appxSrc;s.type=v.dataset.appxType;v.appendChild(s);v.load();}
  vids.forEach(function(v){if(calm)v.setAttribute('controls','');v.addEventListener('click',function(){if(v.paused){load(v);v.play();}else{v.pause();}});});
  if(!('IntersectionObserver' in window))return;
  var io=new IntersectionObserver(function(es){es.forEach(function(e){var v=e.target;if(!v.offsetParent)return;if(e.isIntersecting){load(v);if(!calm){var p=v.play();if(p&&p.catch)p.catch(function(){});}}else if(v.dataset.loaded){v.pause();}});},{rootMargin:'200px',threshold:.25});
  vids.forEach(function(v){io.observe(v);});
});
