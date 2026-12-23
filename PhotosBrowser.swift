import AppKit
import Photos
import AVFoundation
import CoreLocation

// Each invocation handles a page, a batch of references or a requested resource. No library index
// persists outside Photos, and browsing never exports an original.
struct BrowserRequest: Decodable {
    let action: String
    var album, filter, from, through, asset: String?
    var offset, pixels: Int?
    var tripZone, albumTitle: String?
    var assets, picks, skipped: [String]?
    var kind: String?
    var includeAlbums, network: Bool?
    // Seconds since 1970 and [latitude, longitude] of a saved GPS-only point.
    var time: Double?
    var place: [Double]?

    private func collections(_ source: PHFetchResult<PHCollection>) -> [[String: Any]] {
        var result = [[String: Any]]()
        source.enumerateObjects { item, _, _ in
            var row: [String: Any] = ["id": item.localIdentifier, "title": item.localizedTitle ?? "Untitled"]
            if let folder = item as? PHCollectionList {
                row["children"] = collections(PHCollection.fetchCollections(in: folder, options: nil))
            } else if !(item is PHAssetCollection) { return }
            result.append(row)
        }
        return result
    }

    private func preview(_ asset: PHAsset, size: Int, grid: Bool, online: Bool = false) -> (data: Data, pixels: Int)? {
        let options = PHImageRequestOptions()
        options.isSynchronous = true
        options.isNetworkAccessAllowed = online
        let target = CGSize(width: size, height: size)
        var jpeg: Data?
        var pixels = 0
        // Prefer a sharp local rendition. An iCloud-only asset may only have
        // a smaller cached thumbnail while offline.
        for highQuality in online ? [true] : [true, false] {
            options.deliveryMode = highQuality ? .highQualityFormat : .fastFormat
            options.resizeMode = highQuality ? .exact : .fast
            PHImageManager.default().requestImage(for: asset, targetSize: target,
                contentMode: grid ? .aspectFill : .aspectFit, options: options) { image, info in
                if online && (info?[PHImageResultIsDegradedKey] as? Bool == true || info?[PHImageErrorKey] != nil) { return }
                guard let cg = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
                pixels = max(cg.width, cg.height)
                jpeg = NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.91])
            }
            if jpeg != nil { break }
        }
        return jpeg.map { ($0, pixels) }
    }

    private func batch(_ ids: [String], _ format: DateFormatter) -> Never {
        guard ids.count <= 256 else { finish("invalid") }
        var rows = [String: Any]()
        let utc = ISO8601DateFormatter()
        let result = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
        result.enumerateObjects { item, _, _ in
            autoreleasepool {
                guard !item.isHidden, let index = ids.firstIndex(of: item.localIdentifier) else { return }
                var row: [String: Any] = ["date": item.creationDate.map(format.string(from:)) ?? ""]
                if let date = item.creationDate { row["capturedAt"] = utc.string(from: date) }
                if let point = item.location?.coordinate { row["gps"] = [point.latitude, point.longitude] }
                if action == "review" {
                    row["video"] = item.mediaType == .video
                    row["duration"] = item.duration
                    row["live"] = item.mediaSubtypes.contains(.photoLive)
                    row["favorite"] = item.isFavorite
                }
                if action == "contact" {
                    let size = ids.count == 1 ? min(1800, pixels ?? 512) : 512
                    let result = preview(item, size: max(256, size), grid: false, online: network == true)
                    row["thumbnail"] = result?.data.base64EncodedString() ?? ""
                    row["pixels"] = result?.pixels ?? 0
                }
                if action == "upgrade" {
                    guard let result = preview(item, size: 1280, grid: false, online: true),
                          (try? result.data.write(to: file("\(index).jpg"))) != nil else { return }
                }
                if action == "link" {
                    guard let jpeg = preview(item, size: 1280, grid: false)
                            ?? preview(item, size: 1280, grid: false, online: true),
                          (try? jpeg.data.write(to: file("\(index).jpg"))) != nil else { return }
                    let video = item.mediaType == .video
                    row["video"] = video
                    row["duration"] = item.duration
                    row["linkedLive"] = item.mediaSubtypes.contains(.photoLive)
                    row["name"] = PHAssetResource.assetResources(for: item).first {
                        $0.type == (video ? .video : .photo)
                    }?.originalFilename ?? (video ? "Video" : "Photo")
                }
                rows[String(index)] = row
            }
        }
        finish("ok", rows)
    }

    // Find the items behind a saved time and place. Projects never store an
    // identifier for GPS-only points. A burst can share both.
    private func moment(_ format: DateFormatter) -> Never {
        guard let time, let place, place.count == 2 else { finish("invalid") }
        let utc = ISO8601DateFormatter()
        let start = Date(timeIntervalSince1970: time), second = utc.string(from: start)
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        options.predicate = NSPredicate(format: "creationDate >= %@ AND creationDate < %@",
            start.addingTimeInterval(-1) as NSDate, start.addingTimeInterval(2) as NSDate)
        var rows = [[String: Any]]()
        PHAsset.fetchAssets(with: options).enumerateObjects { item, _, stop in
            autoreleasepool {
                // Saved times have whole seconds.
                guard !item.isHidden, let date = item.creationDate, utc.string(from: date) == second,
                      let point = item.location?.coordinate,
                      abs(point.latitude - place[0]) < 1e-6, abs(point.longitude - place[1]) < 1e-6 else { return }
                var image = preview(item, size: 1600, grid: false)
                if (image?.pixels ?? 0) < 1000 { image = preview(item, size: 1600, grid: false, online: true) ?? image }
                rows.append(["id": item.localIdentifier, "date": format.string(from: date), "capturedAt": second,
                             "gps": [point.latitude, point.longitude], "video": item.mediaType == .video,
                             "live": item.mediaSubtypes.contains(.photoLive), "duration": item.duration,
                             "favorite": item.isFavorite, "thumbnail": image?.data.base64EncodedString() ?? ""])
                if rows.count == 12 { stop.pointee = true }
            }
        }
        finish("ok", ["rows": rows])
    }

    private func videoPreview(_ item: PHAsset) -> Never {
        let done = DispatchSemaphore(value: 0)
        var success = false
        let options = PHVideoRequestOptions()
        options.isNetworkAccessAllowed = true
        options.deliveryMode = .mediumQualityFormat
        PHImageManager.default().requestExportSession(forVideo: item, options: options,
            exportPreset: AVAssetExportPreset1280x720) { session, _ in
            guard let session else { done.signal(); return }
            session.outputURL = file("media.mov")
            session.outputFileType = .mov
            session.exportAsynchronously {
                success = session.status == .completed
                done.signal()
            }
        }
        finish(done.wait(timeout: .now() + 270) == .success && success ? "ok" : "unavailable")
    }

    private func albumTitles() -> [String] {
        var titles = [String]()
        PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
            .enumerateObjects { album, _, _ in
                if let title = album.localizedTitle {
                    titles.append(title.trimmingCharacters(in: .whitespacesAndNewlines))
                }
            }
        return titles
    }

    // Resolve every pick before asking PhotoKit to create anything. Fetch order is
    // unspecified, so rebuild the selection in the order shown in review.
    private func createAlbum() -> Never {
        guard let title = albumTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty
        else { finish("invalid") }
        let groups: [(String, [String])]
        if let assets, picks == nil, skipped == nil {
            groups = [(title, assets)]
        } else if let picks, let skipped, assets == nil {
            groups = [(title, picks), (title + " – Skipped", skipped)]
        } else { finish("invalid") }
        let ids = groups.flatMap { $0.1 }
        guard groups.allSatisfy({ !$0.1.isEmpty }), Set(ids).count == ids.count else { finish("invalid") }
        let result = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
        var byID = [String: PHAsset]()
        result.enumerateObjects { item, _, _ in
            if !item.isHidden { byID[item.localIdentifier] = item }
        }
        guard byID.count == ids.count else { finish("missing") }
        let albums = groups.map { name, group in (name, group.compactMap { byID[$0] }) }
        // The user may have left the dialog open while another album was created.
        let titles = albumTitles()
        let requested = Set(groups.map { $0.0.lowercased() })
        if titles.contains(where: { requested.contains($0.lowercased()) }) {
            finish("duplicate", ["titles": titles])
        }
        do {
            try PHPhotoLibrary.shared().performChangesAndWait {
                for (name, items) in albums {
                    let album = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: name)
                    album.addAssets(items as NSArray)
                }
            }
        } catch { finish("failed") }
        finish("ok", ["count": ids.count])
    }

    func run() -> Never {
        if action == "albumTitles" { finish("ok", ["titles": albumTitles()]) }
        if action == "createAlbum" { createAlbum() }
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        if ["link", "metadata", "review", "contact", "upgrade"].contains(action), let ids = assets {
            format.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
            batch(ids, format)
        }
        if action == "moment" {
            format.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
            moment(format)
        }
        if (action == "import" || action == "resolve"), let id = asset {
            format.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
            exportAsset(id, format)
        }
        guard action == "page", let start = offset, start >= 0 else { finish("invalid") }
        var calendar = Calendar(identifier: .gregorian)
        if let zone = tripZone.flatMap(TimeZone.init(identifier:)) {
            format.timeZone = zone
            calendar.timeZone = zone
        }
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        var predicates = [NSPredicate]()
        switch filter {
        case "favorites": predicates.append(NSPredicate(format: "favorite == YES"))
        case "videos": predicates.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.video.rawValue))
        case "live": predicates.append(NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoLive.rawValue))
        case "all": break
        default: finish("invalid")
        }
        if let date = format.date(from: from ?? "") {
            predicates.append(NSPredicate(format: "creationDate >= %@", date as NSDate))
        }
        if let date = format.date(from: through ?? ""),
           let end = calendar.date(byAdding: .day, value: 1, to: date) {
            predicates.append(NSPredicate(format: "creationDate < %@", end as NSDate))
        }
        if !predicates.isEmpty { options.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: predicates) }
        let assets: PHFetchResult<PHAsset>
        if let album, !album.isEmpty {
            guard let collection = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [album], options: nil).firstObject
                else { finish("missing") }
            assets = PHAsset.fetchAssets(in: collection, options: options)
        } else {
            assets = PHAsset.fetchAssets(with: options)
        }
        var rows = [[String: Any]]()
        let end = min(assets.count, min(start, assets.count) + 48)
        for index in min(start, end)..<end {
            autoreleasepool {
                let item = assets.object(at: index)
                rows.append(["id": item.localIdentifier, "date": item.creationDate.map(format.string(from:)) ?? "",
                             "favorite": item.isFavorite, "live": item.mediaSubtypes.contains(.photoLive),
                             "duration": item.duration, "thumbnail": preview(item, size: min(768, max(384, pixels ?? 512)), grid: true)?.data.base64EncodedString() ?? ""])
            }
        }
        var page: [String: Any] = ["rows": rows, "total": assets.count, "next": end]
        if includeAlbums == true {
            page["albums"] = collections(PHCollectionList.fetchTopLevelUserCollections(with: nil))
        }
        finish("ok", page)
    }

    private func exportAsset(_ id: String, _ format: DateFormatter) -> Never {
        guard let item = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject,
              !item.isHidden, item.mediaType == .image || item.mediaType == .video else { finish("missing") }
        let video = item.mediaType == .video
        if action == "resolve" {
            if kind == "live" {
                finish(copyRecording(item, to: file("media.mov")) ? "ok" : "unavailable")
            }
            if kind == "proxy" && video { videoPreview(item) }
            guard kind == (video ? "video" : "photo") else { finish("missing") }
        }
        let resources = PHAssetResource.assetResources(for: item)
        let types: [PHAssetResourceType] = video ? [.fullSizeVideo, .video] : [.fullSizePhoto, .photo]
        guard let resource = types.compactMap({ type in resources.first { $0.type == type } }).first,
              copyResource(resource, to: file("media.input")) else { finish("unavailable") }
        if action == "resolve" { finish("ok") }
        let live = item.mediaSubtypes.contains(.photoLive)
        var row: [String: Any] = ["name": resource.originalFilename, "video": video, "live": live,
                                  "date": item.creationDate.map(format.string(from:)) ?? ""]
        if let date = item.creationDate { row["capturedAt"] = ISO8601DateFormatter().string(from: date) }
        if let point = item.location?.coordinate { row["gps"] = [point.latitude, point.longitude] }
        if live { row["recording"] = copyRecording(item, to: file("media.mov")) }
        finish("ok", row)
    }
}
