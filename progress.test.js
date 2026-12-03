'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {summarizeProgress}=require('./progress');
const row=(attemptId,mode,points)=>({_id:{attemptId,mode},answers:points.map((points,question)=>({points,question}))});
test('all attempts accumulate and modes stay separate',()=>{
 const rows=[row('first','classic',[1,0,1]),row('reset','classic',[1,1]),row('speed','speed',[100,75,0]),row('legacy',undefined,[1])];
 assert.deepEqual(summarizeProgress(rows),{correct:7,classicPoints:5,speedPoints:175});
});
test('active unrevealed answer withheld until reveal',()=>{
 const rows=[row('old','classic',[1,1]),row('live','speed',[100,70])];
 assert.deepEqual(summarizeProgress(rows,new Map([['live',1]])),{correct:3,classicPoints:2,speedPoints:100});
 assert.deepEqual(summarizeProgress(rows),{correct:4,classicPoints:2,speedPoints:170});
});
test('empty results',()=>assert.deepEqual(summarizeProgress([]),{correct:0,classicPoints:0,speedPoints:0}));
