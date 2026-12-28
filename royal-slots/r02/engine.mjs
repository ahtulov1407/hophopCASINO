const lines=[],seen=new Set();function add(a){let k=a.join(',');if(!seen.has(k)){seen.add(k);lines.push(a)}}for(let r=0;r<5;r++)add(Array(8).fill(r));[[0,1,2,3,3,2,1,0],[4,3,2,1,1,2,3,4],[1,2,1,2,1,2,1,2],[0,0,1,1,2,2,3,3],[2,1,0,1,2,3,4,3]].forEach(add);let seed=123456;function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}while(lines.length<100){let a=[Math.floor(rand()*5)];while(a.length<8)a.push(Math.max(0,Math.min(4,a.at(-1)+Math.floor(rand()*3)-1)));add(a)}
const probabilities=[7/1133.3333333333333,5/1133.3333333333333,3/1133.3333333333333,1/1133.3333333333333,(1/3)/1133.3333333333333];
function random(){return crypto.getRandomValues(new Uint32Array(1))[0]/4294967296}
const mix={5:0.57467636,10:0.57708569,25:0.57416499,50:0.57419705,100:0.57570609};
function candidate(n,kind,rich,rng){
 const a=Array.from({length:40},()=>Math.floor(rng()*8));
 if(kind===4){
  // Four disjoint paths, including translated zigzags when available.
  const chosen=[]; const pool=lines.slice(0,n).map((l,i)=>i);
  for(let i=pool.length-1;i>0;i--){let j=Math.floor(rng()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}
  for(const i of pool){if(chosen.every(j=>lines[i].every((r,c)=>r!==lines[j][c])))chosen.push(i);if(chosen.length===4)break}
  if(chosen.length<4){chosen.length=0;chosen.push(0,1,2,3)}
  for(let i=3;i>0;i--){let j=Math.floor(rng()*(i+1));[chosen[i],chosen[j]]=[chosen[j],chosen[i]]}
  chosen.forEach((j,k)=>lines[j].forEach((r,c)=>a[r*8+c]=4+k));
 }else if(kind>=0){lines[Math.floor(rng()*n)].forEach((r,c)=>a[r*8+c]=4+kind)}
 else if(rich){
  const occupied=new Set(); const count=1+Math.floor(rng()*3);
  for(let k=0;k<count;k++){
   const line=lines[Math.floor(rng()*n)], length=3+Math.floor(rng()*6), start=Math.floor(rng()*(9-length));
   const cells=Array.from({length},(_,i)=>line[start+i]*8+start+i);
   if(cells.some(i=>occupied.has(i)))continue;
   const x=Math.floor(rng()*4); cells.forEach(i=>{a[i]=x;occupied.add(i)});
  }
 }
 return a;
}
const calibration=Object.freeze({5:0.23857187,10:0.43085115,25:0.64000327,50:0.76378335,100:0.82291502});
const Q=0.9;
function correlated(q,rng){
 const a=[];
 for(let r=0;r<5;r++)for(let c=0;c<8;c++){
  const prev=c?a[r*8+c-1]:-1;
  a.push(prev>=0&&prev<4&&rng()<q?prev:Math.floor(rng()*8));
 }
 return a;
}
function validKind(w,k){
 if(k<0)return w.jacks.length===0;
 if(k===4)return w.legend&&w.jacks.length===4;
 return !w.legend&&w.jacks.length===1&&w.jacks[0]===k;
}
function draw(n=25,rng=random){
 if(!Object.hasOwn(calibration,n))throw new RangeError('Invalid mode');
 let u=rng(),kind=-1;
 for(let i=0;i<5;i++){u-=probabilities[i];if(u<0){kind=i;break}}
 const q=kind<0&&rng()<calibration[n]?Q:0;
 for(let t=0;t<10000;t++){
  const a=kind<0?correlated(q,rng):candidate(n,kind,false,rng);
  if(validKind(evaluate(a,n,1),kind))return a;
 }
 throw Error('Unable to generate valid board');
}
const pay=[0,0,0,50,75,100,200,300,500],jp=[10,25,50,75];function evaluate(a,n,stake){let ordinary=0,jacks=[];for(const line of lines.slice(0,n)){const s=line.map((r,c)=>a[r*8+c]);if(s.every(x=>x===s[0])&&s[0]>=4){jacks.push(s[0]-4);continue}for(let i=0;i<8;){let j=i+1;while(j<8&&s[j]===s[i])j++;if(s[i]<4)ordinary+=pay[j-i]*stake;i=j}}let legend=new Set(jacks).size===4;let jackpot=(legend?100:jacks.reduce((v,j)=>v+jp[j],0))*n*stake*100;return{ordinary,jackpot,legend,jacks}}
export {lines, probabilities, calibration, correlated, candidate, validKind, draw, evaluate};
