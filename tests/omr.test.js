/* Run with node tests/omr.test.js. Synthetic data only. */
const assert=require('node:assert/strict');
const omr=require('../pg-omr.js');
const cfg={version:'PG2',codigo:'a917f40b',preguntas:50,opciones:4,puntuacion:{correcta:2,incorrecta:-.5,blanco:-.1}};
const key=Array.from({length:50},(_,i)=>'ABCD'[i%4]);
const student=key.map((v,i)=>i%5===0?'-':i%5===1?'ABCD'[(i+1)%4]:v);
function image(role,answers){
 const w=1190,h=1684,g=new Uint8Array(w*h).fill(255);
 function rect(x,y,ww,hh,v=0){for(let j=Math.floor((842-y-hh)*2);j<Math.ceil((842-y)*2);j++)for(let i=Math.floor(x*2);i<Math.ceil((x+ww)*2);i++)g[j*w+i]=v;}
 function circle(x,y,r,filled){const cx=x*2,cy=(842-y)*2,rr=r*2;for(let j=Math.floor(cy-rr-1);j<=cy+rr+1;j++)for(let i=Math.floor(cx-rr-1);i<=cx+rr+1;i++){const d=Math.hypot(i-cx,j-cy);if(filled&&d<=rr)g[j*w+i]=40;else if(Math.abs(d-rr)<.85)g[j*w+i]=115;}}
 for(const x of [25,550])for(const y of [25,797])rect(x,y,20,20);
 for(let c=0;c<6;c++)for(let d=0;d<10;d++){const p=omr.idPoint(c,d);circle(p.x,p.y,4.7,role==='student'&&Number('000123'[c])===d);}
 for(let i=0;i<50;i++)for(const [j,p] of omr.points(i,50,4).bubbles.entries())circle(p.x,p.y,6.5,answers[i]==='ABCD'[j]||(answers[i]==='?'&&j<2));
 for(const [i,bit] of omr.codeBits(cfg,role).entries()){if(bit){const p=omr.codeTile(i);rect(p.x,p.y-p.h/2,p.w,p.h);}}
 return {w,h,g};
}
function rotate90({w,h,g}){const out=new Uint8Array(g.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++)out[x*h+h-1-y]=g[y*w+x];return {w:h,h:w,g:out};}
const s=omr.recognizeImage(image('student',student),cfg);
assert.deepEqual(s.answers,student);assert.equal(s.id,'000123');assert.equal(s.role,'student');
const rotated=omr.recognizeImage(rotate90(image('student',student)),cfg);
assert.deepEqual(rotated.answers,student);assert.equal(rotated.id,'000123');
const k=omr.recognizeImage(image('key',key),cfg);assert.deepEqual(k.answers,key);assert.equal(k.role,'key');
const mixed=student.slice();mixed[4]='?';assert.equal(omr.recognizeImage(image('student',mixed),cfg).answers[4],'?');
assert.throws(()=>omr.recognizeImage(image('student',student),{...cfg,codigo:'b917f40b'}),/código/);
const a=omr.score(s.answers,key,cfg.puntuacion);assert.equal(a.ok,30);assert.equal(a.bad,10);assert.equal(a.blank,10);assert.equal(a.points,54);assert.equal(a.max,100);assert.equal(a.grade,5.4);
assert.equal(omr.score(['A','B','-'],['A','A','A'],null).points,.75);
assert.equal(omr.score(['?'],['A'],cfg.puntuacion).grade,null);assert.throws(()=>omr.scoring({correcta:0,incorrecta:-1,blanco:0}));
console.log('ProfGrader OMR regression tests passed');
