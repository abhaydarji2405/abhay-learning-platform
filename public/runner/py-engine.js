// Runs Python scripts in Pyodide (CPython compiled to WebAssembly). Shared by the website's worker
// (py-worker.js) and by the QA script of the books, so both show the same output.
const BOOT = `
import sys as _sys, os as _os, builtins as _b, linecache as _lc, traceback as _tb, shutil as _sh, ast as _ast, asyncio as _aio

_base_modules = set(_sys.modules)

def _lp_input(prompt=""):
    raise EOFError("input() needs a terminal. Run this script on your computer, or put a value in the code.")

def _lp_trim(te):
    # keep the reader's own lines; frames inside the standard library only confuse
    if te is None:
        return
    te.stack = _tb.StackSummary.from_list([f for f in te.stack if f.filename == "main.py"])
    _lp_trim(te.__cause__)
    _lp_trim(te.__context__)
    for sub in getattr(te, "exceptions", None) or []:
        _lp_trim(sub)

def _lp_error(e):
    te = _tb.TracebackException.from_exception(e)
    _lp_trim(te)
    return "".join(te.format()).rstrip()

class _LpAwaitRun(_ast.NodeTransformer):
    # asyncio.run(main()) -> await main(), for browsers that cannot pause WebAssembly
    def visit_FunctionDef(self, node):
        return node
    visit_AsyncFunctionDef = visit_ClassDef = visit_Lambda = visit_FunctionDef
    def visit_Call(self, node):
        self.generic_visit(node)
        f = node.func
        if isinstance(f, _ast.Attribute) and f.attr == "run" and isinstance(f.value, _ast.Name) and f.value.id == "asyncio" and node.args:
            return _ast.copy_location(_ast.Await(node.args[0]), node)
        return node

def _lp_patch_sleep():
    # where WebAssembly can pause, Pyodide's time.sleep() lets other tasks run; in real Python it blocks the event loop
    import time as _t
    sleep = _t.sleep
    def blocking(seconds):
        try:
            task = _aio.current_task()
        except RuntimeError:
            task = None
        if task is None or getattr(task.get_coro(), "__name__", "") == "_lp_run":
            return sleep(seconds)
        if seconds < 0:
            raise ValueError("sleep length must be non-negative")
        end = _t.perf_counter() + seconds
        while _t.perf_counter() < end:
            pass
    blocking.__name__ = blocking.__qualname__ = "sleep"
    _t.sleep = blocking

_lp_patch_sleep()

def _lp_can_pause():
    try:
        from pyodide.ffi import can_run_sync
        return can_run_sync()
    except Exception:
        return False

def _lp_reset():
    # one interpreter runs many scripts: undo what a script may have changed for everybody
    log = _sys.modules.get("logging")
    if log:
        for h in list(log.root.handlers):
            log.root.removeHandler(h)
        log.root.setLevel(log.WARNING)
        log.root.filters.clear()
        log.root.manager.loggerDict.clear()
        log.disable(log.NOTSET)
    if "decimal" in _sys.modules:
        _sys.modules["decimal"].setcontext(_sys.modules["decimal"].Context())
    if "random" in _sys.modules:
        _sys.modules["random"].seed()
    if "tracemalloc" in _sys.modules:
        _sys.modules["tracemalloc"].stop()

async def _lp_run(src):
    _lp_reset()
    work = "/home/pyodide/work"
    _os.chdir("/")
    _sh.rmtree(work, ignore_errors=True)
    _os.makedirs(work)
    _os.chdir(work)
    for name in [m for m in _sys.modules if m not in _base_modules and getattr(_sys.modules[m], "__file__", None) and str(_sys.modules[m].__file__).startswith(work)]:
        del _sys.modules[name]
    if work not in _sys.path:
        _sys.path.insert(0, work)
    _b.input = _lp_input
    _sys.argv = ["main.py"]
    _lc.cache["main.py"] = (len(src), None, [l + "\\n" for l in src.split("\\n")], "main.py")
    main = type(_sys)("__main__")
    main.__file__ = "main.py"
    _sys.modules["__main__"] = main
    error = None
    try:
        tree = src
        if "asyncio.run(" in src and not _lp_can_pause():
            tree = _ast.fix_missing_locations(_LpAwaitRun().visit(_ast.parse(src, "main.py")))
        code = compile(tree, "main.py", "exec", flags=_ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
        result = eval(code, main.__dict__)
        if result is not None and hasattr(result, "__await__"):
            await result
    except SystemExit as e:
        if e.code not in (None, 0):
            error = f"SystemExit: {e.code}"
    except BaseException as e:
        error = _lp_error(e)
    _sys.stdout.flush()
    _sys.stderr.flush()
    return error
`;

/**
 * @param loadPyodide the function exported by pyodide.mjs
 * @returns {{version: string, run(code: string, onText: (stream: "out" | "err", text: string) => void): Promise<string | null>}}
 *          run() resolves with the traceback, or null when the script finished without an error
 */
export async function createPython(loadPyodide, options = {}) {
  const py = await loadPyodide(options);
  py.runPython(BOOT);
  const entry = py.globals.get("_lp_run");
  return {
    version: py.runPython("import sys; sys.version.split()[0]"),
    async run(code, onText) {
      const decoder = { out: new TextDecoder(), err: new TextDecoder() };
      const writer = (stream) => ({
        write(bytes) {
          onText(stream, decoder[stream].decode(bytes, { stream: true }));
          return bytes.length;
        },
      });
      py.setStdout(writer("out"));
      py.setStderr(writer("err"));
      // JSPI (new browsers) lets asyncio.run() really wait; elsewhere the engine rewrites it to await
      const result = "promising" in WebAssembly ? entry.callPromising(code) : entry(code);
      return (await (await result)) ?? null;
    },
  };
}
