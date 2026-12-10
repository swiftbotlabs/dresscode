// Dresscode "Complete the look on me" button for any product page.
// <script src="https://dresscode.swiftbotlab.workers.dev/widget.js" data-product="s-navy-blazer" async></script>
(function () {
  var s = document.currentScript; if (!s) return;
  var origin = new URL(s.src).origin, id = s.getAttribute("data-product");
  if (!/^[a-z0-9-]{3,40}$/.test(id || "")) return;
  var a = document.createElement("a");
  a.href = origin + "/?product=" + encodeURIComponent(id);
  a.target = "_blank"; a.rel = "noopener";
  a.textContent = "Complete the look on me";
  a.setAttribute("style", "display:inline-flex;align-items:center;gap:8px;min-height:46px;padding:0 20px;border-radius:999px;background:#c4552d;color:#fff;font:600 15px system-ui,sans-serif;text-decoration:none");
  var small = document.createElement("div");
  small.textContent = "See it on you with clothes you already own";
  small.setAttribute("style", "font:12px system-ui,sans-serif;color:#6f675e;margin-top:6px");
  var wrap = document.createElement("div"); wrap.appendChild(a); wrap.appendChild(small);
  s.parentNode.insertBefore(wrap, s.nextSibling);
})();
