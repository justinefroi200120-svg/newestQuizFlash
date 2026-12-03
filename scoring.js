'use strict';
function normalizeMode(mode){return mode==='speed'?'speed':'classic';}
function maxPoints(mode,count){return count*(normalizeMode(mode)==='speed'?100:1);}
function awardPoints(mode,correct,remainingMs,durationMs){
 if(!correct||!Number.isFinite(remainingMs)||!Number.isFinite(durationMs)||remainingMs<=0||durationMs<=0)return 0;
 if(normalizeMode(mode)==='classic')return 1;
 return Math.max(50,Math.min(100,Math.round(50+50*remainingMs/durationMs)));
}
function modeLabel(mode){return normalizeMode(mode)==='speed'?'Quiz Speed':'QuizApp';}
module.exports={normalizeMode,maxPoints,awardPoints,modeLabel};
