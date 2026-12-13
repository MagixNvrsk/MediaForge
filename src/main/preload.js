'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const invoke=(ch,...a)=>ipcRenderer.invoke(ch,...a);
contextBridge.exposeInMainWorld('mediaforge',{
  smokeReady:()=>ipcRenderer.send('smoke:ready'),
  smokeError:message=>ipcRenderer.send('smoke:error',String(message||'Renderer initialization failed')),
  info:()=>invoke('app:info'), settings:()=>invoke('app:settings'), setSettings:p=>invoke('app:setSettings',p),
  dialogFiles:()=>invoke('dialog:files'), dialogFolder:()=>invoke('dialog:folder'), dialogOutputDir:()=>invoke('dialog:outputDir'),
  scan:paths=>invoke('fs:scan',paths), capabilities:()=>invoke('media:capabilities'), probe:f=>invoke('media:probe',f),
  thumbnail:f=>invoke('media:thumbnail',f), waveform:f=>invoke('media:waveform',f), fileUrl:f=>invoke('media:fileUrl',f),
  queueAdd:items=>invoke('queue:add',items), queueList:()=>invoke('queue:list'), queueRestore:()=>invoke('queue:restore'),
  queueAdopt:jobs=>invoke('queue:adopt',jobs), queueControl:(id,a)=>invoke('queue:control',id,a), queueUpdate:(id,p)=>invoke('queue:update',id,p),
  setConcurrency:v=>invoke('queue:setConcurrency',v), pauseAll:v=>invoke('queue:pauseAll',v), summary:()=>invoke('queue:summary'),
  exportLog:()=>invoke('log:export'), openFolder:d=>invoke('shell:openFolder',d), shutdown:()=>invoke('power:shutdown'),
  presetsList:t=>invoke('presets:list',t), presetsDefaults:()=>invoke('presets:defaults'),
  presetCreate:d=>invoke('presets:create',d), presetUpdate:(id,p,m)=>invoke('presets:update',id,p,m),
  presetRename:(id,n)=>invoke('presets:rename',id,n), presetDuplicate:id=>invoke('presets:duplicate',id),
  presetRemove:id=>invoke('presets:remove',id), presetSetDefault:(t,id)=>invoke('presets:setDefault',t,id),
  presetsReset:()=>invoke('presets:reset'), presetsExport:()=>invoke('presets:export'), presetsImport:()=>invoke('presets:import'),
  presetsImportText:t=>invoke('presets:importText',t), presetsExportText:()=>invoke('settings:exportText'),
  onJob:cb=>ipcRenderer.on('queue:job',(_,j)=>cb(j)), onJobs:cb=>ipcRenderer.on('queue:all',(_,j)=>cb(j)),
  onLog:cb=>ipcRenderer.on('log:entry',(_,e)=>cb(e)), onIdle:cb=>ipcRenderer.on('queue:idle',(_,s)=>cb(s)),
});
