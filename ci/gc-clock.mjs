// CHAOS-14923. Loaded with `node --import` into the capture-path dev server. It turns on V8's --trace-gc at run
// time (node refuses --trace-gc inside NODE_OPTIONS) and prints one line per process with the wall-clock time
// of that process's start. A --trace-gc line has the process id and the milliseconds since the process started,
// but no wall-clock time: the wall time of a GC line is wall_ms - perf_ms + <the ms of the GC line> (same pid).
// It prints no environment and no argument.
import { performance } from "node:perf_hooks";
import { setFlagsFromString } from "node:v8";

setFlagsFromString("--trace-gc");
process.stdout.write(
    `GC-CLOCK pid=${process.pid} wall_ms=${Date.now()} perf_ms=${performance.now().toFixed(1)}\n`,
);
