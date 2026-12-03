'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalizeMode,maxPoints,awardPoints}=require('./scoring');
test('legacy and traditional mode',()=>{assert.equal(normalizeMode(undefined),'classic');assert.equal(maxPoints('classic',10),10);assert.equal(awardPoints('classic',true,1000,20000),1);assert.equal(awardPoints('classic',false,20000,20000),0);});
test('speed curve, boundaries, wrong and late',()=>{for(const [remaining,expected] of [[20000,100],[15000,88],[10000,75],[5000,63],[1,50],[0,0],[-1,0],[25000,100]])assert.equal(awardPoints('speed',true,remaining,20000),expected);assert.equal(awardPoints('speed',false,20000,20000),0);assert.equal(maxPoints('speed',10),1000);});
test('scoring is monotone and bounded for on-time correct answers',()=>{let last=0;for(let ms=1;ms<=20000;ms++){const p=awardPoints('speed',true,ms,20000);assert.ok(p>=50&&p<=100&&p>=last);last=p;}});
