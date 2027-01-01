(()=>{const $=id=>document.getElementById(id);let roster=[];
const norm=s=>String(s??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
$('roster').onchange=async()=>{roster=[];try{const f=$('roster').files[0];if(!f)return;const wb=XLSX.read(await f.arrayBuffer());const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,defval:''});const h=rows.shift().map(norm);const cols=['nombre','apellido','email'].map(x=>h.indexOf(x));if(cols.some(x=>x<0))throw Error('Columnas necesarias: Nombre, Apellido, Email');roster=rows.filter(r=>r.some(Boolean)).map((r,i)=>({id:String(i+1).padStart(6,'0'),nombre:String(r[cols[0]]).trim(),apellido:String(r[cols[1]]).trim(),email:String(r[cols[2]]).trim()}));if(!roster.length||roster.some(r=>!r.nombre||!r.apellido||!r.email.includes('@')))throw Error('Revisa los datos de los alumnos');$('rosterStatus').textContent=roster.length+' alumnos preparados';}catch(e){roster=[];$('rosterStatus').textContent=e.message;}};
$('questionCount').oninput=()=> $('questionValue').textContent=$('questionCount').value;
async function sheet(student,cls,n,k){
 const {PDFDocument,StandardFonts,rgb}=PDFLib,d=await PDFDocument.create(),p=d.addPage([595,842]);
 const font=await d.embedFont(StandardFonts.Helvetica),bold=await d.embedFont(StandardFonts.HelveticaBold),brand=await d.embedFont(StandardFonts.CourierBold);
 const black=rgb(0,0,0),gray=rgb(.45,.45,.45),teal=rgb(.08,.38,.35),muted=rgb(.29,.44,.44),pale=rgb(.83,.90,.88);
 const clean=s=>String(s??'').replace(/[^\x20-\x7e\xa0-\xff]/g,'?');
 function t(s,x,y,size=10,f=font,color=black){p.drawText(clean(s),{x,y,size,font:f,color});}
 function fitted(s,x,y,maxWidth,size=10,f=font){let text=clean(s);while(text.length>1&&f.widthOfTextAtSize(text,size)>maxWidth)text=text.slice(0,-1); if(text!==clean(s))text=text.slice(0,-2)+'...';t(text,x,y,size,f);}
 const line=(x,y,w,color=gray,thickness=.5)=>p.drawLine({start:{x,y},end:{x:x+w,y},thickness,color});
 // Preserve all four registration squares and the PG1 bubble geometry.
 for(const x of [25,550])for(const y of [25,797])p.drawRectangle({x,y,width:20,height:20,color:black});
 // Gradient logo deliberately stays light enough to avoid being mistaken for a registration mark.
 const lx=59,ly=793,lw=26,lh=26;
 for(let i=0;i<26;i++){const f=i/25;p.drawRectangle({x:lx+i,y:ly,width:1.04,height:lh,color:rgb(.25+.18*f,.72+.15*f,.66+.15*f)});}
 const white=rgb(1,1,1);
 function stroke(x1,y1,x2,y2,width=1.35,color=white){p.drawLine({start:{x:lx+x1,y:ly+y1},end:{x:lx+x2,y:ly+y2},thickness:width,color});}
 stroke(7,5,7,21);stroke(7,21,15,21);stroke(15,21,20,16);stroke(20,16,20,5);stroke(20,5,7,5);stroke(15,21,15,16);stroke(15,16,20,16);stroke(10,12,13,9,2.1,teal);stroke(13,9,18,14,2.1,teal);
 t('ProfGrader',94,800,21,brand,teal);
 t(student?'HOJA DE RESPUESTAS':'SOLUCIONARIO DEL PROFESOR',60,779,10,bold,muted);
 fitted('Nombre: '+(student?student.nombre+' '+student.apellido:''),60,753,250);
 fitted('Clase: '+cls,60,733,250);
 t('Hora:',60,713);line(95,711,180);t('Fecha:',60,693);line(95,691,180);
 t('Número de estudiante: '+(student?student.id:'000000'),320,753,10,bold);
 for(let c=0;c<6;c++)for(let r=0;r<10;r++){const x=340+c*23,y=729-r*12;p.drawCircle({x,y,size:4.7,borderColor:gray,borderWidth:.6,...(student&&Number(student.id[c])===r?{color:black}:{})});if(!student||Number(student.id[c])!==r)t(String(r),x-1.7,y-2,5);}
 t('Rellena completamente un círculo por pregunta.',60,661,9);
 t('Usa lápiz HB o 2B. Borra bien si cambias la respuesta.',60,646,9);
 t('No uses cruces, marcas ni puntos.',60,631,9);
 line(48,607,499,pale,.8);
 const cols=Math.ceil(n/25),cw=500/cols;
 for(let i=0;i<n;i++){const c=Math.floor(i/25),r=i%25,x=48+c*cw,y=585-r*21;t(String(i+1),x,y-3,8);for(let j=0;j<k;j++){const bx=x+25+j*20;p.drawCircle({x:bx,y,size:6.5,borderColor:gray,borderWidth:.7});t('ABCD'[j],bx-2.6,y-2.8,7);}}
 t('PG1 | '+n+' preguntas | '+k+' opciones',60,40,8,font,muted);
 const footer='Powered by ProfGrader';t(footer,535-font.widthOfTextAtSize(footer,9),40,9,font,teal);
 return d.save();
}
$('buildExam').onclick=async()=>{const btn=$('buildExam');btn.disabled=true;try{const cls=$('className').value.trim(),n=Number($('questionCount').value),k=Number($('optionCount').value);if(!roster.length||!cls)throw Error('Selecciona el Excel e introduce la clase');const zip=new JSZip();for(const [i,s] of roster.entries()){$('buildStatus').textContent='Generando '+(i+1)+' / '+roster.length;zip.file('Alumnos/'+s.id+'.pdf',await sheet(s,cls,n,k));}zip.file('Solucionario.pdf',await sheet(null,cls,n,k));const config={version:'PG1',clase:cls,preguntas:n,opciones:k,alumnos:roster};zip.file('configuracion.json',JSON.stringify(config,null,2));const blob=await zip.generateAsync({type:'blob'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ProfGrader-examen.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);$('buildStatus').textContent='Examen generado. La configuración ya está disponible en Corregir examen durante esta sesión. Conserva el ZIP para usarla más adelante.';window.dispatchEvent(new CustomEvent('pg:config-created',{detail:config}));}catch(e){$('buildStatus').textContent=e.message;}finally{btn.disabled=false;}};
})();

