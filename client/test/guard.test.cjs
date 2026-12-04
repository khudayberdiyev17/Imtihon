const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

async function setup() {
  let window;
  const messages = [];
  const ipc = new EventEmitter(); ipc.handle = () => {};
  class Window extends EventEmitter {
    constructor() {super();window=this;this.webContents=new EventEmitter();this.webContents.send=(...args)=>messages.push(args);}
    loadFile() {} isFocused() {return true;} isDestroyed() {return false;}
    restore() {} focus() {}
  }
  const app = new EventEmitter();app.whenReady=()=>Promise.resolve();app.quit=()=>{};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../main.js'),'utf8'), {
    require(name) {if(name==='electron') return {app,BrowserWindow:Window,ipcMain:ipc,globalShortcut:{register:()=>true,unregisterAll(){}}};return require(name);},
    __dirname:path.join(__dirname,'..'),process,console,setTimeout:()=>0,clearTimeout,Date
  });
  await Promise.resolve();
  return {window,messages,arm:active=>ipc.emit('test-active',{sender:window.webContents},active),ipc};
}
test('focus loss only blocks during exam, once per exam',async()=>{
  const s=await setup();s.window.emit('blur');assert.equal(s.messages.length,0);
  s.arm(true);s.window.emit('blur');s.window.emit('minimize');assert.deepEqual(s.messages,[['exam-violation','focus_lost']]);
  s.arm(false);s.window.emit('blur');assert.equal(s.messages.length,1);
  s.arm(true);s.window.emit('minimize');assert.equal(s.messages.length,2);
});
test('forbidden shortcuts report before Chromium suppresses them; normal typing is allowed',async()=>{
  for(const input of [{key:'Tab',alt:true},{key:'Meta',meta:true},{key:'Escape',control:true},{key:'F12'},{key:'r',control:true}]) {
    const s=await setup();s.arm(true);let prevented=false;
    s.window.webContents.emit('before-input-event',{preventDefault(){prevented=true;}},{type:'keyDown',...input});
    assert.equal(s.messages.length,1);assert(prevented);
  }
  const s=await setup();s.arm(true);
  s.window.webContents.emit('before-input-event',{preventDefault(){throw Error('Normal typing blocked');}},{type:'keyDown',key:'a'});
  assert.equal(s.messages.length,0);
});
test('foreign IPC sender cannot arm or disarm exam guard',async()=>{
  const s=await setup();s.ipc.emit('test-active',{sender:{}},true);s.window.emit('blur');assert.equal(s.messages.length,0);
});
test('repeated Alt+Tab outside cooldown reports 3 separate cheating attempts',async()=>{
  const realNow=Date.now;let now=10000;Date.now=()=>now;
  try{
    const s=await setup();s.arm(true);
    for(let k=0;k<3;k++){
      s.window.webContents.emit('before-input-event',{preventDefault(){}},{type:'keyDown',key:'Tab',alt:true});
      s.window.emit('blur'); // simultaneous focus_lost within cooldown must not double-count
      now+=1500;
    }
    assert.equal(s.messages.length,3);
    assert.deepEqual(s.messages.map(m=>m[1]),['forbidden_shortcut','forbidden_shortcut','forbidden_shortcut']);
  } finally { Date.now=realNow; }
});
