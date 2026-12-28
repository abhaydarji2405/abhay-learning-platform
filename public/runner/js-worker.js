/* Runs plain JavaScript in a dedicated worker so a runaway loop can be stopped by
   terminating the worker. Messages in:  {type:"run", code}, {type:"ping"}
   Messages out: {type:"console", level, text}, {type:"status", ...}, {type:"pong"} */
importScripts("./inspect.js", "./console-shim.js");

(function () {
  "use strict";
  var post = function (msg) {
    self.postMessage(msg);
  };
  self.__lpInstallConsole(function (level, text) {
    post({ type: "console", level: level, text: text });
  });

  // track pending timers so the UI can show "waiting for N timers"
  var active = new Set();
  var _setTimeout = self.setTimeout.bind(self);
  var _clearTimeout = self.clearTimeout.bind(self);
  var _setInterval = self.setInterval.bind(self);
  var _clearInterval = self.clearInterval.bind(self);
  var reportTimer = null;
  function report() {
    if (reportTimer) return;
    reportTimer = _setTimeout(function () {
      reportTimer = null;
      post({ type: "status", timers: active.size });
    }, 30);
  }
  self.setTimeout = function (fn, ms) {
    var args = Array.prototype.slice.call(arguments, 2);
    var id = _setTimeout(function () {
      active.delete(id);
      report();
      if (typeof fn === "function") fn.apply(self, args);
    }, ms);
    active.add(id);
    report();
    return id;
  };
  self.clearTimeout = function (id) {
    active.delete(id);
    report();
    _clearTimeout(id);
  };
  self.setInterval = function (fn, ms) {
    var args = Array.prototype.slice.call(arguments, 2);
    var id = _setInterval(function () {
      if (typeof fn === "function") fn.apply(self, args);
    }, ms);
    active.add(id);
    report();
    return id;
  };
  self.clearInterval = function (id) {
    active.delete(id);
    report();
    _clearInterval(id);
  };
  if (typeof self.setImmediate === "undefined") {
    // not a browser API; kept undefined on purpose so Node-only examples explain themselves
  }

  function hintFor(e) {
    var msg = String((e && e.message) || e);
    if (/\b(process|require|module|__dirname|setImmediate|Buffer) is not defined/.test(msg))
      return "This example uses a Node.js API. Run it locally with `node file.js`, or switch to a browser equivalent.";
    if (/\b(document|window|HTMLElement) is not defined/.test(msg))
      return "This code needs a page (DOM). Open it in the playground as HTML / CSS / JS.";
    return null;
  }

  function fail(e, prefix) {
    post({ type: "console", level: "error", text: (prefix || "") + self.__lpErrorText(e) });
    var hint = hintFor(e);
    if (hint) post({ type: "console", level: "hint", text: hint });
  }

  self.addEventListener("error", function (ev) {
    ev.preventDefault();
    fail(ev.error || ev.message, "Uncaught ");
  });
  self.addEventListener("unhandledrejection", function (ev) {
    ev.preventDefault();
    fail(ev.reason, "Uncaught (in promise) ");
  });

  function runModule(code, started) {
    var url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    return import(url)
      .then(function () {
        post({ type: "status", phase: "done", ms: performance.now() - started, mode: "module" });
      })
      .catch(function (e) {
        fail(e, "Uncaught ");
        post({ type: "status", phase: "done", ms: performance.now() - started, mode: "module", failed: true });
      })
      .finally(function () {
        URL.revokeObjectURL(url);
      });
  }

  self.onmessage = function (ev) {
    var data = ev.data || {};
    if (data.type === "ping") return post({ type: "pong" });
    if (data.type !== "run") return;
    var code = String(data.code || "");
    var started = performance.now();
    var forceModule = /^\s*(import|export)\s/m.test(code);
    if (!forceModule) {
      try {
        (0, eval)(code);
        post({ type: "status", phase: "done", ms: performance.now() - started, mode: "script" });
        return;
      } catch (e) {
        // Top-level await is a syntax error in a script, reported in many ways ("missing ) after argument list").
        // Nothing has run yet, so the code can simply start again as a module.
        if (e instanceof SyntaxError && (/\bawait\b/.test(code) || /await|import|export|module/i.test(e.message))) {
          return runModule(code, started);
        }
        fail(e, e instanceof SyntaxError ? "" : "Uncaught ");
        post({ type: "status", phase: "done", ms: performance.now() - started, mode: "script", failed: true });
        return;
      }
    }
    runModule(code, started);
  };
  post({ type: "ready" });
})();
