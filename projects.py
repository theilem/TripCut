"""Local TripCut project folders. Media is immutable and edits are atomic."""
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

def files(row):
 i=check_id(row['id'])
 name=Path(row['name']).name
 name=re.sub(r'[:/\x00-\x1f]','_',name).strip('. ') or ('video.mov' if row['video'] else 'photo.jpg')
 while len(name.encode())>210:name=name[1:]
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
 def __init__(self,home,cache,items):
  self.home=Path(home)
  self.home.mkdir(mode=0o700,parents=True,exist_ok=True)
  self.cache=cache
  self.items=items

 def folder(self,pid):
  p=self.home/check_id(pid)
  if p.is_symlink():raise ValueError()
  return p

 def read(self,pid):
  p=self.folder(pid)
  doc=json.loads((p/'project.json').read_text())
  if doc['version']!=1 or doc['id']!=pid:raise ValueError()
  return doc

 def list(self):
  result=[]
  for p in self.home.glob('*/project.json'):
   try:
    doc=self.read(p.parent.name)
    result.append(dict(id=doc['id'],name=doc['name'],modified=doc['modified'],count=len(doc['clips'])))
   except (ValueError,KeyError,OSError,TypeError):continue
  return sorted(result,key=lambda d:d['modified'],reverse=True)

 def load(self,pid):
  doc=self.read(pid)
  p=self.folder(pid)
  for row in doc['clips']+doc.get('archive',[]):
   for local,stored in files(row):
    source=p/stored
    if not source.is_file() or source.is_symlink() or source.parent.is_symlink():raise FileNotFoundError(stored)
    target=self.cache/local
    if not target.exists():
     try:os.link(source,target)
     except FileExistsError:pass
     except OSError:copy_file(source,target)
   self.items[row['id']]={k:row[k] for k in ('id','video','date','gps','audio','duration','convertedOnly','contentId','live','photosId','linkedLive') if k in row}
  return doc

 def save(self,data):
  pid=check_id(data['id'])
  folder=self.folder(pid)
  folder.mkdir(mode=0o700,exist_ok=True)
  with (folder/'.lock').open('a') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX)
   path=folder/'project.json'
   revision=self.read(pid)['revision'] if path.exists() else 0
   if data['revision']!=revision:raise Conflict()
   for sub in ['Media','Previews']:
    if (folder/sub).is_symlink():raise ValueError()
    (folder/sub).mkdir(exist_ok=True)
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
    for local,stored in files(row):
     source=self.cache/local
     if not source.is_file():raise FileNotFoundError(local)
     copy_file(source,folder/stored)
    if row['id'] in active:rows.append(row)
    else:archive.append(row)
   doc=dict(version=1,id=pid,name=data['name'].strip()[:100] or 'Untitled trip',
            revision=revision+1,modified=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            movie=data['movie'],current=data.get('current',0),clips=rows,edits=edits,archive=archive)
   if data.get('review'):doc['review']=data['review']
   raw=json.dumps(doc,ensure_ascii=False,allow_nan=False,indent=2).encode()
   if path.exists():
    previous=path.read_bytes()
    atomic(folder/'previous.json',lambda f:f.write(previous))
   atomic(path,lambda f:f.write(raw))
   return dict(id=pid,revision=doc['revision'],modified=doc['modified'])
