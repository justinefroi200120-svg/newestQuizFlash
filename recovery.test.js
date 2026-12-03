'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),r=require('./recovery');
test('authorization fails closed',()=>{assert.equal(r.canIssue('froi','froi','short'),false);assert.equal(r.canIssue('other','froi','x'.repeat(32)),false);assert.equal(r.canIssue('FROI',' froi, other ','x'.repeat(32)),true);});
test('code format and binding',()=>{for(let i=0;i<100;i++)assert.match(r.resetCode(),/^\d{6}$/);const a=r.digest('secret','id','issue','012345');assert.notEqual(a,r.digest('secret','other','issue','012345'));assert.notEqual(a,r.digest('secret','id','other','012345'));assert.notEqual(a,r.digest('secret','id','issue','012346'));});
test('rate limits and expiry',()=>{const allow=r.makeLimiter();assert.equal(allow('a',2,100,1000),true);assert.equal(allow('a',2,100,1001),true);assert.equal(allow('a',2,100,1002),false);assert.equal(allow('a',2,100,1100),true);assert.equal(r.TTL_MS,600000);assert.equal(r.MAX_FAILURES,5);});
