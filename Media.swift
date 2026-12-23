import AppKit
import ImageIO
import MapKit

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func importPhoto(source: URL, destination: URL) throws {
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 2400
    ]
    guard let src = CGImageSourceCreateWithURL(source as CFURL, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary),
          let jpeg = NSBitmapImageRep(cgImage: image).representation(
              using: .jpeg, properties: [.compressionFactor: 0.94]
          ) else { fail("Could not decode photo") }
    try jpeg.write(to: destination)

    let properties = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any]
    let gps = properties?["{GPS}"] as? [String: Any]
    let exif = properties?["{Exif}"] as? [String: Any]
    var result: [String: Any] = ["date": exif?["DateTimeOriginal"] as? String ?? ""]
    if let offset = exif?["OffsetTimeOriginal"] as? String { result["offset"] = offset }
    if let maker = properties?["{MakerApple}"] as? [String: Any],
       let identifier = maker["17"] as? String {
        result["contentId"] = identifier
    }
    if let latitude = gps?["Latitude"] as? Double, let longitude = gps?["Longitude"] as? Double {
        result["gps"] = [
            latitude * (gps?["LatitudeRef"] as? String == "S" ? -1 : 1),
            longitude * (gps?["LongitudeRef"] as? String == "W" ? -1 : 1)
        ]
    }
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
}

// The editor supplies the center and scale in fractions of the Mercator world.
// The size is in points. Retina displays get twice as many pixels.
func snapshot(destination: URL, x: Double, y: Double, scale: Double, width: Double, height: Double) -> Never {
    let world = MKMapRect.world.width
    let options = MKMapSnapshotter.Options()
    options.size = NSSize(width: width, height: height)
    options.mapRect = MKMapRect(
        x: (x - width / 2 * scale) * world, y: (y - height / 2 * scale) * world,
        width: width * scale * world, height: height * scale * world
    )
    options.appearance = NSAppearance(named: .aqua)
    let shot = MKMapSnapshotter(options: options)
    shot.start { snapshot, error in
        if let error = error { fail(error.localizedDescription) }
        guard let tiff = snapshot?.image.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff),
              let data = destination.pathExtension == "jpg"
                ? bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.9])
                : bitmap.representation(using: .png, properties: [:])
        else { fail("Could not encode map snapshot") }
        do {
            try data.write(to: destination)
        } catch {
            fail(error.localizedDescription)
        }
        // Older running servers still expect a JSON array on success.
        print("[]")
        exit(0)
    }
    dispatchMain()
}

let args = CommandLine.arguments
if args.count == 3 && args[1] == "trash-project" {
    let folder = URL(fileURLWithPath: args[2], isDirectory: true)
    do { try FileManager.default.trashItem(at: folder, resultingItemURL: nil) }
    catch { fail(error.localizedDescription) }
} else if args.count == 4 && args[1] == "photo" {
    try importPhoto(source: URL(fileURLWithPath: args[2]), destination: URL(fileURLWithPath: args[3]))
} else if args.count == 6 || args.count == 8, args[1] == "route",
          let x = Double(args[3]), let y = Double(args[4]), let scale = Double(args[5]),
          (0...1).contains(x), (0...1).contains(y), scale > 0, scale <= 1.0 / 480,
          let width = args.count == 8 ? Double(args[6]) : 480, let height = args.count == 8 ? Double(args[7]) : 340,
          (100...4000).contains(width), (100...4000).contains(height) {
    snapshot(destination: URL(fileURLWithPath: args[2]), x: x, y: y, scale: scale, width: width, height: height)
} else {
    fail("Usage: Media photo INPUT OUTPUT or Media route OUTPUT X Y SCALE [WIDTH HEIGHT]")
}
