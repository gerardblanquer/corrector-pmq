(()=>{const $=id=>document.getElementById(id);let roster=[];
function parseRoster(rows){
 if(!Array.isArray(rows)||rows.length<2)throw Error('El Excel debe incluir una fila de encabezados y al menos un alumno.');
 const list=[];for(let i=1;i<rows.length;i++){const r=rows[i]??[],[nombre,apellido,email]=[0,1,2].map(j=>String(r[j]??'').trim());if(!nombre&&!apellido&&!email)continue;if(!nombre||!apellido)throw Error('Fila '+(i+1)+': faltan el nombre o el apellido.');if(email&&!/^[^\s@]+@[^\s@]+$/.test(email))throw Error('Fila '+(i+1)+': correo no válido. Déjalo vacío si no lo conoces.');list.push({id:String(list.length+1).padStart(6,'0'),nombre,apellido,email});}if(!list.length||list.length>999999)throw Error('No hay alumnos válidos o la lista es demasiado grande.');return list;
}
window.PGParseRoster=parseRoster;
$('roster').onchange=async()=>{roster=[];try{const f=$('roster').files[0];if(!f)return;const wb=XLSX.read(await f.arrayBuffer());const ws=wb.Sheets[wb.SheetNames[0]];if(!ws||!ws['!ref'])throw Error('El Excel está vacío.');const last=XLSX.utils.decode_range(ws['!ref']).e.r;if(last>100000)throw Error('La hoja tiene demasiadas filas.');const rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',blankrows:true,range:{s:{r:0,c:0},e:{r:last,c:2}}});roster=parseRoster(rows);$('rosterStatus').textContent=roster.length+' alumnos preparados';}catch(e){roster=[];$('rosterStatus').textContent=e.message;}};
$('questionCount').oninput=()=> $('questionValue').textContent=$('questionCount').value;
async function sheet(student,config){
 const {clase:cls,preguntas:n,opciones:k,puntuacion:rule}=config;
 const {PDFDocument,StandardFonts,rgb}=PDFLib,d=await PDFDocument.create(),p=d.addPage([595,842]);
 const font=await d.embedFont(StandardFonts.Helvetica),bold=await d.embedFont(StandardFonts.HelveticaBold),brand=await d.embedFont(StandardFonts.CourierBold);
 const black=rgb(0,0,0),gray=rgb(.45,.45,.45),teal=rgb(.08,.38,.35),muted=rgb(.29,.44,.44),pale=rgb(.83,.90,.88);
 const clean=s=>String(s??'').replace(/[^\x20-\x7e\xa0-\xff]/g,'?');
 function t(s,x,y,size=10,f=font,color=black){p.drawText(clean(s),{x,y,size,font:f,color});}
 function fitted(s,x,y,maxWidth,size=10,f=font){let text=clean(s);while(text.length>1&&f.widthOfTextAtSize(text,size)>maxWidth)text=text.slice(0,-1); if(text!==clean(s))text=text.slice(0,-2)+'...';t(text,x,y,size,f);}
 const line=(x,y,w,color=gray,thickness=.5)=>p.drawLine({start:{x,y},end:{x:x+w,y},thickness,color});
 // Preserve all four registration squares and the PG1 bubble geometry.
 for(const x of [25,550])p.drawRectangle({x,y:797,width:20,height:20,color:black});for(const x of [35,560])p.drawCircle({x,y:35,size:9.5,color:black});
 // Gradient logo deliberately stays light enough to avoid being mistaken for a registration mark.
 const lx=59,ly=796,lw=20,lh=20;
 for(let i=0;i<26;i++){const f=i/25;p.drawRectangle({x:lx+i*lw/26,y:ly,width:lw/26+.02,height:lh,color:rgb(.25+.18*f,.72+.15*f,.66+.15*f)});}
 const white=rgb(1,1,1);
 function stroke(x1,y1,x2,y2,width=1.35,color=white){p.drawLine({start:{x:lx+x1*lw/26,y:ly+y1*lh/26},end:{x:lx+x2*lw/26,y:ly+y2*lh/26},thickness:width,color});}
 stroke(7,5,7,21);stroke(7,21,15,21);stroke(15,21,20,16);stroke(20,16,20,5);stroke(20,5,7,5);stroke(15,21,15,16);stroke(15,16,20,16);stroke(10,12,13,9,2.1,teal);stroke(13,9,18,14,2.1,teal);
 t('ProfGrader',85,800,16,brand,teal);
 t(student?'HOJA DE RESPUESTAS':'SOLUCIONARIO DEL PROFESOR',60,779,10,bold,muted);
 fitted('Nombre: '+(student?student.nombre+' '+student.apellido:''),60,758,250);
 fitted('Asignatura: '+cls,60,740,250);
 fitted('Centro: '+(config.centro??''),60,722,250);
 fitted('Convocatoria: '+(config.convocatoria??''),60,704,250);
 t('Hora:',60,686);line(95,684,180);t('Fecha:',60,668);line(95,666,180);
 if(config.version==='PG4'){
  t('Cómo marcar las respuestas',321,790,9,bold,teal);
  for(const x of [348,422,496])p.drawCircle({x,y:771,size:7.5,borderColor:gray,borderWidth:.6,...(x===348?{color:black}:{})});
  const m=(x,y,x2,y2)=>p.drawLine({start:{x,y},end:{x:x2,y:y2},thickness:1.6,color:black});
  m(417,771,421,767);m(421,767,427,777);m(491,766,501,776);m(491,776,501,766);
  t('Válido',335,756,7,bold,teal);t('No: tick',407,756,7,bold,rgb(.65,.12,.12));t('No: cruz',481,756,7,bold,rgb(.65,.12,.12));
  const bits=student?await PGMeta.studentPayload(config,student):PGMeta.keyPayload(config);
  for(let i=0;i<bits.length;i++)if(bits[i]){const {x,y}=PGMeta.matrixPoint(i);p.drawRectangle({x,y,width:PGMeta.STEP,height:PGMeta.STEP,color:black});}
  t('Código de lectura automática · No cubrir',321,614,7,font,muted);
 }else{
 p.drawRectangle({x:320,y:637,width:215,height:120,borderColor:pale,borderWidth:.8});
 t('Cómo marcar las respuestas',332,741,10,bold,teal);
 t('Una sola opción por pregunta',332,725,8);
 for(const x of [352,423,494])p.drawCircle({x,y:699,size:10,borderColor:gray,borderWidth:.8,...(x===352?{color:black}:{})});
 const markLine=(x,y,x2,y2)=>p.drawLine({start:{x,y},end:{x:x2,y:y2},thickness:2,color:black});
 markLine(417,699,422,694);markLine(422,694,430,706);markLine(488,693,500,705);markLine(488,705,500,693);
 t('Válido',340,677,8,bold,teal);t('No: tick',407,677,8,bold,rgb(.65,.12,.12));t('No: cruz',477,677,8,bold,rgb(.65,.12,.12));
 t('Rellena el círculo por completo en negro.',332,650,8);
 }
 t('Rellena completamente un único círculo.',60,650,9);
 t('Usa lápiz HB o 2B. Borra bien si cambias.',60,637,9);
 t('No uses ticks, cruces ni puntos.',60,624,9);
 const plus=v=>(v>0?'+':'')+String(v).replace('.',',');
 t('Acierto '+plus(rule.correcta)+'  |  Error '+plus(rule.incorrecta)+'  |  Blanco '+plus(rule.blanco),60,616,8,font,muted);
 line(48,607,499,pale,.8);
 for(let i=0;i<n;i++){const q=PGOMR.points(i,n,k);t(String(i+1),q.x,q.y-3,8);for(let j=0;j<k;j++){const {x,y}=q.bubbles[j];p.drawCircle({x,y,size:6.5,borderColor:gray,borderWidth:.7});t('ABCD'[j],x-2.6,y-2.8,7);}}
 // Machine-readable exam code: keep the strip intact on printed copies.
 PGOMR.codeBits(config,student?'student':'key',student?.id).forEach((bit,i)=>{if(bit){const b=PGOMR.codeTile(i,config);p.drawRectangle({x:b.x,y:b.y-b.h/2,width:b.w,height:b.h,color:black});}});
 t(config.version+' | '+n+' preguntas | '+k+' opciones',60,40,8,font,muted);
 const footer='Powered by ProfGrader';t(footer,535-font.widthOfTextAtSize(footer,9),40,9,font,teal);
 return d.save();
}
window.PGSheet=sheet;
function getRule(){const vals=['scoreCorrect','scoreWrong','scoreBlank'].map(id=>$(id).value);if(vals.some(v=>!v.trim()))throw Error('Completa los tres valores de puntuación.');return PGOMR.scoring({correcta:Number(vals[0]),incorrecta:Number(vals[1]),blanco:Number(vals[2])});}
function scorePreview(){const n=Number($('questionCount').value);try{const r=getRule();$('scorePreview').textContent='Puntuación máxima: '+Number((n*r.correcta).toFixed(4)).toLocaleString('es-ES')+' puntos. La nota se calculará sobre 10.';$('scorePreview').classList.remove('invalid');}catch(e){$('scorePreview').textContent=e.message;$('scorePreview').classList.add('invalid');}}
$('questionCount').oninput=()=>{$('questionValue').textContent=$('questionCount').value;scorePreview();};
for(const id of ['scoreCorrect','scoreWrong','scoreBlank'])$(id).oninput=scorePreview;
scorePreview();
$('buildExam').onclick=async()=>{const btn=$('buildExam');btn.disabled=true;const controls=['roster','className','centerName','convocatoria','questionCount','optionCount','scoreCorrect','scoreWrong','scoreBlank'];controls.forEach(id=>$(id).disabled=true);try{const cls=$('className').value.trim(),centro=$('centerName').value.trim(),convocatoria=$('convocatoria').value.trim(),n=Number($('questionCount').value),k=Number($('optionCount').value),puntuacion=getRule();if(!roster.length||!cls||!centro||!convocatoria)throw Error('Selecciona el Excel e introduce la asignatura, el centro y la convocatoria');if(!Number.isInteger(n)||n<1||n>100||![2,3,4].includes(k))throw Error('Configuración de preguntas inválida');const config={version:'PG4',secret:PGMeta.newSecret(),codigo:PGOMR.newCode(),clase:cls,centro,convocatoria,preguntas:n,opciones:k,puntuacion,alumnos:roster.slice()};PGMeta.keyPayload(config);if(!window.PGReserveGeneration)throw Error('No se pudo verificar el acceso. Recarga la página.');await window.PGReserveGeneration(roster.length,crypto.randomUUID());const zip=new JSZip(),used=new Set();for(const [i,s] of config.alumnos.entries()){$('buildStatus').textContent='Generando '+(i+1)+' / '+config.alumnos.length;zip.file('Alumnos/'+PGOMR.uniqueFilename(s,s.id,used),await sheet(s,config));}zip.file('Solucionario.pdf',await sheet(null,config));zip.file('configuracion.json',JSON.stringify(config,null,2));const blob=await zip.generateAsync({type:'blob'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ProfGrader-examen.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);$('buildStatus').textContent='Examen generado. Conserva el solucionario y el ZIP en privado. Para corregir solo necesitas el solucionario y las hojas de los alumnos.';window.dispatchEvent(new CustomEvent('pg:config-created',{detail:config}));}catch(e){$('buildStatus').textContent=e.message;}finally{btn.disabled=false;controls.forEach(id=>$(id).disabled=false);}};
})();

