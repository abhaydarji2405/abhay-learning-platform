/* Node-style value formatter shared by the worker and the preview frame. Plain ES2020, no deps. */
(function (root) {
  "use strict";
  var MAX_DEPTH = 3;
  var MAX_ITEMS = 100;
  var MAX_STRING = 10000;

  function quote(s) {
    var q = s.indexOf("'") === -1 ? "'" : s.indexOf('"') === -1 ? '"' : "`";
    return q + s.replace(/\n/g, "\\n") + q;
  }

  function ctorName(v) {
    try {
      var p = Object.getPrototypeOf(v);
      if (p === null) return "[Object: null prototype]";
      var c = p && p.constructor;
      return c && c.name ? c.name : "";
    } catch (e) {
      return "";
    }
  }

  function keyStr(k) {
    if (typeof k === "symbol") return "[" + k.toString() + "]";
    return /^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k);
  }

  function fnStr(v) {
    var src = "";
    try {
      src = Function.prototype.toString.call(v);
    } catch (e) {}
    if (/^class[\s{]/.test(src)) {
      var ext = src.match(/^class\s+[\w$]*\s*extends\s+([\w$.]+)/);
      return "[class " + (v.name || "(anonymous)") + (ext ? " extends " + ext[1] : "") + "]";
    }
    var kind = /^async\s/.test(src) ? (/^async\s+function\s*\*/.test(src) ? "AsyncGeneratorFunction" : "AsyncFunction")
      : /^function\s*\*/.test(src) ? "GeneratorFunction" : "Function";
    return "[" + kind + (v.name ? ": " + v.name : " (anonymous)") + "]";
  }

  function inspect(v, depth, seen, top) {
    var t = typeof v;
    if (v === null) return "null";
    if (t === "undefined") return "undefined";
    if (t === "string") {
      var s = v.length > MAX_STRING ? v.slice(0, MAX_STRING) + "… " + (v.length - MAX_STRING) + " more chars" : v;
      return top ? s : quote(s);
    }
    if (t === "number") return Object.is(v, -0) ? "-0" : String(v);
    if (t === "bigint") return String(v) + "n";
    if (t === "boolean") return String(v);
    if (t === "symbol") return v.toString();
    if (t === "function") {
      var own = ownKeys(v).filter(function (k) {
        return k !== "prototype" && k !== "length" && k !== "name";
      });
      return own.length && depth < MAX_DEPTH ? fnStr(v) + " " + objBody(v, own, depth, seen) : fnStr(v);
    }
    if (typeof root !== "undefined" && v === root) return "[globalThis]";
    if (seen.indexOf(v) !== -1) return "[Circular]";

    if (v instanceof Error) {
      var head = (v.name || "Error") + (v.message ? ": " + v.message : "");
      var stack = String(v.stack || "")
        .split("\n")
        .filter(function (l) {
          return /^\s+at\s/.test(l) && !/runner\/|blob:|<anonymous>:\d+:\d+\)?$/.test(l) && !/eval at/.test(l);
        })
        .slice(0, 4)
        .join("\n");
      var cause = v.cause !== undefined ? " { [cause]: " + inspect(v.cause, depth + 1, seen.concat([v]), false) + " }" : "";
      return head + (stack ? "\n" + stack : "") + cause;
    }
    if (v instanceof Date) return isNaN(v) ? "Invalid Date" : v.toISOString();
    if (v instanceof RegExp) return String(v);
    if (typeof Promise !== "undefined" && v instanceof Promise) return "Promise { <pending|settled> }";
    if (typeof WeakMap !== "undefined" && v instanceof WeakMap) return "WeakMap { <items unknown> }";
    if (typeof WeakSet !== "undefined" && v instanceof WeakSet) return "WeakSet { <items unknown> }";
    if (typeof WeakRef !== "undefined" && v instanceof WeakRef) return "WeakRef { " + inspect(v.deref(), depth + 1, seen, false) + " }";
    if (typeof Node !== "undefined" && v instanceof Node) {
      if (v.nodeType === 1) {
        var el = "<" + v.tagName.toLowerCase();
        if (v.id) el += ' id="' + v.id + '"';
        if (v.className && typeof v.className === "string") el += ' class="' + v.className + '"';
        return el + ">";
      }
      if (v.nodeType === 3) return "#text " + quote(v.textContent || "");
      return "[" + (v.nodeName || "Node") + "]";
    }
    if (depth >= MAX_DEPTH) {
      if (Array.isArray(v)) return "[Array]";
      var n = ctorName(v);
      return "[" + (n && n !== "Object" ? n : "Object") + "]";
    }
    var nextSeen = seen.concat([v]);

    if (v instanceof Map) {
      var mi = [];
      var c1 = 0;
      v.forEach(function (val, key) {
        if (c1++ < MAX_ITEMS) mi.push(inspect(key, depth + 1, nextSeen, false) + " => " + inspect(val, depth + 1, nextSeen, false));
      });
      if (v.size > MAX_ITEMS) mi.push("... " + (v.size - MAX_ITEMS) + " more items");
      return "Map(" + v.size + ") " + wrap(mi, "{", "}");
    }
    if (v instanceof Set) {
      var si = [];
      var c2 = 0;
      v.forEach(function (val) {
        if (c2++ < MAX_ITEMS) si.push(inspect(val, depth + 1, nextSeen, false));
      });
      if (v.size > MAX_ITEMS) si.push("... " + (v.size - MAX_ITEMS) + " more items");
      return "Set(" + v.size + ") " + wrap(si, "{", "}");
    }
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      var arr = Array.prototype.slice.call(v, 0, MAX_ITEMS).map(function (x) {
        return inspect(x, depth + 1, nextSeen, false);
      });
      return ctorName(v) + "(" + v.length + ") " + wrap(arr, "[", "]");
    }
    if (Array.isArray(v)) {
      var items = [];
      var holes = 0;
      for (var i = 0; i < Math.min(v.length, MAX_ITEMS); i++) {
        if (!(i in v)) {
          holes++;
          continue;
        }
        if (holes) {
          items.push("<" + holes + " empty item" + (holes > 1 ? "s" : "") + ">");
          holes = 0;
        }
        items.push(inspect(v[i], depth + 1, nextSeen, false));
      }
      if (holes) items.push("<" + holes + " empty item" + (holes > 1 ? "s" : "") + ">");
      if (v.length > MAX_ITEMS) items.push("... " + (v.length - MAX_ITEMS) + " more items");
      var extra = ownKeys(v).filter(function (k) {
        return typeof k === "symbol" || !/^\d+$/.test(k);
      }).filter(function (k) { return k !== "length"; });
      extra.forEach(function (k) {
        items.push(keyStr(k) + ": " + inspect(v[k], depth + 1, nextSeen, false));
      });
      var name = ctorName(v);
      return (name && name !== "Array" ? name + "(" + v.length + ") " : "") + wrap(items, "[", "]");
    }
    if (typeof Symbol !== "undefined" && v[Symbol.toStringTag] === "Module") {
      return "[Module] " + objBody(v, ownKeys(v), depth, nextSeen);
    }
    var cn = ctorName(v);
    var keys = ownKeys(v);
    var body = objBody(v, keys, depth, nextSeen);
    var tag = "";
    try {
      tag = v[Symbol.toStringTag] && v[Symbol.toStringTag] !== cn ? " [" + v[Symbol.toStringTag] + "]" : "";
    } catch (e) {}
    if (cn === "Object" && !tag) return body;
    if (cn === "[Object: null prototype]") return cn + " " + body;
    return (cn || "Object") + tag + (keys.length ? " " + body : " {}");
  }

  function ownKeys(v) {
    try {
      return Object.keys(v).concat(
        Object.getOwnPropertySymbols(v).filter(function (s) {
          return Object.getOwnPropertyDescriptor(v, s).enumerable;
        })
      );
    } catch (e) {
      return [];
    }
  }

  function objBody(v, keys, depth, seen) {
    var out = [];
    for (var i = 0; i < keys.length && i < MAX_ITEMS; i++) {
      var k = keys[i];
      var d;
      try {
        d = Object.getOwnPropertyDescriptor(v, k);
      } catch (e) {}
      var val;
      if (d && (d.get || d.set)) val = d.get && d.set ? "[Getter/Setter]" : d.get ? "[Getter]" : "[Setter]";
      else {
        try {
          val = inspect(v[k], depth + 1, seen, false);
        } catch (e) {
          val = "[Thrown: " + (e && e.message) + "]";
        }
      }
      out.push(keyStr(k) + ": " + val);
    }
    if (keys.length > MAX_ITEMS) out.push("... " + (keys.length - MAX_ITEMS) + " more properties");
    return wrap(out, "{", "}");
  }

  function wrap(items, open, close) {
    if (!items.length) return open + close;
    var oneLine = open + " " + items.join(", ") + " " + close;
    if (oneLine.length <= 72 && oneLine.indexOf("\n") === -1) return oneLine;
    return open + "\n" + items.map(function (s) {
      return "  " + s.replace(/\n/g, "\n  ");
    }).join(",\n") + "\n" + close;
  }

  function formatArgs(args) {
    args = Array.prototype.slice.call(args);
    var out = [];
    if (typeof args[0] === "string" && /%[sdifoOjc%]/.test(args[0])) {
      var fmt = args.shift();
      fmt = fmt.replace(/%([sdifoOjc%])/g, function (m, f) {
        if (f === "%") return "%";
        if (!args.length) return m;
        var a = args.shift();
        if (f === "c") return "";
        if (f === "s") return typeof a === "string" ? a : inspect(a, 1, [], false);
        if (f === "d" || f === "i") return typeof a === "bigint" ? a + "n" : String(f === "i" ? parseInt(a, 10) : Number(a));
        if (f === "f") return String(parseFloat(a));
        return inspect(a, 0, [], false);
      });
      out.push(fmt);
    }
    for (var i = 0; i < args.length; i++) out.push(inspect(args[i], 0, [], true));
    return out.join(" ");
  }

  function table(data, columns) {
    if (data === null || typeof data !== "object") return formatArgs([data]);
    var rows = [];
    var cols = [];
    var hasValues = false;
    var entries = data instanceof Map ? Array.from(data.entries()) : Object.keys(data).map(function (k) { return [k, data[k]]; });
    entries.forEach(function (e) {
      var row = { "(index)": String(e[0]) };
      var val = e[1];
      if (val !== null && typeof val === "object") {
        Object.keys(val).forEach(function (k) {
          if (cols.indexOf(k) === -1) cols.push(k);
          row[k] = inspect(val[k], 2, [], false);
        });
      } else {
        hasValues = true;
        row.Values = inspect(val, 2, [], false);
      }
      rows.push(row);
    });
    if (columns) cols = columns;
    var header = ["(index)"].concat(cols, hasValues ? ["Values"] : []);
    var widths = header.map(function (h) {
      return rows.reduce(function (w, r) { return Math.max(w, String(r[h] === undefined ? "" : r[h]).length); }, h.length);
    });
    function line(l, m, r) {
      return l + widths.map(function (w) { return Array(w + 3).join("─"); }).join(m) + r;
    }
    function fmtRow(r) {
      return "│" + header.map(function (h, i) {
        var s = String(r[h] === undefined ? "" : r[h]);
        var pad = widths[i] - s.length;
        var left = Math.floor(pad / 2);
        return " " + Array(left + 1).join(" ") + s + Array(pad - left + 1).join(" ") + " ";
      }).join("│") + "│";
    }
    var headObj = {};
    header.forEach(function (h) { headObj[h] = h; });
    return [line("┌", "┬", "┐"), fmtRow(headObj), line("├", "┼", "┤")]
      .concat(rows.map(fmtRow), [line("└", "┴", "┘")])
      .join("\n");
  }

  root.__lpInspect = function (v) {
    return inspect(v, 0, [], false);
  };
  root.__lpFormatArgs = formatArgs;
  root.__lpTable = table;
})(typeof globalThis !== "undefined" ? globalThis : self);
