import threading
import http.client,errno,os,signal,subprocess as sp,json,re,tempfile,secrets,shutil,mimetypes,datetime
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
base=Path(__file__).resolve().parent
frontend=base/'dist'
cache=tempfile.TemporaryDirectory(prefix='TripCut-')
root=Path(cache.name)
token='/'+secrets.token_urlsafe(24)+'/'
items={}
from projects import Projects,Conflict
from hdr import sdr_filter
from render_job import Cancelled,RenderJob,RenderJobs
render_jobs=RenderJobs(root)
from music import Samples,add_music,check_song
samples=Samples(base/'Music',root)
from terrain import Terrain
terrain=Terrain(base/'Terrain')
def run(*a,timeout=3600):
 return sp.check_output(a,cwd=root,timeout=timeout,stderr=sp.PIPE)
def extract_frame(src,target,time=0):
 fit='scale=1280:720:force_original_aspect_ratio=decrease'
 color=sdr_filter(root,src)
 # JPEG always uses the full-range BT.601 matrix, even when the video does not.
 filters=','.join(filter(None,[fit,color,'scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p']))
 run('ffmpeg','-loglevel','error','-ss',str(time),'-i',src,'-frames:v','1','-vf',filters,target)

def rebuild_preview(row,original,name):
 # Linked clips use a placeholder until Photos supplies a new preview.
 # Its small size makes the regular preview upgrade replace it.
 if not original:
  run('ffmpeg','-loglevel','error','-f','lavfi','-i','color=0x53645f:s=64x36','-frames:v','1',name)
 elif row['video']:extract_frame(original,name)
 else:run(base/'Media','photo',original,name)

library=Projects(base/'Projects',root,items,rebuild_preview)
def capture_time(info):
 raw=info['date']
 offset=info.pop('offset','') or raw[19:]
 try:stamp=datetime.datetime.strptime(raw[:10].replace(':','-')+raw[10:19].replace('T',' '),'%Y-%m-%d %H:%M:%S')
 except ValueError:
  info['date']=''
  return
 info['date']=stamp.isoformat()
 # QuickTime can use +HHMM, EXIF uses +HH:MM and ffprobe often reports fractional UTC.
 zone=re.fullmatch(r'(?:[.]\d+)?(Z|[+-]\d{2}:?\d{2})',offset)
 if zone:
  try:instant=datetime.datetime.strptime(info['date']+zone[1],'%Y-%m-%dT%H:%M:%S%z')
  except ValueError:return
  info['capturedAt']=instant.astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

def ingest(i,video):
 try:return read_media(i,video)
 except BaseException:
  # A file that cannot be read must not stay behind.
  for ext in ('.input','.jpg'):(root/(i+ext)).unlink(missing_ok=True)
  raise

def read_media(i,video):
 src=i+'.input'
 if video:
  data=json.loads(run('ffprobe','-v','error','-show_format','-show_streams','-of','json',src))
  tags=data['format'].get('tags',{})
  date=tags.get('com.apple.quicktime.creationdate') or tags.get('creation_time','')
  m=re.match(r'([+-]\d+\.?\d*)([+-]\d+\.?\d*)',tags.get('com.apple.quicktime.location.ISO6709') or tags.get('location',''))
  info=dict(date=date,gps=list(map(float,m.groups())) if m else None,duration=float(data['format']['duration']),audio=any(s['codec_type']=='audio' for s in data['streams']))
  if tags.get('com.apple.quicktime.content.identifier'):
   info['contentId']=tags['com.apple.quicktime.content.identifier']
  extract_frame(src,i+'.jpg')
 else:
  info=json.loads(run(base/'Media','photo',src,i+'.jpg'))

 capture_time(info)
 info.update(id=i,video=video)
 items[i]=info
 return info
def pair_live(photo_id,movie_id):
 photo,movie=items[photo_id],items[movie_id]
 if photo['video'] or not movie['video'] or not movie['duration']:raise ValueError()
 if photo.get('contentId') and movie.get('contentId') and photo['contentId'].lower()!=movie['contentId'].lower():
  raise ValueError('Live Photo identifiers differ')
 # A new immutable asset lets history restore the original unpaired still.
 i=secrets.token_hex(8)
 def link(src,dst):
  try:os.link(root/src,root/dst)
  except OSError:shutil.copyfile(root/src,root/dst)
 link(photo_id+'.jpg',i+'.jpg')
 if not photo.get('convertedOnly') and not photo.get('photosId'):link(photo_id+'.input',i+'.input')
 link(movie_id+'.input',i+'.mov')
 items[i]=dict(photo,id=i,live=dict(duration=movie['duration'],audio=movie.get('audio',False)))
 return items[i]

def photos_helper(work):
 app=Path.home()/'Library/Application Support/TripCut/TripCut Photos.app'
 # A short-lived helper can finish before open installs its exit watcher.
 # The atomically written result is authoritative.
 # The helper itself gives up on originals that stop arriving from iCloud.
 request=json.loads((work/'request.json').read_text())
 slow=isinstance(request,dict) and request.get('action') in ('import','resolve')
 sp.run(['/usr/bin/open','-n','-g','-W',str(app),'--args',str(work)],timeout=1800 if slow else 300)
 return json.loads((work/'result.json').read_text())

album_lock=threading.Lock()

def create_album(request):
 title=request.get('title')
 # Keep paired requests distinct so an older server cannot create just one album.
 paired='picks' in request or 'skipped' in request
 keys=('picks','skipped') if paired else ('assets',)
 if not isinstance(title,str) or not title.strip() or (paired and 'assets' in request):
  return dict(status='invalid')
 data=dict(action='createAlbum',albumTitle=title.strip())
 seen=set()
 for key in keys:
  ids=request.get(key)
  if not isinstance(ids,list) or not ids:return dict(status='invalid')
  for asset in ids:
   if not isinstance(asset,str) or not asset.strip() or asset in seen:return dict(status='invalid')
   seen.add(asset)
  data[key]=ids
 # Album creation is one explicit operation, separate from read-only browse batches.
 with tempfile.TemporaryDirectory(dir=root) as folder:
  work=Path(folder)
  (work/'request.json').write_text(json.dumps(data))
  # Serialize the helper's name check and creation across TripCut tabs.
  with album_lock:response=photos_helper(work)
  if response['status']=='duplicate':return dict(status='duplicate',titles=response['matches']['titles'])
  if response['status']!='ok':return dict(status=response['status'])
  if response['matches'].get('count')!=len(seen):return dict(status='unknown')
  return dict(status='ok')

def browse_photos(request):
 action=request.get('action')
 batches=('link','metadata','review','contact')
 if action not in ('page','import','albumTitles','moment')+batches:raise ValueError()
 if action=='moment':
  lat,lon=map(float,request['place'])
  if not (abs(lat)<=90 and abs(lon)<=180 and abs(float(request['time']))<1e11):raise ValueError()
 if action in batches:
  ids=request['assets']
  if not isinstance(ids,list) or len(ids)>256 or not all(isinstance(a,str) for a in ids):raise ValueError()
 with tempfile.TemporaryDirectory(dir=root) as folder:
  work=Path(folder)
  (work/'request.json').write_text(json.dumps(request))
  response=photos_helper(work)
  if response['status']!='ok':return dict(status=response['status'])
  data=response['matches']
  if action in ('page','albumTitles'):return dict(data,status='ok')
  if action=='moment':return dict(status='ok',rows=data['rows'],action=action)
  if action in batches:
   rows=[]
   for index,asset in enumerate(ids):
    row=data.get(str(index))
    if not row:continue
    if action in ('review','contact'):
     rows.append(dict(row,id=asset))
     continue
    if action=='metadata':
     if row.get('gps') and row.get('date'):rows.append({k:row[k] for k in ('date','gps','capturedAt') if k in row})
     continue
    i=secrets.token_hex(8)
    if row['video'] and row['duration']<=0:continue
    os.replace(work/(str(index)+'.jpg'),root/(i+'.jpg'))
    info=dict(id=i,photosId=asset,video=row['video'],date=row['date'],gps=row.get('gps'),
              linkedLive=row['linkedLive'])
    if row.get('capturedAt'):info['capturedAt']=row['capturedAt']
    if row['video']:info['duration']=row['duration']
    items[i]=info
    rows.append(dict(name=row['name'],source=info,asset=asset))
   return dict(status='ok',rows=rows,action=action)
  i=secrets.token_hex(8)
  os.replace(work/'media.input',root/(i+'.input'))
  source=ingest(i,data['video'])
  # A reviewed copy must match the Photos timestamps and locations used
  # for the preview, including corrections made in Photos.
  if request.get('reviewed'):
   source.update(date=data['date'],gps=data.get('gps'))
  else:
   if not source['date']:source['date']=data['date']
   if data.get('gps'):source['gps']=data['gps']
  if data.get('capturedAt') and (request.get('reviewed') or not source.get('capturedAt')):
   source['capturedAt']=data['capturedAt']
  if data.get('recording'):
   try:
    paired=attach_recording(i,work/'media.mov')
   except (OSError,ValueError,KeyError,sp.SubprocessError):
    # A recording failure must not discard the usable still.
    pass
   else:
    source=paired
    items.pop(i)
    for ext in ('.input','.jpg'):(root/(i+ext)).unlink(missing_ok=True)
  return dict(status='ok',name=data['name'],source=source,missingRecording=data['live'] and not source.get('live'))

def review_motion(request):
 asset=request['asset']
 kind=request['kind']
 if not isinstance(asset,str) or kind not in ('proxy','live'):raise ValueError()
 with tempfile.TemporaryDirectory(dir=root) as folder:
  work=Path(folder)
  (work/'request.json').write_text(json.dumps(dict(action='resolve',asset=asset,kind=kind)))
  if photos_helper(work)['status']!='ok':raise PhotosUnavailable()
  name=secrets.token_hex(8)+'.preview.mp4'
  color=sdr_filter(root,work/'media.mov')
  run('ffmpeg','-v','error','-i',work/'media.mov','-vf',
      'scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2'+
      (f',{color},scale=out_range=tv:out_color_matrix=bt709' if color else ''),
      '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',name)
  return dict(file=name)

def upgrade_previews(request):
 pid=request['project']
 ids=request['ids']
 if not isinstance(ids,list) or not 1<=len(ids)<=4:raise ValueError()
 doc=library.read(pid)
 linked={r['id']:r['photosId'] for r in doc['clips']+doc.get('archive',[]) if r.get('photosId')}
 ids=[i for i in ids if i in linked]
 if not ids:return []
 with tempfile.TemporaryDirectory(dir=root) as folder:
  work=Path(folder)
  (work/'request.json').write_text(json.dumps(dict(action='upgrade',assets=[linked[i] for i in ids])))
  response=photos_helper(work)
  if response['status']!='ok':return []
  replacements={i:(linked[i],work/f'{n}.jpg') for n,i in enumerate(ids) if str(n) in response['matches']}
  return library.upgrade(pid,replacements)

class PhotosUnavailable(Exception):
 pass

# Coalesce overlapping playback, scrub and export requests. Only complete,
# validated resources are published in this launch's temporary directory.
photos_lock=threading.Lock()
resolved_info={}
def resolve_photos(i,kind):
 item=items[i]
 suffix={'video':'.input','proxy':'.proxy.mov','photo':'.export.jpg','live':'.mov'}[kind]
 target=root/(i+suffix)
 with photos_lock:
  if target.exists():
   item.update(resolved_info.get(target,{}))
   return target.name
  with tempfile.TemporaryDirectory(dir=root) as folder:
   work=Path(folder)
   request=dict(action='resolve',asset=item['photosId'],kind=kind)
   (work/'request.json').write_text(json.dumps(request))
   try:
    if photos_helper(work)['status']!='ok':raise PhotosUnavailable()
    src=work/('media.mov' if kind in ('proxy','live') else 'media.input')
    if kind=='photo':
     # Use the same oriented, export-resolution conversion as file imports.
     run(base/'Media','photo',src,work/'full.jpg')
     src=work/'full.jpg'
    else:
     probe=json.loads(run('ffprobe','-v','error','-show_format','-show_streams','-of','json',src))
     audio=any(s['codec_type']=='audio' for s in probe['streams'])
     if not any(s['codec_type']=='video' for s in probe['streams']):raise PhotosUnavailable()
     details={'live':dict(duration=float(probe['format']['duration']),audio=audio)} if kind=='live' else {kind+'Audio':audio}
     resolved_info[target]=details
     item.update(details)
    os.replace(src,target)
   except (OSError,ValueError,KeyError,sp.SubprocessError) as error:
    raise PhotosUnavailable() from error
 return target.name

def video_source(i,preview):
 if not items[i].get('photosId'):return i+'.input'
 return resolve_photos(i,'proxy' if preview else 'video')

def attach_recording(i,path):
 movie=secrets.token_hex(8)
 try:
  os.replace(path,root/(movie+'.input'))
  ingest(movie,True)
  return pair_live(i,movie)
 finally:
  items.pop(movie,None)
  for ext in ('.input','.jpg'):(root/(movie+ext)).unlink(missing_ok=True)

def lookup_live(rows):
 result=dict(status='ok',matches={})
 with tempfile.TemporaryDirectory(dir=root) as folder:
  work=Path(folder)
  requests={}
  for row in rows:
   i=row['id']
   if not re.fullmatch('[a-f0-9]{16}',i):raise ValueError()
   photo=items[i]
   if photo['video'] or photo.get('live') or i in requests:continue
   requests[i]=dict(id=i,name=Path(row['name']).name,date=photo['date'])
   os.link(root/(i+'.jpg'),work/(i+'.jpg'))
  if not requests:return result
  (work/'request.json').write_text(json.dumps(list(requests.values())))
  try:
   response=photos_helper(work)
  except (OSError,ValueError,sp.SubprocessError):
   return dict(status='unavailable',matches={})
  result['status']=response['status']
  for i,metadata in response['matches'].items():
   if i not in requests:continue
   try:
    paired=attach_recording(i,work/(i+'.mov'))
    for key in ('date','gps','capturedAt'):
     if not paired.get(key) and metadata.get(key):paired[key]=metadata[key]
    result['matches'][i]=paired
   except (OSError,ValueError,KeyError,sp.SubprocessError):
    result['status']='partial'
 return result

def bounded(n,lo,hi):
 return min(hi,max(lo,float(n)))
def photo_motion(row,frames):
 direction=row.get('motion','still')
 amount=bounded(row.get('amount',8),0,35)/100
 if not amount or direction not in ('left','right','up','down','in','out'):return ''
 # Subpixel sampling avoids the integer crop jumps of zoompan on slow moves.
 # FFmpeg counts output frames from one here.
 phase=f'(0.5-0.5*cos(PI*(on-1)/{max(1,frames-1)}))'
 x=y='0.5'
 z=str(amount)
 # Keep these positions the same as motionCrop in web/clip-settings.ts.
 if direction in ('left','right'):x=phase if direction=='right' else f'(1-{phase})'
 if direction in ('up','down'):y=phase if direction=='down' else f'(1-{phase})'
 if direction in ('in','out'):
  z=f'({amount}*{phase})' if direction=='in' else f'({amount}*(1-{phase}))'
  focus=str(row.get('zoomFocus','')).split('-')
  x='0' if 'left' in focus else '1' if 'right' in focus else x
  y='0' if 'top' in focus else '1' if 'bottom' in focus else y
 elif row.get('panZoom') in ('in','out'):
  z=f'({amount}*(0.5+0.5*{phase}))' if row['panZoom']=='in' else f'({amount}*(1-0.5*{phase}))'
 l=f'W*{x}*{z}';r=f'W*(1-{z}+{x}*{z})'
 t=f'H*{y}*{z}';b=f'H*(1-{z}+{y}*{z})'
 return f'perspective=x0={l}:y0={t}:x1={r}:y1={t}:x2={l}:y2={b}:x3={r}:y3={b}:eval=frame:interpolation=linear,'
def clip_source(row,preview):
 # Return playback details and a local file, fetching a linked source if needed.
 i=row['id'];item=items[i]
 if not item['video'] and row.get('motion')=='live':
  source=resolve_photos(i,'live') if item.get('linkedLive') else i+'.mov'
  return item['live'],source,True
 if item['video']:
  source=video_source(i,preview)
  if item.get('photosId'):item=dict(item,audio=item.get('proxyAudio' if preview else 'videoAudio',True))
  return item,source,True
 return item,resolve_photos(i,'photo') if item.get('photosId') and not preview else i+'.jpg',False

def prepare_sources(order,preview,job):
 # Find unavailable originals before the editor spends time drawing overlays.
 job.begin('sources',len(order))
 audible=[]
 for row in order:
  item,_,v=clip_source(row,preview)
  job.complete(1)
  audible.append(v and row.get('sound')!='music' and bool(item.get('audio')))
 return audible

def render(movie,preview=False,job=None):
 order,music=(movie['clips'],movie.get('music')) if isinstance(movie,dict) else (movie,None)
 if music and (not re.fullmatch('[a-f0-9]{16}',music['id']) or not (root/(music['id']+'.music')).is_file()):raise ValueError('Song missing')
 job=job or RenderJob(root)
 name=secrets.token_hex(8)
 output=name+('.preview.mp4' if preview else '.mp4')
 finished=False
 try:
  encode(order,preview,job,name,output,music)
  job.complete(0)
  finished=True
 finally:
  # A cancelled or failed render must not leave large files behind.
  for f in root.glob(name+'*'):
   if not finished or f.name!=output:f.unlink()
  job.discard_layers()
 if not preview:
  # Long movies would fill the disk. Keep the last two for a late download.
  exports=[(f.stat().st_mtime,f) for f in root.glob('*.mp4') if re.fullmatch('[a-f0-9]{16}[.]mp4',f.name)]
  for _,f in sorted(exports)[:-2]:f.unlink(missing_ok=True)
 return output

def encode(order,preview,job,prefix,output,music=None):
 width,height=(1280,720) if preview else (1920,1080)
 size=f'{width}:{height}'

 def timing(row,item,v):
  speed=bounded(row.get('speed',1),.25,4) if v else 1
  start=bounded(row.get('start',0),0,max(0,item['duration']-.1)) if v else 0
  stop=bounded(row.get('end',item.get('duration',0)),start+.1,item['duration']) if v else 0
  seconds=(stop-start)/speed if v else bounded(row['seconds'],.5,120)
  # Chapters add time around a clip, during which a video holds its picture.
  lead,trail=[int(bounded(row.get(key,0),0,600)) for key in ('lead','trail')]
  return speed,start,stop,lead,trail,max(1,int(seconds*30+.5))+lead+trail
 files=[]
 clips=[]
 for row in order:
  item,source,v=clip_source(row,preview)
  if row.get('sound')=='music':item=dict(item,audio=False)
  clips.append((row,item,source,v,*timing(row,item,v)))
 # Exports spend more time on smaller files. Previews should start quickly.
 quality=['-preset','veryfast','-crf','23','-bf','0'] if preview else ['-preset','medium','-crf','20','-bf','3']
 job.begin('encode',sum(clip[-1] for clip in clips)/30)
 for k,(row,item,source,v,speed,start,stop,lead,trail,frames) in enumerate(clips):
  i=row['id']
  duration=str(frames/30)
  # Compressed sound cannot end exactly on a cut, so clips keep theirs
  # uncompressed until the whole movie is joined.
  name=prefix+'-'+str(k)+'.mov'
  samples=f'apad,atrim=end_sample={frames*1600}'
  cmd=['ffmpeg','-loglevel','error','-nostats','-progress','pipe:1']+(['-ss',str(start)] if v else ['-framerate','30'])+['-i',source,'-i',job.layers+i+'.png']
  audio='asetpts=PTS-STARTPTS,'
  if speed!=1 and item.get('audio'):audio+=f'atempo={speed**.5},atempo={speed**.5},'
  own=frames-lead-trail
  fade=bounded(row.get('soundFade',0),0,own/30)
  if fade:audio+=f'afade=t=out:st={own/30-fade}:d={fade},'
  if lead or trail:audio+=f'aresample=48000,atrim=end_sample={own*1600},adelay={lead*1600}S:all=1,'
  audio+=samples
  crop=''
  if v:
   l,r,t,b=[bounded(row.get(key,0),0,45)/100 for key in ('left','right','top','bottom')]
   if l+r+t+b:crop=f'crop=trunc(iw*{1-l-r}/2)*2:trunc(ih*{1-t-b}/2)*2:iw*{l}:ih*{t},'
  fit='increase' if row.get('fill') else 'decrease'
  framing=f'crop={size}:(iw-ow)/2:(ih-oh)/2' if row.get('fill') else f'pad={size}:(ow-iw)/2:(oh-ih)/2'
  color=sdr_filter(root,source) if v else ''
  # HDR needs its own conversion between resizing and the BT.709 encode.
  if color:color=f',{color},scale=out_range=tv:out_color_matrix=bt709'
  else:color=':out_range=tv:out_color_matrix=bt709'
  drift='' if v else photo_motion(row,frames)
  if item.get('audio'):
   job.run('ffmpeg','-loglevel','error','-ss',str(start),'-t',str(stop-start),'-i',source,'-map','0:a:0','-af',audio,'-ar','48000','-ac','2',name+'.wav')
   cmd+=['-i',name+'.wav']
   audio=samples
  else: cmd+=['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']
  scale=f'scale={size}:force_original_aspect_ratio={fit}:force_divisible_by=2{color},format=yuv420p'
  hold='tpad=stop_mode=clone:stop_duration=1'
  if v and (lead or trail):hold=f'trim=end_frame={own},tpad=start={lead}:start_mode=clone:stop_mode=clone:stop_duration={trail/30+1}'
  first_static=int(row.get('incoming',0))
  last_static=round(float(duration)*30)-int(row.get('outgoing',0))-1 if row.get('outgoing') else 99999999
  if v:picture=f'{crop}settb=AVTB,setpts=(PTS-STARTPTS)/{speed},fps=30,{hold},{scale},'
  # Decode and scale a photo once, then repeat the result for every frame.
  else:picture=f'{scale},settb=AVTB,setpts=PTS-STARTPTS,fps=30,tpad=stop=-1:stop_mode=clone,'
  filters=(f'[0:v:0]{picture}{drift}{framing},setsar=1[bg];[1:v]scale={size},format=yuva420p[layer];[bg][layer]overlay=0:0:enable=between(n\\,{first_static}\\,{last_static})[base]')
  idx=3
  layer='base'
  for part in ('incoming','outgoing'):
   count=int(row.get(part,0))
   if not count:continue
   first=0 if part=='incoming' else max(0,round(float(duration)*30)-count)
   cmd+=['-f','image2pipe','-framerate','30','-c:v','png','-i',job.layers+i+'.'+part]
   filters+=(f';[{idx}:v]scale={size},format=yuva420p,settb=1/30,setpts=N+{first}[{part}map];'
             f'[{layer}][{part}map]overlay=0:0:eof_action=pass:enable=between(n\\,{first}\\,{first+count-1})[{part}]')
   idx+=1
   layer=part
  filters+=f';[{layer}]setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709[out]'
  job.run(*cmd,'-filter_complex',filters,'-map','[out]','-map','2:a','-af',audio,'-t',duration,
      '-c:v','libx264',*quality,'-g','60','-pix_fmt','yuv420p','-color_range','tv',
      '-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-profile:v','high','-c:a','pcm_s16le','-ar','48000','-ac','2','-map_metadata','-1',name)
  if item.get('audio'):(root/(name+'.wav')).unlink()
  files.append(name)
  job.complete(frames/30)
 job.begin('finish',0)
 (root/(prefix+'.txt')).write_text(''.join("file '"+n+"'\n" for n in files))
 # Each segment already has upright pixels and landscape overlays. A stream
 # copy would otherwise apply the first input's display matrix to the whole movie.
 joined=['-f','concat','-display_rotation:v:0','0','-i',prefix+'.txt']
 if music:add_music(job,root,prefix,joined,output,music,sum(clip[-1] for clip in clips)/30)
 else:job.run('ffmpeg','-loglevel','error',*joined,'-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',output)

class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a): pass
 def handle(self):
  # Safari drops connections when a page reloads or a picture is no longer needed.
  try:super().handle()
  except ConnectionError:pass
 def reply(self,obj):
  b=json.dumps(obj).encode(); self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(b)
 def allowed(self):
  host=f'127.0.0.1:{self.server.server_port}'
  return self.headers.get('Host')==host and self.headers.get('Origin') in (None,'http://'+host)
 def do_GET(self):
  if not self.allowed():return self.send_error(403)
  if re.fullmatch(r'/web/[a-z][a-z0-9-]*\.(js|css)',self.path):
   asset=frontend/self.path[1:]
   if not asset.is_file() or asset.resolve().parent!=frontend/'web':return self.send_error(404)
   data=asset.read_bytes()
   mime='text/css' if asset.suffix=='.css' else 'text/javascript'
   self.send_response(200)
   self.send_header('Content-Type',mime+'; charset=utf-8')
   self.send_header('Cache-Control','no-store')
   self.send_header('Content-Length',str(len(data)))
   self.end_headers()
   self.wfile.write(data)
   return
  if self.path=='/':
   page=(frontend/'index.html').read_text().replace('<meta name="trip-api" content="./">',f'<meta name="trip-api" content="{token}">').encode()
   self.send_response(200)
   self.send_header('Content-Type','text/html; charset=utf-8')
   self.send_header('X-TripCut-Editor','1')
   self.send_header('X-Frame-Options','DENY')
   self.send_header('Cache-Control','no-store')
   self.send_header('Referrer-Policy','no-referrer')
   self.send_header('Content-Length',str(len(page)))
   self.end_headers()
   self.wfile.write(page)
   return
  if not self.path.startswith(token): return self.send_error(404)
  name=self.path[len(token):]
  if re.fullmatch(r'[a-f0-9]{16}\.jpg\?v=\d+',name):name=name.split('?')[0]
  if not name: p=frontend/'index.html'
  elif re.fullmatch('[a-f0-9]{16}\\.(jpg|mp4|music|map[.](png|jpg)|preview[.]mp4)',name): p=root/name
  else: return self.send_error(404)
  if not p.is_file():return self.send_error(404)
  if name.endswith('.preview.mp4'):
   size=p.stat().st_size
   a,b=0,size-1
   span=self.headers.get('Range')
   if span:
    m=re.fullmatch(r'bytes=(\d*)-(\d*)',span)
    if not m or not any(m.groups()):return self.send_error(416)
    if m[1]:
     a=int(m[1])
     if m[2]:b=min(b,int(m[2]))
    else:a=max(0,size-int(m[2]))
    if a>b:return self.send_error(416)
   self.send_response(206 if span else 200)
   self.send_header('Content-Type','video/mp4')
   self.send_header('Accept-Ranges','bytes')
   if span:self.send_header('Content-Range',f'bytes {a}-{b}/{size}')
   self.send_header('Content-Length',str(b-a+1))
   self.end_headers()
   with p.open('rb') as f:
    f.seek(a)
    while a<=b:
     chunk=f.read(min(262144,b-a+1))
     if not chunk:break
     self.wfile.write(chunk)
     a+=len(chunk)
   return
  if name.endswith('.jpg'):
   with p.open('rb') as f:
    self.send_response(200)
    self.send_header('Content-Type','image/jpeg')
    self.send_header('Cache-Control','no-store')
    self.send_header('Content-Length',str(os.fstat(f.fileno()).st_size))
    self.end_headers()
    shutil.copyfileobj(f,self.wfile)
   return
  self.send_response(200);self.send_header('Content-Type',mimetypes.guess_type(str(p))[0] or 'application/octet-stream');self.send_header('Referrer-Policy','no-referrer');self.send_header('Content-Length',str(p.stat().st_size))
  if name.endswith('.mp4'):self.send_header('Content-Disposition','attachment; filename="TripCut.mp4"')
  self.end_headers()
  with p.open('rb') as f:shutil.copyfileobj(f,self.wfile)
 def do_POST(self):
  if not self.allowed() or not self.path.startswith(token) or self.headers.get('X-Trip')!='1':return self.send_error(403)
  op=self.path[len(token):]
  try:
   n=int(self.headers['Content-Length'])
   if op=='projects':return self.reply(library.list())
   if op=='open-project':return self.reply(library.load(json.loads(self.rfile.read(n))['id']))
   if op=='restore-project':
    try:library.restore(json.loads(self.rfile.read(n))['id'])
    except Conflict:return self.reply(dict(conflict=True))
    return self.reply(dict(conflict=False))
   if op=='trash-project':
    data=json.loads(self.rfile.read(n))
    try:library.trash(data['id'],data['revision'],lambda folder:run(base/'Media','trash-project',folder))
    except Conflict:return self.reply(dict(conflict=True))
    return self.reply(dict(conflict=False))
   if op=='save-project':
    try:return self.reply(library.save(json.loads(self.rfile.read(n))))
    except Conflict:return self.reply(dict(conflict=True))
   if op=='samples':return self.reply(samples.list())
   if op=='sample':return self.reply(samples.use(run,json.loads(self.rfile.read(n))))
   if op=='route':
    request=json.loads(self.rfile.read(n))
    x,y,u=map(float,request['view'])
    if not (0<=x<=1 and 0<=y<=1 and 0<u<=1/480):raise ValueError()
    size=request.get('size')
    if size:
     w,h=map(int,size)
     if not (100<=w<=4000 and 100<=h<=4000 and w*u<=1.001 and h*u<=1.001):raise ValueError()
     size=[str(w),str(h)]
    # A large PNG would take tens of megabytes.
    name=secrets.token_hex(8)+('.map.jpg' if size else '.map.png')
    run(base/'Media','route',name,str(x),str(y),str(u),*(size or []),timeout=18)
    return self.reply(dict(file=name))
   if op=='terrain':return self.reply(terrain.heights(json.loads(self.rfile.read(n))))
   if op=='review-motion':return self.reply(review_motion(json.loads(self.rfile.read(n))))
   if op=='upgrade-previews':return self.reply(upgrade_previews(json.loads(self.rfile.read(n))))
   if op=='album-titles':return self.reply(browse_photos(dict(action='albumTitles')))
   if op=='create-album':return self.reply(create_album(json.loads(self.rfile.read(n))))
   if op=='photos-browser':return self.reply(browse_photos(json.loads(self.rfile.read(n))))
   if op=='photos-live':return self.reply(lookup_live(json.loads(self.rfile.read(n))))
   if op=='pair-live':
    pair=json.loads(self.rfile.read(n))
    return self.reply(pair_live(pair['photo'],pair['movie']))
   if op in ('photo','video','music'):
    i=secrets.token_hex(8)
    upload=root/(i+('.music' if op=='music' else '.input'))
    try:
     with upload.open('wb') as f:
      while n:
       b=self.rfile.read(min(n,1048576))
       if not b:raise ValueError('Upload interrupted')
       n-=len(b);f.write(b)
     info=dict(id=i,duration=check_song(run,upload.name)) if op=='music' else ingest(i,op=='video')
    except BaseException:
     upload.unlink(missing_ok=True)
     raise
    return self.reply(info)
   key=self.headers.get('X-Trip-Job')
   job=render_jobs.get(key) if key else RenderJob(root)
   if op=='render-progress':return self.reply(job.status())
   if op=='render-cancel':
    job.cancel()
    job.discard_layers()
    return self.reply(True)
   if op=='render-sources':
    request=json.loads(self.rfile.read(n))
    return self.reply(prepare_sources(request['order'],request['preview'] is True,job))
   if op in ('render','preview'):return self.reply(render(json.loads(self.rfile.read(n)),op=='preview',job))
   i=op.split('/')[-1];item=items[i]
   if op=='linked-live/'+i and item.get('linkedLive'):
    resolve_photos(i,'live')
    return self.reply(item['live'])
   if op=='frame/'+i and item['video']:
    time=bounded(self.rfile.read(n),0,max(0,item['duration']-.08))
    name=secrets.token_hex(8)+'.jpg'
    extract_frame(video_source(i,True),name,time)
    if not (root/name).exists():raise ValueError()
    return self.reply(name)
   if op in ('overlay/'+i,'incoming/'+i,'outgoing/'+i):
    part=op.split('/')[0]
    (root/(job.layers+i+'.'+('png' if part=='overlay' else part))).write_bytes(self.rfile.read(n))
    # An upload can finish after its export was cancelled.
    if job.cancelled:
     job.discard_layers()
     raise Cancelled()
    return self.reply(True)
   self.send_error(404)
  except Cancelled:
   self.send_error(409,'Render cancelled')
  except PhotosUnavailable:
   self.send_error(424,'Photos resource unavailable')
  except ConnectionError:raise
  except Exception as e:
   details=getattr(e,'stderr',None) or str(e).encode()
   print(type(e).__name__,details[-500:].decode(errors='replace').strip(),flush=True)
   self.send_error(422)
HOST,PORT='127.0.0.1',8747
URL=f'http://{HOST}:{PORT}/'

def launch():
 try:
  server=ThreadingHTTPServer((HOST,PORT),Handler)
 except OSError as error:
  if error.errno!=errno.EADDRINUSE:raise
  # Only reuse an existing TripCut server, never open an unrelated service.
  existing=http.client.HTTPConnection(HOST,PORT,timeout=2)
  try:
   existing.request('GET','/')
   response=existing.getresponse()
   ours=response.status==200 and response.getheader('X-TripCut-Editor')=='1'
   if ours:response.read()
  except (OSError,http.client.HTTPException):
   ours=False
  finally:existing.close()
  if not ours:raise SystemExit(f'Port {PORT} is occupied by another application. Free the port and restart TripCut.')
  print('TripCut is already running at',URL,flush=True)
  if not os.getenv('TRIPCUT_TEST'):sp.run(['open',URL])
  return
 with server:
  print('Open',URL,'\nKeep this window open. Press Control-C to quit. Saved projects stay in the Projects folder.',flush=True)
  if not os.getenv('TRIPCUT_TEST'):sp.run(['open',URL])
  # Closing the Terminal window must remove the session's media as well.
  def stop(*_):raise KeyboardInterrupt
  for name in (signal.SIGTERM,signal.SIGHUP):
   if signal.getsignal(name)!=signal.SIG_IGN:signal.signal(name,stop)
  try:server.serve_forever()
  except KeyboardInterrupt:pass
  finally:render_jobs.cancel()

if __name__=='__main__':launch()
