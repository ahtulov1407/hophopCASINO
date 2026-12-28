import {
    lines, probabilities, candidate,
    validKind, evaluate
} from '../r02/engine.mjs';

const modes = [5,10,25,50,100];

function random(){
    return crypto.getRandomValues(
        new Uint32Array(1)
    )[0]/4294967296;
}

function visualValid(a){
    if(a.length!==40)return false;
    const freq=Array(8).fill(0);
    for(const x of a){
        if(!Number.isInteger(x)||x<0||x>7)return false;
        if(++freq[x]>16)return false;
    }

    let horizontal=0,fullRows=0;

    for(let r=0;r<5;r++){
        let pairs=0;
        for(let c=0;c<7;c++){
            if(a[r*8+c]===a[r*8+c+1])pairs++;
        }
        horizontal+=pairs;
        if(pairs===7)fullRows++;
    }

    if(horizontal>18||fullRows>1)return false;

    let squares=0;
    for(let r=0;r<4;r++){
        for(let c=0;c<7;c++){
            const p=r*8+c,x=a[p];
            if([1,8,9].every(d=>a[p+d]===x)){
                if(++squares>2)return false;
                if(c<6&&a[p+2]===x&&a[p+10]===x)
                    return false;
                if(r<3&&a[p+16]===x&&a[p+17]===x)
                    return false;
            }
        }
    }

    let dense=0;
    for(let r=0;r<3;r++){
        for(let c=0;c<6;c++){
            const f=Array(8).fill(0);
            let peak=0;
            for(let dr=0;dr<3;dr++){
                for(let dc=0;dc<3;dc++){
                    peak=Math.max(peak,
                        ++f[a[(r+dr)*8+c+dc]]);
                }
            }
            if(peak>6)return false;
            if(peak>=6&&++dense>3)return false;
        }
    }

    const seen=new Uint8Array(40);

    for(let i=0;i<40;i++){
        if(seen[i])continue;
        const stack=[i];
        seen[i]=1;
        let size=0;

        while(stack.length){
            const p=stack.pop();
            if(++size>11)return false;
            const r=Math.floor(p/8),c=p%8;
            const neighbors=[];
            if(r>0)neighbors.push(p-8);
            if(r<4)neighbors.push(p+8);
            if(c>0)neighbors.push(p-1);
            if(c<7)neighbors.push(p+1);

            for(const q of neighbors){
                if(!seen[q]&&a[q]===a[i]){
                    seen[q]=1;
                    stack.push(q);
                }
            }
        }
    }
    return true;
}

function ordinaryBoard(n,rich,rng=random){
    const ri=m=>Math.floor(rng()*m);
    for(let attempt=0;attempt<10000;attempt++){
        let a=Array.from({length:40},()=>ri(8));
        if(!visualValid(a))continue;
        let w=evaluate(a,n,1);
        if(!validKind(w,-1))continue;

        if(rich){
            for(let j=0;j<64;j++){
                const line=lines[ri(n)];
                const len=3+ri(6);
                const start=ri(9-len);
                const x=ri(4);
                const b=a.slice();

                for(let c=start;c<start+len;c++)
                    b[line[c]*8+c]=x;

                if(!visualValid(b))continue;
                const next=evaluate(b,n,1);

                if(validKind(next,-1)&&
                   next.ordinary>w.ordinary){
                    a=b;
                    w=next;
                }
            }
        }
        return a;
    }
    throw Error('R03 ordinary generation exhausted');
}

function jackpotBoard(n,kind,rng=random){
    for(let i=0;i<10000;i++){
        const a=candidate(n,kind,false,rng);
        if(validKind(evaluate(a,n,1),kind))return a;
    }
    throw Error('R03 jackpot generation exhausted');
}

export {
    modes,lines,probabilities,evaluate,
    visualValid,ordinaryBoard,jackpotBoard
};
