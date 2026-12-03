'use strict';
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const PDFDocument = require('pdfkit');
const { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } = require('crypto');
const { MongoClient } = require('mongodb');
const {normalizeMode,maxPoints,awardPoints,modeLabel}=require('./scoring');
const {PATCHES,TIERS,CORRECT_PER_PATCH,allocatePatches}=require('./rewards');
const {summarizeProgress}=require('./progress');
const recovery=require('./recovery');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1000000, pingInterval: 10000, pingTimeout: 10000 });
const PORT = process.env.PORT || 3000;
if(!process.env.MONGODB_URI){console.error('MONGODB_URI is required');process.exit(1);}
const dbName=process.env.MONGODB_DB||'quizflash';
if(!/^[a-zA-Z0-9_-]+$/.test(dbName)){console.error('Invalid database name');process.exit(1);}
const client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:15000});
const db=client.db(dbName),users=db.collection('users'),quizzes=db.collection('quizzes'),tokens=db.collection('auth_sessions'),attempts=db.collection('quiz_sessions'),results=db.collection('quiz_results'),walls=db.collection('student_walls');
app.get('/teacher',(_req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.use(express.static(path.join(__dirname,'public')));
async function initDb(){
 await client.connect();
 await Promise.all([users.createIndex({role:1,username:1},{unique:true}),users.createIndex({id:1},{unique:true}),quizzes.createIndex({id:1},{unique:true}),quizzes.createIndex({teacher_id:1,updated_at:-1}),tokens.createIndex({token_hash:1},{unique:true}),tokens.createIndex({expires_at:1},{expireAfterSeconds:0}),attempts.createIndex({id:1},{unique:true}),attempts.createIndex({teacher_id:1,created_at:-1}),results.createIndex({attempt_id:1,student_id:1},{unique:true}),results.createIndex({teacher_id:1,joined_at:-1}),results.createIndex({student_id:1,joined_at:-1})]);
 await attempts.updateMany({status:{$in:['waiting','in_progress']}},{$set:{status:'interrupted',ended_at:new Date()}});
}
async function createAttempt(room){
 const id=randomUUID();
 await attempts.insertOne({id,teacher_id:room.teacherId,quiz_id:room.quizId,room_code:room.code,quiz_title:room.title,mode:room.mode,total_questions:room.questions.length,max_points:maxPoints(room.mode,room.questions.length),created_at:new Date(),status:'waiting'});return id;
}
async function registerResult(room,p){
 const student=await users.findOne({id:p.id,role:'student'},{projection:{student_number:1,username:1}});
 if(!student)throw Error('Student account not found.');
 await results.updateOne({attempt_id:room.attemptId,student_id:p.id},{$setOnInsert:{teacher_id:room.teacherId,student_name:p.name,student_number:student.student_number||student.username,room_code:room.code,quiz_title:room.title,mode:room.mode,total_questions:room.questions.length,max_points:maxPoints(room.mode,room.questions.length),score:0,answers:[],joined_at:new Date(),removed:false}},{upsert:true});
}
async function status(room,state){
 await attempts.updateOne({id:room.attemptId,teacher_id:room.teacherId},{$set:{status:state,...(state==='in_progress'?{started_at:new Date()}:{ended_at:new Date()})}});
}
function refreshHistory(room){for(const id of room.teacherSocketIds)io.to(id).emit('teacher:history-changed');}
function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}
function verifyPassword(password, teacher) {
  const attempt = scryptSync(password, teacher.salt, 64);
  const expected = Buffer.from(teacher.hash, 'hex');
  return attempt.length === expected.length && timingSafeEqual(attempt, expected);
}
function cleanQuestions(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) throw Error('Provide 1–100 questions.');
  return input.map((q, i) => {
    if (!q || typeof q.text !== 'string' || !q.text.trim() || q.text.length > 1000 ||
        !Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 6 ||
        !q.choices.every(c => typeof c === 'string' && c.trim() && c.length <= 300) ||
        !Number.isInteger(q.correct) || q.correct < 0 || q.correct >= q.choices.length ||
        !Number.isInteger(q.timeLimit) || q.timeLimit < 5 || q.timeLimit > 300) {
      throw Error(`Question ${i + 1} is invalid. Use 2–6 choices, valid correct index, and 5–300 seconds.`);
    }
    return { text: q.text.trim(), choices: q.choices.map(c => c.trim()), correct: q.correct, timeLimit: q.timeLimit };
  });
}
const sessions = new Map(); // roomCode -> active session
// Both account types use hashed database-backed tokens.
function hashStudentToken(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
}
const teacherSockets = new Map(); // socket id -> teacher id
const playerSockets = new Map(); // socket id -> {code, playerId}
const studentSockets = new Map(); // socket id -> student id
const recoveryLimit=recovery.makeLimiter(),studentLocks=new Map();
async function withStudentLock(id,fn){const prev=studentLocks.get(id)||Promise.resolve();let release;const gate=new Promise(resolve=>{release=resolve;});const tail=prev.then(()=>gate);studentLocks.set(id,tail);await prev;try{return await fn();}finally{release();if(studentLocks.get(id)===tail)studentLocks.delete(id);}}
function resetSecret(){return process.env.PASSWORD_RESET_SECRET||'';}
function resetAllowed(user){return recovery.canIssue(user?.username,process.env.PASSWORD_RESET_TEACHERS||'',resetSecret());}
function recoveryThrottle(socket,action,limit=10){if(!recoveryLimit(action+':global',300,60000)||!recoveryLimit(action+':ip:'+socket.handshake.address,120,60000)||!recoveryLimit(action+':socket:'+socket.id,limit,60000))throw Error('Too many requests. Please wait a minute and try again.');}
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (let tries = 0; tries < 1000; tries++) {
    const code = Array.from(randomBytes(6), b => alphabet[b % alphabet.length]).join('');
    if (!sessions.has(code)) return code;
  }
  throw Error('Could not generate unique room code.');
}
function teacherOf(socket) { return teacherSockets.get(socket.id); }
function emitError(socket, error) { socket.emit('error-message', String(error.message || error)); }
function ownedSession(socket, code) {
  const room = sessions.get(String(code || '').toUpperCase());
  if (!room || room.teacherId !== teacherOf(socket)) throw Error('Room not found or access denied.');
  return room;
}
function publicLeaderboard(room, teacher = false) {
  return [...room.players.values()].sort((a,b) => b.score-a.score || a.name.localeCompare(b.name)).map(p => ({...(teacher ? {id:p.id} : {}),name:p.name,score:p.score,connected:p.connected}));
}
function view(room, teacher = false, player = null) {
  const q = room.questions[room.currentQuestion];
  return {
    code:room.code, attemptId:room.attemptId, title:room.title, mode:room.mode, maxPoints:maxPoints(room.mode,room.questions.length), started:room.started, finished:room.finished,
    currentQuestion:room.currentQuestion, totalQuestions:room.questions.length,
    question:q ? {text:q.text,choices:q.choices,timeLimit:q.timeLimit} : null,
    reveal:room.reveal, correctAnswer:room.reveal && !teacher && q ? q.correct : null,
    timeLeft:room.timeLeft, paused:room.paused, transitioning:room.transitioning,
    ownAnswer:!teacher&&player&&room.currentQuestion>=0&&player.answeredQuestion===room.currentQuestion?{selectedIndex:player.selectedAnswer,points:room.reveal||room.finished?player.lastPoints:null}:null,
    participantCount:room.players.size,
    connectedCount:[...room.players.values()].filter(p => p.connected).length,
    leaderboard:publicLeaderboard(room, teacher)
  };
}
function publish(room) {
  // Only authenticated teacher and actively joined students receive room data.
  for (const id of room.teacherSocketIds) io.to(id).emit('update',view(room,true));
  for (const p of room.players.values()) if (p.connected && p.socketId) {
    io.to(p.socketId).emit('update',view(room,false,p));
    if(room.reveal || room.finished) {const ps=io.sockets.sockets.get(p.socketId);if(ps)sendHistory(ps).catch(console.error);}
    io.to(p.socketId).emit('answer-status',{question:room.currentQuestion,answered:p.answeredQuestion===room.currentQuestion,selectedIndex:p.answeredQuestion===room.currentQuestion?p.selectedAnswer:null});
  }
}
function notifyWall(room){for(const p of room.players.values()){if(!p.socketId)continue;const socket=io.sockets.sockets.get(p.socketId);if(socket&&studentSockets.get(socket.id)===p.id)socket.emit('student:wall-changed');}}
function stopTimers(room) { clearInterval(room.interval); clearTimeout(room.transitionTimeout); room.interval=null; room.transitionTimeout=null; }
async function finish(room){if(room.busy)return;room.busy=true;stopTimers(room);room.reveal=true;room.transitioning=true;publish(room);try{await status(room,'completed');room.finished=true;publish(room);refreshHistory(room);notifyWall(room);}catch(e){console.error(e);for(const id of room.teacherSocketIds)io.to(id).emit('error-message','Completion save failed. Press Next to retry.');}finally{room.busy=false;}}
function next(room) {
  if(sessions.get(room.code)!==room||room.finished)return;
  if(room.pending||room.busy){stopTimers(room);room.transitionTimeout=setTimeout(()=>next(room),100);return;}
  stopTimers(room);
  if (room.currentQuestion + 1 >= room.questions.length) return finish(room);
  room.currentQuestion++;
  room.started=true; room.finished=false; room.reveal=false; room.transitioning=false; room.paused=false;
  room.timeLeft=room.questions[room.currentQuestion].timeLimit;
  room.deadline=Date.now()+room.timeLeft*1000;room.pausedRemainingMs=0;
  publish(room);if(room.currentQuestion>0)notifyWall(room);
  room.interval=setInterval(() => {
    if (room.busy || room.paused || room.reveal || room.finished) return;
    room.timeLeft=Math.max(0,Math.ceil((room.deadline-Date.now())/1000));
    if (room.timeLeft===0) {
      room.reveal=true; room.transitioning=true;
      clearInterval(room.interval);room.interval=null;
      publish(room);notifyWall(room);
      room.transitionTimeout=setTimeout(()=>next(room),4000);
    } else publish(room);
  },250);
}
function makePdf(room,socket) {
  const doc = new PDFDocument({margin:50});
  const chunks=[];
  doc.on('data',c=>chunks.push(c));
  doc.on('end',()=>socket.emit('teacher:pdf-ready',Buffer.concat(chunks)));
  doc.fontSize(22).text(`Quiz Results — ${room.title}`,{align:'center'});
  doc.moveDown().fontSize(12).text(`Room: ${room.code} | ${modeLabel(room.mode)} | ${new Date().toLocaleString()}`);
  doc.moveDown();
  publicLeaderboard(room).forEach((p,i)=>doc.text(`${i+1}. ${p.name} — ${p.score}/${maxPoints(room.mode,room.questions.length)} points`));
  doc.end();
}
function detachStudent(socket) {
  const info=playerSockets.get(socket.id);
  if (!info) return;
  playerSockets.delete(socket.id);
  const room=sessions.get(info.code);
  if (!room) return;
  const player=room.players.get(info.playerId);
  if (player && player.socketId===socket.id) {player.connected=false;player.socketId=null;}
  socket.leave(`room:${info.code}`);
  publish(room);
}
function detachTeacher(socket) {
  const id=teacherSockets.get(socket.id);
  teacherSockets.delete(socket.id);
  if (id) for (const room of sessions.values()) if(room.teacherId===id) room.teacherSocketIds.delete(socket.id);
}
async function auth(socket,token) {
  const session=await tokens.findOne({token_hash:hashStudentToken(token),role:'teacher',expires_at:{$gt:new Date()}});const teacherId=session?.user_id;
  if (!teacherId) throw Error('Login expired. Please sign in again.');
  detachStudent(socket);studentSockets.delete(socket.id);detachTeacher(socket);
  teacherSockets.set(socket.id,teacherId);
  for (const room of sessions.values()) if (room.teacherId===teacherId) room.teacherSocketIds.add(socket.id);
  const teacherUser=await users.findOne({id:teacherId,role:'teacher'},{projection:{username:1}});
  if(teacherOf(socket)!==teacherId)return;
  socket.emit('teacher:granted',{teacherId,canResetPasswords:resetAllowed(teacherUser)});
  await sendDashboard(socket);
  for (const room of sessions.values()) if(room.teacherId===teacherId) socket.emit('update',view(room,true));
}
async function sendDashboard(socket) {
  const id=teacherOf(socket);
  if (!id) return;
  const saved=await quizzes.find({teacher_id:id},{projection:{_id:0,id:1,title:1,questions:1,mode:1}}).sort({updated_at:-1}).toArray();
  socket.emit('teacher:dashboard',{
    quizzes:saved,
    rooms:[...sessions.values()].filter(r=>r.teacherId===id).map(r=>({code:r.code,title:r.title,mode:r.mode,started:r.started,finished:r.finished,participants:r.players.size}))
  });
}

async function sendHistory(socket){
 const id=studentSockets.get(socket.id);if(!id)throw Error('Student login required.');
 const rows=await results.aggregate([{$match:{student_id:id}},{$unwind:'$answers'},{$sort:{'answers.answered_at':-1}},{$limit:500},{$project:{_id:0,attempt_id:1,room_code:1,quiz_title:1,mode:1,a:'$answers'}}]).toArray();
 const safe=rows.map(r=>{const a=r.a,room=sessions.get(r.room_code);const revealed=!room||room.attemptId!==r.attempt_id||room.finished||room.currentQuestion>a.question_index||(room.currentQuestion===a.question_index&&room.reveal);return {...a,room_code:r.room_code,quiz_title:r.quiz_title,mode:normalizeMode(r.mode),correct_index:revealed?a.correct_index:null,awarded_points:revealed?a.awarded_points:null,review_available:revealed};});
 if(studentSockets.get(socket.id)===id)socket.emit('student:history',safe);
}
// Reconcile guaranteed collectible milestones from durable answers in completed attempts.
async function sendWall(socket){
 const id=studentSockets.get(socket.id);if(!id||teacherOf(socket))throw Error('Student login required.');
 // Count durable answers independently of the attempt's completion status.
 const counted=await results.aggregate([
 {$match:{student_id:id}},
 {$unwind:'$answers'},
 {$match:{'answers.awarded_points':{$gt:0}}},
 {$group:{_id:{attemptId:'$attempt_id',mode:'$mode'},answers:{$push:{question:'$answers.question_index',points:'$answers.awarded_points'}}}}
 ]).toArray();
 const activeQuestions=new Map();
 for(const room of sessions.values())if(room.started&&!room.finished&&!room.reveal&&room.currentQuestion>=0)activeQuestions.set(room.attemptId,room.currentQuestion);
 const {correct,classicPoints,speedPoints}=summarizeProgress(counted,activeQuestions);
 await walls.updateOne({_id:id},{$setOnInsert:{patches:[],version:0,created_at:new Date()}},{upsert:true}).catch(e=>{if(e.code!==11000)throw e;});
 for(let retry=0;retry<12;retry++){
 const wall=await walls.findOne({_id:id});if(!wall)throw Error('Wall unavailable.');
 const fresh=allocatePatches(wall.patches,correct);let owned=wall.patches;
 if(fresh.length){
 const update=await walls.updateOne({_id:id,version:wall.version},{$push:{patches:{$each:fresh}},$inc:{version:1},$set:{updated_at:new Date()}});
 if(!update.modifiedCount)continue;owned=owned.concat(fresh);
 }
 if(studentSockets.get(socket.id)!==id||teacherOf(socket))return;
 socket.emit('student:wall-data',{correct,classicPoints,speedPoints,step:CORRECT_PER_PATCH,catalog:PATCHES,tiers:TIERS,owned,newlyEarned:fresh.map(p=>p.id)});return;
 }
 throw Error('Wall is busy. Refresh to try again.');
}
async function teacherHistory(socket,data){
 const id=teacherOf(socket);if(!id)throw Error('Teacher login required.');
 const page=Math.max(0,Math.min(100000,Math.floor(Number(data?.page)||0)));
 const rows=await results.aggregate([{$match:{teacher_id:id}},{$sort:{joined_at:-1,_id:-1}},{$skip:page*100},{$limit:101},{$lookup:{from:'quiz_sessions',localField:'attempt_id',foreignField:'id',as:'a'}},{$unwind:'$a'},{$match:{'a.teacher_id':id}},{$project:{_id:0,student_name:1,student_number:1,score:1,total_questions:1,mode:1,max_points:1,quiz_title:1,room_code:1,attempt_id:1,removed:1,joined_at:1,last_answer_at:1,status:'$a.status',ended_at:'$a.ended_at'}}]).toArray();
 if(teacherOf(socket)===id)socket.emit('teacher:history-data',{items:rows.slice(0,100),page,hasMore:rows.length>100});
}
async function exportHistory(socket,data){
 const id=teacherOf(socket);if(!id)throw Error('Teacher login required.');
 const a=await attempts.findOne({id:String(data?.attemptId||''),teacher_id:id});if(!a)throw Error('Attempt not found.');
 const rows=await results.find({attempt_id:a.id,teacher_id:id}).sort({score:-1,student_name:1}).toArray();
 if(teacherOf(socket)!==id)return;
 if(data?.format==='csv'){
 const quote=v=>'"'+String(v??'').replace(/^[=+@\-\t\r]/,"'$&").replace(/"/g,'""')+'"';
 const csv=[['Student','Student Number','Quiz','Mode','Score','Maximum Points','Date (UTC)','Status'],...rows.map(r=>[r.student_name,r.student_number||'',a.quiz_title,modeLabel(a.mode),r.score,r.max_points??maxPoints(a.mode,r.total_questions),(a.ended_at||r.last_answer_at||r.joined_at).toISOString(),r.removed?'removed':a.status])].map(r=>r.map(quote).join(',')).join('\r\n');
 socket.emit('teacher:history-csv',csv);
 }else{
 const doc=new PDFDocument({margin:50}),chunks=[];doc.on('data',c=>chunks.push(c));doc.on('end',()=>{if(teacherOf(socket)===id)socket.emit('teacher:pdf-ready',Buffer.concat(chunks));});
 doc.fontSize(20).text('Quiz Results — '+a.quiz_title);doc.moveDown().fontSize(11).text('Room: '+a.room_code+' | '+modeLabel(a.mode)+' | '+(a.ended_at||a.created_at).toISOString()+' | '+a.status);doc.moveDown();rows.forEach((r,i)=>doc.text((i+1)+'. '+r.student_name+' — '+r.score+'/'+(r.max_points??maxPoints(a.mode,r.total_questions))+(r.removed?' (removed)':'')));doc.end();
 }
}
io.on('connection',socket=>{
 socket.on('teacher:issue-reset',async data=>{
   try{
     recoveryThrottle(socket,'issue',5);
     const teacherId=teacherOf(socket);if(!teacherId)throw Error('Teacher sign-in required.');
     if(!recoveryLimit('issue:teacher:'+teacherId,10,600000))throw Error('Too many codes generated. Try again later.');
     const current=await tokens.findOne({token_hash:hashStudentToken(data?.token),role:'teacher',user_id:teacherId,expires_at:{$gt:new Date()}});
     const issuer=current?await users.findOne({id:teacherId,role:'teacher'}):null;
     if(!resetAllowed(issuer)||teacherOf(socket)!==teacherId)throw Error('Your teacher account is not authorized for password recovery.');
     const password=typeof data?.teacherPassword==='string'?data.teacherPassword:'';
     if(!password||password.length>128||!verifyPassword(password,issuer))throw Error('Incorrect teacher password.');
     if(data?.verified!==true)throw Error('Verify the student’s identity first.');
     const username=recovery.normalizeStudent(data?.studentNumber);if(!recovery.validStudent(username))throw Error('Enter the student number.');
     const student=await users.findOne({role:'student',username},{projection:{id:1,username:1}});
     if(!student)throw Error('Student account not found.');
     await withStudentLock(student.id,async()=>{
       if(teacherOf(socket)!==teacherId||!socket.connected)throw Error('Teacher sign-in required.');
       const now=new Date(),expires=new Date(now.getTime()+recovery.TTL_MS),issue=randomUUID(),code=recovery.resetCode();
       const filter={id:student.id,role:'student',$or:[{reset_issued_at:{$exists:false}},{reset_issued_at:{$lte:new Date(now.getTime()-recovery.ISSUE_COOLDOWN_MS)}}]};
       const updated=await users.updateOne(filter,{$set:{reset_issued_at:now,password_reset:{issue_id:issue,code_digest:recovery.digest(resetSecret(),student.id,issue,code),issued_at:now,expires_at:expires,failures:0,teacher_id:teacherId}},$push:{password_reset_audit:{$each:[{event:'issued',issue_id:issue,teacher_id:teacherId,at:now}],$slice:-100}}});
       if(!updated.modifiedCount)throw Error('A code was recently issued. Wait 60 seconds before replacing it.');
       if(teacherOf(socket)===teacherId&&socket.connected)socket.emit('teacher:reset-code',{studentNumber:student.username,code,expiresAt:expires.toISOString()});
     });
   }catch(e){socket.emit('teacher:reset-error',String(e.message||'Unable to issue code.'));}
 });
 socket.on('student:reset-password',async data=>{
   const generic='Invalid, expired or used reset code. Ask your authorized teacher for a new code.';
   try{
     recoveryThrottle(socket,'verify',10);
     if(teacherOf(socket)||studentSockets.has(socket.id))throw Error('Sign out before resetting a password.');
     if(resetSecret().length<32)throw Error('Password recovery is not configured. Contact your teacher.');
     const username=recovery.normalizeStudent(data?.studentNumber),code=typeof data?.code==='string'?data.code.trim():'',password=typeof data?.password==='string'?data.password:'';
     if(!recovery.validStudent(username)||!/^\d{6}$/.test(code))throw Error(generic);
     if(password.length<8||password.length>128||password!==data?.confirmPassword)throw Error('Enter matching passwords of 8–128 characters.');
     if(!recoveryLimit('verify:student:'+username,15,600000))throw Error(generic);
     const found=await users.findOne({role:'student',username},{projection:{id:1}});if(!found)throw Error(generic);
     await withStudentLock(found.id,async()=>{
       const user=await users.findOne({id:found.id,role:'student'}),r=user?.password_reset,now=new Date();
       if(!r||r.expires_at<=now||r.failures>=recovery.MAX_FAILURES)throw Error(generic);
       const codeDigest=recovery.digest(resetSecret(),user.id,r.issue_id,code);
       const filter={id:user.id,role:'student','password_reset.issue_id':r.issue_id,'password_reset.expires_at':{$gt:now},'password_reset.failures':{$lt:recovery.MAX_FAILURES}};
       if(!timingSafeEqual(Buffer.from(codeDigest,'hex'),Buffer.from(r.code_digest,'hex'))){
         await users.updateOne(filter,{$inc:{'password_reset.failures':1}});throw Error(generic);
       }
       const pw=hashPassword(password),changed=await users.updateOne({...filter,'password_reset.code_digest':codeDigest},{$set:{...pw,password_changed_at:now},$unset:{password_reset:''},$inc:{password_version:1},$push:{password_reset_audit:{$each:[{event:'completed',issue_id:r.issue_id,teacher_id:r.teacher_id,at:now}],$slice:-100}}});
       if(!changed.modifiedCount)throw Error(generic);
       // Invalidate live sockets immediately. Version checks also reject any old token if deletion fails.
       for(const [sid,id] of [...studentSockets])if(id===user.id){const old=io.sockets.sockets.get(sid);studentSockets.delete(sid);if(old){detachStudent(old);old.emit('student:session-expired');}}
       try{await tokens.deleteMany({user_id:user.id,role:'student'});}catch(e){console.error('Old session cleanup failed; password version still invalidates tokens.',e);}
       if(socket.connected)socket.emit('student:reset-success',{studentNumber:username});
     });
   }catch(e){socket.emit('student:reset-error',String(e.message||generic));}
 });

 socket.on('student:wall',async ()=>{try{await sendWall(socket);}catch(e){console.error('Wall request failed',e);socket.emit('student:wall-error','Unable to load Student Wall. Please refresh.');}});
 socket.on('teacher:history',async d=>{try{await teacherHistory(socket,d);}catch(e){emitError(socket,e);}});
 socket.on('teacher:history-export',async d=>{try{await exportHistory(socket,d);}catch(e){emitError(socket,e);}});
  socket.on('teacher:register',async data=>{
    try {
      const registrationKey=process.env.TEACHER_REGISTRATION_KEY;
      if(!registrationKey || registrationKey.length<16) throw Error('Teacher registration is disabled: set TEACHER_REGISTRATION_KEY in Render Environment to a private key of at least 16 characters, then redeploy.');
      const supplied=String(data?.registrationKey||'');
      if(Buffer.byteLength(supplied)!==Buffer.byteLength(registrationKey)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(registrationKey))) throw Error('Invalid teacher registration key.');
      const username=String(data?.username||'').trim().toLowerCase();
      const password=String(data?.password||'');
      if(!/^[a-z0-9_.-]{3,40}$/.test(username)||password.length<8||password.length>128) throw Error('Username: 3–40 letters/numbers/._-; password: 8–128 characters.');
      const hashed=hashPassword(password);
      await users.insertOne({id:randomUUID(),role:'teacher',username,...hashed,created_at:new Date()});
      socket.emit('teacher:auth-message','Teacher account created. Please log in.');
    }catch(e){emitError(socket,e.code===11000?Error('Teacher username already exists.'):e);}
  });
  socket.on('teacher:login',async data=>{
    try {
      const username=String(data?.username||'').trim().toLowerCase();
      const password=String(data?.password||'');
      const user=await users.findOne({role:'teacher',username});
      if(password.length>128||!user||!verifyPassword(password,user))throw Error('Incorrect username or password.');
      const token=randomBytes(32).toString('hex');await tokens.insertOne({token_hash:hashStudentToken(token),user_id:user.id,role:'teacher',expires_at:new Date(Date.now()+30*86400000)});
      socket.emit('teacher:token',token);await auth(socket,token);
    }catch(e){emitError(socket,e);}
  });
  socket.on('teacher:resume',async token=>{try{await auth(socket,token);}catch(e){emitError(socket,e);}});
  socket.on('teacher:logout',async token=>{try{await tokens.deleteOne({token_hash:hashStudentToken(token),role:'teacher',user_id:teacherOf(socket)});detachTeacher(socket);socket.emit('teacher:logged-out');}catch(e){emitError(socket,e);}});
  socket.on('teacher:save-quiz',async data=>{
    try{
      const teacherId=teacherOf(socket);if(!teacherId)throw Error('Sign in first.');
      const title=String(data?.title||'').trim().slice(0,100);
      if(!title)throw Error('Quiz title required.');
      const questions=cleanQuestions(data?.questions);
      if(data?.mode!==undefined&&!['classic','speed'].includes(data.mode))throw Error('Invalid quiz mode.');
      const mode=normalizeMode(data?.mode);
      if(data?.id){
        const result=await quizzes.updateOne({id:String(data.id),teacher_id:teacherId},{$set:{title,questions,mode,updated_at:new Date()}});
        if(!result.matchedCount)throw Error('Saved quiz not found.');
      }else await quizzes.insertOne({id:randomUUID(),teacher_id:teacherId,title,questions,mode,updated_at:new Date()});
      await sendDashboard(socket);socket.emit('teacher:auth-message','Quiz saved successfully.');
    }catch(e){emitError(socket,e);}
  });
  socket.on('teacher:delete-quiz',async id=>{
    try{
      const teacherId=teacherOf(socket);if(!teacherId)throw Error('Sign in first.');
      const result=await quizzes.deleteOne({id:String(id),teacher_id:teacherId});
      if(!result.deletedCount)throw Error('Quiz not found.');await sendDashboard(socket);
    }catch(e){emitError(socket,e);}
  });
  async function signInStudent(user){
    const newToken=randomBytes(32).toString('hex');
    await tokens.insertOne({token_hash:hashStudentToken(newToken),user_id:user.id,role:'student',password_version:user.password_version??0,expires_at:new Date(Date.now()+30*86400000)});
    if(!socket.connected)return;
    detachStudent(socket);detachTeacher(socket);studentSockets.set(socket.id,user.id);
    socket.emit('student:token',newToken);
    socket.emit('student:granted',{username:user.username,studentNumber:user.student_number||user.username});
    await sendHistory(socket);
  }
  socket.on('student:register',async data=>{
    try{
      const username=String(data?.studentNumber??data?.username??'').trim().toLowerCase();
      const password=String(data?.password||'');
      if(!/^(?=.*[0-9])[a-z0-9][a-z0-9_.-]{2,39}$/.test(username))throw Error('Enter a valid student number (3–40 characters, including at least one digit; letters, numbers, dots, underscores and hyphens allowed).');
      if(password.length<8||password.length>128)throw Error('Password must contain 8–128 characters.');
      const user={id:randomUUID(),role:'student',username,student_number:username,...hashPassword(password),created_at:new Date()};
      await users.insertOne(user);
      try{await signInStudent(user);}catch(e){console.error('Auto-login failed',e);socket.emit('student:message','Account created. Please log in using your student number.');return;}
      socket.emit('student:message','Student account created. You are signed in.');
    }catch(e){emitError(socket,e.code===11000?Error('Student number already registered. Please log in.'):e);}
  });
  socket.on('student:login',async data=>{
    try{
      const username=String(data?.studentNumber??data?.username??'').trim().toLowerCase();
      const password=String(data?.password||'');
      const found=await users.findOne({role:'student',username},{projection:{id:1}});
      if(!found||password.length>128)throw Error('Incorrect student number or password.');
      await withStudentLock(found.id,async()=>{const user=await users.findOne({id:found.id,role:'student'});if(!user||!verifyPassword(password,user))throw Error('Incorrect student number or password.');await signInStudent(user);});
    }catch(e){emitError(socket,e);}
  });
  socket.on('student:resume',async token=>{
    try{
      const supplied=String(token||'');
      if(!/^[0-9a-f]{64}$/.test(supplied)){
        socket.emit('student:session-expired');
        throw Error('Student session expired. Please log in again.');
      }
      const filter={token_hash:hashStudentToken(supplied),role:'student',expires_at:{$gt:new Date()}};
      const found=await tokens.findOne(filter);
      if(!found){socket.emit('student:session-expired');throw Error('Student session expired. Please log in again.');}
      await withStudentLock(found.user_id,async()=>{
        const session=await tokens.findOne({...filter,user_id:found.user_id}),user=session?await users.findOne({id:session.user_id,role:'student'}):null;
        if(!user||(session.password_version??0)!==(user.password_version??0)){socket.emit('student:session-expired');throw Error('Student session expired. Please log in again.');}
        if(!socket.connected)return;
        detachStudent(socket);detachTeacher(socket);studentSockets.set(socket.id,user.id);
        socket.emit('student:granted',{username:user.username,studentNumber:user.student_number||user.username});await sendHistory(socket);
      });
    }catch(e){emitError(socket,e);}
  });
  socket.on('student:history',async ()=>{try{await sendHistory(socket);}catch(e){emitError(socket,e);}});
  socket.on('student:logout',async token=>{
    try{
      const supplied=String(token||'');
      if(/^[0-9a-f]{64}$/.test(supplied)){
        await tokens.deleteOne({token_hash:hashStudentToken(supplied),role:'student',user_id:studentSockets.get(socket.id)});
      }
      detachStudent(socket);studentSockets.delete(socket.id);
      socket.emit('student:logged-out');
    }catch(e){emitError(socket,e);}
  });
  socket.on('teacher:create-room',async quizId=>{
    try{
      const teacherId=teacherOf(socket);if(!teacherId)throw Error('Sign in first.');
      const quiz=await quizzes.findOne({id:String(quizId),teacher_id:teacherId});
      if(!quiz)throw Error('Save or select a quiz first.');
      const code=newCode();
      const room={code,teacherId,quizId:quiz.id,mode:normalizeMode(quiz.mode),pending:0,busy:true,title:quiz.title,questions:structuredClone(quiz.questions),
        players:new Map(),removedNames:new Set(),teacherSocketIds:new Set(),currentQuestion:-1,started:false,finished:false,
        reveal:false,transitioning:false,paused:false,timeLeft:0,deadline:0,interval:null,transitionTimeout:null};
      for(const [id,tid] of teacherSockets) if(tid===teacherId)room.teacherSocketIds.add(id);
      sessions.set(code,room);try{room.attemptId=await createAttempt(room);}catch(e){sessions.delete(code);throw e;}finally{room.busy=false;}await sendDashboard(socket);socket.emit('teacher:room-created',{code});publish(room);
    }catch(e){emitError(socket,e);}
  });
  socket.on('teacher:close-room',async code=>{
    try{
      const room=ownedSession(socket,code);if(room.pending||room.busy)throw Error('Saving results; retry.');room.busy=true;try{if(!room.finished)await status(room,'closed');}finally{room.busy=false;}stopTimers(room);refreshHistory(room);
      for(const p of room.players.values()) if(p.socketId){io.to(p.socketId).emit('session-closed');playerSockets.delete(p.socketId);}
      sessions.delete(room.code);notifyWall(room);sendDashboard(socket);socket.emit('teacher:room-closed',room.code);
    }catch(e){emitError(socket,e);}
  });
  socket.on('teacher:remove-participant',async data=>{
    try {
      const room=ownedSession(socket,data?.code);
      const playerId=String(data?.playerId||'');
      const player=room.players.get(playerId);
      if(!player)throw Error('Participant not found in this room.');
      // A removed student cannot reclaim the same name in this room.
      if(room.pending||room.busy)throw Error('Saving results; retry.');room.busy=true;try{await results.updateOne({attempt_id:room.attemptId,student_id:player.id},{$set:{removed:true}});}finally{room.busy=false;}room.removedNames.add(player.id);refreshHistory(room);
      room.players.delete(player.id);
      if(player.socketId){
        playerSockets.delete(player.socketId);
        io.to(player.socketId).emit('participant-removed',{code:room.code});
        const studentSocket=io.sockets.sockets.get(player.socketId);
        if(studentSocket)studentSocket.leave(`room:${room.code}`);
      }
      publish(room);
      // Refresh every signed-in teacher tab, not only the one that removed the student.
      for(const teacherSocketId of room.teacherSocketIds){
        const teacherSocket=io.sockets.sockets.get(teacherSocketId);
        if(teacherSocket)sendDashboard(teacherSocket);
      }
      socket.emit('teacher:auth-message',`${player.name} removed from room ${room.code}.`);
    }catch(e){emitError(socket,e);}
  });
  socket.on('teacher:command',async data=>{
    try{
      const room=ownedSession(socket,data?.code);
      if(room.pending||room.busy)throw Error('Saving results; retry.');switch(data?.action){
        case 'start': if(room.started)throw Error('Quiz has already started.');room.busy=true;try{await status(room,'in_progress');}finally{room.busy=false;}next(room);break;
        case 'next': if(!room.started||room.finished)throw Error('No active quiz.');next(room);break;
        case 'reveal': if(!room.started||room.finished)throw Error('No active question.');room.reveal=true;room.transitioning=true;stopTimers(room);publish(room);notifyWall(room);break;
        case 'pause':
          if(!room.started||room.finished||room.reveal)throw Error('No active timer.');
          if(!room.paused){room.pausedRemainingMs=Math.max(0,room.deadline-Date.now());if(room.pausedRemainingMs<=0)throw Error('Time has expired.');room.timeLeft=Math.ceil(room.pausedRemainingMs/1000);room.paused=true;}
          else{room.paused=false;room.deadline=Date.now()+room.pausedRemainingMs;}publish(room);break;
        case 'reset': {
          room.busy=true;stopTimers(room);
          try{if(!room.finished)await status(room,'reset');room.attemptId=await createAttempt(room);
          room.currentQuestion=-1;room.started=false;room.finished=false;room.reveal=false;room.transitioning=false;room.paused=false;room.timeLeft=0;
          for(const p of room.players.values()){p.score=0;p.answeredQuestion=-1;p.selectedAnswer=null;p.lastPoints=0;await registerResult(room,p);}
          publish(room);refreshHistory(room);notifyWall(room);}finally{room.busy=false;}break;
        }
        case 'pdf':makePdf(room,socket);break;
        default:throw Error('Unknown command.');
      }
    }catch(e){emitError(socket,e);}
  });
  socket.on('join',async data=>{
    try{
      // Every new socket must explicitly enter code; no automatic student resume.
      const code=String(data?.code||'').trim().toUpperCase();
      const studentId=studentSockets.get(socket.id);if(!studentId)throw Error('Log in to your student account first.');
      const name=String(data?.name||'').trim().slice(0,30);
      if(!name)throw Error('Name required.');
      const room=sessions.get(code);if(!room||room.finished||room.busy)throw Error('Room unavailable.');
      if(teacherOf(socket))throw Error('Teacher account cannot join as a student on this connection.');
      detachStudent(socket);
      const key=studentId;
      if(room.removedNames.has(key))throw Error('You have been removed from this room. Ask your teacher for assistance.');
      let player=room.players.get(key);
      if(player?.connected)throw Error('This student account is already connected to the room.');
      if([...room.players.values()].some(p=>p.name.toLowerCase()===name.toLowerCase() && p.id!==key))throw Error('Display name in use. Choose another.');
      if(player?.joining)throw Error('Already joining.');const isNew=!player;
      if(!player){player={id:key,name,score:0,answeredQuestion:-1,selectedAnswer:null,connected:false,socketId:null};room.players.set(key,player);}
      player.joining=true;room.pending++;try{await registerResult(room,player);}catch(e){if(isNew)room.players.delete(key);throw e;}finally{player.joining=false;room.pending--;}
      if(!socket.connected||studentSockets.get(socket.id)!==studentId)return;player.connected=true;player.socketId=socket.id;
      playerSockets.set(socket.id,{code,playerId:key});socket.join(`room:${code}`);
      socket.emit('joined',{code,name});publish(room);
    }catch(e){emitError(socket,e);}
  });
  socket.on('answer',async data=>{
    const receivedAt=Date.now(),index=data?.index;
    const info=playerSockets.get(socket.id);if(!info)return;
    const room=sessions.get(info.code);if(!room||room.busy||!room.started||room.finished||room.reveal||room.transitioning||room.paused||receivedAt>=room.deadline||data?.attemptId!==room.attemptId||data?.question!==room.currentQuestion){socket.emit('answer:retry',{question:data?.question,attemptId:data?.attemptId});return;}
    const player=room.players.get(info.playerId),qIndex=room.currentQuestion;
    if(!player||!player.connected||player.socketId!==socket.id||player.answeredQuestion===qIndex||player.saving)return;
    const q=room.questions[qIndex];if(!Number.isInteger(index)||index<0||index>=q.choices.length)return;
    const remainingMs=room.deadline-receivedAt,durationMs=q.timeLimit*1000;
    const points=awardPoints(room.mode,index===q.correct,remainingMs,durationMs),date=new Date(receivedAt);player.saving=true;room.pending++;
    try{const saved=await results.updateOne({attempt_id:room.attemptId,student_id:player.id,removed:false,'answers.question_index':{$ne:qIndex}},{$push:{answers:{question_index:qIndex,question_text:q.text,choices:q.choices,selected_index:index,correct_index:q.correct,awarded_points:points,response_time_ms:Math.max(0,durationMs-remainingMs),answered_at:date}},$inc:{score:points},$set:{last_answer_at:date}});
    if(!saved.modifiedCount)throw Error('Already saved or unavailable.');player.answeredQuestion=qIndex;player.selectedAnswer=index;player.lastPoints=points;player.score+=points;socket.emit('answer:accepted',{question:qIndex});
    }catch(e){console.error(e);socket.emit('answer:retry',{question:qIndex,attemptId:room.attemptId});socket.emit('error-message','Could not save answer. Retry if time remains.');}
    finally{player.saving=false;room.pending--;publish(room);if(room.reveal)notifyWall(room);}
  });
  socket.on('disconnect',()=>{detachStudent(socket);detachTeacher(socket);studentSockets.delete(socket.id);});
});
initDb().then(()=>server.listen(PORT,'0.0.0.0',()=>console.log(`Quiz Flash listening on port ${PORT}`))).catch(e=>{console.error('Database initialization failed:',e);process.exit(1);});
