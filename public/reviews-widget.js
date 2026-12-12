/* ReWash Club reviews widget.
   <div data-rewash-reviews="your-company"></div>
   <script src="https://app.rewashclub.com/reviews-widget.js" async></script>
   Puts the company's reviews (/reviews/<company>?embed=1) in an iframe that
   grows to fit. */
(function () {
  var script = document.currentScript;
  var base = (script && script.src ? new URL(script.src) : new URL("https://app.rewashclub.com")).origin;
  var frames = {};
  function mount(el) {
    if (el.getAttribute("data-rewash-mounted")) return;
    var slug = String(el.getAttribute("data-rewash-reviews") || "").replace(/[^a-z0-9-]/gi, "");
    if (!slug) return;
    el.setAttribute("data-rewash-mounted", "1");
    var f = document.createElement("iframe");
    f.src = base + "/reviews/" + encodeURIComponent(slug) + "?embed=1";
    f.title = "Customer reviews";
    f.loading = "lazy";
    f.style.cssText = "width:100%;border:0;display:block;height:360px;overflow:hidden;background:transparent";
    f.setAttribute("scrolling", "no");
    el.appendChild(f);
    (frames[slug] = frames[slug] || []).push(f);
  }
  window.addEventListener("message", function (e) {
    if (e.origin !== base || !e.data || e.data.type !== "rewash-reviews-height") return;
    (frames[e.data.slug] || []).forEach(function (f) {
      if (f.contentWindow === e.source) f.style.height = Math.max(80, Math.min(4000, Number(e.data.height) || 360)) + "px";
    });
  });
  function all() {
    var list = document.querySelectorAll("[data-rewash-reviews]");
    for (var i = 0; i < list.length; i++) mount(list[i]);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", all);
  else all();
})();
