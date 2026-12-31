// Öffnet die Prüfseite in einem Fenster mit der WebKit-Technik von Safari, Ton ohne Antippen erlaubt.
//   swiftc fenster.swift -o fenster && ./fenster "http://127.0.0.1:8766/pruefung/?LOG=1"
import AppKit
import WebKit
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let setup = WKWebViewConfiguration()
setup.mediaTypesRequiringUserActionForPlayback = []
setup.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1000, height: 800), configuration: setup)
let window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
window.title = "Prüfung Dolmetscher"
window.contentView = web
window.makeKeyAndOrderFront(nil)
let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleDisplaySleepDisabled], reason: "Prüfung")
web.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
app.run()
