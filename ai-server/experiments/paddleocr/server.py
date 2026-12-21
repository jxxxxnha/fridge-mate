"""측정용 작은 서버. 표준 라이브러리만 쓴다 (FastAPI를 넣으면 그만큼 메모리가 섞인다).

- 켜지면 모델을 먼저 불러오고, 다 불러온 뒤에 포트를 연다.
  그래서 /health가 처음 응답한 때가 "모델을 다 불러온 때"다.
- POST /ocr {"path": "/data/small/RK00681.jpeg"}: 컨테이너 안 경로의 사진을 읽는다.
  사진은 볼륨으로 넣고 이미지에는 넣지 않는다.
- 요청을 처리하는 동안 따로 띄운 프로세스가 10ms마다 cgroup 메모리를 읽어 최고값을 같이 돌려준다.

환경 변수: OCR_DET(server|mobile), CPU_THREADS, ENABLE_MKLDNN(1이면 켬), PORT(기본 8080)
"""

import json
import os
import multiprocessing as mp
import resource
import time

STARTED = time.monotonic()

from http.server import BaseHTTPRequestHandler, HTTPServer  # noqa: E402

from ocr_common import build_ocr, env_det  # noqa: E402

CGROUP = "/sys/fs/cgroup"
MiB = 1024 * 1024


def read_int(name: str) -> int | None:
    try:
        with open(f"{CGROUP}/{name}") as f:
            return int(f.read().split()[0])
    except (OSError, ValueError):
        return None


def memory_now() -> dict:
    """cgroup 메모리. docker stats는 memory.current에서 inactive_file을 뺀 값을 보여 준다."""
    current = read_int("memory.current") or 0
    inactive = 0
    try:
        with open(f"{CGROUP}/memory.stat") as f:
            for line in f:
                key, value = line.split()
                if key == "inactive_file":
                    inactive = int(value)
                    break
    except OSError:
        pass
    return {"current": current, "docker": current - inactive}


def cpu_usec() -> int:
    try:
        with open(f"{CGROUP}/cpu.stat") as f:
            for line in f:
                key, value = line.split()
                if key == "usage_usec":
                    return int(value)
    except OSError:
        pass
    return 0


class PeakSampler:
    """메모리 최고값을 따로 띄운 프로세스에서 10ms마다 잰다.

    같은 프로세스의 스레드로 재면 추론이 GIL을 잡고 있는 동안 못 재서 최고값을 놓친다.
    컨테이너 안에서는 memory.peak를 초기화할 수 없어서(읽기 전용) 이렇게 한다.
    모델을 불러오기 전에 fork해야 해서 서버가 켜질 때 한 번만 만든다.
    """

    def __init__(self, interval: float = 0.01):
        ctx = mp.get_context("fork")
        self.active = ctx.Value("b", 0)
        self.peak_current = ctx.Value("q", 0)
        self.peak_docker = ctx.Value("q", 0)
        self.proc = ctx.Process(target=self._run, args=(interval,), daemon=True)
        self.proc.start()

    def _run(self, interval: float):
        while True:
            if self.active.value:
                now = memory_now()
                if now["current"] > self.peak_current.value:
                    self.peak_current.value = now["current"]
                if now["docker"] > self.peak_docker.value:
                    self.peak_docker.value = now["docker"]
                time.sleep(interval)
            else:
                time.sleep(0.005)

    def __enter__(self):
        now = memory_now()
        self.peak_current.value = now["current"]
        self.peak_docker.value = now["docker"]
        self.active.value = 1
        return self

    def __exit__(self, *exc):
        time.sleep(0.03)  # 마지막 순간까지 한두 번 더 재게 둔다
        self.active.value = 0
        time.sleep(0.03)
        now = memory_now()
        self.peak = {
            "current": max(self.peak_current.value, now["current"]),
            "docker": max(self.peak_docker.value, now["docker"]),
        }


SAMPLER = PeakSampler()

DET = env_det()
CPU_THREADS = int(os.environ["CPU_THREADS"]) if os.environ.get("CPU_THREADS") else None
MKLDNN = os.environ.get("ENABLE_MKLDNN", "0") == "1"
OCR = build_ocr(DET, CPU_THREADS, MKLDNN)
LOADED_SEC = time.monotonic() - STARTED
print(f"[ready] det={DET} cpu_threads={CPU_THREADS} mkldnn={MKLDNN} load_sec={LOADED_SEC:.2f}", flush=True)


def run_ocr(path: str) -> dict:
    import cv2

    img = cv2.imread(path)
    if img is None:
        raise FileNotFoundError(path)
    height, width = img.shape[:2]

    cpu_before = cpu_usec()
    t0 = time.monotonic()
    with SAMPLER as sampler:
        results = OCR.predict(img)
    elapsed = time.monotonic() - t0
    cpu_sec = (cpu_usec() - cpu_before) / 1e6

    lines = []
    for res in results:
        for text, score, poly in zip(res["rec_texts"], res["rec_scores"], res["rec_polys"]):
            lines.append({
                "text": text,
                "score": round(float(score), 4),
                "box": [[int(x), int(y)] for x, y in poly],
            })

    return {
        "path": path,
        "width": width,
        "height": height,
        "elapsed_sec": round(elapsed, 3),
        "cpu_sec": round(cpu_sec, 3),
        "peak_mem_mib": round(sampler.peak["docker"] / MiB, 1),
        "peak_mem_current_mib": round(sampler.peak["current"] / MiB, 1),
        "mem_after_mib": round(memory_now()["docker"] / MiB, 1),
        "lines": lines,
    }


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: dict):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            mem = memory_now()
            self._send(200, {
                "det": DET,
                "cpu_threads": CPU_THREADS,
                "mkldnn": MKLDNN,
                "load_sec": round(LOADED_SEC, 2),
                "mem_mib": round(mem["docker"] / MiB, 1),
                "mem_current_mib": round(mem["current"] / MiB, 1),
                "mem_peak_total_mib": round((read_int("memory.peak") or 0) / MiB, 1),
                "rss_peak_mib": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
            })
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/ocr":
            self._send(404, {"error": "not found"})
            return
        length = int(self.headers.get("Content-Length", 0))
        try:
            path = json.loads(self.rfile.read(length))["path"]
            if not path.startswith("/data/"):
                raise ValueError("path는 /data/ 아래여야 한다")
            self._send(200, run_ocr(path))
        except Exception as e:  # 실험용이라 어떤 오류든 그대로 돌려준다
            self._send(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    HTTPServer(("0.0.0.0", port), Handler).serve_forever()
