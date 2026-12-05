#!/usr/bin/env bash
# CHAOS-14923: samples the runner's CPU, memory and the biggest processes once a second, into <dir>.
# Output: vmstat.log (vmstat -t), load.log (loadavg, MemAvailable, PSI cpu/memory pressure), processes.log
# (pid, ppid, RSS in KiB, CPU %, command NAME only, no arguments, no environment). Stops when the job ends.
set -u
out="${1:?usage: capture-runner-load.sh <output-directory>}"
mkdir -p "${out}"
echo "sampler start $(date -u +%Y-%m-%dT%H:%M:%S.%3NZ) nproc=$(nproc) $(grep MemTotal /proc/meminfo)" > "${out}/header.log"

if command -v vmstat >/dev/null 2>&1; then
  vmstat -t -w 1 > "${out}/vmstat.log" 2>&1 &
else
  echo "NOT MEASURED: vmstat is not installed" > "${out}/vmstat.log"
fi

while true; do
  stamp="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"
  {
    echo "${stamp} loadavg $(cut -d' ' -f1-3 /proc/loadavg) $(grep MemAvailable /proc/meminfo | tr -s ' ')"
    for pressure in cpu memory; do
      if [[ -r "/proc/pressure/${pressure}" ]]; then
        sed "s/^/${stamp} psi-${pressure} /" "/proc/pressure/${pressure}"
      else
        echo "${stamp} psi-${pressure} NOT MEASURED: /proc/pressure/${pressure} is not readable"
      fi
    done
  } >> "${out}/load.log"
  ps -eo pid,ppid,rss,pcpu,comm --sort=-rss --no-headers | head -8 | sed "s/^/${stamp} /" >> "${out}/processes.log"
  sleep 1
done
