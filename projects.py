"""Local TripCut project folders. Media is immutable and edits are atomic."""
import subprocess,threading
import datetime,fcntl,json,os,re,secrets,shutil,tempfile
from pathlib import Path

class Conflict(Exception):
 pass

def check_id(value):
 if not isinstance(value,str) or not re.fullmatch('[a-f0-9]{16}',value):raise ValueError('Invalid ID')
 return value

def atomic(path,write):
 fd,tmp=tempfile.mkstemp(dir=path.parent,prefix='.saving-')
 try:
  with os.fdopen(fd,'wb') as f:
   write(f)
   f.flush()
   os.fsync(f.fileno())
  os.replace(tmp,path)
 finally:
  Path(tmp).unlink(missing_ok=True)

def copy_file(source,target):
 if target.is_file():
  if target.stat().st_size!=source.stat().st_size:raise ValueError('Media size mismatch')
  return
 with source.open('rb') as src:atomic(target,lambda f:shutil.copyfileobj(src,f,1024*1024))

def preview_size(path):
 raw=subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries',
                              'stream=width,height','-of','csv=p=0',str(path)],timeout=10)
 return max(map(int,raw.strip().split(b',')))

def improve(source,target):
 if preview_size(source)<=preview_size(target):return False
 with source.open('rb') as src:atomic(target,lambda f:shutil.copyfileobj(src,f))
 return True

def safe_name(name,fallback):
 name=re.sub(r'[:/\x00-\x1f]','_',Path(name).name).strip('. ') or fallback
 while len(name.encode())>210:name=name[1:]
 return name

def songs(doc):
 # Undo steps can still refer to a replaced song.
 movies=[doc.get('movie',{})]+[step.get('movie',{}) for key in ('past','future') for step in doc.get('edits',{}).get(key,[])]
 found={}
 for movie in movies:
  song=movie.get('music')
  if song:found[check_id(song['id'])]='Media/'+song['id']+'-'+safe_name(song['name'],'song')
 return found

def files(row):
 i=check_id(row['id'])
 name=safe_name(row['name'],'video.mov' if row['video'] else 'photo.jpg')
 yield i+'.jpg','Previews/'+i+'.jpg'
 if row.get('photosId'):
  # Linked media reopens from the saved poster. Only manually attached
  # recordings belong to the project, never the temporary Photos cache.
  if row.get('live') and not row.get('linkedLive'):yield i+'.mov','Media/'+i+'.mov'
  return
 if row.get('live'):yield i+'.mov','Media/'+i+'.mov'
 if row['video'] or not row.get('convertedOnly'):
  yield i+'.input','Media/'+i+'-'+name
 else:
  yield i+'.jpg','Media/'+i+'-photo.jpg'

class Projects:
 def __init__(self,home,cache,items,rebuild=None):
  self.home=Path(home)
  self.home.mkdir(mode=0o700,parents=True,exist_ok=True)
  self.cache=cache
  self.items=items
  self.rebuild=rebuild
  self.lost_songs=set()
  self.previews=threading.Lock()

 def sync_preview(self,local,stored):
  # Copies of a project can share a clip ID but have different cached resolutions.
  if not stored.exists():copy_file(local,stored)
  elif stored.stat().st_size!=local.stat().st_size:
   # With equal resolutions either will do, but keep one of them. Otherwise
   # every save would have to compare them again.
   if not improve(local,stored) and not improve(stored,local):
    with stored.open('rb') as src:atomic(local,lambda f:shutil.copyfileobj(src,f))

 def upgrade(self,pid,replacements):
  folder=self.folder(pid)
  updated=[]
  with (folder/'.lock').open('a') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX)
   doc=self.read(pid)
   for row in doc['clips']+doc.get('archive',[]):
    i=check_id(row['id'])
    if i not in replacements or row.get('photosId')!=replacements[i][0]:continue
    stored=folder/'Previews'/(i+'.jpg')
    if stored.parent.is_symlink() or stored.is_symlink():raise ValueError()
    stored.parent.mkdir(exist_ok=True)
    local=self.cache/(i+'.jpg')
    with self.previews:
     if improve(replacements[i][1],local):updated.append(i)
     self.sync_preview(local,stored)
  return updated

 def folder(self,pid):
  p=self.home/check_id(pid)
  if p.is_symlink():raise ValueError()
  return p

 def read(self,pid):
  p=self.folder(pid)
  doc=json.loads((p/'project.json').read_text())
  if doc['version']!=1 or doc['id']!=pid:raise ValueError()
  return doc

 def damaged(self,pid):
  # Only broken files count. A project from a newer TripCut, or a file that
  # cannot be read right now, must never be replaced with an older version.
  path=self.folder(pid)/'project.json'
  if path.is_symlink():return False
  try:raw=path.read_bytes()
  except FileNotFoundError:return True
  except OSError:return False
  try:doc=json.loads(raw)
  except ValueError:return True
  return not isinstance(doc,dict) or (doc.get('version',1)==1 and not self.complete(pid,doc))

 def complete(self,pid,doc):
  return (isinstance(doc,dict) and doc.get('version')==1 and doc.get('id')==pid
          and isinstance(doc.get('name'),str) and isinstance(doc.get('modified'),str)
          and type(doc.get('revision')) is int and isinstance(doc.get('movie',{}),dict)
          and isinstance(doc.get('clips'),list))

 def previous(self,pid):
  path=self.folder(pid)/'previous.json'
  try:doc=None if path.is_symlink() else json.loads(path.read_bytes())
  except (OSError,ValueError):return None
  return doc if self.complete(pid,doc) else None

 def restore(self,pid):
  folder=self.folder(pid)
  if not folder.is_dir():raise FileNotFoundError(pid)
  with (folder/'.lock').open('a') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX)
   if not self.damaged(pid):raise Conflict()
   doc=self.previous(pid)
   if not doc:raise FileNotFoundError('previous.json')
   path=folder/'project.json'
   if path.exists():
    # Keep the damaged file in case part of it can still be recovered by hand.
    stamp=datetime.datetime.now().strftime('%Y-%m-%d-%H%M%S-')+secrets.token_hex(2)
    copy_file(path,folder/('damaged-'+stamp+'.json'))
   # Move past the lost revision so an older open tab cannot overwrite this one.
   doc['revision']+=2
   raw=json.dumps(doc,ensure_ascii=False,allow_nan=False,indent=2).encode()
   atomic(path,lambda f:f.write(raw))

 def list(self):
  result=[]
  for pid in {p.parent.name for name in ('project','previous') for p in self.home.glob('*/'+name+'.json')}:
   try:
    broken=self.damaged(pid)
    doc=self.previous(pid) if broken else self.read(pid)
    if not doc:
     result.append(dict(id=pid,name='Unreadable project',modified='',revision=0,count=0,damaged='lost'))
     continue
    row=dict(id=doc['id'],name=doc['name'],modified=doc['modified'],revision=doc['revision'],count=len(doc['clips']))
    if broken:row['damaged']='restorable'
    result.append(row)
   except (ValueError,KeyError,OSError,TypeError):continue
  return sorted(result,key=lambda d:d['modified'],reverse=True)

 def trash(self,pid,revision,move):
  folder=self.folder(pid)
  with (folder/'.lock').open('a') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX)
   if self.read(pid)['revision']!=revision:raise Conflict()
   move(folder)

 def restore_import(self,folder,review):
  # Missing checkpoint files invalidate just that pick. The full review
  # still opens and the next retry can fetch it again from Photos.
  if 'prepared' not in review:return
  pending=folder/'.import'
  ready=[]
  for entry in review['prepared']:
   info=entry['source']
   i=check_id(info['id'])
   names=[local for local,_ in files(dict(info,name=entry['name']))]
   if pending.is_symlink() or any((pending/n).is_symlink() or not (pending/n).is_file() for n in names):continue
   for name in names:
    target=self.cache/name
    if not target.exists():
     try:os.link(pending/name,target)
     except FileExistsError:pass
     except OSError:copy_file(pending/name,target)
   self.items[i]=info
   ready.append(entry)
  review['prepared']=ready

 def stage_import(self,folder,review):
  pending=folder/'.import'
  if pending.is_symlink():raise ValueError()
  keep=set()
  if review.get('prepared'):pending.mkdir(exist_ok=True,mode=0o700)
  for entry in review.get('prepared',[]):
   info=self.items[check_id(entry['source']['id'])]
   entry['source']=info
   for local,_ in files(dict(info,name=entry['name'])):
    keep.add(local)
    target=pending/local
    if target.is_symlink():raise ValueError()
    if not target.exists():
     try:os.link(self.cache/local,target)
     except OSError:copy_file(self.cache/local,target)
  return keep

 def restore_preview(self,folder,row):
  # Previews can be made again. Copied originals cannot, so they stay required.
  target=self.cache/(row['id']+'.jpg')
  if target.exists():return False
  original=None
  if not row.get('photosId'):
   original=next((folder/stored for local,stored in files(row) if stored.startswith('Media/') and not local.endswith('.mov')),None)
   if not original or original.is_symlink() or original.parent.is_symlink() or not original.is_file():
    raise FileNotFoundError(row['id'])
  if not self.rebuild:raise FileNotFoundError(target.name)
  # Another tab may open the same project. Publish only a complete image.
  part=self.cache/(secrets.token_hex(8)+'.jpg')
  try:
   if original and row.get('convertedOnly') and not row['video']:shutil.copyfile(original,part)
   else:self.rebuild(row,original,part.name)
   os.replace(part,target)
  finally:part.unlink(missing_ok=True)
  return not original

 def load(self,pid):
  doc=self.read(pid)
  p=self.folder(pid)
  self.restore_import(p,doc.get('review',{}))
  missing=0
  for row in doc['clips']+doc.get('archive',[]):
   for local,stored in files(row):
    source=p/stored
    if stored.startswith('Previews/') and not source.exists() and not source.is_symlink() and not source.parent.is_symlink():
     missing+=self.restore_preview(p,row)
     continue
    if not source.is_file() or source.is_symlink() or source.parent.is_symlink():raise FileNotFoundError(stored)
    target=self.cache/local
    if row.get('photosId') and stored.startswith('Previews/') and target.exists():
     with self.previews:self.sync_preview(target,source)
    elif not target.exists():
     try:os.link(source,target)
     except FileExistsError:pass
     except OSError:copy_file(source,target)
   self.items[row['id']]={k:row[k] for k in ('id','video','date','capturedAt','gps','audio','duration','convertedOnly','contentId','live','photosId','linkedLive') if k in row}
  if missing:doc['missingPreviews']=missing
  # A missing song leaves the pictures usable, so report it and keep going.
  for i,stored in songs(doc).items():
   source,target=p/stored,self.cache/(i+'.music')
   if target.exists():continue
   if not source.is_file() or source.is_symlink() or source.parent.is_symlink():
    self.lost_songs.add(i)
    if (doc['movie'].get('music') or {}).get('id')==i:doc['missingMusic']=True
    continue
   try:os.link(source,target)
   except FileExistsError:pass
   except OSError:copy_file(source,target)
   self.lost_songs.discard(i)
  return doc

 def save(self,data):
  pid=check_id(data['id'])
  folder=self.folder(pid)
  if data['revision'] and not folder.exists():raise Conflict()
  if not data['revision']:folder.mkdir(mode=0o700,exist_ok=True)
  with (folder/'.lock').open('a') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX)
   path=folder/'project.json'
   revision=self.read(pid)['revision'] if path.exists() else 0
   if data['revision']!=revision:raise Conflict()
   for sub in ['Media','Previews']:
    if (folder/sub).is_symlink():raise ValueError()
    (folder/sub).mkdir(exist_ok=True)
   staged=self.stage_import(folder,data.get('review',{}))
   rows=[]
   edits={key:data.get('edits',{}).get(key,[])[-50:] for key in ('past','future')}
   # Copy a source once, even when many undo steps reference it.
   active={clip['id'] for clip in data['clips']}
   removed={clip['id']:clip for stack in edits.values() for step in stack
            for clip in step['clips'] if clip['id'] not in active}
   archive=[]
   for clip in data['clips']+list(removed.values()):
    info=self.items[check_id(clip['id'])]
    row={**clip,**info}
    if clip.get('omitGPS'):row['gps']=None
    for local,stored in files(row):
     source=self.cache/local
     if not source.is_file():raise FileNotFoundError(local)
     # Promote a prepared file without making a second copy of a large video.
     prepared=folder/'.import'/local
     if prepared.is_file() and not prepared.is_symlink() and not (folder/stored).exists():
      try:os.link(prepared,folder/stored)
      except OSError:copy_file(source,folder/stored)
     elif info.get('photosId') and stored.startswith('Previews/'):
      with self.previews:self.sync_preview(source,folder/stored)
     else:copy_file(source,folder/stored)
    if row['id'] in active:rows.append(row)
    else:archive.append(row)
   for i,stored in songs(dict(movie=data['movie'],edits=edits)).items():
    source=self.cache/(i+'.music')
    if source.is_file():copy_file(source,folder/stored)
    elif i not in self.lost_songs:raise FileNotFoundError(stored)
   doc=dict(version=1,id=pid,name=data['name'].strip()[:100] or 'Untitled trip',
            revision=revision+1,modified=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            movie=data['movie'],current=data.get('current',0),clips=rows,edits=edits,archive=archive)
   if data.get('review'):doc['review']=data['review']
   raw=json.dumps(doc,ensure_ascii=False,allow_nan=False,indent=2).encode()
   if path.exists():
    previous=path.read_bytes()
    atomic(folder/'previous.json',lambda f:f.write(previous))
   atomic(path,lambda f:f.write(raw))
   # Only retire generated checkpoints after the new manifest is durable.
   pending=folder/'.import'
   if pending.is_dir():
    try:
     for f in pending.iterdir():
      if f.name not in staged and re.fullmatch(r'[0-9a-f]{16}[.](jpg|input|mov)',f.name):f.unlink()
     if not staged:pending.rmdir()
    except OSError:pass
   return dict(id=pid,revision=doc['revision'],modified=doc['modified'])
