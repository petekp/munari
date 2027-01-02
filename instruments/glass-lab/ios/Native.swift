import SwiftUI

struct Sample: Decodable, Identifiable {
  var id: String { key }
  let key: String
  let x, y, width, height: CGFloat
  let ios: String
}
struct Study: Decodable {
  let width, height, scale: CGFloat
  let objects: [Sample]
}

func resource(_ name: String) -> URL {
  guard let file = Bundle.main.url(forResource: name, withExtension: nil) else {
    fatalError("Missing " + name)
  }
  return file
}
func image(_ name: String, scale: CGFloat) -> Image {
  guard let decoded = UIImage(contentsOfFile: resource(name).path)?.cgImage else {
    fatalError(name)
  }
  return Image(decorative: decoded, scale: scale, orientation: .up).interpolation(.none)
}

struct Element: View {
  let sample: Sample
  var body: some View {
    let shape = Color.clear.frame(width: sample.width, height: sample.height)
    switch (sample.width == sample.height, sample.ios) {
    case (false, "Clear"): shape.glassEffect(.clear, in: Capsule())
    case (true, "Clear"): shape.glassEffect(.clear.interactive(), in: Circle())
    case (_, "Regular"): shape.glassEffect(.regular, in: Capsule())
    default: fatalError(sample.key)
    }
  }
}

struct Board: View {
  let study: Study
  let mode: String
  @Environment(\.scenePhase) var phase
  var body: some View {
    GeometryReader { proxy in
      ZStack(alignment: .topLeading) {
        image("backdrop.png", scale: study.scale)
        if mode == "glass" || mode == "material" {
          ForEach(study.objects) { sample in
            Element(sample: sample).position(x: sample.x, y: sample.y)
          }
        }
        if mode == "glass" || mode == "control" { image("symbols.png", scale: study.scale) }
      }
      .frame(width: study.width, height: study.height)
      .task(id: phase) {
        guard phase == .active else { return }
        let display = proxy.size
        guard display.width == study.width, display.height == study.height else {
          fatalError("Mismatched screen size")
        }
        let info =
          "mode=\(mode) size=\(display) phase=\(phase) reduceTransparency=\(UIAccessibility.isReduceTransparencyEnabled)"
        let key = ProcessInfo.processInfo.environment["GLASS_KEY"] ?? mode
        do {
          try info.write(
            to: URL.documentsDirectory.appending(path: key + ".ready"), atomically: true,
            encoding: .utf8)
        } catch { fatalError(error.localizedDescription) }
      }
    }
    .ignoresSafeArea()
    .preferredColorScheme(.dark)
    .statusBarHidden()
    .persistentSystemOverlays(.hidden)
  }
}

@main
struct GlassReference: App {
  let study: Study
  init() {
    do {
      study = try JSONDecoder().decode(
        Study.self, from: Data(contentsOf: resource("specimens.json")))
    } catch { fatalError(error.localizedDescription) }
  }
  var body: some Scene {
    WindowGroup {
      Board(study: study, mode: ProcessInfo.processInfo.environment["GLASS_CAPTURE"] ?? "glass")
    }
  }
}
