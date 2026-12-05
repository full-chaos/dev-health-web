// CHAOS-14923. Loaded with `node --import` into the capture-path dev server. In next's own processes only, it
// turns on V8's --trace-gc at run time (node refuses --trace-gc inside NODE_OPTIONS) and prints one line with the
// wall-clock time of the process start. A --trace-gc line has the process id and the milliseconds since the
// process started, but no wall-clock time: the wall time of a GC line is wall_ms - perf_ms + <the ms of the GC
// line> (same pid). Other node processes the server starts (typescript's tsc, whose stdout next parses as JSON;
// npm) inherit NODE_OPTIONS and must print nothing: they return here. No environment and no argument is printed.
import { performance } from "node:perf_hooks";
import { setFlagsFromString } from "node:v8";

const entry = process.argv[1] ?? "";
if (/[\\/]next[\\/]dist[\\/]/u.test(entry) || /[\\/]\.bin[\\/]next$/u.test(entry)) {
    setFlagsFromString("--trace-gc");
    process.stdout.write(
        `GC-CLOCK pid=${process.pid} wall_ms=${Date.now()} perf_ms=${performance.now().toFixed(1)}\n`,
    );
}
