'use strict';
const {app,BrowserWindow,ipcMain,dialog,shell}=require('electron');
const path=require('path'), fs=require('fs'), os=require('os');
const {Converter}=require('../core/converter');
const {PresetStore}=require('../core/presets');
const {getCapabilities}=require('../core/capabilities');
const {probeFile,probeKeyframes,makeThumbnail,makeWaveform}=require('../core/probe');
const {saveQueue,loadQueue,loadAppSettings,writeJson,readJson}=require('../core/store');
const {mediaTypeOf}=require('../core/util');
const {resolveFfmpeg,resolveFfprobe}=require('../core/binaries');

let win=null, converter=null, presets=null, appSettings=null, capsCache=null;
const smokeMode=process.env.MEDIAFORGE_SMOKE_TEST==='1';
if(smokeMode) app.setPath('userData',path.join(os.tmpdir(),'mediaforge-smoke-'+process.pid));
let smokeTimer=null;
ipcMain.on('smoke:ready',()=>{
  if(!smokeMode)return;
  if(smokeTimer)clearTimeout(smokeTimer);
  console.log('[smoke] renderer initialized');
  app.exit(0);
});
ipcMain.on('smoke:error',(_,message)=>{
  if(!smokeMode)return;
  if(smokeTimer)clearTimeout(smokeTimer);
  console.error('[smoke] renderer initialization failed:',message);
  app.exit(1);
});
const userDir=()=>app.getPath('userData');
const queueFile=()=>path.join(userDir(),'queue.json');
const presetsFile=()=>path.join(userDir(),'presets.json');
const settingsFile=()=>path.join(userDir(),'settings.json');
const cacheDir=()=>path.join(userDir(),'cache');
const ffmpegBin=()=> (appSettings&&appSettings.ffmpegPath) || resolveFfmpeg();

function scanPaths(paths){
  const out=[];
  const walk=(p)=>{
    let st; try{ st=fs.statSync(p); }catch{ return; }
    if(st.isDirectory()){ for(const e of fs.readdirSync(p).sort()) walk(path.join(p,e)); }
    else if(st.isFile()&&mediaTypeOf(p)) out.push(p);
    else if(st.isFile()) out.push(p); // неподдерживаемые тоже показываем — пометим ошибкой в очереди
  };
  for(const p of paths||[]) walk(p);
  return out;
}
function send(channel,data){ if(win&&!win.isDestroyed()) win.webContents.send(channel,data); }

function createWindow(){
  win=new BrowserWindow({width:1360,height:860,minWidth:1024,minHeight:640,backgroundColor:'#0D0F14',
    title:'MediaForge',autoHideMenuBar:true,
    webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false}});
  win.loadFile(path.join(__dirname,'..','renderer','index.html')).catch(error=>{
    console.error('Failed to load renderer:',error);
    if(smokeMode) app.exit(1);
  });
  win.on('closed',()=>{ win=null; });
}
app.whenReady().then(()=>{
  appSettings=loadAppSettings(settingsFile());
  presets=new PresetStore(presetsFile());
  converter=new Converter({ffmpeg:ffmpegBin(),ffprobe:resolveFfprobe(),concurrency:appSettings.parallel});
  converter.on('job',j=>send('queue:job',serializeJob(j)));
  converter.on('jobs',()=>send('queue:all',converter.jobs.map(serializeJob)));
  converter.on('log',e=>send('log:entry',e));
  converter.on('idle',()=>send('queue:idle',converter.summary()));
  createWindow();
  if(smokeMode) smokeTimer=setTimeout(()=>{
    console.error('[smoke] timed out waiting for renderer initialization');
    app.exit(1);
  },60000);
  app.on('activate',()=>{ if(BrowserWindow.getAllWindows().length===0) createWindow(); });
}).catch(error=>{
  console.error('Application startup failed:',error);
  if(smokeMode) app.exit(1);
});
app.on('window-all-closed',()=>{ if(converter) saveQueue(queueFile(),converter.jobs); if(process.platform!=='darwin') app.quit(); });
app.on('before-quit',()=>{ if(converter) saveQueue(queueFile(),converter.jobs); });

function serializeJob(j){
  return {id:j.id,input:j.input,type:j.type,status:j.status,progress:j.progress,speed:j.speed,fps:j.fps||'',etaSec:j.etaSec,phase:j.phase,
    settings:j.settings,trim:j.trim||(j.settings&&j.settings.trim)||null,probe:j.probe||null,error:j.error||null,
    warnings:j.warnings||[],outputs:j.outputs||[],estimatedSize:j.estimatedSize||null,rootDir:j.rootDir||null};
}

// ---------- IPC ----------
ipcMain.handle('app:info',()=>({version:app.getVersion(),platform:process.platform,userData:userDir(),ffmpeg:ffmpegBin(),cores:os.cpus().length}));
ipcMain.handle('app:settings',()=>appSettings);
ipcMain.handle('app:setSettings',(_,patch)=>{ appSettings={...appSettings,...patch}; writeJson(settingsFile(),appSettings);
  if(patch.parallel) converter.setConcurrency(patch.parallel);
  if(patch.ffmpegPath){ converter.ffmpeg=patch.ffmpegPath; capsCache=null; } return appSettings; });
ipcMain.handle('dialog:files',async()=>{ const r=await dialog.showOpenDialog(win,{properties:['openFile','multiSelections']}); return r.canceled?[]:scanPaths(r.filePaths); });
ipcMain.handle('dialog:folder',async()=>{ const r=await dialog.showOpenDialog(win,{properties:['openDirectory']}); return r.canceled?[]:scanPaths(r.filePaths); });
ipcMain.handle('dialog:outputDir',async()=>{ const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']}); return r.canceled?null:r.filePaths[0]; });
ipcMain.handle('fs:scan',(_,paths)=>scanPaths(paths));
ipcMain.handle('media:capabilities',async()=>{ if(!capsCache) capsCache=await getCapabilities(ffmpegBin()); return capsCache; });
ipcMain.handle('media:probe',async(_,file)=>{ const p=await probeFile(file,resolveFfprobe());
  if(p.ok){ p.keyframes=p.type==='video'?await probeKeyframes(file,resolveFfprobe()):[]; } return p; });
ipcMain.handle('media:thumbnail',async(_,file)=>{ fs.mkdirSync(cacheDir(),{recursive:true});
  const out=path.join(cacheDir(),'thumb-'+Buffer.from(file).toString('base64url').slice(0,40)+'.jpg');
  if(fs.existsSync(out)) return out; return makeThumbnail(file,1,out,ffmpegBin()); });
ipcMain.handle('media:waveform',async(_,file)=>{ fs.mkdirSync(cacheDir(),{recursive:true});
  const out=path.join(cacheDir(),'wave-'+Buffer.from(file).toString('base64url').slice(0,40)+'.png');
  if(fs.existsSync(out)) return out; return makeWaveform(file,out,ffmpegBin()); });
ipcMain.handle('media:fileUrl',(_,file)=>'file://'+file.split(path.sep).map(encodeURIComponent).join('/'));

ipcMain.handle('queue:add',async(_,items)=>{
  const added=[];
  for(const item of items){
    const probe=item.probe&&item.probe.ok?item.probe:await probeFile(item.input,resolveFfprobe());
    const job=converter.addJob({input:item.input,rootDir:item.rootDir||null,type:item.type||probe.type||mediaTypeOf(item.input),
      settings:item.settings,trim:item.trim||null,probe:probe&&probe.ok?probe:null,
      status:probe&&!probe.ok?'error':'queued',error:probe&&!probe.ok?probe.error:null});
    if(probe&&!probe.ok){ job.status='error'; job.error=probe.error; }
    added.push(serializeJob(job));
  }
  saveQueue(queueFile(),converter.jobs);
  return added;
});
ipcMain.handle('queue:list',()=>converter.jobs.map(serializeJob));
ipcMain.handle('queue:restore',()=>loadQueue(queueFile()));
ipcMain.handle('queue:adopt',(_,jobs)=>{ for(const j of jobs){ if(!converter.get(j.id)) converter.jobs.push({...j,status:j.status==='done'?'done':'queued'}); }
  converter.pump(); return converter.jobs.map(serializeJob); });
ipcMain.handle('queue:control',(_,id,action)=>{
  if(action==='cancel') converter.cancel(id); else if(action==='retry') converter.retry(id);
  else if(action==='pause') converter.pause(id); else if(action==='resume') converter.resume(id);
  else if(action==='remove') converter.remove(id); else if(action==='up') converter.move(id,-1); else if(action==='down') converter.move(id,1);
  saveQueue(queueFile(),converter.jobs); return true; });
ipcMain.handle('queue:update',(_,id,patch)=>{ const j=converter.get(id);
  if(j&&j.status!=='processing'){ if(patch.settings) j.settings={...j.settings,...patch.settings}; if(patch.trim!==undefined){ j.trim=patch.trim; j.settings={...j.settings,trim:patch.trim}; } saveQueue(queueFile(),converter.jobs); return serializeJob(j); }
  if(j) return serializeJob(j); return null; });
ipcMain.handle('queue:setConcurrency',(_,v)=>{ converter.setConcurrency(v); return converter.maxParallel(); });
ipcMain.handle('queue:pauseAll',(_,v)=>{ converter.pauseAll(v); return true; });
ipcMain.handle('queue:summary',()=>converter.summary());
ipcMain.handle('log:export',async()=>{ const r=await dialog.showSaveDialog(win,{defaultPath:'mediaforge-session.log',filters:[{name:'Log',extensions:['log','txt']}]});
  if(r.canceled) return null; fs.writeFileSync(r.filePath,converter.exportLog()); return r.filePath; });
ipcMain.handle('shell:openFolder',(_,dir)=>{ if(dir&&fs.existsSync(dir)) shell.openPath(dir); return true; });
ipcMain.handle('power:shutdown',()=>{ // опциональное выключение после завершения (подтверждается в UI)
  const {exec}=require('child_process');
  if(process.platform==='win32') exec('shutdown /s /t 60');
  else if(process.platform==='darwin') exec('osascript -e \'tell app "System Events" to shut down\'');
  else exec('shutdown -h +1'); return true; });

// ---------- Пресеты ----------
ipcMain.handle('presets:list',(_,type)=>presets.list(type));
ipcMain.handle('presets:defaults',()=>presets.defaults);
ipcMain.handle('presets:create',(_,data)=>presets.create(data));
ipcMain.handle('presets:update',(_,id,patch,mode)=>presets.update(id,patch,mode));
ipcMain.handle('presets:rename',(_,id,name)=>presets.rename(id,name));
ipcMain.handle('presets:duplicate',(_,id)=>presets.duplicate(id));
ipcMain.handle('presets:remove',(_,id)=>presets.remove(id));
ipcMain.handle('presets:setDefault',(_,type,id)=>{ presets.setDefault(type,id); return presets.defaults; });
ipcMain.handle('presets:reset',()=>{ presets.resetFactory(); return presets.list(); });
ipcMain.handle('presets:export',async()=>{ const r=await dialog.showSaveDialog(win,{defaultPath:'mediaforge-presets.json',filters:[{name:'JSON',extensions:['json']}]});
  if(r.canceled) return null; fs.writeFileSync(r.filePath,presets.exportJson()); return r.filePath; });
ipcMain.handle('presets:import',async()=>{ const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]});
  if(r.canceled) return []; return presets.importJson(fs.readFileSync(r.filePaths[0],'utf8')); });
ipcMain.handle('presets:importText',(_,text)=>presets.importJson(text));
ipcMain.handle('settings:exportText',()=>presets.exportJson());
