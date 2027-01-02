/* Integration test: npm modules pdf-lib, pdfjs-dist, @napi-rs/canvas; Python PyMuPDF and Pillow.
 * Run node tests/printed.test.js. All identities and marks are fictional. */
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process'),{File}=require('node:buffer');
const omr=require('../pg-omr.js'),PDFLib=require('pdf-lib'),{createCanvas,loadImage,DOMMatrix,ImageData,Path2D}=require('@napi-rs/canvas');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'pg3-test-'));
global.PGOMR=omr;global.PGMeta=require('../pg-metadata.js');global.PDFLib=PDFLib;global.window=global;global.addEventListener=()=>{};global.requestAnimationFrame=f=>setTimeout(f,0);global.cancelAnimationFrame=clearTimeout;global.File=File;
const elements=new Map();Object.assign(global,{DOMMatrix,ImageData,Path2D});global.document={createElement(tag){if(tag==='canvas')return createCanvas(1,1);throw Error(tag)},getElementById(id){if(!elements.has(id))elements.set(id,{value:({questionCount:50,scoreCorrect:1,scoreWrong:-.25,scoreBlank:0,pgFormat:'profgrader'})[id]?.toString()??'',classList:{add(){},remove(){}},querySelectorAll(){return[]},replaceChildren(){}});return elements.get(id)},querySelectorAll(){return[]}};
require('../exam-builder-v4.js');require('../pg-correction-v3.js');
async function make(c,student,answers,name){
 const d=await PDFLib.PDFDocument.load(await PGSheet(student,c)),p=d.getPage(0);
 for(let i=0;i<answers.length;i++){const q=omr.points(i,c.preguntas,c.opciones),v=answers[i];for(let j=0;j<c.opciones;j++){const b=q.bubbles[j];if(v==='ABCD'[j]||(v==='?'&&j<2))p.drawCircle({x:b.x,y:b.y,size:5.7,color:PDFLib.rgb(.04,.04,.04)});}}
 if(name==='invalid'){for(const [i,mode] of [[4,'tick'],[5,'cross'],[6,'partial']]){const b=omr.points(i,c.preguntas,c.opciones).bubbles[0],x=b.x,y=b.y;const line=(a,b,c,d)=>p.drawLine({start:{x:x+a,y:y+b},end:{x:x+c,y:y+d},color:PDFLib.rgb(.05,.05,.05),thickness:1.6});if(mode==='tick'){line(-4,0,-1,-3);line(-1,-3,4,4);}else if(mode==='cross'){line(-4,-4,4,4);line(-4,4,4,-4);}else p.drawCircle({x,y,size:3.3,color:PDFLib.rgb(.1,.1,.1)});}}
 const f=path.join(root,name+'.pdf');fs.writeFileSync(f,await d.save());return f;
}
async function scan(file,config){const img=await loadImage(file),canvas=createCanvas(img.width,img.height);canvas.getContext('2d').drawImage(img,0,0);const r=omr.recognize(canvas,config);if(r.role==='key'){const c=omr.discover(canvas,PGMeta);assert.deepEqual(c,{...config,alumnos:[]});}else{r.student=await PGMeta.studentFrom(omr.readMetadata(canvas,r.map,PGMeta),config,r.id);}return r;}
(async()=>{let count=0;try{
 const config={version:'PG4',secret:PGMeta.newSecret(),codigo:'a917f40b',clase:'Asignatura de prueba',centro:'UIC',convocatoria:'Primera convocatoria',preguntas:50,opciones:4,puntuacion:{correcta:2,incorrecta:-.5,blanco:-.1}},student={id:'000123',nombre:'Genérico',apellido:'Prueba',email:'fiction@example.invalid'};
 const {centro,...oldConfig}=config;assert.deepEqual(PGMeta.configFrom(PGMeta.unpack(PGMeta.keyPayload(oldConfig))),{...oldConfig,alumnos:[]});const keyBits=PGMeta.keyPayload(config),single=keyBits.slice();single[5]^=1;assert.deepEqual(PGMeta.configFrom(PGMeta.unpack(single)),{...config,alumnos:[]});const double=single.slice();double[365]^=1;assert.equal(PGMeta.unpack(double),null);
 const encrypted=PGMeta.unpack(await PGMeta.studentPayload(config,student));assert.deepEqual(await PGMeta.studentFrom(encrypted,config,student.id),student);await assert.rejects(()=>PGMeta.studentFrom(encrypted,{...config,secret:PGMeta.newSecret()},student.id),/no verificable/);await assert.rejects(()=>PGMeta.studentFrom(encrypted,config,'000999'),/no verificable/);
 const notes=PGNotesRows([{ID:'000123',Nombre:'Alícia',Apellido:'García',Email:'a@example.invalid',Nota:5.4,Estado:'Corregido'},{ID:'000124',Nombre:'Joan',Apellido:'Puig',Email:'',Nota:null,Estado:'Revisar marcas'}],config,'profgrader');assert.deepEqual(Object.keys(notes[0]),['Nombre','Apellido','Email','Nota']);assert.deepEqual(notes.map(x=>x.Nota),[5.4,null]);
 const key=Array.from({length:50},(_,i)=>'ABCD'[i%4]),answers=key.map((v,i)=>i%5===0?'-':i%5===1?'ABCD'[(i+1)%4]:v),amb=answers.slice();amb[4]='?';
 const pdfjs=await import(require('node:url').pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);global.pdfjsLib={getDocument:o=>pdfjs.getDocument({...o,standardFontDataUrl:path.join(path.dirname(require.resolve('pdfjs-dist/package.json')),'standard_fonts')+'/'})};
 const cases=[['key',null,key],['student',student,answers],['uncertain',{...student,id:'000124'},amb]];
 for(const [name,s,a] of cases)await make(config,s,a,name);
 const invalid=answers.slice();invalid[4]=invalid[5]=invalid[6]='-';await make(config,{...student,id:'000125'},invalid,'invalid');
 const multi=await PDFLib.PDFDocument.create();for(const name of ['student','uncertain']){const d=await PDFLib.PDFDocument.load(fs.readFileSync(path.join(root,name+'.pdf')));multi.addPage((await multi.copyPages(d,[0]))[0]);}const bytes=await multi.save();const split=await PGExpandFiles([new File([bytes],'lote.pdf',{type:'application/pdf'})]);assert.equal(split.length,2);const reunited=await PGCombinePdfs(await Promise.all(split.map(async f=>new Uint8Array(await f.arrayBuffer()))));assert.equal((await PDFLib.PDFDocument.load(reunited)).getPageCount(),2);const pending=await PGReviewPdf(split[0],'Identificador duplicado');assert.equal((await PDFLib.PDFDocument.load(pending)).getPageCount(),1);const output=await PGCombinePdfs([new Uint8Array(await split[0].arrayBuffer()),pending]);assert.equal((await PDFLib.PDFDocument.load(output)).getPageCount(),2);
 const roster=PGParseRoster([['Nom','Cognoms','Correu'],['Alícia','García','a@example.invalid'],['Joan','Puig','']]);assert.equal(roster.length,2);assert.equal(roster[1].email,'');assert.equal(roster[0].nombre,'Alícia');assert.throws(()=>PGParseRoster([['x','y'],['a','']]),/Fila 2/);
 const keyPdf=await PGRaster(new File([fs.readFileSync(path.join(root,'key.pdf'))],'key.pdf',{type:'application/pdf'}));assert.deepEqual(omr.discover(keyPdf,PGMeta),{...config,alumnos:[]});

 const gradedPdfs=[];for(const [i,f] of split.entries()){const raster=await PGRaster(f),result=omr.recognize(raster,config);assert.deepEqual(result.answers,i?amb:answers);assert.equal(result.id,i?'000124':'000123');const decoded=await PGMeta.studentFrom(omr.readMetadata(raster,result.map,PGMeta),config,result.id);assert.equal(decoded.nombre,student.nombre);assert.equal(decoded.email,student.email);const marks=omr.score(result.answers,key,config.puntuacion);const pdf=await PGMarked({...result,canvas:raster},key,config,marks);gradedPdfs.push(pdf);count++;const d=await PDFLib.PDFDocument.load(await f.arrayBuffer());assert.equal(d.getPageCount(),1);fs.writeFileSync(path.join(root,'split'+i+'.pdf'),Buffer.from(await f.arrayBuffer()));}
 const markedBundle=await PGCombinePdfs(gradedPdfs);fs.writeFileSync(path.join(root,'corrected.pdf'),markedBundle);const reported=execFileSync('python',['-c',"import fitz,sys;d=fitz.open(sys.argv[1]); print(d[0].get_text()); print(d[1].get_text())",path.join(root,'corrected.pdf')],{encoding:'utf8'});assert.match(reported,/Nota: 5.40 \/ 10/);assert.match(reported,/Nota pendiente/);
 // Render the actual PDF output, not a second hand-built approximation. JPEG includes rotation and paper perspective.
 execFileSync('python',['-c',`import fitz, sys, glob, os
from PIL import Image, ImageEnhance
for p in glob.glob(sys.argv[1]+'/*.pdf'):
 d=fitz.open(p); pix=d[0].get_pixmap(matrix=fitz.Matrix(2.5,2.5),alpha=False)
 im=Image.frombytes('RGB',(pix.width,pix.height),pix.samples); im.save(p[:-4]+'.png')
 w,h=im.size
 skew=im.transform((w,h),Image.Transform.PERSPECTIVE,(1.025,.018,-17,-.014,1.025,10,.000014,-.000007),Image.Resampling.BICUBIC,fillcolor='white')
 ImageEnhance.Contrast(skew).enhance(.85).rotate(90,expand=True).save(p[:-4]+'.jpg',quality=82)
`,root]);
 for(const [name,s,a] of [...cases,['split0',student,answers],['split1',{...student,id:'000124'},amb]])for(const extension of ['png','jpg']){
  const r=await scan(path.join(root,name+'.'+extension),config);assert.deepEqual(r.answers,a,name+'.'+extension);assert.equal(r.role,s?'student':'key');assert.equal(r.id,s?.id??'');if(s)assert.deepEqual(r.student,s);const marks=omr.score(r.answers,key,config.puntuacion);if(a.includes('?'))assert.equal(marks.grade,null);else if(s)assert.equal(marks.grade,5.4);count++;
 }
 // Image-only scanner PDF: embed the rendered page images, without text layers.
 const scanned=await PDFLib.PDFDocument.create();
 for(const [name,ext] of [['student','png'],['uncertain','jpg']]){const data=fs.readFileSync(path.join(root,name+'.'+ext)),im=ext==='png'?await scanned.embedPng(data):await scanned.embedJpg(data);const p=scanned.addPage([im.width/2.5,im.height/2.5]);p.drawImage(im,{x:0,y:0,width:im.width/2.5,height:im.height/2.5});}
 const imagePages=await PGExpandFiles([new File([await scanned.save()],'escaneo.pdf',{type:'application/pdf'})]);assert.equal(imagePages.length,2);
 for(const [i,page] of imagePages.entries()){const raster=await PGRaster(page),result=omr.recognize(raster,config);assert.deepEqual(result.answers,i?amb:answers);assert.equal(result.id,i?'000124':'000123');assert.equal((await PGMeta.studentFrom(omr.readMetadata(raster,result.map,PGMeta),config,result.id)).email,student.email);assert.equal(omr.score(result.answers,key,config.puntuacion).grade,i?null:5.4);count++;}
 for(const ext of ['png','jpg']){const r=await scan(path.join(root,'invalid.'+ext),config);console.log('Invalid marks',ext,r.answers.slice(4,7),r.confidence.slice(4,7));assert.deepEqual(r.answers.slice(4,7),['?','?','?']);count++;}
 await assert.rejects(()=>scan(path.join(root,'student.png'),{...config,codigo:'b917f40b'}),/código/);
 for(const n of [1,25,100])for(const k of [2,3,4]){const c={...config,preguntas:n,opciones:k},a=Array.from({length:n},(_,i)=>i%3===0?'-':'ABCD'[i%k]);await make(c,student,a,'size');execFileSync('python',['-c',"import fitz,sys;d=fitz.open(sys.argv[1]);d[0].get_pixmap(matrix=fitz.Matrix(2.5,2.5)).save(sys.argv[2])",path.join(root,'size.pdf'),path.join(root,'size.png')]);const r=await scan(path.join(root,'size.png'),c);assert.deepEqual(r.answers,a,n+'/'+k);count++;}
 const used=new Set();assert.equal(omr.uniqueFilename(student,'fallback',used),'G. Prueba.pdf');assert.equal(omr.uniqueFilename(student,'fallback',used),'G. Prueba (2).pdf');
 console.log('PG4: '+count+' actual PDF/PNG/JPEG readings, two-page PDF split and merge, encrypted identity, flexible roster and four-column marks passed.');
 }finally{fs.rmSync(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
