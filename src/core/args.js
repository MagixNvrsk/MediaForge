'use strict';
/** Генерация аргументов FFmpeg из настроек задания. Чистая функция — тестируется без UI. */
const {crfRangeFor}=require('./capabilities');
const {clamp}=require('./util');

const HW_ENCODERS={libx264:{nvenc:'h264_nvenc',qsv:'h264_qsv',videotoolbox:'h264_videotoolbox'},
  libx265:{nvenc:'hevc_nvenc',qsv:'hevc_qsv',videotoolbox:'hevc_videotoolbox'},
  libaom_av1:{nvenc:'av1_nvenc',qsv:'av1_qsv'},libsvtav1:{nvenc:'av1_nvenc',qsv:'av1_qsv'}};

function scaleFilter(s){
  const w=s.width||null,h=s.height||null; if(!w&&!h) return null;
  const flags=s.interpolation==='nearest'?'neighbor':(s.interpolation||'lanczos');
  const W=w||-2,H=h||-2;
  if(!w||!h) return `scale=${W}:${H}:flags=${flags}`;
  if(s.fit==='cover') return `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=${flags},crop=${w}:${h}`;
  if(s.fit==='stretch') return `scale=${w}:${h}:flags=${flags}`;
  return `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=${flags},pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`;
}
function rotateFilters(s){
  const f=[]; const r=((s.rotate||0)%360+360)%360;
  if(r===90) f.push('transpose=1'); else if(r===180){f.push('hflip','vflip');} else if(r===270) f.push('transpose=2');
  if(s.flipH) f.push('hflip'); if(s.flipV) f.push('vflip'); return f;
}
function atempoChain(speed){
  const f=[]; let s=speed;
  while(s>2){f.push('atempo=2'); s/=2;} while(s<0.5){f.push('atempo=0.5'); s/=0.5;}
  if(Math.abs(s-1)>0.001) f.push(`atempo=${s.toFixed(3)}`);
  return f;
}
function resolveSegments(job){
  const t=job.trim||job.settings&&job.settings.trim;
  if(!t||!t.segments||!t.segments.length) return null;
  const dur=job.probe&&job.probe.duration||0;
  let segs=t.segments.map(s=>({start:Math.max(0,s.start),end:s.end})).filter(s=>s.end>s.start);
  if(t.mode==='cut'&&dur>0){ // вырезать выбранное -> оставляем дополнение
    segs.sort((a,b)=>a.start-b.start); const kept=[]; let cur=0;
    for(const s of segs){ if(s.start>cur) kept.push({start:cur,end:s.start}); cur=Math.max(cur,s.end); }
    if(cur<dur) kept.push({start:cur,end:dur});
    segs=kept;
  }
  return segs.length?segs:null;
}
function watermarkFilters(s){
  if(!s.watermark||!s.watermark.text) return [];
  const pos={ 'bottom-right':'x=w-tw-16:y=h-th-16','bottom-left':'x=16:y=h-th-16','top-right':'x=w-tw-16:y=16','top-left':'x=16:y=16',center:'x=(w-tw)/2:y=(h-th)/2' }[s.watermark.position||'bottom-right'];
  const op=clamp(s.watermark.opacity!=null?s.watermark.opacity:0.7,0,1);
  const txt=String(s.watermark.text).replace(/'/g,"\\'").replace(/:/g,'\\:');
  return [`drawtext=text='${txt}':fontsize=${s.watermark.fontSize||28}:fontcolor=white@${op}:${pos}:box=1:boxcolor=black@0.25:boxborderw=6`];
}

/**
 * buildArgs(job, opts) -> {args, warnings, isCopy}
 * opts: {range:{start,end}|null, pass:0|1|2, passlog, nullTarget, out, qualityOverride, extraGainDb}
 */
function buildArgs(job,opts={}){
  const s={...(job.settings||{})};
  const type=job.type, out=opts.out||job.output;
  const warnings=[];
  const segs=resolveSegments(job);
  const range=opts.range||(segs&&segs.length===1?segs[0]:null);
  const multiSeg=segs&&segs.length>1&&!opts.range;
  const accurate=!job.trim&&!s.trim?true:((job.trim||s.trim).accurate!==false);
  const fastCopy=!!(range&&!accurate&&type!=='image');
  const args=['-hide_banner','-y','-progress','pipe:1','-nostats'];
  let vf=[], af=[], fc=null;

  if(fastCopy){
    // Быстро: по ключевым кадрам, без перекодирования
    args.push('-ss',String(range.start),'-to',String(range.end),'-i',job.input,'-map','0','-c','copy');
    if(s.stripMetadata) args.push('-map_metadata','-1');
    args.push(out);
    warnings.push('Быстрая обрезка без перекодирования: границы выровнены по ключевым кадрам');
    return {args,warnings,isCopy:true};
  }

  // --- Вход и точная обрезка (через фильтры trim при мультисегменте, иначе -ss после -i)
  if(multiSeg){
    args.push('-i',job.input);
  } else if(range){
    args.push('-i',job.input,'-ss',String(range.start),'-to',String(range.end));
  } else args.push('-i',job.input);
  const segDur=range?range.end-range.start:(job.probe&&job.probe.duration)||0;

  // ===================== ИЗОБРАЖЕНИЯ =====================
  if(type==='image'){
    const q=opts.qualityOverride!=null?opts.qualityOverride:(s.quality!=null?s.quality:82);
    vf.push(...rotateFilters(s));
    const sc=scaleFilter(s); if(sc) vf.push(sc);
    vf.push(...watermarkFilters(s));
    const fmt=s.outputFormat||'webp';
    if(fmt==='gif'){
      vf.push(`fps=${s.gifFps||10}`);
      fc=`[0:v]${vf.join(',')},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=${s.gifDither||'sierra2_4a'}`;
      args.push('-filter_complex',fc);
    } else if(vf.length) args.push('-vf',vf.join(','));
    args.push('-frames:v','1');
    if(s.bitDepth===16&&(fmt==='png'||fmt==='tiff')) args.push('-pix_fmt','rgba64le');
    if(fmt==='jpg'||fmt==='jpeg') args.push('-c:v','mjpeg','-q:v',String(clamp(Math.round(31-(q/100)*29),2,31)));
    else if(fmt==='webp') args.push('-c:v','libwebp','-quality',String(q),'-lossless',s.webpLossless?'1':'0');
    else if(fmt==='png') args.push('-c:v','png','-compression_level',String(clamp(s.pngLevel!=null?s.pngLevel:6,0,9)*11));
    else if(fmt==='avif') args.push('-c:v','libaom-av1','-crf',String(clamp(Math.round((100-q)*63/100),0,63)),'-b:v','0','-still-picture','1');
    else if(fmt==='tiff') args.push('-c:v','tiff','-compression_algo','lzw');
    else if(fmt==='bmp') args.push('-c:v','bmp');
    else if(fmt==='gif'){ /* кодек задан filter_complex */ }
    else if(fmt==='pdf') args.push('-c:v','pdf');
    if(s.colorProfile==='srgb') args.push('-color_primaries','bt709','-color_trc','iec61966-2-1','-colorspace','bt709');
    if(s.colorProfile==='p3') args.push('-color_primaries','smpte432','-color_trc','iec61966-2-1','-colorspace','bt709');
    if(s.stripMetadata) args.push('-map_metadata','-1');
    args.push(out);
    return {args,warnings,isCopy:false};
  }

  // ===================== ОБЩИЕ ВИДЕО/АУДИО ФИЛЬТРЫ =====================
  if(type==='video'){
    vf.push(...rotateFilters(s));
    const sc=scaleFilter(s); if(sc) vf.push(sc);
    if(s.fps) vf.push(`fps=${s.fps}`);
    if(s.speed&&s.speed!==1) vf.push(`setpts=PTS/${s.speed}`);
    vf.push(...watermarkFilters(s));
  }
  if(type==='video'||type==='audio'){
    if(s.speed&&s.speed!==1&&type==='audio') af.push(...atempoChain(s.speed));
    if(type==='video'&&s.speed&&s.speed!==1) af.push(...atempoChain(s.speed));
    if(s.gainDb) af.push(`volume=${s.gainDb}dB`);
    if(opts.extraGainDb) af.push(`volume=${opts.extraGainDb.toFixed(2)}dB`);
    if(s.normalize==='ebu') af.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    if(segDur>0&&s.fadeIn) af.push(`afade=t=in:st=0:d=${s.fadeIn}`);
    if(segDur>0&&s.fadeOut) af.push(`afade=t=out:st=${Math.max(0,segDur-(s.fadeOut))}:d=${s.fadeOut}`);
    if(!segDur&&s.fadeIn) af.push(`afade=t=in:st=0:d=${s.fadeIn}`);
  }

  // Мультисегмент: concat через filter_complex (точно, до миллисекунды)
  if(multiSeg){
    const parts=[];
    segs.forEach((g,i)=>{
      if(type==='video') parts.push(`[0:v]trim=start=${g.start}:end=${g.end},setpts=PTS-STARTPTS${vf.length?','+vf.join(','):''}[v${i}]`);
      parts.push(`[0:a]atrim=start=${g.start}:end=${g.end},asetpts=PTS-STARTPTS${af.length?','+af.join(','):''}[a${i}]`);
    });
    const vIn=type==='video'?segs.map((_,i)=>`[v${i}]`).join(''):'';
    const aIn=segs.map((_,i)=>`[a${i}]`).join('');
    if(type==='video') parts.push(`${vIn}${aIn}concat=n=${segs.length}:v=1:a=1[outv][outa]`);
    else parts.push(`${aIn}concat=n=${segs.length}:v=0:a=1[outa]`);
    args.push('-filter_complex',parts.join(';'));
    if(type==='video') args.push('-map','[outv]');
    args.push('-map','[outa]');
    warnings.push('Несколько сегментов склеены в один файл (точный режим)');
  } else {
    if(vf.length&&type==='video') args.push('-vf',vf.join(','));
    if(af.length) args.push('-af',af.join(','));
    if(type==='video'){
      args.push('-map','0:v:0');
      if((s.outputFormat||'')!=='gif'){ // у GIF нет аудио/субтитров
        if(s.audioTrack==='all') args.push('-map','0:a?');
        else args.push('-map',`0:a:${s.audioTrack||0}?`);
        if(s.subtitleMode==='keep') args.push('-map','0:s?');
      }
    }
  }

  // ===================== ВИДЕО: КОДЕКИ И БИТРЕЙТ =====================
  let hwDisabled=false;
  if(type==='video'){
    const fmt=s.outputFormat||'mp4';
    if(fmt==='gif'){
      // GIF из видео: палитра двумя стадиями в одном проходе
      const gf=[...vf];
      if(!s.fps) gf.push('fps=12');
      const sc2=scaleFilter(s); // масштаб уже в vf при наличии; palette-фильтр строится отдельно ниже только если vf пуст — упрощение: используем -vf как есть
      args.push('-c:v','gif','-loop','0');
      if(!multiSeg){ /* -vf уже добавлен выше */ }
    } else {
      let vcodec=s.videoCodec||'libx264';
      if(s.hwaccel&&s.hwaccel!=='none'&&s.hwaccel!=='auto'&&HW_ENCODERS[vcodec]&&HW_ENCODERS[vcodec][s.hwaccel]){
        if(s.twoPass){ hwDisabled=true; warnings.push('Аппаратное ускорение отключено: двухпроходная кодировка выполняется на CPU'); }
        else vcodec=HW_ENCODERS[vcodec][s.hwaccel];
      }
      if(s.twoPass&&(s.bitrateMode==='crf')) throw new Error('Двухпроходная кодировка недоступна в режиме CRF: CRF не требует двух проходов');
      // Битрейт
      let vKbps=s.videoBitrateKbps||5000;
      let aKbps=s.audioBitrateKbps||160;
      if(s.totalBitrateKbps){ vKbps=s.totalBitrateKbps-aKbps; if(vKbps<=0) throw new Error('Итоговый битрейт меньше битрейта аудио — увеличьте итоговый битрейт'); warnings.push(`Битрейт видео вычислен: ${vKbps} кбит/с (итог ${s.totalBitrateKbps} − аудио ${aKbps})`); }
      args.push('-c:v',vcodec);
      const mode=s.bitrateMode||'crf';
      if(opts.pass===1||opts.pass===2||s.twoPass){
        // параметры битрейта нужны обоим проходам
      }
      if(mode==='crf'&&!s.twoPass){
        const rangeC=crfRangeFor(vcodec);
        args.push('-crf',String(clamp(s.crf!=null?s.crf:rangeC.def,rangeC.min,rangeC.max)));
        if(/vpx|aom/.test(vcodec)) args.push('-b:v','0');
        if(vcodec==='libsvtav1') args.push('-preset','8');
      } else if(mode==='cbr'){
        args.push('-b:v',`${vKbps}k`,'-minrate',`${vKbps}k`,'-maxrate',`${vKbps}k`,'-bufsize',`${s.vbvBufsizeKb||vKbps*2}k`);
      } else if(mode==='vbr'){
        args.push('-b:v',`${vKbps}k`);
        if(s.maxrateKbps) args.push('-maxrate',`${s.maxrateKbps}k`);
        args.push('-bufsize',`${s.vbvBufsizeKb||(s.maxrateKbps||vKbps)*2}k`);
      }
      if(s.twoPass){
        args.push('-pass',String(opts.pass||2),'-passlogfile',opts.passlog||'mf-pass');
        if(opts.pass===1) args.push('-an');
      }
      if(s.gop) args.push('-g',String(s.gop));
      if(s.subtitleMode==='keep'&&!multiSeg) args.push('-c:s',fmt==='mp4'?'mov_text':'copy');
      // Аудио видео-файла
      const acodec=s.audioCodec||'aac';
      args.push('-c:a',acodec);
      if(!['flac'].includes(acodec)) args.push('-b:a',`${aKbps}k`);
      if(opts.pass===1){ /* -an уже стоит, аудио-параметры безвредны */ }
    }
  }

  // ===================== АУДИО =====================
  if(type==='audio'){
    const codec=s.codec||'libmp3lame';
    const lossless=['flac','pcm_s16le','pcm_s24le','pcm_s32le','alac'].includes(codec);
    const withCover=!!(s.keepCover&&job.probe&&job.probe.hasCover&&['mp3','m4a','flac'].includes(s.outputFormat||''));
    if(withCover&&!multiSeg) args.push('-map','0:a:0','-map','0:v:0','-c:v','copy','-disposition:v:0','attached_pic');
    else args.push('-vn');
    args.push('-c:a',codec);
    if(lossless){
      if(s.bitrateMode||s.bitrateKbps) warnings.push('Для FLAC/WAV битрейт не применяется: кодирование без потерь');
      if(codec.startsWith('pcm_')){ /* битность задана кодеком */ }
      if(codec==='flac'&&s.bitDepth===32) args.push('-sample_fmt','s32');
      else if(codec==='flac'&&s.bitDepth===16) args.push('-sample_fmt','s16');
    } else if(s.bitrateMode==='vbr'){
      if(codec==='libmp3lame') args.push('-q:a',String(clamp(s.vbrQuality!=null?s.vbrQuality:4,0,9)));
      else if(codec==='aac') args.push('-vbr',String(clamp(6-(s.vbrQuality!=null?s.vbrQuality:4),1,5)));
      else if(codec==='libopus'){ args.push('-b:a',`${s.bitrateKbps||128}k`); warnings.push('Opus VBR: целевой битрейт интерпретируется как средний'); }
      else args.push('-b:a',`${s.bitrateKbps||192}k`);
    } else {
      args.push('-b:a',`${s.bitrateKbps||192}k`);
    }
    if(s.sampleRate) args.push('-ar',String(s.sampleRate));
    if(s.channels) args.push('-ac',String(s.channels));
    if(s.writeTags===false||s.stripMetadata) args.push('-map_metadata','-1');
    else args.push('-map_metadata','0');
    if((s.outputFormat==='mp3')) args.push('-id3v2_version','3','-write_id3v1','1');
    if(withCover) warnings.push('Обложка сохранена как attached picture');
  }

  if(type==='video'&&s.stripMetadata) args.push('-map_metadata','-1');
  else if(type==='video'&&!multiSeg) args.push('-map_metadata','0');

  if(opts.pass===1) args.push('-f','null',opts.nullTarget||'/dev/null');
  else args.push(out);
  return {args,warnings,isCopy:false,hwDisabled};
}

/** Оценка битрейта видео (кбит/с) с учётом totalBitrate — для предпросмотра размера */
function effectiveVideoKbps(s){
  const a=s.audioBitrateKbps||160;
  if(s.totalBitrateKbps) return Math.max(0,s.totalBitrateKbps-a);
  return s.videoBitrateKbps||0;
}
module.exports={buildArgs,resolveSegments,effectiveVideoKbps,scaleFilter,atempoChain,HW_ENCODERS};
