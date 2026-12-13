'use strict';
const {spawn}=require('child_process');
const fs=require('fs'), os=require('os'), path=require('path');
const {EventEmitter}=require('events');
const {buildArgs,resolveSegments,effectiveVideoKbps}=require('./args');
const {probeFile,measurePeakDb}=require('./probe');
const {resolveFfmpeg,resolveFfprobe}=require('./binaries');
const {humanizeError,resolveConflict,applyRenameTemplate,estimateOutputSize,uid,extOf}=require('./util');

/** Планирование пути вывода: папка (same/sub/custom), структура папок, шаблон имени, конфликты */
function planOutputs(job){
  const s=job.settings||{};
  const ext=(s.outputFormat||extOf(job.input)||'mp4').toLowerCase();
  let dir=path.dirname(job.input);
  if(s.outputMode==='sub') dir=path.join(dir,s.outputSubfolder||'MediaForge');
  else if(s.outputMode==='custom'&&s.outputDir){
    dir=s.outputDir;
    if(s.keepStructure&&job.rootDir){
      const rel=path.relative(job.rootDir,path.dirname(job.input));
      if(rel&&!rel.startsWith('..')) dir=path.join(dir,rel);
    }
  }
  const base=path.basename(job.input,path.extname(job.input));
  const res=job.probe&&job.probe.width?`${s.width||job.probe.width}x${s.height||job.probe.height}`:'';
  let name=base;
  if(s.renameEnabled&&s.renameTemplate){
    name=applyRenameTemplate(s.renameTemplate,{name:base,codec:s.videoCodec||s.codec||'',res,ext,index:job.index});
  }
  const segs=resolveSegments(job);
  const n=(segs&&segs.length>1&&(job.trim||s.trim)&&(job.trim||s.trim).exportEach)?segs.length:1;
  const outs=[];
  for(let i=0;i<n;i++){
    const suffix=n>1?`_part${i+1}`:'';
    outs.push({dir,path:path.join(dir,`${name}${suffix}.${ext}`),segment:segs?segs[i]:null});
  }
  return outs;
}

function cleanupPasslog(prefix){
  try{ const dir=path.dirname(prefix), base=path.basename(prefix);
    for(const f of fs.readdirSync(dir)) if(f.startsWith(base)) try{fs.unlinkSync(path.join(dir,f));}catch{}
  }catch{}
}

class Converter extends EventEmitter{
  constructor(opts={}){
    super();
    this.ffmpeg=opts.ffmpeg||resolveFfmpeg();
    this.ffprobe=opts.ffprobe||resolveFfprobe();
    this.concurrency=opts.concurrency||'auto';
    this.jobs=[]; this.active=new Map(); this.globalPaused=false;
    this.log=[];
  }
  logLine(level,msg,jobId){
    const e={time:new Date().toISOString(),level,msg,jobId:jobId||null};
    this.log.push(e); if(this.log.length>5000) this.log.shift();
    this.emit('log',e); return e;
  }
  maxParallel(){
    if(this.concurrency==='auto'||!this.concurrency) return Math.min(8,Math.max(1,os.cpus().length));
    return Math.min(8,Math.max(1,+this.concurrency||1));
  }
  setConcurrency(v){ this.concurrency=v; this.pump(); }
  addJob(data){
    const job={id:data.id||uid(),status:'queued',progress:0,speed:'',etaSec:null,phase:'',
      warnings:[],error:null,outputs:[],createdAt:Date.now(),...data};
    if(!job.settings) job.settings={};
    // авто-оценка размера выхода
    job.estimatedSize=job.type==='video'?estimateOutputSize(job.probe&&job.probe.duration,effectiveVideoKbps(job.settings)|| (job.settings.bitrateMode==='crf'?null:0), job.settings.audioBitrateKbps||160)
      : job.type==='audio'&&job.probe?estimateOutputSize(job.probe.duration,0,job.settings.bitrateKbps||192):null;
    if(job.settings.bitrateMode==='crf') job.estimatedSize=null; // CRF размер не предсказуем по битрейту
    this.jobs.push(job); this.emit('job',job); this.pump(); return job;
  }
  get(id){ return this.jobs.find(j=>j.id===id); }
  remove(id){ const j=this.get(id); if(j&&this.active.has(id)) this.cancel(id); this.jobs=this.jobs.filter(x=>x.id!==id); this.emit('jobs',this.jobs); }
  move(id,dir){ const i=this.jobs.findIndex(j=>j.id===id); const j2=i+dir; if(i<0||j2<0||j2>=this.jobs.length) return;
    [this.jobs[i],this.jobs[j2]]=[this.jobs[j2],this.jobs[i]]; this.emit('jobs',this.jobs); }
  cancel(id){ const j=this.get(id); if(!j) return; j._cancelled=true;
    const run=this.active.get(id); if(run&&run.proc) try{run.proc.kill('SIGKILL');}catch{}
    if(!run){ j.status='cancelled'; this.emit('job',j); } }
  retry(id){ const j=this.get(id); if(!j) return; Object.assign(j,{status:'queued',progress:0,error:null,_cancelled:false,phase:''}); this.emit('job',j); this.pump(); }
  pause(id){ const j=this.get(id); if(!j) return; const run=this.active.get(id);
    if(run&&run.proc){ j._paused=true; j.status='paused';
      if(process.platform==='win32'){ j._pauseStopping=true; try{run.proc.kill('SIGKILL');}catch{} run._killedForPause=true; }
      else try{run.proc.kill('SIGSTOP');}catch{}
      this.emit('job',j); this.logLine('info','Задание поставлено на паузу',id); } }
  resume(id){ const j=this.get(id); if(!j) return; const run=this.active.get(id);
    if(run&&run.proc&&process.platform!=='win32'){ j._paused=false; j.status='processing'; try{run.proc.kill('SIGCONT');}catch{} this.emit('job',j); }
    else if(process.platform==='win32'&&j._pauseStopping){ j._resumeRequested=true; }
    else if(j.status==='paused'){ j._paused=false; j.status='queued'; j.progress=0; this.emit('job',j); this.pump(); } }
  pauseAll(v){
    const paused=!!v;
    if(paused===this.globalPaused) return;
    this.globalPaused=paused;
    if(paused){
      // Останавливаем только активные задания; уже поставленные вручную на паузу не трогаем.
      for(const job of this.jobs){
        if(job.status==='processing'&&this.active.has(job.id)){
          job._pausedByGlobal=true;
          this.pause(job.id);
        }
      }
    }else{
      // Возобновляем только те задания, которые остановил именно глобальный переключатель.
      for(const job of this.jobs){
        if(job._pausedByGlobal){
          job._pausedByGlobal=false;
          this.resume(job.id);
        }
      }
      this.pump();
    }
    this.emit('jobs',this.jobs);
  }

  pump(){
    if(this.globalPaused) return;
    while(this.active.size<this.maxParallel()){
      const job=this.jobs.find(j=>j.status==='queued');
      if(!job) break;
      this.runJob(job).catch(e=>{ job.status='error'; job.error=humanizeError(e&&e.message); this.emit('job',job); });
    }
    if(!this.jobs.some(j=>j.status==='queued'||j.status==='processing')&&this.jobs.length) this.emit('idle');
  }

  runFfmpeg(job,args,{duration,phase,passInfo}={}){
    return new Promise((resolve)=>{
      const proc=spawn(this.ffmpeg,args,{windowsHide:true});
      const run={proc}; this.active.set(job.id,run);
      let stderr='',lastOut=0;
      job.status='processing'; job.phase=phase||''; this.emit('job',job);
      proc.stdout.on('data',d=>{
        for(const line of String(d).split('\n')){
          const [k,v]=line.split('='); if(!v) continue;
          if(k==='out_time_ms'||k==='out_time_us') lastOut=+v/1e6;
          if(k==='speed') job.speed=v.trim();
          if(k==='fps') job.fps=v.trim();
          if(duration){
            let p=lastOut/duration;
            if(passInfo) p=(passInfo.pass-1+Math.min(1,p))/passInfo.total; // 2-pass: фазы по 50%
            job.progress=Math.min(99,Math.round(p*100));
            const elapsed=(Date.now()-job._phaseStart)/1000;
            if(p>0.01&&elapsed>0.5){ const totalEst=elapsed/p; job.etaSec=Math.max(0,Math.round(totalEst-elapsed)); }
          }
          if(k==='progress'&&v.trim()==='end'){ job.progress=passInfo&&passInfo.pass<passInfo.total?50:100; }
        }
        this.emit('job',job);
      });
      proc.stderr.on('data',d=>{ stderr+=String(d); if(stderr.length>65536) stderr=stderr.slice(-65536); });
      proc.on('error',e=>{ this.active.delete(job.id); resolve({code:-1,stderr:String(e.message||e)}); });
      proc.on('close',code=>{ this.active.delete(job.id); resolve({code,stderr}); });
      job._phaseStart=Date.now();
    });
  }

  async runJob(job){
    job._cancelled=false; job._startedAt=Date.now();
    this.logLine('info',`Старт: ${path.basename(job.input)}`,job.id);
    try{
      if(!fs.existsSync(job.input)) throw new Error('Исходный файл не найден');
      const planned=planOutputs(job);
      const outs=[];
      for(let i=0;i<planned.length;i++){
        if(job._cancelled){ job.status='cancelled'; this.emit('job',job); return; }
        const item=planned[i];
        fs.mkdirSync(item.dir,{recursive:true});
        let finalPath=resolveConflict(fs,item.path,(job.settings&&job.settings.conflictMode)||'suffix');
        if(finalPath===null){ this.logLine('warn',`Пропущен (файл существует): ${item.path}`,job.id); outs.push(item.path); continue; }
        const ext=path.extname(finalPath);
        const partial=finalPath.slice(0,-ext.length)+'.partial'+ext;
        try{ if(fs.existsSync(partial)) fs.unlinkSync(partial); }catch{}
        const twoPass=!!(job.settings&&job.settings.twoPass&&job.type==='video'&&job.settings.bitrateMode!=='crf');
        const passlog=path.join(os.tmpdir(),`mediaforge-${job.id}-${i}`);
        const duration=item.segment?item.segment.end-item.segment.start:(job.probe&&job.probe.duration)||0;
        try{
          let extraGainDb=null;
          if(job.settings&&job.settings.normalize==='peak'&&job.type==='audio'){
            const peak=await measurePeakDb(job.input,this.ffmpeg);
            if(peak!=null) extraGainDb=-1-peak;
          }
          const attempts=job.type==='image'&&job.settings.targetSizeKB?6:1;
          let bestPartial=null,bestSize=Infinity;
          for(let attempt=0;attempt<attempts;attempt++){
            if(job._cancelled) break;
            // бинарный поиск качества под целевой размер
            let qOverride=null;
            if(job.type==='image'&&job.settings.targetSizeKB){
              if(attempt===0){ job._qLo=5; job._qHi=95; qOverride=82; }
              else qOverride=Math.round((job._qLo+job._qHi)/2);
            }
            const passes=twoPass?[1,2]:[0];
            let res=null;
            for(const pass of passes){
              const built=buildArgs({...job,output:partial},{range:item.segment,pass,passlog,out:partial,qualityOverride:qOverride,extraGainDb,nullTarget:process.platform==='win32'?'NUL':'/dev/null'});
              for(const w of built.warnings) if(!job.warnings.includes(w)) job.warnings.push(w);
              if(twoPass) job.phase=pass===1?'Проход 1/2':'Проход 2/2';
              res=await this.runFfmpeg(job,built.args,{duration,phase:job.phase,passInfo:twoPass?{pass,total:2}:null});
              if(job._cancelled) break;
              if(job._paused&&process.platform==='win32'){
                cleanupPasslog(passlog); try{fs.unlinkSync(partial);}catch{}
                job._pauseStopping=false;
                const resumeRequested=!!job._resumeRequested;
                job._resumeRequested=false; job._paused=!resumeRequested;
                job.status=resumeRequested?'queued':'paused';
                if(resumeRequested) job.progress=0;
                this.emit('job',job); this.pump(); return;
              }
              if(built.isCopy&&res.code!==0){ // fallback: точная перекодировка
                job.warnings.push('Быстрая обрезка не удалась для этого файла — выполнено точное перекодирование');
                const jb={...job,trim:{...(job.trim||job.settings.trim),accurate:true},settings:{...job.settings,trim:{...(job.settings.trim||{}),accurate:true}}};
                const b2=buildArgs({...jb,output:partial},{range:item.segment,out:partial,extraGainDb});
                res=await this.runFfmpeg(job,b2.args,{duration});
                if(job._cancelled) break;
                if(job._paused&&process.platform==='win32'){
                  cleanupPasslog(passlog); try{fs.unlinkSync(partial);}catch{}
                  job._pauseStopping=false;
                  const resumeRequested=!!job._resumeRequested;
                  job._resumeRequested=false; job._paused=!resumeRequested;
                  job.status=resumeRequested?'queued':'paused';
                  if(resumeRequested) job.progress=0;
                  this.emit('job',job); this.pump(); return;
                }
              }
            }
            if(job._cancelled){ cleanupPasslog(passlog); try{fs.unlinkSync(partial);}catch{} job.status='cancelled'; this.emit('job',job); return; }
            if(!res||res.code!==0||!fs.existsSync(partial)){
              try{ if(fs.existsSync(partial)) fs.unlinkSync(partial); }catch{}
              throw Object.assign(new Error('ffmpeg'),{stderr:res?res.stderr:''});
            }
            if(job.type==='image'&&job.settings.targetSizeKB){
              const sz=fs.statSync(partial).size, target=job.settings.targetSizeKB*1024;
              if(sz<=target){ bestPartial=partial; bestSize=sz; break; }
              if(sz<bestSize){ bestSize=sz; try{fs.copyFileSync(partial,partial+'.best');}catch{} bestPartial=partial+'.best'; }
              // качество вниз
              job._qHi=qOverride; if(attempt===attempts-1&&bestPartial&&bestPartial!==partial){ try{fs.copyFileSync(bestPartial,partial);}catch{} }
            } else break;
          }
          if(job._cancelled){ cleanupPasslog(passlog); job.status='cancelled'; this.emit('job',job); return; }
          if(job.type==='image'&&job.settings.targetSizeKB&&bestSize>job.settings.targetSizeKB*1024)
            job.warnings.push(`Не удалось уложиться в ${job.settings.targetSizeKB} КБ даже на минимальном качестве`);
          try{ if(fs.existsSync(partial+'.best')) fs.unlinkSync(partial+'.best'); }catch{}
          fs.renameSync(partial,finalPath);
          outs.push(finalPath);
        } finally { cleanupPasslog(passlog); } // временные log 2-pass удаляются всегда: успех/ошибка/отмена
      }
      job.outputs=outs; job.status='done'; job.progress=100; job.etaSec=0; job.phase='';
      job.finishedAt=Date.now();
      this.logLine('info',`Готово: ${path.basename(job.input)} → ${outs.map(o=>path.basename(o)).join(', ')}`,job.id);
    }catch(e){
      if(job._cancelled){ job.status='cancelled'; }
      else { job.status='error'; job.error=humanizeError(e.stderr||e.message, e.code); job._rawError=(e.stderr||e.message||'').slice(-2000);
        this.logLine('error',`${path.basename(job.input)}: ${job.error}`,job.id); }
    }
    this.emit('job',job);
    this.pump();
  }
  summary(){ return {total:this.jobs.length,done:this.jobs.filter(j=>j.status==='done').length,
    error:this.jobs.filter(j=>j.status==='error').length,cancelled:this.jobs.filter(j=>j.status==='cancelled').length,
    queued:this.jobs.filter(j=>j.status==='queued').length}; }
  exportLog(){ return this.log.map(e=>`[${e.time}] ${e.level.toUpperCase()} ${e.msg}`).join('\n'); }
}
module.exports={Converter,planOutputs,cleanupPasslog};
