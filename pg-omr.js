/* ProfGrader PG2: optical mark recognition, projective registration and exam identity.
   No network access. The same geometry is used in the PDF builder and reader. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PGOMR=api;})(typeof globalThis!=='undefined'?globalThis:this,()=>{
'use strict';
const LETTERS='ABCD',DEFAULT=Object.freeze({correcta:1,incorrecta:-.25,blanco:0});
const CODE_X=95,CODE_Y=59,CODE_STEP=7.2,CODE_WIDTH=5.8,CODE_HEIGHT=10;
function points(i,n,k){const x=48+Math.floor(i/25)*500/Math.ceil(n/25),y=585-i%25*21;return {x,y,bubbles:Array.from({length:k},(_,j)=>({x:x+25+j*20,y})),mark:{x:x+25+(k-1)*20+10,y}};}
function idPoint(col,digit){return {x:340+col*23,y:729-digit*12};}
function scoring(value){if(value==null)return {...DEFAULT};if(typeof value!=='object')throw Error('Puntuación inválida');const r={correcta:value.correcta,incorrecta:value.incorrecta,blanco:value.blanco};if(Object.values(r).some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>1000)||r.correcta<.01||r.incorrecta>0||r.blanco>0)throw Error('La puntuación debe tener un acierto entre 0,01 y 1000 y penalizaciones de 0 a -1000.');return r;}
function score(answers,key,rule){const r=scoring(rule);if(answers.length!==key.length||!key.length||key.some(x=>!LETTERS.includes(x)))throw Error('Solucionario no válido');let ok=0,bad=0,blank=0,review=0;const marks=answers.map((v,i)=>{const s=v==='-'?'blank':v===key[i]?'ok':LETTERS.includes(v)?'bad':'review';if(s==='ok')ok++;else if(s==='bad')bad++;else if(s==='blank')blank++;else review++;return s;});const points=ok*r.correcta+bad*r.incorrecta+blank*r.blanco,max=key.length*r.correcta;return {ok,bad,blank,review,marks,points:review?null:points,grade:review?null:10*points/max,max};}
function crc8(bytes){let crc=0;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc&128)?((crc<<1)^7)&255:(crc<<1)&255;}return crc;}
function codeBits(cfg,role,id){if(!/^[a-f0-9]{8}$/i.test(cfg.codigo??''))throw Error('Código de examen inválido');const bytes=cfg.codigo.match(/../g).map(x=>parseInt(x,16));if(['PG3','PG4'].includes(cfg.version)){const num=role==='key'?0:Number(id);if(!Number.isInteger(num)||num<0||num>999999||(!num&&role!=='key'))throw Error('Identificador inválido');const b=[num>>16,(num>>8)&255,num&255];return [0xd6,...bytes,...b,crc8([...bytes,...b,cfg.preguntas,cfg.opciones]),0xea].flatMap(x=>Array.from({length:8},(_,i)=>(x>>(7-i))&1));}const crc=crc8([...bytes,cfg.preguntas,cfg.opciones]);const all=[0xb6,...bytes,crc,0xc9];const bits=all.flatMap(b=>Array.from({length:8},(_,i)=>(b>>(7-i))&1));return role==='key'?[...bits,1,0]:role==='student'?[...bits,0,1]:bits;}
function codeTile(i,cfg){if(['PG3','PG4'].includes(cfg?.version))return {x:58+i*6,y:59,w:4.4,h:10};return {x:CODE_X+i*CODE_STEP,y:CODE_Y,w:CODE_WIDTH,h:CODE_HEIGHT};}
function newCode(){const b=new Uint8Array(4);crypto.getRandomValues(b);return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');}
function grayOfCanvas(canvas){const w=canvas.width,h=canvas.height,rgba=canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h).data,g=new Uint8Array(w*h);for(let i=0,j=0;i<g.length;i++,j+=4){const a=rgba[j+3]/255;g[i]=Math.round((rgba[j]*.299+rgba[j+1]*.587+rgba[j+2]*.114)*a+255*(1-a));}return {w,h,g};}
function imageSampler(img){return (x,y)=>{if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=img.w-1||y>=img.h-1)return 255;const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,p=j*img.w+i;return (img.g[p]*(1-u)+img.g[p+1]*u)*(1-v)+(img.g[p+img.w]*(1-u)+img.g[p+img.w+1]*u)*v;};}
function candidates(img){
 const scale=Math.min(1,1150/Math.max(img.w,img.h)),w=Math.max(1,Math.round(img.w*scale)),h=Math.max(1,Math.round(img.h*scale)),g=new Uint8Array(w*h),sample=imageSampler(img),sx=img.w/w,sy=img.h/h;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)g[y*w+x]=sample((x+.5)*sx,(y+.5)*sy);
 const stride=w+1,ii=new Uint32Array((h+1)*stride);
 for(let y=0;y<h;y++){let sum=0;for(let x=0;x<w;x++){sum+=g[y*w+x];ii[(y+1)*stride+x+1]=ii[y*stride+x+1]+sum;}}
 const mask=new Uint8Array(w*h),rad=Math.max(10,Math.round(Math.min(w,h)*.044));
 for(let y=0;y<h;y++){const y0=Math.max(0,y-rad),y1=Math.min(h,y+rad+1);for(let x=0;x<w;x++){const x0=Math.max(0,x-rad),x1=Math.min(w,x+rad+1),mean=(ii[y1*stride+x1]-ii[y0*stride+x1]-ii[y1*stride+x0]+ii[y0*stride+x0])/((x1-x0)*(y1-y0));const a=g[y*w+x];if(a<Math.min(190,mean-27))mask[y*w+x]=1;}}
 const queue=new Int32Array(w*h),out=[],min=Math.max(5,Math.min(w,h)*.009),max=Math.min(w,h)*.11;
 for(let i=0;i<mask.length;i++){if(!mask[i])continue;let head=0,tail=1;queue[0]=i;mask[i]=0;let left=w,right=0,top=h,bottom=0,xsum=0,ysum=0,lum=0;
  while(head<tail){const p=queue[head++],x=p%w,y=Math.floor(p/w);left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);xsum+=x;ysum+=y;lum+=g[p];for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if((dx===0&&dy===0)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;const q=p+dx+dy*w;if(mask[q]){mask[q]=0;queue[tail++]=q;}}}
  const bw=right-left+1,bh=bottom-top+1,fill=tail/(bw*bh),ratio=bw/bh,edge=left===0||right===w-1||top===0||bottom===h-1;
  if(!edge&&bw>=min&&bh>=min&&bw<=max&&bh<=max&&ratio>.46&&ratio<2.17&&fill>.47&&lum/tail<173){const area=tail*sx*sy;out.push({x:(xsum/tail+.5)*sx,y:(ysum/tail+.5)*sy,area,fill,rank:area*fill});}
 }
 // Sort by filled area; the four 20-point registration squares dominate printed text and circles.
 return out.sort((a,b)=>b.rank-a.rank).slice(0,22);
}
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const cross=(a,b,c)=>(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
function polygonArea(p){let a=0;for(let i=0;i<4;i++){const q=p[(i+1)%4];a+=p[i].x*q.y-p[i].y*q.x;}return a/2;}
function quadCandidates(cands,img){
 const ranked=[];
 for(let a=0;a<cands.length-3;a++)for(let b=a+1;b<cands.length-2;b++)for(let c=b+1;c<cands.length-1;c++)for(let d=c+1;d<cands.length;d++){
 const raw=[cands[a],cands[b],cands[c],cands[d]],cx=raw.reduce((s,p)=>s+p.x,0)/4,cy=raw.reduce((s,p)=>s+p.y,0)/4,p=raw.sort((u,v)=>Math.atan2(u.y-cy,u.x-cx)-Math.atan2(v.y-cy,v.x-cx));
 const area=polygonArea(p);if(area<img.w*img.h*.12||area>img.w*img.h*.97||p.some((x,i)=>cross(x,p[(i+1)%4],p[(i+2)%4])<area*.07))continue;
 const len=p.map((q,i)=>dist(q,p[(i+1)%4])),min=Math.min(...len),max=Math.max(...len);if(min<Math.min(img.w,img.h)*.22||max/min>4.5||len[0]/len[2]<.42||len[0]/len[2]>2.4||len[1]/len[3]<.42||len[1]/len[3]>2.4)continue;
 const expected=area*400/(525*772),sizes=p.map(q=>q.area/expected);if(sizes.some(r=>r<.2||r>3.1))continue;
 const e=Math.abs(Math.log((len[0]+len[2])/(len[1]+len[3]))),shape=Math.abs(e-Math.log(772/525));if(shape>.85)continue;
 const err=sizes.reduce((s,x)=>s+Math.abs(Math.log(x)),0)/4,quality=area/(img.w*img.h)*1.25-err*.6-shape*.4+p.reduce((s,q)=>s+q.fill,0)*.05;
 ranked.push({p,quality});
 }
 return ranked.sort((a,b)=>b.quality-a.quality).slice(0,12);
}
function homography(p){
 const [a,b,c,d]=p,dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x,dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y,den=dx1*dy2-dx2*dy1;
 if(Math.abs(den)<1)throw Error('Registro degenerado');const g=(dx3*dy2-dx2*dy3)/den,h=(dx1*dy3-dx3*dy1)/den,A=b.x-a.x+g*b.x,B=d.x-a.x+h*d.x,D=b.y-a.y+g*b.y,E=d.y-a.y+h*d.y;
 return (x,y)=>{const u=(x-35)/525,v=(807-y)/772,z=1+g*u+h*v;return [(A*u+B*v+a.x)/z,(D*u+E*v+a.y)/z];};
}
function at(sample,map,x,y){const p=map(x,y);return sample(p[0],p[1]);}
function percentile(a,p){a.sort((x,y)=>x-y);return a[Math.floor((a.length-1)*p)];}
function paper(sample,map,x,y,r){const v=[];for(let i=0;i<16;i++){const ang=i*Math.PI/8;v.push(at(sample,map,x+Math.cos(ang)*r,y+Math.sin(ang)*r));}return percentile(v,.72);}
function ink(sample,map,x,y,r,bgRadius){const bg=paper(sample,map,x,y,bgRadius),threshold=bg-Math.max(25,bg*.16);let n=0,dark=0,contrast=0;for(let dy=-r;dy<=r+.01;dy+=.67)for(let dx=-r;dx<=r+.01;dx+=.67)if(dx*dx+dy*dy<=r*r){const val=at(sample,map,x+dx,y+dy);n++;if(val<threshold)dark++;contrast+=Math.max(0,bg-val)/Math.max(bg,1);}return {fill:dark/n,contrast:contrast/n,bg};}
function pick(scores){const sorted=scores.map((s,i)=>({...s,i})).sort((a,b)=>b.fill-a.fill);const a=sorted[0],b=sorted[1]||{fill:0};if(a.bg<100||scores.some(s=>s.bg<85))return -2;
 if(a.fill>=.78&&a.contrast>=.20&&b.fill<.39&&a.fill-b.fill>=.30)return a.i;
 if(a.fill<.32&&scores.every(s=>s.contrast<.23))return -1;
 return -2;
}
function ring(sample,map,x,y,r){const bg=paper(sample,map,x,y,r+3.2),th=bg-Math.max(25,bg*.15);let count=0;for(let i=0;i<12;i++){const angle=i*Math.PI/6;let v=255;for(const dr of [-.85,0,.85])v=Math.min(v,at(sample,map,x+Math.cos(angle)*(r+dr),y+Math.sin(angle)*(r+dr)));if(v<th)count++;}return count/12;}
function layoutQuality(sample,map,cfg){let sum=0,n=0;
 const step=Math.max(1,Math.floor(cfg.preguntas/14));for(let i=0;i<cfg.preguntas;i+=step){const q=points(i,cfg.preguntas,cfg.opciones);for(const b of q.bubbles){sum+=ring(sample,map,b.x,b.y,6.5);n++;}}
 // The six-column printed student-number grid makes the orientation unambiguous even in short exams.
 if(!['PG3','PG4'].includes(cfg.version))for(const col of [0,2,5])for(const digit of [0,3,6,9]){const p=idPoint(col,digit);sum+=ring(sample,map,p.x,p.y,4.7);n++;}
 return sum/n;
}
function readCode(sample,map,cfg){const expected=['PG3','PG4'].includes(cfg.version)?null:codeBits(cfg),actual=[];for(let i=0;i<(expected?expected.length+2:80);i++){const t=codeTile(i,cfg),v=[];for(const dy of [-2.2,0,2.2])for(const dx of [-1.4,0,1.4])v.push(at(sample,map,t.x+t.w/2+dx,t.y+dy));const bg=percentile([at(sample,map,t.x+1,68),at(sample,map,t.x+4,68),at(sample,map,t.x+2.5,50)],.65);const th=bg-Math.max(28,bg*.20),dark=v.filter(x=>x<th).length;actual.push(dark>=7?1:dark<=1?0:-1);}if(['PG3','PG4'].includes(cfg.version)){if(actual.includes(-1))return null;const bytes=Array.from({length:10},(_,i)=>actual.slice(i*8,i*8+8).reduce((a,b)=>a*2+b,0));const code=bytes.slice(1,5).map(x=>x.toString(16).padStart(2,'0')).join(''),num=bytes[5]*65536+bytes[6]*256+bytes[7];if(bytes[0]!==0xd6||bytes[9]!==0xea||code!==cfg.codigo.toLowerCase()||num>999999||bytes[8]!==crc8([...bytes.slice(1,8),cfg.preguntas,cfg.opciones]))return null;return {role:num?'student':'key',id:num?String(num).padStart(6,'0'):''};}if(!expected.every((v,i)=>actual[i]===v))return null;const tag=actual.slice(expected.length).join('');return tag==='10'?{role:'key'}:tag==='01'?{role:'student'}:null;}
function discoverImage(img,metaApi){
 if(img.w<350||img.h<350)return null;
 const sample=imageSampler(img),quads=quadCandidates(candidates(img),img);
 for(const {p} of quads)for(let r=0;r<4;r++){const q=[...p.slice(r),...p.slice(0,r)],width=(dist(q[0],q[1])+dist(q[3],q[2]))/2,height=(dist(q[0],q[3])+dist(q[1],q[2]))/2;if(width/height<.36||width/height>1.3||width<480||height<690)continue;const map=homography(q);
 const meta=metaApi.read(sample,map),cfg=metaApi.configFrom(meta);if(!cfg)continue;
 const code=readCode(sample,map,cfg);if(code?.role==='key'&&layoutQuality(sample,map,cfg)>=.60)return cfg;}
 return null;
}
function discover(canvas,metaApi){return discoverImage(grayOfCanvas(canvas),metaApi);}
function readMetadata(canvas,map,metaApi){return metaApi.read(imageSampler(grayOfCanvas(canvas)),map);}
function recognizeImage(img,cfg){
 if(img.w<350||img.h<350)throw Error('La foto tiene poca resolución. Escanea o fotografía la hoja completa.');
 const sample=imageSampler(img),cands=candidates(img),quads=quadCandidates(cands,img);
 if(!quads.length)throw Error('No se localizaron las cuatro marcas negras. Fotografía la hoja completa, sin recortes y con buena luz.');
 const matches=[];let codeFound=false;
 for(const {p,quality} of quads)for(let r=0;r<4;r++){const q=[...p.slice(r),...p.slice(0,r)],width=(dist(q[0],q[1])+dist(q[3],q[2]))/2,height=(dist(q[0],q[3])+dist(q[1],q[2]))/2;if(width/height<.36||width/height>1.3||width<480||height<690)continue;
 const map=homography(q);
 // A visible, sufficiently resolved grid and four fully visible registration squares are mandatory.
 const corners=[[25,817],[570,817],[570,25],[25,25]].map(x=>map(...x));if(corners.some(([x,y])=>x<-2||y<-2||x>img.w+2||y>img.h+2))continue;
 let code=null;if(cfg.version!=='PG1'){code=readCode(sample,map,cfg);if(!code)continue;codeFound=true;}
 const layout=layoutQuality(sample,map,cfg);if(layout<.60)continue;
 matches.push({map,layout,role:code?.role??null,id:code?.id,quality:layout+quality*.09});
 }
 if(!matches.length)throw Error(cfg.version!=='PG1'&&!codeFound?'El código de la hoja no coincide con este examen o es ilegible. Comprueba el ZIP y vuelve a escanear.':'La cuadrícula de respuestas no se ha alineado con suficiente precisión. Repite la fotografía.');
 matches.sort((a,b)=>b.quality-a.quality);const best=matches[0];
 if(cfg.version==='PG1'&&matches.length>1&&matches[1].layout>best.layout-.055)throw Error('La orientación de la hoja es ambigua. Escanea en vertical.');
 const map=best.map;
 let id=best.id??'';if(!['PG3','PG4'].includes(cfg.version))for(let j=0;j<6;j++){const v=pick(Array.from({length:10},(_,i)=>{const p=idPoint(j,i);return ink(sample,map,p.x,p.y,3.05,5.6);}));id+=v<0?'?':v;}
 const answers=[],positions=[],confidence=[];
 for(let i=0;i<cfg.preguntas;i++){const q=points(i,cfg.preguntas,cfg.opciones),scores=q.bubbles.map(p=>ink(sample,map,p.x,p.y,4.4,9.1)),rings=q.bubbles.map(p=>ring(sample,map,p.x,p.y,6.5)),v=(Math.min(...rings)<.25||rings.reduce((sum,z)=>sum+z,0)/rings.length<.55)?-2:pick(scores);answers.push(v===-1?'-':v===-2?'?':LETTERS[v]);const pos=map(q.mark.x,q.mark.y);positions.push([pos[0]/img.w,pos[1]/img.h]);confidence.push(scores.map(s=>Number(s.fill.toFixed(2))));}
 return {id,answers,positions,confidence,alignment:best.layout,role:best.role,map};
}
// Use finalized grades only. Tukey fences describe distribution, not pass/fail.
function gradeStats(rows){
 const valid=rows.filter(r=>r.Estado==='Corregido'&&Number.isFinite(r.Nota)).sort((a,b)=>a.Nota-b.Nota),n=valid.length;
 const pending=rows.length-n,passed=valid.filter(r=>r.Nota>=5),failed=valid.filter(r=>r.Nota<5);
 if(!n)return {n,pending,valid,passed,failed,low:[],high:[],mean:null,median:null,sd:null,lower:null,upper:null};
 const a=valid.map(r=>r.Nota),mean=a.reduce((s,x)=>s+x,0)/n,sd=Math.sqrt(a.reduce((s,x)=>s+(x-mean)**2,0)/n);
 const q=p=>{const i=(n-1)*p,j=Math.floor(i);return a[j]+(a[Math.min(j+1,n-1)]-a[j])*(i-j);};
 const iqr=q(.75)-q(.25),lower=n>=4?q(.25)-1.5*iqr:null,upper=n>=4?q(.75)+1.5*iqr:null;
 return {n,pending,valid,passed,failed,mean,median:q(.5),sd,lower,upper,low:lower===null?[]:valid.filter(r=>r.Nota<lower),high:upper===null?[]:valid.filter(r=>r.Nota>upper)};
}
function uniqueFilename(student,fallback,used){const sanitize=s=>String(s).normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^\.+|[. ]+$/g,'').trim().slice(0,100)||'Alumno';const initial=Array.from(String(student?.nombre??'').trim())[0];const base=sanitize(initial&&student?.apellido?initial.toUpperCase()+'. '+student.apellido:fallback);let name=base+'.pdf',i=2;while(used.has(name.toLocaleLowerCase('es')))name=base+' ('+i+++').pdf';used.add(name.toLocaleLowerCase('es'));return name;}
function recognize(canvas,cfg){return recognizeImage(grayOfCanvas(canvas),cfg);}
return {points,idPoint,codeBits,codeTile,newCode,scoring,score,recognize,recognizeImage,discover,discoverImage,readMetadata,homography,uniqueFilename,gradeStats,DEFAULT};
});

