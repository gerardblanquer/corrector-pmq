(()=>{'use strict';
const $=id=>document.getElementById(id);
const pages=['pgHome','builder','correctionPanel','subscriptionPanel','settingsPanel','helpPanel','adminPanel'];
const nav={builder:'createTab',correctionPanel:'correctTab'};
const menu=$('userMenu'),toggle=$('userMenuButton');
function closeMenu(returnFocus=false){menu.hidden=true;toggle.setAttribute('aria-expanded','false');if(returnFocus)toggle.focus();}
function page(id){if(id==='adminPanel'&&$('adminTab').hidden)return;for(const x of pages)$(x).hidden=x!==id;for(const [x,button] of Object.entries(nav)){if(id===x)$(button).setAttribute('aria-current','page');else $(button).removeAttribute('aria-current');}closeMenu();window.scrollTo({top:0,behavior:'auto'});}
const links={homeTab:'pgHome',createTab:'builder',correctTab:'correctionPanel',subTab:'subscriptionPanel',settingsTab:'settingsPanel',helpTab:'helpPanel',adminTab:'adminPanel'};
for(const [id,target] of Object.entries(links))$(id).onclick=()=>{page(target);if(target==='adminPanel')window.dispatchEvent(new Event('pg:admin-open'));};
toggle.onclick=()=>{const open=menu.hidden;menu.hidden=!open;toggle.setAttribute('aria-expanded',String(open));if(open)menu.querySelector('button').focus();};
document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!e.target.closest('.accountMenuWrap'))closeMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){e.preventDefault();closeMenu(true);}});
$('settingsLogout').onclick=()=>$('accountToggle').click();
$('refresh').onclick=()=>{if(confirm('¿Actualizar la página? Se perderán los archivos seleccionados.')){const u=new URL(location.href);u.searchParams.set('v',Date.now());location.replace(u.href);}};
const helps=['Instructions','Support','Legal'];
function help(which){for(const h of helps){const active=h===which;$('help'+h).hidden=!active;$('help'+h+'Tab').setAttribute('aria-selected',String(active));$('help'+h+'Tab').tabIndex=active?0:-1;}}
for(const h of helps){const btn=$('help'+h+'Tab');btn.onclick=()=>help(h);btn.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const i=e.key==='Home'?0:e.key==='End'?2:(helps.indexOf(h)+(e.key==='ArrowRight'?1:helps.length-1))%helps.length;help(helps[i]);$('help'+helps[i]+'Tab').focus();};}
help('Instructions');$('billingHelp').onclick=()=>{page('helpPanel');help('Legal');};
$('copySupport').onclick=async()=>{try{await navigator.clipboard.writeText('gerard.blanquer3@gmail.com');$('copyStatus').textContent='Correo copiado.';}catch{$('copyStatus').textContent='Selecciona y copia el correo que aparece arriba.';}};
const root=document.documentElement,pref=window.matchMedia('(prefers-reduced-motion: reduce)');let saved=false;
try{saved=localStorage.getItem('pg_reduce_motion')==='1';}catch{}
function applyMotion(){root.classList.toggle('reduce-motion',saved||pref.matches);$('reduceMotion').checked=saved;}$('reduceMotion').onchange=()=>{saved=$('reduceMotion').checked;try{localStorage.setItem('pg_reduce_motion',saved?'1':'0');}catch{}applyMotion();};pref.addEventListener?.('change',applyMotion);applyMotion();
let frame=0,px=0,py=0;
function resetMarks(){for(const mark of document.querySelectorAll('.pg-mark')){mark.style.setProperty('--lx','0px');mark.style.setProperty('--ly','0px');mark.style.setProperty('--lr','0deg');}}
document.addEventListener('pointermove',e=>{if(root.classList.contains('reduce-motion')||e.pointerType!=='mouse')return;px=e.clientX;py=e.clientY;if(frame)return;frame=requestAnimationFrame(()=>{frame=0;root.style.setProperty('--mx',Math.round(px/innerWidth*100)+'%');root.style.setProperty('--my',Math.round(py/innerHeight*100)+'%');for(const mark of document.querySelectorAll('.pg-mark')){const box=mark.getBoundingClientRect();if(!box.width)continue;const dx=px-(box.left+box.width/2),dy=py-(box.top+box.height/2),dist=Math.hypot(dx,dy);const strength=Math.max(0,1-dist/360);mark.style.setProperty('--lx',Math.max(-3,Math.min(3,dx*.025))*strength+'px');mark.style.setProperty('--ly',Math.max(-3,Math.min(3,dy*.025))*strength+'px');mark.style.setProperty('--lr',Math.max(-2,Math.min(2,dx*.015))*strength+'deg');}});},{passive:true});
document.addEventListener('pointerleave',resetMarks);
})();

