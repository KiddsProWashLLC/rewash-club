import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ReWashBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// The web view the whole app lives in, with a few iPhone touches on top.
class ReWashBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let webView = webView else { return }
        // Swipe from the left edge goes back a screen, like any iPhone app.
        // The web app keeps real history entries for each screen (PR 44).
        // WebKit's own back/forward swipe is off: it also went FORWARD from
        // the right edge (where the Duo's side menu sits) and slid in a stale
        // picture of the page. Our own left-edge swipe only goes back.
        webView.allowsBackForwardNavigationGestures = false
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edgeSwipe(_:)))
        edge.edges = .left
        webView.addGestureRecognizer(edge)
        // An app doesn't pinch-zoom like a web page.
        webView.scrollView.minimumZoomScale = 1
        webView.scrollView.maximumZoomScale = 1
        webView.scrollView.bouncesZoom = false
        webView.isOpaque = true
        webView.backgroundColor = .white
        webView.scrollView.backgroundColor = .white
    }

    @objc private func edgeSwipe(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard gesture.state == .ended, let webView = webView, webView.canGoBack else { return }
        let moved = gesture.translation(in: webView).x
        let speed = gesture.velocity(in: webView).x
        if moved > 70 || speed > 600 {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            webView.goBack()
        }
    }

    // Opening or closing the Duo (or turning it) changes the screen size.
    // Snap back to 100% so the page fits the new screen instead of staying
    // zoomed or scrolled sideways.
    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in
            guard let scroll = self?.webView?.scrollView else { return }
            scroll.setZoomScale(1, animated: false)
            if scroll.contentOffset.x != 0 { scroll.contentOffset.x = 0 }
        }
    }
}
