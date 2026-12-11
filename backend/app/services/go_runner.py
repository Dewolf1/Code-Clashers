"""Local Go compiler and Linux runtime limits shared by judging and profiling."""
import os
import subprocess
import sys
from pathlib import Path


def build_go(source, binary):
    return subprocess.run(
        ["go", "build", "-p=2", "-o", binary, source],
        capture_output=True, timeout=60,
        env={**os.environ, "CGO_ENABLED": "0", "GOPROXY": "off", "GO111MODULE": "off"},
    )


def go_limits():
    # RLIMIT_NPROC counts existing threads across the entire real UID.
    # Compute the allowance in the parent, outside the timed child.
    if sys.platform != "linux":
        return None
    import resource
    count = 0
    for entry in Path("/proc").glob("[0-9]*"):
        try:
            if entry.stat().st_uid == os.getuid():
                count += len(list((entry / "task").iterdir()))
        except OSError:
            continue
    soft, hard = resource.getrlimit(resource.RLIMIT_NPROC)
    limit = min(n for n in (soft, hard, count + 50) if n != resource.RLIM_INFINITY)
    return lambda: resource.setrlimit(resource.RLIMIT_NPROC, (limit, limit))
