import UIKit

final class Delegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication, configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let config = UISceneConfiguration(name: nil, sessionRole: session.role)
    config.delegateClass = Scene.self
    return config
  }
}
final class Scene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(
    _ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions
  ) {
    guard let s = scene as? UIWindowScene else { return }
    let window = TraceWindow(windowScene: s)
    window.overrideUserInterfaceStyle = .dark
    window.rootViewController = Panel()
    self.window = window
    window.makeKeyAndVisible()
  }
}
final class TraceApplication: UIApplication {
  var entered = 0.0
  override func sendEvent(_ event: UIEvent) {
    if event.type == .touches { entered = CACurrentMediaTime() }
    super.sendEvent(event)
  }
}
final class TraceWindow: UIWindow {
  override func sendEvent(_ event: UIEvent) {
    guard event.type == .touches, let panel = rootViewController as? Panel,
      let touch = event.allTouches?.first
    else {
      super.sendEvent(event)
      return
    }
    let delivered = CACurrentMediaTime()
    let app = (UIApplication.shared as? TraceApplication)?.entered ?? 0
    let pt = touch.location(in: self)
    let phase = touch.phase.rawValue
    panel.contact(
      at: delivered, sampled: touch.timestamp, application: app, phase: phase, point: pt)
    let entry = CACurrentMediaTime()
    super.sendEvent(event)
    let finish = CACurrentMediaTime()
    panel.forwarding.append([Double(panel.seq), Double(phase), entry, finish])
    panel.didDispatch(at: finish, phase: phase)
  }
}
final class Panel: UIViewController {
  override var prefersStatusBarHidden: Bool { true }
  var run = 0
  var words = ["Day", "Week", "Month"]
  var starts = [0, 2]
  var recording = false
  var forwarding = [[Double]]()
  func mark() -> UIImage {
    UIGraphicsImageRenderer(size: CGSize(width: 24, height: 16)).image { _ in
      UIColor.white.setFill()
      for x in [5, 14] {
        UIBezierPath(roundedRect: CGRect(x: x, y: 1, width: 5, height: 14), cornerRadius: 1).fill()
      }
    }.withRenderingMode(.alwaysOriginal)
  }
  var controls = [UIControl]()
  var frames = [[Double]](), events = [[Double]](), actions = [[Double]](), cycles = [[Double]](),
    life = [[Double]]()
  var tags = [UIView]()
  var seq = 0
  var number = 0
  var index = 0
  var start = 0.0
  var end = 0.0
  var epoch = 0.0
  var held = false
  let receipt = UIView(frame: CGRect(x: 27, y: 133, width: 339, height: 6))
  let clock = CALayer()
  let pulse = CALayer()
  let ref = CABasicAnimation(keyPath: "position.x")
  var display: CADisplayLink?
  var update: UIUpdateLink?
  var lenses: [CALayer?] = []
  let path = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
  override func viewDidLoad() {
    super.viewDidLoad()
    let args = CommandLine.arguments
    if let i = args.firstIndex(of: "-caseID"), i + 1 < args.count { run = Int(args[i + 1]) ?? 0 }
    precondition((1...7).contains(run))
    words = ["Air", "Bus", "Rail"]
    starts = [1, 1]
    view.backgroundColor = UIColor(red: 28 / 255.0, green: 28 / 255.0, blue: 30 / 255.0, alpha: 1)
    frames.reserveCapacity(2800)
    cycles.reserveCapacity(4800)
    life.reserveCapacity(150)
    events.reserveCapacity(350)
    actions.reserveCapacity(90)
    for row in 0..<6 {
      let target: UIControl
      if row < 3 {
        let segment =
          row == 1
          ? UISegmentedControl(items: [mark(), mark(), mark()]) : UISegmentedControl(items: words)
        segment.selectedSegmentIndex = 1
        target = segment
      } else if row == 5 {
        let slider = UISlider()
        slider.value = 0.5
        target = slider
      } else {
        var cfg: UIButton.Configuration = row == 3 ? .plain() : .glass()
        cfg.baseForegroundColor = .white
        cfg.title = "Keep"
        target = UIButton(configuration: cfg)
      }
      target.accessibilityIdentifier = "row" + String(row)
      target.addTarget(self, action: #selector(activated(_:)), for: .touchDown)
      controls.append(target)
      view.addSubview(target)
    }
    receipt.backgroundColor = .black
    view.addSubview(receipt)
    for i in 0..<8 {
      let bar = UIView(frame: CGRect(x: 9 + 16 * i, y: 76, width: 16, height: 8))
      bar.backgroundColor = (160 + run) & (1 << i) == 0 ? .black : .white
      view.addSubview(bar)
    }
    for i in 0..<24 {
      let bar = UIView(frame: CGRect(x: 9 + 16 * i, y: 94, width: 16, height: 16))
      bar.backgroundColor = .black
      view.addSubview(bar)
      tags.append(bar)
    }
    clock.frame = CGRect(x: 38, y: 120, width: 6, height: 8)
    clock.backgroundColor = UIColor.white.cgColor
    view.layer.addSublayer(clock)
    pulse.frame = CGRect(x: 20, y: 826, width: 6, height: 6)
    pulse.backgroundColor = UIColor.white.cgColor
    view.layer.addSublayer(pulse)
    ref.duration = 0.32
    ref.fromValue = 23.0
    ref.toValue = 343.0
    ref.timingFunction = CAMediaTimingFunction(name: .linear)
    let link = CADisplayLink(target: self, selector: #selector(frame))
    link.add(to: .main, forMode: .common)
    display = link
    let u = UIUpdateLink(view: view)
    let phases: [UIUpdateActionPhase] = [
      .beforeEventDispatch, .afterEventDispatch, .beforeCADisplayLinkDispatch,
      .afterCADisplayLinkDispatch, .beforeCATransactionCommit, .afterCATransactionCommit,
      .afterUpdateComplete,
    ]
    for (i, phase) in phases.enumerated() {
      u.addAction(to: phase) { [weak self] _, info in self?.observe(i, info) }
    }
    u.isEnabled = true
    update = u
  }
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    for i in controls.indices {
      let c = controls[i]
      let cx = view.bounds.midX
      let y = CGFloat(200 + i * 112)
      if c is UISwitch {
        c.sizeToFit()
        c.center = CGPoint(x: cx, y: y)
      } else if c is UISegmentedControl {
        c.frame = CGRect(x: cx - 150, y: y - 16, width: 300, height: 32)
      } else {
        c.frame = CGRect(x: cx - 148, y: y - 22, width: 296, height: 44)
      }
    }
  }
  func findLens(_ v: UIView) -> CALayer? {
    if String(describing: type(of: v)).contains("LiquidLensView") { return v.layer }
    for child in v.subviews { if let hit = findLens(child) { return hit } }
    return nil
  }
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    lenses = controls.map { findLens($0) }
    epoch = CACurrentMediaTime()
    let a = CABasicAnimation(keyPath: "position.x")
    a.fromValue = 41.0
    a.toValue = 361.0
    a.duration = 1.6
    a.autoreverses = true
    a.timingFunction = CAMediaTimingFunction(name: .linear)
    a.repeatCount = .infinity
    a.beginTime = epoch
    clock.add(a, forKey: "clock")
  }
  @objc func activated(_ sender: UIControl) {
    actions.append([Double(seq), CACurrentMediaTime()])
  }
  func lensFields(_ event: Double, _ time: Double) -> [Double] {
    let observed = lenses.indices.contains(index) ? lenses[index] : nil
    let model = observed?.frame.width ?? -1
    let w = observed?.presentation()?.frame.width ?? -1
    let c = controls[index]
    return [
      Double(seq), time, event, Double(number), Double(model), Double(w), c.isTracking ? 1 : 0,
      c.isHighlighted ? 1 : 0,
    ]
  }
  func observe(_ i: Int, _ info: UIUpdateInfo) {
    let t = CACurrentMediaTime()
    if t - start > 0.36 && i != 0 && i != 5 { return }
    var observation = [
      Double(seq), Double(i), t, info.modelTime, info.completionDeadlineTime,
      info.estimatedPresentationTime, Double(number),
    ]
    if i == 5 && t - start <= 0.30 { observation += lensFields(5, t).suffix(4) }
    cycles.append(observation)
  }
  func contact(at t: Double, sampled: Double, application: Double, phase: Int, point: CGPoint) {
    guard [0, 1, 3, 4].contains(phase) else { return }
    var inserted = 0.0
    if phase == 0 {
      index = min(5, max(0, Int(((point.y - 200) / 112).rounded())))
      seq += 1
      start = t
      held = true
      recording = true
      pulse.add(ref, forKey: "touch")
      receipt.backgroundColor = .white
      inserted = CACurrentMediaTime()
    }
    if phase >= 3 {
      held = false
      end = t
      receipt.backgroundColor = .black
    }
    let info = UIUpdateInfo.current(for: view)
    let status = (controls[index] as? UISwitch)?.isOn ?? false
    let value = Double((controls[index] as? UISlider)?.value ?? 0)
    events.append([
      Double(seq), t, sampled, Double(point.x), Double(point.y), Double(phase), Double(number),
      application, inserted, info?.modelTime ?? 0, info?.estimatedPresentationTime ?? 0,
      Double(index), status ? 1 : 0, value,
      Double((controls[index] as? UISegmentedControl)?.selectedSegmentIndex ?? -1),
    ])
  }
  func didDispatch(at t: Double, phase: Int) {
    if phase == 0 || phase >= 3 { life.append(lensFields(Double(phase), t)) }
  }
  @objc func frame(_ link: CADisplayLink) {
    let t = CACurrentMediaTime()
    number += 1
    let mask = (number & 65535) | ((seq & 15) << 16) | (held ? 1 << 20 : 0) | (5 << 21)
    for (i, tag) in tags.enumerated() {
      tag.backgroundColor = mask & (1 << i) == 0 ? .black : .white
    }
    frames.append([
      Double(number), t, link.timestamp, link.targetTimestamp, Double(seq), held ? 1 : 0, 0, 0, 0,
      Double(events.count),
    ])
    if recording && !held && t - end > 0.73 {
      recording = false
      let boxes = controls.map {
        [$0.frame.minX, $0.frame.minY, $0.bounds.width, $0.bounds.height]
      }
      let info: [String: Any] = [
        "run": run, "forwarding": forwarding, "words": words, "starts": starts, "frames": frames,
        "events": events, "cycles": cycles, "dispatch": life, "actions": actions, "boxes": boxes,
        "epoch": epoch,
        "screen": [view.bounds.width, view.bounds.height, view.window?.screen.scale ?? 0],
      ]
      do {
        let data = try JSONSerialization.data(withJSONObject: info)
        try data.write(
          to: path.appendingPathComponent("run" + String(run) + ".json"), options: .atomic)
      } catch { print(error) }
    }
  }
}
