export default `

<p class="empty" id="empty">Không tìm thấy nội dung phù hợp. Thử từ khóa khác, hoặc bỏ dấu.</p>
</main>
</div>
<footer>VNBot · Đội nhân viên AI của riêng bạn · <a href="https://vnbot.run">vnbot.run</a><br>Cộng đồng hỗ trợ: <a href="https://zalo.me/g/qd14ki3pghxb5u3enjxh" target="_blank" rel="noopener">nhóm Zalo Cộng đồng VNBot</a> · Sổ tay VNBot 0.6.1</footer>
<button class="totop" id="totop" type="button" aria-label="Lên đầu trang">↑</button>

<script>(function(){
  var $=function(s,r){return (r||document).querySelector(s)}, $$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
  // copy buttons
  $$('pre').forEach(function(pre){
    var b=document.createElement('button');b.className='copy';b.type='button';b.textContent='Sao chép';
    b.addEventListener('click',function(){
      var t=pre.querySelector('code').innerText;
      var done=function(){b.textContent='Đã chép';setTimeout(function(){b.textContent='Sao chép'},1500)};
      if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(done,fallback)}else{fallback()}
      function fallback(){var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');done()}catch(e){}document.body.removeChild(ta)}
    });
    pre.appendChild(b);
  });
  // wrap tables for horizontal scroll
  $$('table.tbl').forEach(function(t){var w=document.createElement('div');w.className='tblwrap';t.parentNode.insertBefore(w,t);w.appendChild(t)});
  // checklists with memory
  var store={};try{store=JSON.parse(localStorage.getItem('vnbot-playbook-check')||'{}')}catch(e){}
  $$('ul.check').forEach(function(ul){
    var k=ul.getAttribute('data-key')||'x';
    $$('input[type=checkbox]',ul).forEach(function(cb,i){
      var id=k+'-'+i;cb.checked=!!store[id];cb.parentNode.classList.toggle('done',cb.checked);
      cb.addEventListener('change',function(){store[id]=cb.checked;cb.parentNode.classList.toggle('done',cb.checked);try{localStorage.setItem('vnbot-playbook-check',JSON.stringify(store))}catch(e){}});
    });
  });
  // progress bar, to top
  var bar=$('#bar'),tt=$('#totop');
  function onScroll(){var h=document.documentElement;var p=h.scrollTop/(h.scrollHeight-h.clientHeight||1);bar.style.width=(p*100)+'%';tt.classList.toggle('show',h.scrollTop>800)}
  window.addEventListener('scroll',onScroll,{passive:true});onScroll();
  tt.addEventListener('click',function(){window.scrollTo({top:0,behavior:'smooth'})});
  // active toc
  var links={};$$('.toc a[href^="#"]').forEach(function(a){links[a.getAttribute('href').slice(1)]=a});
  if('IntersectionObserver' in window){
    var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){$$('.toc a.active').forEach(function(a){a.classList.remove('active')});var a=links[e.target.id];if(a){a.classList.add('active')}}})},{rootMargin:'-20% 0px -70% 0px'});
    $$('section.ch').forEach(function(s){io.observe(s)});
  }
  // mobile menu
  $('#menu').addEventListener('click',function(){document.body.classList.toggle('toc-open')});
  $$('.toc a').forEach(function(a){a.addEventListener('click',function(){document.body.classList.remove('toc-open')})});
  // search + level filter
  function norm(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/đ/g,'d')}
  var secs=$$('section.ch').map(function(s){return {el:s,txt:norm(s.textContent),lv:s.getAttribute('data-level')}});
  var q=$('#q'),cnt=$('#qcount'),empty=$('#empty'),level='all';
  function clearMarks(){$$('mark.hl').forEach(function(m){var p=m.parentNode;p.replaceChild(document.createTextNode(m.textContent),m);p.normalize()})}
  function markIn(root,term){
    var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:function(n){return n.parentNode.closest('pre,script,style,svg,button')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});
    var nodes=[],n;while(n=w.nextNode())nodes.push(n);
    var hits=0;
    nodes.forEach(function(node){
      var t=node.nodeValue,nt=norm(t),idx=nt.indexOf(term);if(idx<0||hits>200)return;
      var frag=document.createDocumentFragment(),last=0;
      while(idx>=0){frag.appendChild(document.createTextNode(t.slice(last,idx)));var m=document.createElement('mark');m.className='hl';m.textContent=t.slice(idx,idx+term.length);frag.appendChild(m);last=idx+term.length;hits++;idx=nt.indexOf(term,last)}
      frag.appendChild(document.createTextNode(t.slice(last)));node.parentNode.replaceChild(frag,node);
    });
    $$('mark.hl',root).forEach(function(m){var d=m.closest('details');if(d)d.open=true});
  }
  function apply(){
    clearMarks();hit=-1;applied=q.value;
    var term=norm(q.value.trim()),shown=0;
    secs.forEach(function(s){
      var okL=(level==='all'||s.lv===level||s.lv==='all');
      var okQ=!term||s.txt.indexOf(term)>=0;
      var ok=okL&&okQ;s.el.classList.toggle('hide',!ok);
      var a=links[s.el.id];if(a)a.classList.toggle('hide',!ok);
      if(ok){shown++;if(term.length>1)markIn(s.el,term)}
    });
    $$('.toc h4').forEach(function(h){var n=h.nextElementSibling,any=false;while(n&&n.tagName==='A'){if(!n.classList.contains('hide'))any=true;n=n.nextElementSibling}h.style.display=any?'':'none'});
    cnt.textContent=(term||level!=='all')?shown+' chương':'';
    q.parentNode.classList.toggle('has-count',!!cnt.textContent);
    empty.style.display=shown?'none':'block';
  }
  var hit=-1,applied='',box=q.parentNode,touch=window.matchMedia('(pointer:coarse)').matches;
  function go(step){
    if(q.value!==applied){clearTimeout(tmr);apply()}
    var h=$$('section.ch:not(.hide) mark.hl').filter(function(m){return m.getClientRects().length});
    $$('mark.hl.cur').forEach(function(m){m.classList.remove('cur')});
    if(!h.length)return;
    if(hit<0&&step>0){var best=-1,bl=1e9;h.forEach(function(m,i){var t=m.closest('h2,h3,h4');if(t&&t.textContent.length<bl){bl=t.textContent.length;best=i}});if(best>=0)hit=best-1}
    hit=(hit+step+h.length)%h.length;var m=h[hit];m.classList.add('cur');
    m.scrollIntoView({behavior:'smooth',block:m.closest('h2,h3,h4')?'start':'center'});
    cnt.textContent=(hit+1)+'/'+h.length;box.classList.add('has-count');
  }
  function openSugg(){box.classList.toggle('open',document.activeElement===q&&!q.value)}
  var tmr;q.addEventListener('input',function(){openSugg();clearTimeout(tmr);tmr=setTimeout(apply,180)});
  q.addEventListener('focus',openSugg);
  q.addEventListener('blur',function(){box.classList.remove('open')});
  q.addEventListener('keydown',function(e){
    if(e.key==='Escape'){q.value='';apply();openSugg()}
    else if(e.key==='Enter'){e.preventDefault();go(e.shiftKey?-1:1);if(touch)q.blur()}
  });
  $$('#sugg button').forEach(function(b){
    b.addEventListener('pointerdown',function(e){e.preventDefault()});
    b.addEventListener('click',function(){q.value=b.textContent;apply();q.blur();go(1)});
  });
  $$('.lvbtn').forEach(function(b){b.addEventListener('click',function(){level=b.getAttribute('data-lv');$$('.lvbtn').forEach(function(x){x.setAttribute('aria-pressed',x===b?'true':'false')});apply();var m=$('main');if(m)m.scrollIntoView({behavior:'smooth'})})});
  document.addEventListener('keydown',function(e){if(e.key==='/'&&document.activeElement.tagName!=='INPUT'&&document.activeElement.tagName!=='TEXTAREA'){e.preventDefault();q.focus()}});
})();
</script>



</body></html>`;
