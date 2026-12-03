'use strict';
// Each row represents persisted correct answers for a unique attempt.
// Do not expose the current question's correctness before its reveal.
function summarizeProgress(rows,activeQuestions=new Map()){
 let correct=0,classicPoints=0,speedPoints=0;
 for(const row of rows){
  const hidden=activeQuestions.get(row._id.attemptId);
  for(const a of row.answers){
   if(a.question===hidden||!(a.points>0))continue;
   correct++;
   if(row._id.mode==='speed')speedPoints+=a.points;else classicPoints+=a.points;
  }
 }
 return {correct,classicPoints,speedPoints};
}
module.exports={summarizeProgress};
