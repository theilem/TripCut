import AppKit
import MapKit
import ImageIO
let args = CommandLine.arguments
if args[1] == "photo" {
 guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath:args[2]) as CFURL,nil),
 let image = CGImageSourceCreateThumbnailAtIndex(src,0,[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:2400] as CFDictionary),
 let jpeg = NSBitmapImageRep(cgImage:image).representation(using:.jpeg,properties:[.compressionFactor:0.94]) else {exit(1)}
 try jpeg.write(to:URL(fileURLWithPath:args[3]))
 let d = CGImageSourceCopyPropertiesAtIndex(src,0,nil) as? [String:Any]
 let gps = d?["{GPS}"] as? [String:Any]
 let exif = d?["{Exif}"] as? [String:Any]
 var result:[String:Any] = ["date":exif?["DateTimeOriginal"] as? String ?? ""]
 if let x = gps?["Latitude"] as? Double, let y = gps?["Longitude"] as? Double {
 result["gps"] = [x * (gps?["LatitudeRef"] as? String == "S" ? -1:1),y * (gps?["LongitudeRef"] as? String == "W" ? -1:1)]
 }
 print(String(data:try JSONSerialization.data(withJSONObject:result),encoding:.utf8)!)
} else if args[1] == "route" {
 let coords = try JSONDecoder().decode([[Double]].self,from:FileHandle.standardInput.readDataToEndOfFile()).map { CLLocationCoordinate2D(latitude:$0[0],longitude:$0[1]) }
 guard !coords.isEmpty,coords.allSatisfy({CLLocationCoordinate2DIsValid($0)}) else {exit(1)}
 let pts = coords.map { MKMapPoint($0) }
 let world = MKMapRect.world.width
 let xs = pts.map{$0.x}.sorted()
 var start = xs[0], gap = xs[0]+world-xs.last!
 for (a,b) in zip(xs,xs.dropFirst()) where b-a > gap {start=b;gap=b-a}
 let cx = (start+(world-gap)/2).truncatingRemainder(dividingBy:world)
 let ys = pts.map{$0.y}
 let top=ys.min()!,bottom=ys.max()!
 let minimum = MKMapPointsPerMeterAtLatitude(coords[0].latitude)*900
 let scale = min(world/480,max((world-gap)/368,(bottom-top)/236,minimum/320))
 let options=MKMapSnapshotter.Options()
 options.size=NSSize(width:480,height:340)
 options.mapRect=MKMapRect(x:cx-scale*240,y:(top+bottom)/2-scale*170,width:scale*480,height:scale*340)
 if args.count == 6 {
  let x=Double(args[3])!*world,y=Double(args[4])!*world,u=Double(args[5])!*world
  options.mapRect=MKMapRect(x:x-240*u,y:y-170*u,width:480*u,height:340*u)
 }
 options.appearance=NSAppearance(named:.aqua)
 let shot=MKMapSnapshotter(options:options)
 shot.start { snap,error in
  guard let snap=snap,let t=snap.image.tiffRepresentation,let data=NSBitmapImageRep(data:t)?.representation(using:.png,properties:[:]) else {exit(1)}
  let points=coords.map { c -> [Double] in
   let p=snap.point(for:c)
   return [p.x*480/snap.image.size.width,340-p.y*340/snap.image.size.height]
  }
  try! data.write(to:URL(fileURLWithPath:args[2]))
  print(String(data:try! JSONEncoder().encode(points),encoding:.utf8)!)
  exit(0)
 }
 dispatchMain()
} else {
 let c = CLLocationCoordinate2D(latitude:Double(args[2])!,longitude:Double(args[3])!)
 let options = MKMapSnapshotter.Options()
 options.region = MKCoordinateRegion(center:c,latitudinalMeters:15000,longitudinalMeters:15000)
 options.size = NSSize(width:380,height:250)
 let shot = MKMapSnapshotter(options:options)
 shot.start { snap,error in
 guard let snap = snap else {exit(1)}
 let img = snap.image
 img.lockFocus()
 let p = snap.point(for:c)
 for (r,color) in [(12.0,NSColor.white),(9.0,NSColor.systemRed)] {
 color.setFill()
 NSBezierPath(ovalIn:NSRect(x:p.x-r,y:p.y-r,width:r*2,height:r*2)).fill()
 }
 img.unlockFocus()
 guard let t = img.tiffRepresentation,let data = NSBitmapImageRep(data:t)?.representation(using:.png,properties:[:]) else {exit(1)}
 try! data.write(to:URL(fileURLWithPath:args[4]))
 exit(0)
 }
 dispatchMain()
}
