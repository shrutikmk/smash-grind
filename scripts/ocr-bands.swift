import AppKit
import Foundation
import Vision

// Read cropped stream frames and print `filename<TAB>text` for each.
// One line per image, including blanks, so the caller can map frame order to time.
let arguments = CommandLine.arguments
guard arguments.count >= 2 else {
    fputs("usage: ocr-bands <directory>\n", stderr)
    exit(1)
}

let directory = URL(fileURLWithPath: arguments[1], isDirectory: true)
let files = ((try? FileManager.default.contentsOfDirectory(
    at: directory,
    includingPropertiesForKeys: nil
)) ?? []).filter { url in
    ["jpg", "jpeg", "png"].contains(url.pathExtension.lowercased())
}.sorted { $0.lastPathComponent < $1.lastPathComponent }

for url in files {
    var line = ""
    if let image = NSImage(contentsOf: url),
       let tiff = image.tiffRepresentation,
       let bitmap = NSBitmapImageRep(data: tiff),
       let cgImage = bitmap.cgImage {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        request.recognitionLanguages = ["en-US"]
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        line = (request.results ?? [])
            .compactMap { $0.topCandidates(1).first?.string }
            .joined(separator: " ")
            .replacingOccurrences(of: "\t", with: " ")
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
    print("\(url.lastPathComponent)\t\(line)")
}
