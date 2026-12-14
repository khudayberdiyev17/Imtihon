const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const id = '123456789012345678901234';
function setup({missing=false, fail=false, websocket=true}={}) {
  let handler, deleted=false, timerCleared=false, notified=false;
  const filters=[];
  const activeSessions=new Map([[id,{timeoutHandle:123}]]);
  const admin=()=>{};
  const router={get(){},post(){},put(){},delete(route,...handlers){if(route==='/:id'){assert.equal(handlers[0],admin);handler=handlers[1];}}};
  const User={async findOneAndUpdate(filter){assert.equal(filter.role,'student');return missing?null:{_id:id};},async deleteOne(){deleted=true;}};
  const sessionModel={async deleteMany(filter){filters.push(filter.userId);if(fail)throw Error('database unavailable');return {deletedCount:3};}};
  const logModel={async deleteMany(filter){filters.push(filter.userId);return {deletedCount:2};}};
  const context={module:{exports:{}},console:{error(){}},clearTimeout(value){assert.equal(value,123);timerCleared=true;},require(name){
    if(name==='express')return {Router:()=>router};
    if(name==='../models/User')return User;
    if(name==='../models/TestSession')return sessionModel;
    if(name==='../models/BlockLog')return logModel;
    if(name==='../routes/test')return {activeSessions};
    if(name.includes('middleware/auth'))return {authenticateAdmin:admin};
    return {};
  }};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/routes/users.js'),'utf8'),context);
  const res={code:200,status(c){this.code=c;return this;},json(data){this.data=data;return this;}};
  return {async run(userId=id){await handler({params:{id:userId},app:{locals:{wsServer:websocket?{broadcast(){notified=true;}}:null}}},res);return {res,deleted,timerCleared,notified,filters,activeSessions};}};
}
test('admin deletes user with exam history and all linked records',async()=>{
  const r=await setup().run();assert.equal(r.res.code,200);assert(r.deleted);assert(r.timerCleared);assert(r.notified);
  assert.equal(r.activeSessions.size,0);assert.deepEqual(r.filters,[id,id]);assert.equal(r.res.data.deleted.sessions,3);assert.equal(r.res.data.deleted.logs,2);
});
test('active session cleanup does not depend on a WebSocket server',async()=>{
  const r=await setup({websocket:false}).run();assert(r.timerCleared);assert.equal(r.activeSessions.size,0);assert(r.deleted);
});
test('cleanup failure retains account for retry',async()=>{
  const r=await setup({fail:true}).run();assert.equal(r.res.code,500);assert.equal(r.deleted,false);
});
test('invalid or missing student is not deleted',async()=>{
  assert.equal((await setup().run('invalid')).res.code,400);
  const r=await setup({missing:true}).run();assert.equal(r.res.code,404);assert.equal(r.deleted,false);assert.equal(r.filters.length,0);
});
