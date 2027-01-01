'use strict';
const $=id=>document.getElementById(id);
pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
let archive=null;
const selected=()=>[...new Map([...$('files').files,...$('folder').files].filter(f=>/\.pdf$/i.test(f.name)).map(f=>[(f.webkitRelativePath||f.name)+'|'+f.size,f])).values()];
for(const id of ['files','folder']) $(id).onchange=()=>{$('count').textContent=selected().length+' PDF seleccionados';};
function points(i){let j=i%25;return [i<25?246:467,j<10?399.5+j*20.55:610.5+(j-10)*20.48];}
async function scan(bytes){
 const doc=await pdfjsLib.getDocument({data:bytes.slice()}).promise;
 if(doc.numPages!==1){await doc.destroy();throw Error('Se requiere una hoja por PDF');}
 try{
 const page=await doc.getPage(1), vp=page.getViewport({scale:2});
 const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);
 const ctx=c.getContext('2d',{willReadFrequently:true});await page.render({canvasContext:ctx,viewport:vp}).promise;
 const w=c.width,h=c.height,d=ctx.getImageData(0,0,w,h).data;
 const dark=(x,y)=>{let k=(Math.round(y)*w+Math.round(x))*4;return d[k]<100&&d[k+1]<100&&d[k+2]<100;};
 function marker(nx,ny){
 const left=nx<.5,top=ny<.5;
 const x0=Math.floor(w*(left?.045:.70)),x1=Math.ceil(w*(left?.30:.955));
 const y0=Math.floor(h*(top?.035:.76)),y1=Math.ceil(h*(top?.22:.965));
 let best=null;
 for(let y=y0;y<y1;y+=2)for(let x=x0;x<x1;x+=2){
 if(!dark(x,y)||!dark(x-w*.007,y)||!dark(x+w*.007,y)||!dark(x,y-h*.005)||!dark(x,y+h*.005))continue;
 let l=x,r=x,t=y,b=y;
 while(l>0&&dark(l-1,y))l--;while(r<w-1&&dark(r+1,y))r++;while(t>0&&dark(x,t-1))t--;while(b<h-1&&dark(x,b+1))b++;
 const bw=r-l+1,bh=b-t+1;
 if(bw<w*.016||bw>w*.055||bh<h*.011||bh>h*.045||bw/bh<.78||bw/bh>1.28)continue;
 let fill=0,total=0;for(let yy=t+1;yy<b;yy+=2)for(let xx=l+1;xx<r;xx+=2){total++;if(dark(xx,yy))fill++;}
 if(!total||fill/total<.94)continue;
 const cx=(l+r)/2,cy=(t+b)/2,score=bw*bh*(fill/total);
 if(!best||score>best.score)best={x:cx,y:cy,score};
 }
 if(!best)throw Error('No se localizaron los cuadrados de registro');
 return [best.x,best.y];
 }
 const a=marker(100/768,106/1024),b=marker(668/768,106/1024),e=marker(100/768,940/1024),f=marker(668/768,940/1024);
 if(b[0]-a[0]<w*.5||f[0]-e[0]<w*.5||e[1]-a[1]<h*.55||f[1]-b[1]<h*.55)throw Error('Geometría de registro no válida');
 const sx=(b[0]-a[0]+f[0]-e[0])/1136,sy=(e[1]-a[1]+f[1]-b[1])/1668;
 const map=(x,y)=>{let u=(x-100)/568,v=(y-106)/834;return [a[0]*(1-u)*(1-v)+b[0]*u*(1-v)+e[0]*(1-u)*v+f[0]*u*v,a[1]*(1-u)*(1-v)+b[1]*u*(1-v)+e[1]*(1-u)*v+f[1]*u*v];};
 const answers=[],positions=[];
 for(let i=0;i<50;i++){let [x,y]=points(i),scores=[];
 for(let j=0;j<4;j++){let [cx,cy]=map(x+j*22,y),best=0;
 for(const dx of [-2,0,2])for(const dy of [-4,-2,0,2,4]){let n=0,total=0;for(let u=-4;u<=4;u++)for(let v=-4;v<=4;v++)if(u*u+v*v<=16){total++;if(dark(cx+(u+dx)*sx,cy+(v+dy)*sy))n++;}best=Math.max(best,n/total);}
 scores.push(best);}
 let hits=scores.map((s,j)=>s>=.72?j:-1).filter(j=>j>=0);
 answers.push(hits.length===1&&scores.every((s,j)=>j===hits[0]||s<.45)?'ABCD'[hits[0]]:scores.every(s=>s<.45)?'-':'?');
 let p=map(x+91,y);positions.push([p[0]/w,p[1]/h]);}
 return {answers,positions,rotation:page.rotate};
 }finally{await doc.destroy();}
}
function key(){let k=$('key').value.toUpperCase().replace(/[\s,;]+/g,'');if(!/^[ABCD]{50}$/.test(k))throw Error('Confirma exactamente 50 letras A–D');return [...k];}
$('read').onclick=async()=>{try{let f=$('keyfile').files[0];if(!f)throw Error('Selecciona el solucionario');let r=await scan(new Uint8Array(await f.arrayBuffer()));$('key').value=r.answers.join(' ');$('keyinfo').textContent='Comprueba las 50 respuestas antes de corregir. Sustituye cualquier ? o -.';}catch(e){$('keyinfo').textContent=e.message+'; introduce las respuestas manualmente.';}};
async function annotate(bytes,r,k){
 const {PDFDocument,StandardFonts,rgb}=PDFLib;let doc=await PDFDocument.load(bytes),p=doc.getPages()[0],font=await doc.embedFont(StandardFonts.HelveticaBold),{width:w,height:h}=p.getSize();
 if(r.rotation!==0)throw Error('Rotación PDF no admitida; exporta la hoja en orientación vertical');
 let counts={correct:0,wrong:0,blank:0,review:0};
 for(let i=0;i<50;i++){let a=r.answers[i],s=a==='?'?'review':a==='-'?'blank':a===k[i]?'correct':'wrong';counts[s]++;
 let color={correct:rgb(0,.55,.2),wrong:rgb(.85,.08,.12),blank:rgb(.45,.45,.45),review:rgb(.85,.45,0)}[s];
 let [x,y]=r.positions[i];p.drawText({correct:'OK',wrong:'X',blank:'-',review:'?'}[s],{x:x*w,y:(1-y)*h-3,size:9,font,color});}
 let score=counts.correct-counts.wrong*.25, grade=score/5, pending=counts.review>0;
 p.drawText(pending?'PENDIENTE DE REVISION':'Resultado: '+score.toFixed(2)+' / 50',{x:w*.16,y:h*.965,size:15,font,color:rgb(.1,.2,.25)});
 p.drawText(pending?'Nota pendiente':'Nota: '+grade.toFixed(2)+' / 10',{x:w*.16,y:h*.942,size:13,font});
 p.drawText('Aciertos: '+counts.correct+'  Errores: '+counts.wrong+'  Blancas: '+counts.blank+'  Dudosas: '+counts.review,{x:w*.16,y:h*.922,size:9,font});
 return {pdf:await doc.save(),counts,score:pending?null:score,grade:pending?null:grade};
}
$('run').onclick=async()=>{let btn=$('run');btn.disabled=true;$('download').disabled=true;archive=null;$('results').replaceChildren();try{
 let k=key(),files=selected();if(!files.length)throw Error('Selecciona los exámenes');let zip=new JSZip(),rows=[];
 for(let i=0;i<files.length;i++){let f=files[i];$('status').textContent='Procesando '+(i+1)+' / '+files.length+': '+f.name;let bytes=new Uint8Array(await f.arrayBuffer()),name=String(i+1).padStart(3,'0')+'_'+f.name;
 try{let r=await scan(bytes),a=await annotate(bytes,r,k);zip.file((a.counts.review?'Revision/':'Corregidos/')+name,a.pdf);rows.push({'Archivo':f.name,'Aciertos':a.counts.correct,'Errores':a.counts.wrong,'Blancas':a.counts.blank,'Dudosas':a.counts.review,'Puntos / 50':a.score,'Nota / 10':a.grade,'Estado':a.counts.review?'Revisar':'Corregido',...Object.fromEntries(r.answers.map((v,j)=>['P'+(j+1),v]))});}
 catch(e){zip.file('Revision/'+name,bytes);rows.push({'Archivo':f.name,'Estado':'Revisar: '+e.message});}
 await new Promise(resolve=>setTimeout(resolve,0));}
 let wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(rows),'Notas');zip.file('Notas.xlsx',XLSX.write(wb,{bookType:'xlsx',type:'array'}));archive=await zip.generateAsync({type:'blob'});
 $('status').textContent='Finalizado: '+rows.filter(r=>r.Estado==='Corregido').length+' corregidos, '+rows.filter(r=>r.Estado!=='Corregido').length+' pendientes de revisión.';$('download').disabled=false;
 let table=document.createElement('table');for(let row of [['Archivo','Aciertos','Errores','Blancas','Nota / 10','Estado'],...rows.map(r=>[r.Archivo,r.Aciertos,r.Errores,r.Blancas,r['Nota / 10'],r.Estado])]){let tr=table.insertRow();for(let value of row)tr.insertCell().textContent=value??'—';}$('results').append(table);
 }catch(e){$('status').textContent=e.message;}finally{btn.disabled=false;}};
$('download').onclick=()=>{if(!archive)return;let url=URL.createObjectURL(archive),a=document.createElement('a');a.href=url;a.download='Resultados_PMQ.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
