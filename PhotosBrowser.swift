import AppKit
import Photos
import CoreLocation

// Each invocation handles one page or one selected asset. No library index
// persists outside Photos, and browsing never exports an original.
struct BrowserRequest: Decodable {
    let action: String
    var album, filter, from, through, asset: String?
    var offset: Int?
    var includeAlbums: Bool?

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

    private func thumbnail(_ asset: PHAsset) -> String {
        let options = PHImageRequestOptions()
        options.isSynchronous = true
        options.deliveryMode = .fastFormat
        options.resizeMode = .fast
        var jpeg = ""
        PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 256, height: 256),
            contentMode: .aspectFill, options: options) { image, _ in
            guard let cg = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
            jpeg = NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.78])?.base64EncodedString() ?? ""
        }
        return jpeg
    }

    func run() -> Never {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        if action == "import", let id = asset {
            format.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
            exportAsset(id, format)
        }
        guard action == "page", let start = offset, start >= 0 else { finish("invalid") }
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
           let end = Calendar.current.date(byAdding: .day, value: 1, to: date) {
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
                             "duration": item.duration, "thumbnail": thumbnail(item)])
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
        let resources = PHAssetResource.assetResources(for: item)
        let types: [PHAssetResourceType] = video ? [.fullSizeVideo, .video] : [.fullSizePhoto, .photo]
        guard let resource = types.compactMap({ type in resources.first { $0.type == type } }).first,
              copyResource(resource, to: file("media.input")) else { finish("unavailable") }
        let live = item.mediaSubtypes.contains(.photoLive)
        var row: [String: Any] = ["name": resource.originalFilename, "video": video, "live": live,
                                  "date": item.creationDate.map(format.string(from:)) ?? ""]
        if let point = item.location?.coordinate { row["gps"] = [point.latitude, point.longitude] }
        if live { row["recording"] = copyRecording(item, to: file("media.mov")) }
        finish("ok", row)
    }
}
