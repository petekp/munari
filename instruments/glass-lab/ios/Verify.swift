import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

struct Study: Decodable {
  struct Element: Decodable {
    let key: String
    let x, y, width, height: Int
  }
  let width, height, scale, cropHeight: Int
  let plate: String?
  let objects: [Element]
}
let config = try JSONDecoder().decode(
  Study.self, from: Data(contentsOf: URL(fileURLWithPath: "specimens.json")))
let width = config.width * config.scale
let height = config.height * config.scale
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let info = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
func require(_ ok: Bool, _ failure: String) {
  guard ok else {
    FileHandle.standardError.write(Data((failure + "\n").utf8))
    exit(1)
  }
}

func read(_ path: String) -> [UInt8] {
  let url = URL(fileURLWithPath: path + ".png")
  let source = CGImageSourceCreateWithURL(url as CFURL, nil)!
  let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
  require(image.width == width && image.height == height, "Wrong image size in " + path)
  var bytes = [UInt8](repeating: 0, count: width * height * 4)
  bytes.withUnsafeMutableBytes { raw in
    let context = CGContext(
      data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8,
      bytesPerRow: width * 4, space: space, bitmapInfo: info)!
    context.setBlendMode(.copy)
    context.interpolationQuality = .none
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  }
  return bytes
}
func save(_ bytes: [UInt8], _ path: String, rows: Int) {
  let data = Data(bytes)
  let provider = CGDataProvider(data: data as CFData)!
  let image = CGImage(
    width: width, height: rows, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
    space: space, bitmapInfo: CGBitmapInfo(rawValue: info), provider: provider, decode: nil,
    shouldInterpolate: false, intent: .defaultIntent)!
  let url = URL(fileURLWithPath: "crops/" + path + ".png")
  let file = CGImageDestinationCreateWithURL(
    url as CFURL, UTType.png.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(file, image, nil)
  precondition(CGImageDestinationFinalize(file))
}
let input = read("backdrop")
let screenshots = [
  "bare", "webbare", "control", "webcontrol", "glass", "web", "material", "webmaterial",
]
var captures = [String: [UInt8]]()
for name in screenshots { captures[name] = read(name) }
for item in config.objects {
  let rows = config.cropHeight * config.scale
  let start = (item.y * config.scale - rows / 2) * width * 4
  let range = start..<(start + rows * width * 4)
  func strip(_ name: String) -> [UInt8] { Array(captures[name]![range]) }
  let bare = strip("bare")
  let webbare = strip("webbare")
  let base = Array(input[range])
  require(bare == webbare && bare == base, "Backdrop differs in " + item.key)
  let control = strip("control")
  require(control == strip("webcontrol"), "Foreground differs in " + item.key)
  require(
    (control == bare) == (item.key == "capsule" || config.plate != nil),
    "Unexpected foreground in " + item.key)
  require(bare != strip("material") && bare != strip("webmaterial"), "No glass in " + item.key)
  let a = strip("glass")
  let b = strip("web")
  require(
    a != strip("control") && b != strip("webcontrol"), "Missing final lens in " + item.key)
  if config.plate == nil && item.key != "capsule" {
    require(a != strip("material") && b != strip("webmaterial"), "Missing symbols in " + item.key)
  }
  print("Matching backdrop and symbol pixels for", item.key)
  save(a, item.key + "-ios", rows: rows)
  save(b, item.key + "-munari", rows: rows)
  save(bare, item.key + "-background", rows: rows)
}
