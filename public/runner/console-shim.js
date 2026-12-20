/* Installs a console that forwards formatted lines through `post(level, text)`,
   plus in-memory localStorage/sessionStorage where the real ones are unavailable. */
(function (root) {
  "use strict";

  function MemoryStorage() {
    var data = new Map();
    var api = {
      getItem: function (k) { k = String(k); return data.has(k) ? data.get(k) : null; },
      setItem: function (k, v) { data.set(String(k), String(v)); },
      removeItem: function (k) { data.delete(String(k)); },
      clear: function () { data.clear(); },
      key: function (i) { return Array.from(data.keys())[i] === undefined ? null : Array.from(data.keys())[i]; },
    };
    Object.defineProperty(api, "length", { get: function () { return data.size; } });
    return api;
  }

  function ensureStorage(name) {
    var ok = false;
    try {
      ok = !!root[name] && typeof root[name].getItem === "function";
      if (ok) root[name].getItem("__probe");
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      try {
        Object.defineProperty(root, name, { value: MemoryStorage(), configurable: true, writable: true });
      } catch (e) {}
    }
  }

  root.__lpInstallConsole = function (post) {
    ensureStorage("localStorage");
    ensureStorage("sessionStorage");
    var depth = 0;
    var counts = {};
    var timers = {};
    var fmt = root.__lpFormatArgs;
    function emit(level, text) {
      post(level, depth ? text.replace(/^/gm, Array(depth * 2 + 1).join(" ")) : text);
    }
    var c = {
      log: function () { emit("log", fmt(arguments)); },
      info: function () { emit("info", fmt(arguments)); },
      debug: function () { emit("debug", fmt(arguments)); },
      warn: function () { emit("warn", fmt(arguments)); },
      error: function () { emit("error", fmt(arguments)); },
      dir: function (v) { emit("log", root.__lpInspect(v)); },
      dirxml: function () { emit("log", fmt(arguments)); },
      table: function (d, cols) { emit("log", root.__lpTable(d, cols)); },
      group: function () { if (arguments.length) emit("group", fmt(arguments)); depth++; },
      groupCollapsed: function () { if (arguments.length) emit("group", fmt(arguments)); depth++; },
      groupEnd: function () { depth = Math.max(0, depth - 1); },
      time: function (l) { timers[l === undefined ? "default" : l] = performance.now(); },
      timeLog: function (l) {
        l = l === undefined ? "default" : l;
        if (timers[l] !== undefined) emit("log", l + ": " + (performance.now() - timers[l]).toFixed(3) + " ms");
      },
      timeEnd: function (l) {
        l = l === undefined ? "default" : l;
        if (timers[l] !== undefined) {
          emit("log", l + ": " + (performance.now() - timers[l]).toFixed(3) + " ms");
          delete timers[l];
        }
      },
      count: function (l) {
        l = l === undefined ? "default" : l;
        counts[l] = (counts[l] || 0) + 1;
        emit("log", l + ": " + counts[l]);
      },
      countReset: function (l) { counts[l === undefined ? "default" : l] = 0; },
      assert: function (cond) {
        if (!cond) {
          var rest = Array.prototype.slice.call(arguments, 1);
          emit("error", "Assertion failed" + (rest.length ? ": " + fmt(rest) : ""));
        }
      },
      trace: function () { emit("info", "Trace" + (arguments.length ? ": " + fmt(arguments) : "")); },
      clear: function () { post("clear", ""); },
    };
    var target = root.console || {};
    Object.keys(c).forEach(function (k) {
      try {
        target[k] = c[k];
      } catch (e) {}
    });
    return c;
  };

  root.__lpErrorText = function (e) {
    if (e && typeof e === "object" && "message" in e) {
      var line = "";
      var m = String(e.stack || "").match(/(?:<anonymous>|blob:[^)\s]*|eval[^)]*?):(\d+):(\d+)/);
      if (m) line = " (line " + m[1] + ")";
      return root.__lpInspect(e).split("\n")[0] + line + (e.cause !== undefined ? "\n  [cause]: " + root.__lpInspect(e.cause) : "");
    }
    return "Uncaught " + root.__lpInspect(e);
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
