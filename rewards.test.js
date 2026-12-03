'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PATCHES,TIERS,earnedCount,allocatePatches}=require('./rewards');
test('milestones and cap',()=>{assert.equal(earnedCount(14),0);assert.equal(earnedCount(15),1);assert.equal(earnedCount(30),2);assert.equal(earnedCount(450),30);assert.equal(earnedCount(9999),30);});
test('no duplicates and idempotent reconciliation',()=>{let have=[];for(let n=0;n<=500;n++){have=have.concat(allocatePatches(have,n,()=>0));assert.equal(have.length,earnedCount(n));assert.equal(new Set(have.map(p=>p.id)).size,have.length);assert.equal(allocatePatches(have,n,()=>0).length,0);}assert.equal(have.length,PATCHES.length);});
test('weighted rarity boundaries',()=>{assert.equal(TIERS.reduce((n,t)=>n+t.weight,0),100);for(const [roll,name] of [[0,'Common'],[49,'Common'],[50,'Uncommon'],[74,'Uncommon'],[75,'Rare'],[89,'Rare'],[90,'Epic'],[97,'Epic'],[98,'Legendary'],[99,'Legendary']]){let i=0;const [p]=allocatePatches([],15,()=>i++===0?roll:0);assert.equal(PATCHES.find(x=>x.id===p.id).rarity,name);}});
