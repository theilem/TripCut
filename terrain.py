"""Read ground heights from open terrain tiles, kept on this Mac after the first use."""
from concurrent.futures import ThreadPoolExecutor
import math,secrets,subprocess,threading

# Terrain Tiles by Mapzen, hosted in the AWS Open Data programme. Only the
# numbers of whole map tiles are sent, never a position or anything about a trip.
SOURCE='https://elevation-tiles-prod.s3.amazonaws.com/terrarium/'
SIDE=256
MAX_TILES,MAX_POINTS=400,60000

def download(jobs):
 """Fetch (address, target) pairs. A missing target means that one failed."""
 # The system curl uses the certificates macOS trusts.
 command=['/usr/bin/curl','--silent','--fail','--proto','=https','--connect-timeout','8','--max-time','30',
          '--parallel','--parallel-max','6']
 for address,target in jobs:command+=['-o',str(target),address]
 subprocess.run(command,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=180)

def decode(path):
 data=subprocess.check_output(['ffmpeg','-v','error','-i',str(path),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],
                              stderr=subprocess.PIPE,timeout=30)
 if len(data)!=SIDE*SIDE*3:raise ValueError('Unexpected terrain tile')
 return data

class Terrain:
 def __init__(self,folder,fetch=download):
  self.folder,self.fetch=folder,fetch
  self.lock=threading.Lock()
  self.tiles={}

 def load(self,wanted):
  """Return {tile: pixels} for every tile that is stored or can be fetched."""
  self.folder.mkdir(mode=0o700,exist_ok=True)
  path=lambda tile:self.folder/('-'.join(map(str,tile))+'.png')
  missing=[tile for tile in wanted if tile not in self.tiles and not path(tile).is_file()]
  if missing:
   parts={tile:self.folder/(secrets.token_hex(8)+'.part') for tile in missing}
   try:
    self.fetch([(SOURCE+'/'.join(map(str,tile))+'.png',part) for tile,part in parts.items()])
    for tile,part in parts.items():
     if not part.is_file():continue
     try:decode(part)
     except (ValueError,subprocess.SubprocessError):continue
     part.replace(path(tile))
   except subprocess.TimeoutExpired:pass
   finally:
    for part in parts.values():part.unlink(missing_ok=True)
  def read(tile):
   if tile in self.tiles:return self.tiles[tile]
   if not path(tile).is_file():return None
   try:return decode(path(tile))
   except (ValueError,subprocess.SubprocessError):
    # Fetch a damaged file again next time.
    path(tile).unlink(missing_ok=True)
    return None
  with ThreadPoolExecutor(4) as pool:found={t:d for t,d in zip(wanted,pool.map(read,wanted)) if d}
  self.tiles.update(found)
  while len(self.tiles)>200:self.tiles.pop(next(iter(self.tiles)))
  return found

 def heights(self,lines):
  """Heights in metres for lines of Web Mercator points from 0 to 1, or None for a line without data."""
  if sum(len(line['points']) for line in lines)>MAX_POINTS:raise ValueError('Too many points')
  placed=[]
  for line in lines:
   zoom=int(line['zoom'])
   if not 0<=zoom<=13:raise ValueError('Unknown zoom')
   size=2**zoom
   row=[]
   for x,y in line['points']:
    x,y=float(x),float(y)
    if not (math.isfinite(x) and 0<=y<=1):raise ValueError('Unknown position')
    x=x%1*size;y=min(y*size,size-1e-9)
    row.append(((zoom,min(size-1,int(x)),int(y)),x%1*SIDE-.5,y%1*SIDE-.5))
   placed.append(row)
  wanted=list(dict.fromkeys(tile for row in placed for tile,_,_ in row))
  if len(wanted)>MAX_TILES:raise ValueError('Too many tiles')
  with self.lock:tiles=self.load(wanted)
  def height(tile,x,y):
   data=tiles[tile]
   def pixel(i,j):
    at=3*(min(SIDE-1,max(0,j))*SIDE+min(SIDE-1,max(0,i)))
    return data[at]*256+data[at+1]+data[at+2]/256-32768
   i,j=math.floor(x),math.floor(y);u,v=x-i,y-j
   value=(pixel(i,j)*(1-u)+pixel(i+1,j)*u)*(1-v)+(pixel(i,j+1)*(1-u)+pixel(i+1,j+1)*u)*v
   # The map includes the sea floor, but trips cross the surface.
   return round(max(0,value),1)
  return [[height(*at) for at in row] if all(tile in tiles for tile,_,_ in row) else None for row in placed]
