/* Loaded first inside the sandboxed preview frame. Forwards console output and errors
   to the parent page, and shows a friendly overlay for errors that stop rendering. */
(function () {
  "use strict";
  var me = document.currentScript;
  var runId = me && me.getAttribute("data-run");
  var target = (me && me.getAttribute("data-origin")) || "*";
  function send(msg) {
    msg.__lp = true;
    msg.runId = runId;
    try {
      parent.postMessage(msg, target);
    } catch (e) {
      parent.postMessage(msg, "*");
    }
  }
  window.__lpSend = send;
  window.__lpInstallConsole(function (level, text) {
    send({ type: "console", level: level, text: text });
  });

  function hintFor(e) {
    var msg = String((e && e.message) || e);
    if (/\b(process|require|module|__dirname|Buffer) is not defined/.test(msg))
      return "This example uses a Node.js API. Run it locally with `node file.js`.";
    if (/Failed to fetch dynamically imported module|Failed to resolve module specifier/.test(msg))
      return "A package could not be loaded. Check the import name, or your internet connection.";
    if (/Nothing to render/.test(msg)) return null;
    return null;
  }

  var overlay;
  window.__lpShowError = function (e) {
    if (!document.body) return;
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.setAttribute(
        "style",
        "position:fixed;inset:12px;z-index:2147483647;overflow:auto;border-radius:12px;padding:16px 18px;" +
          "background:rgba(127,29,29,.94);color:#fff;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;" +
          "white-space:pre-wrap;box-shadow:0 10px 30px rgba(0,0,0,.35)"
      );
      document.body.appendChild(overlay);
    }
    overlay.textContent = window.__lpErrorText(e);
  };

  window.__lpReport = function (e, prefix) {
    send({ type: "console", level: "error", text: (prefix || "") + window.__lpErrorText(e) });
    var hint = hintFor(e);
    if (hint) send({ type: "console", level: "hint", text: hint });
  };

  window.addEventListener("error", function (ev) {
    // script/module load failures arrive as resource errors without ev.error
    if (!ev.error && ev.target && ev.target !== window) return;
    window.__lpReport(ev.error || ev.message, "Uncaught ");
    window.__lpShowError(ev.error || ev.message);
  });
  window.addEventListener("unhandledrejection", function (ev) {
    window.__lpReport(ev.reason, "Uncaught (in promise) ");
  });

  window.__lpDone = function (extra) {
    send(Object.assign({ type: "status", phase: "done" }, extra || {}));
  };

  // links inside the preview should not navigate the sandbox away
  document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest && ev.target.closest("a[href]");
    if (!a) return;
    var href = a.getAttribute("href") || "";
    if (/^https?:/.test(href)) {
      ev.preventDefault();
      send({ type: "console", level: "info", text: "Link to " + href + " (external links are not opened from the preview)" });
    }
  });

  // report size so inline previews can grow to fit
  if (typeof ResizeObserver !== "undefined") {
    var ro = new ResizeObserver(function () {
      send({ type: "size", height: document.documentElement.scrollHeight });
    });
    document.addEventListener("DOMContentLoaded", function () {
      ro.observe(document.documentElement);
    });
  }
})();
