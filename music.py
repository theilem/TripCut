"""Mix one song under a finished movie. The editor supplies the volume curve."""
import array,json,math,secrets,shutil,subprocess,sys,wave

SONGS={'.mp3','.m4a','.wav','.aac','.aif','.aiff','.flac'}
RATE=48000
GAIN_RATE=1000 # A smooth curve needs far fewer samples than the sound itself.
# FFmpeg otherwise makes mono sound 3 dB quieter when it becomes stereo.
BOTH_SIDES='pan=stereo|c0=c0|c1=c0'

def check_song(run,name):
 """Return the length of a playable song, or raise ValueError."""
 info=json.loads(run('ffprobe','-v','error','-show_format','-show_streams','-of','json',name))
 if not any(s['codec_type']=='audio' for s in info['streams']):raise ValueError('No audio')
 # Copy-protected files describe their audio but cannot be decoded.
 run('ffmpeg','-v','error','-xerror','-nostdin','-t','2','-i',name,'-map','0:a:0','-f','null','-')
 duration=float(info['format']['duration'])
 if not math.isfinite(duration) or duration<1:raise ValueError('Song too short')
 return duration

def sample_songs(folder):
 """List songs in the sample folder as 'name' and in its subfolders as 'theme/name'."""
 def visible(place):return [p for p in place.iterdir() if not p.name.startswith('.')] if place.is_dir() else []
 top=visible(folder)
 found=top+[p for theme in top if theme.is_dir() for p in visible(theme)]
 return sorted((p.relative_to(folder).as_posix() for p in found
                if p.suffix.lower() in SONGS and p.is_file()),key=str.casefold)

class Samples:
 """Copy sample songs into the session, once per version of each file."""
 def __init__(self,folder,root):
  self.folder,self.root,self.known=folder,root,{}
 def list(self):return sample_songs(self.folder)
 def use(self,run,name):
  # Only listed names are accepted, so a request cannot name another path.
  if name not in self.list():raise ValueError('Unknown sample song')
  source=self.folder/name
  info=source.stat()
  key=(name,info.st_size,info.st_mtime_ns)
  if key not in self.known:
   i=secrets.token_hex(8)
   target=self.root/(i+'.music')
   shutil.copyfile(source,target)
   try:self.known[key]=dict(id=i,duration=check_song(run,target.name))
   except (ValueError,KeyError,subprocess.SubprocessError):
    target.unlink()
    raise
  return self.known[key]

def gain_curve(points,seconds):
 """Sample straight lines between [time, gain] points."""
 points=[(float(t),float(g)) for t,g in points]
 if not points or not all(map(math.isfinite,(v for p in points for v in p))):raise ValueError('Invalid volume curve')
 if any(b[0]<a[0] for a,b in zip(points,points[1:])):raise ValueError('Volume curve out of order')
 points=[(t,min(1,max(0,g))) for t,g in points]
 values=array.array('f')
 k=0
 for n in range(math.ceil(seconds*GAIN_RATE)+GAIN_RATE):
  t=n/GAIN_RATE
  while k+1<len(points) and points[k+1][0]<=t:k+=1
  t0,g0=points[k]
  if t<=t0 or k+1==len(points):values.append(g0);continue
  t1,g1=points[k+1]
  values.append(g0+(g1-g0)*(t-t0)/(t1-t0))
 if sys.byteorder=='big':values.byteswap()
 return values.tobytes()

def song_track(job,root,prefix,music,needed):
 """Decode the song from its start point, repeating it when needed."""
 song=prefix+'-song.wav'
 channels=subprocess.check_output(['ffprobe','-v','error','-select_streams','a:0','-show_entries','stream=channels',
                                   '-of','csv=p=0',music['id']+'.music'],cwd=root,timeout=30,stderr=subprocess.PIPE)
 mono=channels.strip().rstrip(b',')==b'1'
 job.run('ffmpeg','-v','error','-ss',str(max(0,float(music.get('start',0)))),'-i',music['id']+'.music',
         '-map','0:a:0',*(['-af',BOTH_SIDES] if mono else []),'-ar',str(RATE),'-ac','2','-c:a','pcm_s16le',song)
 with wave.open(str(root/song)) as f:length=f.getnframes()
 if not length:raise ValueError('Song starts after its end')
 if not music.get('loop') or length>=needed*RATE:return ['-i',song]
 # Overlap the end with the start. The first pass plays the start unmixed.
 cross=min(2*RATE,length//4)
 period=length-cross
 first,again=prefix+'-first.wav',prefix+'-again.wav'
 job.run('ffmpeg','-v','error','-i',song,'-af',f'atrim=end_sample={period}','-c:a','pcm_s16le',first)
 job.run('ffmpeg','-v','error','-i',song,'-filter_complex',
         '[0:a]asplit=3[a][b][c];'
         f'[a]atrim=start_sample={period},asetpts=PTS-STARTPTS,afade=t=out:ss=0:ns={cross}:curve=qsin[tail];'
         f'[b]atrim=end_sample={cross},afade=t=in:ss=0:ns={cross}:curve=qsin[head];'
         f'[c]atrim=start_sample={cross}:end_sample={period},asetpts=PTS-STARTPTS[rest];'
         '[tail][head]amix=inputs=2:normalize=0[join];[join][rest]concat=n=2:v=0:a=1[out]',
         '-map','[out]','-c:a','pcm_s16le',again)
 repeats=math.ceil(needed*RATE/period)
 listing=prefix+'-loop.txt'
 (root/listing).write_text(f"file '{first}'\n"+f"file '{again}'\n"*repeats)
 return ['-f','concat','-i',listing]

def add_music(job,root,prefix,movie,output,music,seconds):
 """Copy the video from the movie input and mix the song under its sound."""
 offset=max(0,float(music.get('offset',0)))
 track=song_track(job,root,prefix,music,offset+seconds)
 curve=prefix+'-gain.f32'
 (root/curve).write_bytes(gain_curve(music['gain'],seconds))
 stereo=f'aformat=sample_fmts=fltp:sample_rates={RATE}:channel_layouts=stereo'
 job.run('ffmpeg','-loglevel','error',*movie,*track,'-f','f32le','-ar',str(GAIN_RATE),'-ac','1','-i',curve,
         '-filter_complex',
         f'[1:a]atrim=start={offset},asetpts=PTS-STARTPTS,{stereo}[song];'
         f'[2:a]aresample={RATE},{BOTH_SIDES},{stereo}[gain];[song][gain]amultiply[music];'
         f'[0:a]{stereo}[clips];[clips][music]amix=inputs=2:normalize=0:duration=first,'
         'alimiter=limit=0.95:level=disabled:latency=1[out]',
         '-map','0:v','-map','[out]','-c:v','copy','-c:a','aac','-b:a','192k','-ar',str(RATE),
         '-t',str(seconds),'-movflags','+faststart',output)
