// The computers Bonjour sees: worfy announces itself as `_worfy._tcp` (src/main/link/discovery.ts), with its id, name and protocol
// in the TXT record.
import Foundation
import Network

public struct Nearby: Equatable, Sendable {
  public let id: String
  public let name: String
  public let address: String
  public let version: Int?
}

public final class NearbyBrowser: @unchecked Sendable {
  private let queue = DispatchQueue(label: "worfy.link.nearby")
  private let tell: @Sendable ([Nearby]) -> Void
  private var browser: NWBrowser?
  private var services: Set<NWBrowser.Result> = []
  private var found: [NWEndpoint: Nearby] = [:]
  private var asking: [NWEndpoint: NWConnection] = [:]
  private var told: [Nearby]?
  /** Counts the starts: what an earlier one finds late is not told. */
  private var turn = 0

  public init(_ tell: @escaping @Sendable ([Nearby]) -> Void) { self.tell = tell }

  public func browse(_ on: Bool) {
    queue.async { [self] in
      turn += 1
      browser?.cancel()
      browser = nil
      for connection in asking.values { connection.cancel() }
      (services, found, asking, told) = ([], [:], [:], nil)
      guard on else { return }
      let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_worfy._tcp", domain: nil), using: NWParameters())
      browser.browseResultsChangedHandler = { [weak self] results, _ in
        guard let self else { return }
        services = results
        let here = Set(results.map(\.endpoint))
        found = found.filter { here.contains($0.key) }
        for service in results { resolve(service) }
        say()
      }
      browser.start(queue: queue)
      self.browser = browser
      again(turn)
    }
  }

  /** A worfy that was opened again has the same name and another port, and Bonjour does not say so by itself. */
  private func again(_ mine: Int) {
    queue.asyncAfter(deadline: .now() + 10) { [weak self] in
      guard let self, mine == turn else { return }
      for service in services { resolve(service) }
      again(mine)
    }
  }

  /** The address and the port of a service. Network.framework says them only of a connection, which is let go at once. */
  private func resolve(_ service: NWBrowser.Result) {
    guard asking[service.endpoint] == nil, case .bonjour(let record) = service.metadata, let id = record["id"], let name = record["name"] else { return }
    let parameters = NWParameters.tcp
    // worfy announces IPv4 only.
    (parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options)?.version = .v4
    let connection = NWConnection(to: service.endpoint, using: parameters)
    asking[service.endpoint] = connection
    let (mine, version) = (turn, record["proto"].flatMap(Int.init))
    connection.stateUpdateHandler = { [weak self] state in
      guard let self, mine == turn else { return connection.cancel() }
      switch state {
      case .ready:
        if case .hostPort(let host, let port)? = connection.currentPath?.remoteEndpoint {
          let plain = "\(host)".split(separator: "%")[0]
          found[service.endpoint] = Nearby(id: id, name: name, address: "\(plain):\(port.rawValue)", version: version)
        }
      case .waiting, .failed: found[service.endpoint] = nil
      default: return
      }
      connection.stateUpdateHandler = nil
      connection.cancel()
      asking[service.endpoint] = nil
      say()
    }
    connection.start(queue: queue)
  }

  private func say() {
    let now = found.values.sorted { ($0.name, $0.id) < ($1.name, $1.id) }
    if now == told { return }
    told = now
    tell(now)
  }
}

/** Says when the phone is in another network, or in none. */
public final class NetworkWatch {
  private let monitor = NWPathMonitor()

  public init(_ changed: @escaping @Sendable () -> Void) {
    var last: NWPath?
    monitor.pathUpdateHandler = { path in
      // The first one is the network the app was opened in.
      if let last, last != path { changed() }
      last = path
    }
    monitor.start(queue: DispatchQueue(label: "worfy.link.network"))
  }

  deinit { monitor.cancel() }
}
