"""Convert HDR video (HLG or PQ in BT.2020) to standard BT.709 colour.

A generated lookup table uses only FFmpeg's built-in filters, so it works
in builds without zscale or libplacebo."""
import json,os,secrets,subprocess

WHITE=203 # Nits of diffuse white in HDR video, ITU-R BT.2408.
PEAK=1000
SIZE=49
TO_709=((1.660491,-.587641,-.072850),(-.124550,1.132900,-.008349),(-.018151,-.100579,1.118730))

def hlg(rgb):
 def scene(v):return v*v/3 if v<=.5 else (2.718281828459045**((v-.55991073)/.17883277)+.28466892)/12
 rgb=[scene(v) for v in rgb]
 y=.2627*rgb[0]+.6780*rgb[1]+.0593*rgb[2]
 gain=PEAK*y**.2 if y else 0
 return [gain*v for v in rgb]

def pq(rgb):
 def nits(v):
  p=v**(1/78.84375)
  return 10000*(max(p-.8359375,0)/(18.8515625-18.6875*p))**(1/.1593017578125)
 return [nits(v) for v in rgb]

CURVES={'arib-std-b67':('hlg',hlg),'smpte2084':('pq',pq)}

def tone(v,knee=.6):
 # Leave shadows and midtones alone, then ease highlights below clipping.
 if v<=knee:return v
 t=(v-knee)/(1-knee)
 top=(PEAK/WHITE-knee)/(1-knee)
 return min(1,knee+(1-knee)*t*(1+t/top**2)/(1+t))

def convert(rgb,decode):
 light=[v/WHITE for v in decode(rgb)]
 high=max(light)
 # One gain for all channels keeps bright colours from shifting hue.
 gain=tone(high)/high if high else 0
 return [min(1,max(0,gain*sum(m*v for m,v in zip(row,light))))**(1/2.4) for row in TO_709]

def table(root,name,decode):
 path=root/(name+'.cube')
 if not path.exists():
  steps=[n/(SIZE-1) for n in range(SIZE)]
  lines=[f'LUT_3D_SIZE {SIZE}']
  lines+=['%.6f %.6f %.6f'%tuple(convert((r,g,b),decode)) for b in steps for g in steps for r in steps]
  # Requests run in parallel. Publish only a complete table.
  part=root/(name+secrets.token_hex(4)+'.part')
  part.write_text('\n'.join(lines)+'\n')
  os.replace(part,path)
 return path.name

def sdr_filter(root,source):
 """Filters to place after scaling, or '' for standard video. Run FFmpeg in root."""
 raw=subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries',
                              'stream=color_transfer','-of','json',str(source)],cwd=root,timeout=30,stderr=subprocess.PIPE)
 streams=json.loads(raw)['streams']
 curve=CURVES.get(streams[0].get('color_transfer')) if streams else None
 if not curve:return ''
 return (f'scale=in_color_matrix=bt2020,format=gbrp16le,lut3d=file={table(root,*curve)}:interp=tetrahedral,'
         'setparams=color_primaries=bt709:color_trc=bt709:colorspace=gbr')
