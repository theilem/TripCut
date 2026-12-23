"""Progress and cancellation for one export or rendered preview."""
import re,subprocess,tempfile,threading

class Cancelled(Exception):
 pass

class RenderJob:
 def __init__(self,root,key=''):
  self.root=root
  # Drawings from the editor belong to one job, so two tabs cannot mix them up.
  self.layers=key and key+'-'
  self.lock=threading.Lock()
  self.cancelled=False
  self.process=None
  self.phase='waiting'
  self.done=self.total=self.base=0

 def begin(self,phase,total):
  with self.lock:
   if self.cancelled:raise Cancelled()
   self.phase,self.total=phase,total
   self.done=self.base=0

 def complete(self,amount):
  with self.lock:
   self.base+=amount
   self.done=self.base
   if self.cancelled:raise Cancelled()

 def status(self):
  with self.lock:return dict(phase=self.phase,done=self.done,total=self.total)

 def cancel(self):
  with self.lock:
   self.cancelled=True
   if self.process:self.process.kill()

 def discard_layers(self):
  if self.layers:
   for f in self.root.glob(self.layers+'*'):f.unlink(missing_ok=True)

 def run(self,*args):
  # Keep errors out of a pipe so a chatty process cannot block.
  with tempfile.TemporaryFile() as errors:
   with self.lock:
    if self.cancelled:raise Cancelled()
    process=self.process=subprocess.Popen(args,cwd=self.root,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=errors)
   try:
    with process:
     for line in process.stdout:
      # FFmpeg names this field out_time_us, in microseconds.
      time=re.fullmatch(rb'out_time_us=(\d+)\s*',line)
      if time:
       with self.lock:self.done=min(self.total,self.base+int(time[1])/1e6)
   except BaseException:
    process.kill()
    raise
   finally:
    with self.lock:self.process=None
   if self.cancelled:raise Cancelled()
   if process.returncode:
    errors.seek(0)
    raise subprocess.CalledProcessError(process.returncode,args,stderr=errors.read())

class RenderJobs:
 """A cancellation can arrive before its render, so any request may create the job."""
 def __init__(self,root):
  self.root=root
  self.lock=threading.Lock()
  self.jobs={}

 def get(self,key):
  if not isinstance(key,str) or not re.fullmatch('[a-f0-9]{16}',key):raise ValueError('Invalid render job')
  with self.lock:
   if key not in self.jobs:
    while len(self.jobs)>=20:self.jobs.pop(next(iter(self.jobs)))
    self.jobs[key]=RenderJob(self.root,key)
   return self.jobs[key]

 def cancel(self):
  with self.lock:jobs=list(self.jobs.values())
  for job in jobs:job.cancel()
