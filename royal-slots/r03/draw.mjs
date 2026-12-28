import {
    modes,lines,probabilities,evaluate,
    visualValid,ordinaryBoard,jackpotBoard
} from './engine.mjs';

import {calibration} from './calibration.mjs';

function random(){
    return crypto.getRandomValues(
        new Uint32Array(1)
    )[0]/4294967296;
}

function draw(n=25,rng=random){
    if(!modes.includes(n))
        throw new RangeError('Invalid mode');

    let u=rng();
    let kind=-1;

    for(let k=0;k<5;k++){
        u-=probabilities[k];
        if(u<0){
            kind=k;
            break;
        }
    }

    if(kind>=0)
        return jackpotBoard(n,kind,rng);

    return ordinaryBoard(
        n,rng()<calibration[n],rng
    );
}

export {
    modes,lines,probabilities,calibration,
    evaluate,visualValid,draw
};
