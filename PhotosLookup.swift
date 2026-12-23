import AppKit
import Photos
import CoreLocation

struct Drop: Decodable {
    let id, name, date: String
    var stem: String { (name as NSString).deletingPathExtension.lowercased() }
}

let folder = URL(fileURLWithPath: CommandLine.arguments.last!, isDirectory: true)
func file(_ name: String) -> URL { folder.appendingPathComponent(name) }
func finish(_ status: String, _ matches: [String: Any] = [:]) -> Never {
    do {
        let data = try JSONSerialization.data(withJSONObject: ["status": status, "matches": matches])
        try data.write(to: file("result.json"), options: .atomic)
        exit(0)
    } catch { exit(1) }
}

// Compare small RGB thumbnails locally. Neither a reused camera filename nor
// a timestamp on its own is enough to identify a recording.
func pixels(_ image: NSImage?) -> [UInt8]? {
    guard let cg = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
    var bytes = [UInt8](repeating: 0, count: 24 * 24 * 4)
    return bytes.withUnsafeMutableBytes { buffer -> Bool in
        guard let ctx = CGContext(data: buffer.baseAddress, width: 24, height: 24,
                                  bitsPerComponent: 8, bytesPerRow: 96, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: 24, height: 24))
        return true
    } ? bytes : nil
}

func resembles(_ asset: PHAsset, _ reference: [UInt8]) -> Bool {
    let options = PHImageRequestOptions()
    options.isSynchronous = true
    options.deliveryMode = .highQualityFormat
    options.resizeMode = .fast
    var result = false
    PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 128, height: 128),
        contentMode: .aspectFit, options: options) { image, _ in
        guard let sample = pixels(image) else { return }
        let difference = zip(sample, reference).reduce(0) { $0 + abs(Int($1.0) - Int($1.1)) }
        result = difference < 24 * 24 * 3 * 10
    }
    return result
}

func copyRecording(_ asset: PHAsset, to url: URL) -> Bool {
    let resources = PHAssetResource.assetResources(for: asset)
    guard let movie = resources.first(where: { $0.type == .fullSizePairedVideo })
            ?? resources.first(where: { $0.type == .pairedVideo }) else { return false }
    return copyResource(movie, to: url)
}

// A long video can take minutes to arrive from iCloud. Give up only when
// nothing has arrived for a while.
final class Stall {
    private let lock = NSLock()
    private var latest = Date()
    func progress() { lock.lock(); latest = Date(); lock.unlock() }
    private var idle: TimeInterval { lock.lock(); defer { lock.unlock() }; return Date().timeIntervalSince(latest) }
    func wait(for done: DispatchSemaphore, limit: TimeInterval) -> Bool {
        while done.wait(timeout: .now() + min(1, limit / 4)) == .timedOut {
            if idle > limit { return false }
        }
        return true
    }
}

func copyResource(_ resource: PHAssetResource, to url: URL) -> Bool {
    let options = PHAssetResourceRequestOptions()
    options.isNetworkAccessAllowed = true
    let done = DispatchSemaphore(value: 0), stall = Stall()
    options.progressHandler = { _ in stall.progress() }
    var success = false
    PHAssetResourceManager.default().writeData(for: resource, toFile: url, options: options) { error in
        success = error == nil
        done.signal()
    }
    return stall.wait(for: done, limit: 90) && success
}

func lookup(_ drops: [Drop]) -> Never {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
    let options = PHFetchOptions()
    options.predicate = NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoLive.rawValue)
    let assets = PHAsset.fetchAssets(with: .image, options: options)
    var direct = [String: PHAsset]()
    var candidates = [String: [PHAsset]]()
    // Photos often names a drag UUID_1_105_c.jpeg. Resolve those first
    // without asking PhotoKit for every original filename in the library.
    let ids = Dictionary(grouping: drops, by: { String($0.stem.prefix(36)) })
        .filter { UUID(uuidString: $0.key) != nil }
    if !ids.isEmpty {
        assets.enumerateObjects { asset, _, stop in
            let uuid = String(asset.localIdentifier.prefix(36)).lowercased()
            for drop in ids[uuid] ?? [] { direct[drop.id] = asset }
            if direct.count == drops.count { stop.pointee = true }
        }
    }
    let remaining = drops.filter { direct[$0.id] == nil }
    let dated = remaining.compactMap { drop in
        formatter.date(from: drop.date).map { (drop.id, $0) }
    }
    let stems = Dictionary(grouping: remaining, by: { $0.stem })
    if !remaining.isEmpty {
        assets.enumerateObjects { asset, _, _ in
            autoreleasepool {
                var possible = Set<String>()
                if let date = asset.creationDate {
                    for (id, stamp) in dated {
                        // EXIF wall time may be in a different time zone.
                        let delta = date.timeIntervalSince(stamp)
                        if abs(delta) < 27 * 3600 && abs(delta.remainder(dividingBy: 900)) < 2 {
                            possible.insert(id)
                        }
                    }
                }
                if dated.count < remaining.count || asset.creationDate == nil {
                    for resource in PHAssetResource.assetResources(for: asset) where resource.type == .photo {
                        let stem = (resource.originalFilename as NSString).deletingPathExtension.lowercased()
                        for drop in stems[stem] ?? [] { possible.insert(drop.id) }
                    }
                }
                for id in possible { candidates[id, default: []].append(asset) }
            }
        }
    }
    var matches = [String: Any]()
    var status = "ok"
    for drop in drops {
        autoreleasepool {
            var match = direct[drop.id]
            if match == nil, let list = candidates[drop.id], let reference = pixels(NSImage(contentsOf: file(drop.id + ".jpg"))) {
                let hits = list.filter { resembles($0, reference) }
                if hits.count > 1 { status = "ambiguous"; return }
                match = hits.first
            }
            guard let asset = match else { return }
            guard copyRecording(asset, to: file(drop.id + ".mov")) else { status = "partial"; return }
            var metadata = [String: Any]()
            if let date = asset.creationDate {
                metadata["date"] = formatter.string(from: date)
                metadata["capturedAt"] = ISO8601DateFormatter().string(from: date)
            }
            if let point = asset.location?.coordinate { metadata["gps"] = [point.latitude, point.longitude] }
            matches[drop.id] = metadata
        }
    }
    finish(status, matches)
}

@main
struct TripCutPhotos {
    static func main() {
        guard let data = try? Data(contentsOf: file("request.json")) else { exit(1) }
        let decoder = JSONDecoder()
        let browser = try? decoder.decode(BrowserRequest.self, from: data)
        let drops = (try? decoder.decode([Drop].self, from: data)) ?? []
        guard drops.allSatisfy({ $0.id.range(of: "^[0-9a-f]{16}$", options: .regularExpression) != nil }) else { exit(1) }
        if drops.isEmpty && browser == nil { finish("ok") }
        let app = NSApplication.shared
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            guard status == .authorized || status == .limited else { finish("denied") }
            DispatchQueue.global(qos: .userInitiated).async {
                if let browser { browser.run() }
                lookup(drops)
            }
        }
        app.run()
    }
}
