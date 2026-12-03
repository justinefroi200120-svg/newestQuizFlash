'use strict';
const {randomInt,createHmac}=require('crypto');
const TTL_MS=10*60*1000, MAX_FAILURES=5, ISSUE_COOLDOWN_MS=60*1000;
function normalizeStudent(v){return typeof v==='string'?v.trim().toLowerCase().slice(0,41):'';}
function validStudent(v){return /^[a-z0-9_.-]{3,40}$/.test(v);}
function resetCode(){return String(randomInt(1000000)).padStart(6,'0');}
function digest(secret,id,issue,code){return createHmac('sha256',secret).update(JSON.stringify([id,issue,code])).digest('hex');}
function canIssue(username,list,secret){return typeof secret==='string'&&secret.length>=32&&typeof username==='string'&&list.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean).includes(username.toLowerCase());}
function makeLimiter(){const entries=new Map();let sweep=0;return function allow(key,limit,windowMs,now=Date.now()){
 if(now-sweep>60000){for(const [k,v] of entries)if(v.until<=now)entries.delete(k);sweep=now;}
 let v=entries.get(key);if(!v||v.until<=now){v={count:0,until:now+windowMs};entries.set(key,v);}
 if(v.count>=limit)return false;v.count++;return true;
};}
module.exports={TTL_MS,MAX_FAILURES,ISSUE_COOLDOWN_MS,normalizeStudent,validStudent,resetCode,digest,canIssue,makeLimiter};
