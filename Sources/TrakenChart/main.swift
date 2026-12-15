import AppKit
import Foundation
import WebKit

private let pairsEndpoint = "http://api.traken-trade.ru/api/v1/pairs"
private let barsEndpoint = "http://klines.traken-trade.ru/api/v1/klines"
private let drawingsEndpoint = "http://api.traken-trade.ru/api/v1/drawing_elements"
private let clustersEndpoint = "http://bidasks.traken-trade.ru/api/v1/clusters"
private let xvBarsEndpoint = "http://bidasks.traken-trade.ru/api/v1/klines"
private let socketEndpoint = "ws://klines.traken-trade.ru/ws/"
private let clustersSocketEndpoint = "ws://bidasks.traken-trade.ru/ws/"

final class AppController: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKURLSchemeHandler {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var webDirectory: URL!
    private var socket: URLSessionWebSocketTask?
    private var socketGeneration = 0
    private var clustersSocket: URLSessionWebSocketTask?
    private var clustersSocketGeneration = 0
    private var selectedPair = 0
    private var selectedTimeframe = 0
    private var selectedRange = ""

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "native")
        configuration.setURLSchemeHandler(self, forURLScheme: "traken")
        configuration.websiteDataStore = .default()
        webView = WKWebView(frame: .zero, configuration: configuration)

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Traken Chart"
        window.minSize = NSSize(width: 650, height: 400)
        window.contentView = webView
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        let bundledWeb = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true)
        let fallbackWeb = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("web/dist", isDirectory: true)
        webDirectory = bundledWeb.flatMap { FileManager.default.fileExists(atPath: $0.path) ? $0 : nil } ?? fallbackWeb
        webView.load(URLRequest(url: URL(string: "traken://app/index.html")!))
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        socketGeneration += 1
        socket?.cancel(with: .goingAway, reason: nil)
        clustersSocketGeneration += 1
        clustersSocket?.cancel(with: .goingAway, reason: nil)
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "native")
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url,
              url.scheme == "traken", url.host == "app" else {
            urlSchemeTask.didFailWithError(NSError(domain: "TrakenChart", code: 400))
            return
        }
        let relativePath = url.path.drop(while: { $0 == "/" })
        let resource = webDirectory.appendingPathComponent(String(relativePath)).standardizedFileURL
        guard resource.path.hasPrefix(webDirectory.standardizedFileURL.path + "/"),
              let data = try? Data(contentsOf: resource) else {
            urlSchemeTask.didFailWithError(NSError(domain: "TrakenChart", code: 404))
            return
        }
        let mime: String
        switch resource.pathExtension.lowercased() {
        case "html": mime = "text/html"
        case "js": mime = "text/javascript"
        case "css": mime = "text/css"
        case "svg": mime = "image/svg+xml"
        default: mime = "application/octet-stream"
        }
        let response = URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: "utf-8")
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let type = body["type"] as? String else { return }
        let params = body["params"] as? [String: Any] ?? [:]
        switch type {
        case "pairs":
            request(id: id, urlString: pairsEndpoint)
        case "bars":
            guard let pairId = params["pairId"] as? Int,
                  let tf = params["tf"] as? Int,
                  let startTs = params["startTs"] as? Int,
                  let endTs = params["endTs"] as? Int,
                  pairId > 0, tf > 0 else {
                reply(id: id, error: "Некорректные параметры графика")
                return
            }
            var parts = URLComponents(string: barsEndpoint)!
            parts.queryItems = [
                URLQueryItem(name: "pairId", value: String(pairId)),
                URLQueryItem(name: "tf", value: String(tf)),
                URLQueryItem(name: "startTs", value: String(startTs)),
                URLQueryItem(name: "endTs", value: String(endTs)),
                URLQueryItem(name: "limit", value: "1000")
            ]
            request(id: id, urlString: parts.url!.absoluteString)
        case "drawingList":
            guard let pairId = params["pairId"] as? Int, pairId > 0 else {
                reply(id: id, error: "Некорректная пара")
                return
            }
            var parts = URLComponents(string: drawingsEndpoint)!
            parts.queryItems = [URLQueryItem(name: "pairId", value: String(pairId))]
            request(id: id, urlString: parts.url!.absoluteString)
        case "clusters":
            guard let pairId = params["pairId"] as? Int,
                  let tf = params["tf"] as? Int,
                  let startTs = params["startTs"] as? Int,
                  let endTs = params["endTs"] as? Int,
                  pairId > 0, tf == 5, startTs < endTs else {
                reply(id: id, error: "Некорректные параметры кластеров")
                return
            }
            var parts = URLComponents(string: clustersEndpoint)!
            parts.queryItems = [
                URLQueryItem(name: "pairId", value: String(pairId)),
                URLQueryItem(name: "tf", value: String(tf)),
                URLQueryItem(name: "startTs", value: String(startTs)),
                URLQueryItem(name: "endTs", value: String(endTs)),
                URLQueryItem(name: "limit", value: "10000"),
                URLQueryItem(name: "page", value: "1")
            ]
            request(id: id, urlString: parts.url!.absoluteString)
        case "xvBars", "xvClusters":
            guard let pairId = params["pairId"] as? Int,
                  let range = params["r"] as? String,
                  pairId > 0, !range.isEmpty, let rangeValue = Double(range),
                  rangeValue.isFinite, rangeValue > 0 else {
                reply(id: id, error: "Некорректные параметры XV")
                return
            }
            var parts = URLComponents(string: type == "xvBars" ? xvBarsEndpoint : clustersEndpoint)!
            parts.queryItems = [
                URLQueryItem(name: "type", value: "xv"),
                URLQueryItem(name: "pairId", value: String(pairId)),
                URLQueryItem(name: "r", value: range)
            ]
            for name in ["startTs", "endTs", "limit"] {
                if let value = params[name] as? Int, value > 0 {
                    parts.queryItems?.append(URLQueryItem(name: name, value: String(value)))
                }
            }
            request(id: id, urlString: parts.url!.absoluteString)
        case "drawingCreate":
            guard let values = params["values"] as? [String: Any] else {
                reply(id: id, error: "Нет данных рисунка")
                return
            }
            request(id: id, urlString: drawingsEndpoint, method: "POST", jsonBody: values)
        case "drawingUpdate", "drawingDelete":
            guard let rawId = params["id"],
                  let encodedId = String(describing: rawId).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
                  !encodedId.isEmpty else {
                reply(id: id, error: "Некорректный ID рисунка")
                return
            }
            let url = "\(drawingsEndpoint)/\(encodedId)"
            if type == "drawingDelete" {
                request(id: id, urlString: url, method: "DELETE")
            } else if let values = params["values"] as? [String: Any] {
                request(id: id, urlString: url, method: "PATCH", jsonBody: values)
            } else {
                reply(id: id, error: "Нет изменений рисунка")
            }
        case "subscribe":
            guard let pairId = params["pairId"] as? Int,
                  pairId > 0 else {
                reply(id: id, error: "Некорректная подписка")
                return
            }
            if params["mode"] as? String == "xv" {
                guard let range = params["r"] as? String,
                      let rangeValue = Double(range), rangeValue.isFinite,
                      rangeValue > 0 else {
                    reply(id: id, error: "Некорректный размер XV")
                    return
                }
                subscribeXv(pairId: pairId, range: range)
            } else if let tf = params["tf"] as? Int, tf > 0 {
                subscribe(pairId: pairId, tf: tf)
            } else {
                reply(id: id, error: "Некорректный таймфрейм")
                return
            }
            reply(id: id, data: ["ok": true])
        case "unsubscribe":
            stopSocket()
            reply(id: id, data: ["ok": true])
        default:
            reply(id: id, error: "Неизвестная команда")
        }
    }

    private func request(id: Int, urlString: String, method: String = "GET", jsonBody: [String: Any]? = nil) {
        guard let url = URL(string: urlString) else {
            reply(id: id, error: "Некорректный адрес API")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let jsonBody {
            guard let body = try? JSONSerialization.data(withJSONObject: jsonBody) else {
                reply(id: id, error: "Некорректные данные рисунка")
                return
            }
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            if let error {
                DispatchQueue.main.async { self?.reply(id: id, error: error.localizedDescription) }
                return
            }
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                DispatchQueue.main.async { self?.reply(id: id, error: "API вернул ошибку \(status)") }
                return
            }
            let value: Any
            if let data, !data.isEmpty {
                guard let parsed = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else {
                    DispatchQueue.main.async { self?.reply(id: id, error: "Некорректный ответ API") }
                    return
                }
                value = parsed
            } else {
                value = ["ok": true]
            }
            DispatchQueue.main.async { self?.reply(id: id, data: value) }
        }.resume()
    }

    private func reply(id: Int, data: Any? = nil, error: String? = nil) {
        var payload: [String: Any] = ["id": id]
        if let data { payload["data"] = data }
        if let error { payload["error"] = error }
        emit("nativeReply", payload)
    }

    private func emit(_ function: String, _ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.fragmentsAllowed]),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.\(function)(\(json))", completionHandler: nil)
    }

    private func stopSocket() {
        socketGeneration += 1
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        clustersSocketGeneration += 1
        clustersSocket?.cancel(with: .goingAway, reason: nil)
        clustersSocket = nil
    }

    private func subscribe(pairId: Int, tf: Int) {
        stopSocket()
        selectedPair = pairId
        selectedTimeframe = tf
        connectSocket(generation: socketGeneration)
        if tf == 5 { connectClustersSocket(generation: clustersSocketGeneration) }
    }

    private func subscribeXv(pairId: Int, range: String) {
        stopSocket()
        selectedPair = pairId
        selectedRange = range
        connectXvSocket(generation: clustersSocketGeneration)
    }

    private func connectSocket(generation: Int) {
        guard generation == socketGeneration, let url = URL(string: socketEndpoint) else { return }
        let task = URLSession.shared.webSocketTask(with: url)
        socket = task
        task.resume()
        let pairId = selectedPair
        let tf = selectedTimeframe
        let subscription = "{\"type\":\"subscribeKlinesByPairIdAndTf\",\"pairId\":\(pairId),\"tf\":\(tf)}"
        Task { [weak self] in
            do {
                try await task.send(.string(subscription))
                DispatchQueue.main.async { [weak self] in
                    guard self?.socketGeneration == generation else { return }
                    self?.emit("nativeConnection", ["connected": true])
                }
                while true {
                    let message = try await task.receive()
                    let text: String
                    switch message {
                    case .string(let value): text = value
                    case .data(let value): text = String(data: value, encoding: .utf8) ?? ""
                    @unknown default: continue
                    }
                    guard let data = text.data(using: .utf8),
                          let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          envelope["type"] as? String == "kline",
                          var bar = envelope["data"] as? [String: Any] else { continue }
                    bar["pairId"] = pairId
                    bar["tf"] = tf
                    let barPayload = bar
                    DispatchQueue.main.async { [weak self] in
                        guard self?.socketGeneration == generation else { return }
                        self?.emit("nativeBar", barPayload)
                    }
                }
            } catch {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.socketGeneration == generation else { return }
                    self.emit("nativeConnection", ["connected": false])
                    self.socket = nil
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                        self?.connectSocket(generation: generation)
                    }
                }
            }
        }
    }

    private func connectClustersSocket(generation: Int) {
        guard generation == clustersSocketGeneration,
              let url = URL(string: clustersSocketEndpoint) else { return }
        let task = URLSession.shared.webSocketTask(with: url)
        clustersSocket = task
        task.resume()
        let pairId = selectedPair
        let subscription = "{\"type\":\"subscribeBidasksByPairIdAndTf\",\"pairId\":\(pairId),\"tf\":5}"
        Task { [weak self] in
            do {
                try await task.send(.string(subscription))
                while true {
                    let message = try await task.receive()
                    let text: String
                    switch message {
                    case .string(let value): text = value
                    case .data(let value): text = String(data: value, encoding: .utf8) ?? ""
                    @unknown default: continue
                    }
                    guard let data = text.data(using: .utf8),
                          let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          envelope["type"] as? String == "bidasks",
                          let items = envelope["data"] as? [[String: Any]] else { continue }
                    let matching = items.filter {
                        ($0["pairId"] as? Int) == pairId && ($0["tf"] as? Int) == 5
                    }
                    guard !matching.isEmpty else { continue }
                    DispatchQueue.main.async { [weak self] in
                        guard self?.clustersSocketGeneration == generation else { return }
                        self?.emit("nativeClusters", ["pairId": pairId, "items": matching])
                    }
                }
            } catch {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.clustersSocketGeneration == generation else { return }
                    self.clustersSocket = nil
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                        self?.connectClustersSocket(generation: generation)
                    }
                }
            }
        }
    }

    private func connectXvSocket(generation: Int) {
        guard generation == clustersSocketGeneration,
              let url = URL(string: clustersSocketEndpoint) else { return }
        let task = URLSession.shared.webSocketTask(with: url)
        clustersSocket = task
        task.resume()
        let pairId = selectedPair
        let range = selectedRange
        Task { [weak self] in
            do {
                for type in ["subscribeXvByPairIdAndR", "subscribeXvClustersByPairIdAndR"] {
                    let subscription = try JSONSerialization.data(withJSONObject: [
                        "type": type, "pairId": pairId, "r": range
                    ])
                    try await task.send(.string(String(data: subscription, encoding: .utf8)!))
                }
                DispatchQueue.main.async { [weak self] in
                    guard self?.clustersSocketGeneration == generation else { return }
                    self?.emit("nativeConnection", ["connected": true])
                }
                while true {
                    let message = try await task.receive()
                    let text: String
                    switch message {
                    case .string(let value): text = value
                    case .data(let value): text = String(data: value, encoding: .utf8) ?? ""
                    @unknown default: continue
                    }
                    guard let data = text.data(using: .utf8),
                          let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let type = envelope["type"] as? String,
                          let items = envelope["data"] as? [[String: Any]] else { continue }
                    let matching = items.filter {
                        ($0["pairId"] as? Int) == pairId && String(describing: $0["r"] ?? "") == range
                    }
                    guard !matching.isEmpty else { continue }
                    DispatchQueue.main.async { [weak self] in
                        guard self?.clustersSocketGeneration == generation else { return }
                        switch type {
                        case "xv", "xvForming":
                            self?.emit("nativeXvBars", ["pairId": pairId, "r": range, "items": matching])
                        case "xvCluster", "xvClusterForming":
                            self?.emit("nativeXvClusters", ["pairId": pairId, "r": range, "items": matching])
                        default: break
                        }
                    }
                }
            } catch {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.clustersSocketGeneration == generation else { return }
                    self.emit("nativeConnection", ["connected": false])
                    self.clustersSocket = nil
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                        self?.connectXvSocket(generation: generation)
                    }
                }
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let controller = AppController()
app.delegate = controller
app.run()
