/* TypeScript type-checker core, shared by the browser worker (ts-worker.js) and the guides' QA script
   (~/Documents/Abhay/TypeScript-Learning-Guides/build/ts-check.js: keep both copies the same).

   __lpCreateTsChecker(ts, files, readExtra?) works on one virtual file at a time:
     files      { "/lib/lib.es5.d.ts": "...", "/node_modules/@types/react/index.d.ts": "..." }
     readExtra  optional (path) => string | undefined, for files outside `files` (QA reads real packages)

   A snippet may start with compiler options as comments, like the official playground:
     // @noUncheckedIndexedAccess: true */
(function (root) {
  "use strict";

  var DIRECTIVE = /^\s*\/\/\s*@(\w+)\s*:\s*(.+?)\s*$/;
  /** Syntax Sucrase cannot compile for the browser: decorators, namespaces, `using`, `accessor`. */
  var NEEDS_COMPILER = /^\s*@[A-Za-z_]\w*[\s(.]|^\s*(?:export\s+)?(?:declare\s+)?namespace\s+\w|^\s*(?:await\s+)?using\s+\w+\s*=|^\s*(?:static\s+|private\s+|public\s+)*accessor\s+\w/m;
  /** Noise that only appears because a package's own types are not loaded. */
  var UNTYPED_NOISE = { 7005: 1, 7006: 1, 7016: 1, 7031: 1, 7053: 1, 2347: 1, 18046: 1 };

  root.__lpNeedsTsCompiler = function (code) {
    return NEEDS_COMPILER.test(code);
  };

  root.__lpCreateTsChecker = function (ts, files, readExtra) {
    var BASE = {
      strict: true,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      moduleDetection: ts.ModuleDetectionKind.Force,
      jsx: ts.JsxEmit.ReactJSX,
      lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
      types: [],
      allowJs: true,
      skipLibCheck: true,
      resolveJsonModule: true,
    };
    var options = BASE;
    var current = { name: "/index.ts", text: "", version: 0 };
    var shims = { text: "", version: 0 };
    var SHIM = "/shims.d.ts";
    var extra = new Map();

    function read(path) {
      if (path === current.name) return current.text;
      if (path === SHIM) return shims.text;
      if (Object.prototype.hasOwnProperty.call(files, path)) return files[path];
      if (!readExtra) return undefined;
      if (!extra.has(path)) extra.set(path, readExtra(path));
      return extra.get(path);
    }

    var host = {
      getCompilationSettings: function () { return options; },
      getScriptFileNames: function () { return [current.name, SHIM]; },
      getScriptVersion: function (f) {
        return String(f === current.name ? current.version : f === SHIM ? shims.version : 1);
      },
      getScriptSnapshot: function (f) {
        var t = read(f);
        return t === undefined ? undefined : ts.ScriptSnapshot.fromString(t);
      },
      getCurrentDirectory: function () { return "/"; },
      getDefaultLibFileName: function (o) { return "/lib/" + ts.getDefaultLibFileName(o); },
      fileExists: function (f) { return read(f) !== undefined; },
      readFile: read,
      useCaseSensitiveFileNames: function () { return true; },
    };
    var service = ts.createLanguageService(host, ts.createDocumentRegistry());

    function readDirectives(code) {
      var raw = {};
      var any = false;
      var lines = code.split("\n");
      for (var i = 0; i < lines.length; i++) {
        var m = lines[i].match(DIRECTIVE);
        if (!m) {
          if (/^\s*(\/\/.*)?$/.test(lines[i])) continue;
          break;
        }
        var v = m[2];
        raw[m[1]] = v === "true" ? true : v === "false" ? false : m[1] === "lib" || m[1] === "types" ? v.split(/\s*,\s*/) : v;
        any = true;
      }
      if (!any) return {};
      var parsed = ts.convertCompilerOptionsFromJson(raw, "/").options;
      delete parsed.configFilePath;
      return parsed;
    }

    /** Declare packages without bundled types as `any`, so one missing import does not hide real mistakes. */
    function shimPackages(code) {
      var missing = [];
      ts.preProcessFile(code, true, true).importedFiles.forEach(function (f) {
        var name = f.fileName;
        if (/^[./]/.test(name) || missing.indexOf(name) !== -1) return;
        var found = ts.resolveModuleName(name, current.name, options, host).resolvedModule;
        if (!found) missing.push(name);
      });
      var text = ['declare module "*.css";']
        .concat(missing.map(function (n) { return "declare module " + JSON.stringify(n) + ";"; }))
        .join("\n");
      if (text !== shims.text) {
        shims.text = text;
        shims.version++;
      }
      return missing;
    }

    var FILE = { ts: "/index.ts", tsx: "/App.tsx", js: "/index.js", jsx: "/App.jsx" };
    var untyped = [];

    function open(code, lang) {
      var name = FILE[lang] || FILE.ts;
      if (name === current.name && code === current.text) return;
      current = { name: name, text: code, version: current.version + 1 };
      options = Object.assign({}, BASE, name.indexOf(".js") > 0 ? { checkJs: true } : null, readDirectives(code));
      untyped = shimPackages(code);
    }

    function flat(d) {
      return ts.flattenDiagnosticMessageText(d.messageText, "\n");
    }

    function lineOf(pos) {
      var before = current.text.slice(0, pos);
      var line = before.split("\n").length;
      return { line: line, column: pos - before.lastIndexOf("\n") };
    }

    function quickInfo(pos) {
      var q = service.getQuickInfoAtPosition(current.name, pos);
      if (!q) return null;
      return {
        from: q.textSpan.start,
        to: q.textSpan.start + q.textSpan.length,
        text: ts.displayPartsToString(q.displayParts),
        docs: ts.displayPartsToString(q.documentation),
      };
    }

    return {
      version: ts.version,

      check: function (code, lang) {
        open(code, lang);
        var list = service.getSyntacticDiagnostics(current.name);
        if (!list.length) list = service.getSemanticDiagnostics(current.name);
        var diagnostics = list
          .filter(function (d) { return !(untyped.length && UNTYPED_NOISE[d.code]); })
          .map(function (d) {
            var at = lineOf(d.start || 0);
            return {
              from: d.start || 0,
              to: (d.start || 0) + (d.length || 0),
              line: at.line,
              column: at.column,
              code: d.code,
              severity: d.category === ts.DiagnosticCategory.Error ? "error" : "warning",
              message: flat(d),
            };
          });
        // `// ^?` asks "what type is the thing above the caret?"
        var queries = [];
        var lines = code.split("\n");
        var offset = 0;
        var target = -1; // start offset of the last line that is not itself a query
        for (var i = 0; i < lines.length; i++) {
          var m = lines[i].match(/^(\s*\/\/\s*)\^\?/);
          if (m && target >= 0) {
            var info = quickInfo(target + m[1].length);
            queries.push({ line: i + 1, text: info ? info.text : "" });
          } else if (!/^\s*\/\//.test(lines[i])) target = offset;
          offset += lines[i].length + 1;
        }
        return { diagnostics: diagnostics, queries: queries, untyped: untyped };
      },

      hover: function (code, lang, pos) {
        open(code, lang);
        return quickInfo(pos);
      },

      complete: function (code, lang, pos) {
        open(code, lang);
        var c = service.getCompletionsAtPosition(current.name, pos, { includeCompletionsWithInsertText: false });
        if (!c) return [];
        var entries = c.entries.slice().sort(function (a, b) {
          return a.sortText < b.sortText ? -1 : a.sortText > b.sortText ? 1 : a.name < b.name ? -1 : 1;
        });
        return entries.slice(0, 1000).map(function (e) {
          return { label: e.name, kind: e.kind, sort: e.sortText };
        });
      },

      /** What the compiler writes: JavaScript with the types erased, and the .d.ts description. */
      emit: function (code, lang) {
        var file = lang === "tsx" ? "App.tsx" : "index.ts";
        var opts = Object.assign({}, BASE, { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve }, readDirectives(code));
        var js = ts.transpileModule(code, { fileName: file, compilerOptions: opts }).outputText;
        open(code, lang);
        var saved = options;
        options = Object.assign({}, options, { declaration: true, emitDeclarationOnly: true });
        var dts = "";
        try {
          service.getEmitOutput(current.name, true, true).outputFiles.forEach(function (f) {
            if (/\.d\.ts$/.test(f.name)) dts = f.text;
          });
        } finally {
          options = saved;
        }
        return { js: js, dts: dts };
      },

      /** Runnable JavaScript for syntax the light-weight compiler cannot handle. */
      transpile: function (code) {
        return ts.transpileModule(code, {
          fileName: "index.ts",
          compilerOptions: Object.assign({}, BASE, { target: ts.ScriptTarget.ES2022 }, readDirectives(code)),
        }).outputText;
      },
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
