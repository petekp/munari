import XCTest

final class Gesture: XCTestCase {
  @MainActor func testOne() throws { try run(1, [0, 0, 2, 1, 1, 0]) }
  @MainActor func testTwo() throws { try run(2, [3, 0, 0, 2, 1, 1]) }
  @MainActor func testThree() throws { try run(3, [4, 0, 0, 2, 1, 1]) }
  @MainActor func testFour() throws { try run(4, [5, 1, 1, 0, 0, 2]) }
  @MainActor func testFive() throws { try run(5, [1, 1, 0, 2, 0, 1]) }
  @MainActor func run(_ n: Int, _ rows: [Int]) throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-caseID", String(n)]
    app.launch()
    XCTAssertTrue(app.segmentedControls.firstMatch.waitForExistence(timeout: 12))
    let origin = app.coordinate(withNormalizedOffset: .zero)
    for i in rows {
      origin.withOffset(CGVector(dx: 201, dy: 200 + i * 112)).press(forDuration: 0.35)
      Thread.sleep(forTimeInterval: 1.03)
    }
    app.terminate()
  }
}
