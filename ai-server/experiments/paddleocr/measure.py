"""#79 측정 스크립트. 내 컴퓨터에서 돌린다 (표준 라이브러리만 쓴다).

사진 묶음 하나마다 컨테이너를 새로 켜고 아래를 잰다.
  - 켠 뒤 모델을 다 불러올 때까지 / 첫 요청 응답까지 걸린 시간
  - 모델을 불러온 뒤 쉬는 메모리 (docker stats)
  - 한 장 읽는 동안 최고 메모리 (서버 안 50ms 측정 + docker stats)
  - 한 장 처리 시간과 CPU 시간

사용법은 README.md. 영수증 원본·OCR 결과는 저장소 밖 폴더만 넣는다.
"""

import argparse
import json
import re
import statistics
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

PORT = 18080
NAME = "paddleocr-exp"
UNITS = {"B": 1 / 1024**2, "KiB": 1 / 1024, "MiB": 1, "GiB": 1024, "kB": 1 / 1024, "MB": 1, "GB": 1024}


def to_mib(text: str) -> float:
    m = re.match(r"([\d.]+)\s*([A-Za-z]+)", text.strip())
    return float(m.group(1)) * UNITS[m.group(2)]


class DockerStats:
    """docker stats를 계속 읽어 (시각, MiB) 목록으로 모은다. 약 1~2초 간격이다."""

    def __init__(self, name: str):
        self.samples: list[tuple[float, float]] = []
        self.proc = subprocess.Popen(
            ["docker", "stats", name, "--format", "{{.MemUsage}}"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
        )
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for raw in self.proc.stdout:
            line = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", raw).strip()
            if "/" in line:
                try:
                    self.samples.append((time.monotonic(), to_mib(line.split("/")[0])))
                except (AttributeError, KeyError, ValueError):
                    pass

    def between(self, t0: float, t1: float) -> list[float]:
        return [v for t, v in self.samples if t0 <= t <= t1]

    def stop(self):
        self.proc.terminate()


def http(method: str, path: str, body: dict | None = None, timeout: float = 600):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read())


def docker(*args: str, check: bool = True) -> str:
    return subprocess.run(["docker", *args], check=check, capture_output=True, text=True,
                          encoding="utf-8").stdout.strip()


def group_lines(lines: list[dict]) -> list[str]:
    """글자 상자를 y 좌표로 줄로 묶고, 줄 안에서는 왼쪽부터 늘어놓는다 (LLM 입력용)."""
    boxes = []
    for ln in lines:
        ys = [p[1] for p in ln["box"]]
        xs = [p[0] for p in ln["box"]]
        boxes.append(((min(ys) + max(ys)) / 2, max(ys) - min(ys), min(xs), ln["text"]))
    if not boxes:
        return []
    h = statistics.median(b[1] for b in boxes) or 1
    boxes.sort()
    rows, row, row_y = [], [], None
    for yc, _, x, text in boxes:
        if row and abs(yc - row_y) > h * 0.5:
            rows.append(row)
            row = []
        if not row:
            row_y = yc
        row.append((x, text))
    rows.append(row)
    return ["  ".join(t for _, t in sorted(r)) for r in rows]


def run_set(args, image_set: str, det: str) -> dict:
    files = sorted((Path(args.data) / image_set).glob("*.jp*g"))
    if not files:
        sys.exit(f"사진이 없다: {Path(args.data) / image_set}")

    docker("rm", "-f", NAME, check=False)
    run = ["run", "-d", "--name", NAME, "-p", f"{PORT}:8080",
           "-v", f"{Path(args.data).resolve()}:/data:ro",
           "-e", f"OCR_DET={det}", "-e", f"ENABLE_MKLDNN={1 if args.mkldnn else 0}"]
    if args.cpus:
        run += ["--cpus", str(args.cpus), "-e", f"CPU_THREADS={int(args.cpus)}"]
    if args.memory:
        # swap을 막아서 한도를 넘으면 느려지지 않고 바로 죽게 한다 (Railway처럼)
        run += ["--memory", args.memory, "--memory-swap", args.memory]
    run.append(args.image)

    t_start = time.monotonic()
    docker(*run)
    stats = DockerStats(NAME)

    health = None
    while time.monotonic() - t_start < 600:
        try:
            health = http("GET", "/health", timeout=2)
            break
        except (urllib.error.URLError, ConnectionError, OSError):
            time.sleep(0.2)
    if health is None:
        print(docker("logs", NAME, check=False))
        sys.exit("10분 안에 서버가 뜨지 않았다")
    t_ready = time.monotonic()

    # 모델을 불러온 뒤 쉬는 메모리: 잠깐 두었다가 잰다
    time.sleep(args.idle_sec)
    idle_health = http("GET", "/health")
    idle_stats = stats.between(time.monotonic() - args.idle_sec / 2, time.monotonic())

    requests = []
    for p in range(args.passes):
        for f in files:
            t0 = time.monotonic()
            try:
                res = http("POST", "/ocr", {"path": f"/data/{image_set}/{f.name}"})
            except (urllib.error.URLError, ConnectionError, OSError) as e:
                time.sleep(2)
                oom = docker("inspect", NAME, "--format", "{{.State.OOMKilled}}", check=False)
                stats.stop()
                print(f"  [{det}/{image_set}] {f.name}: 컨테이너가 죽었다 (OOMKilled={oom}) {e}", flush=True)
                docker("rm", "-f", NAME, check=False)
                return {
                    "set": image_set, "det": det, "cpus": args.cpus, "memory_limit": args.memory,
                    "failed": f"{f.name} 처리 중 컨테이너 종료 (OOMKilled={oom})",
                    "ready_sec": round(t_ready - t_start, 2),
                    "idle_mem_mib": idle_health["mem_mib"],
                    "peak_docker_stats_mib": max((v for _, v in stats.samples), default=None),
                    "requests": [{k: v for k, v in r.items() if k != "lines"} for r in requests],
                }
            t1 = time.monotonic()
            if "error" in res:
                sys.exit(f"{f.name}: {res['error']}")
            res["pass"] = p + 1
            res["file"] = f.name
            res["wall_sec"] = round(t1 - t0, 3)
            res["docker_stats_peak_mib"] = max(stats.between(t0, t1 + 1.5), default=None)
            requests.append(res)
            print(f"  [{det}/{image_set}] pass{p + 1} {f.name} {res['width']}x{res['height']} "
                  f"{res['elapsed_sec']:.1f}s cpu {res['cpu_sec']:.1f}s peak {res['peak_mem_mib']:.0f}MiB "
                  f"lines {len(res['lines'])}", flush=True)
            if args.ocr_out and p == 0:
                out = Path(args.ocr_out) / f"{det}-{image_set}"
                out.mkdir(parents=True, exist_ok=True)
                stem = Path(f.name).stem
                (out / f"{stem}.json").write_text(json.dumps(
                    {"file": f.name, "width": res["width"], "height": res["height"],
                     "det_model": det, "lines": res["lines"]}, ensure_ascii=False, indent=1), encoding="utf-8")
                (out / f"{stem}.txt").write_text("\n".join(group_lines(res["lines"])) + "\n", encoding="utf-8")

    time.sleep(1)
    end_health = http("GET", "/health")
    stats.stop()
    docker("rm", "-f", NAME, check=False)

    for r in requests:
        r.pop("lines")
    warm = [r for r in requests if r["pass"] > 1] or requests
    return {
        "set": image_set,
        "det": det,
        "cpus": args.cpus,
        "memory_limit": args.memory,
        "mkldnn": args.mkldnn,
        "load_sec_in_container": health["load_sec"],
        "ready_sec": round(t_ready - t_start, 2),
        # 켠 뒤 바로 요청이 왔다고 보고: 불러오기 + 첫 장 (쉬는 메모리를 재려고 기다린 시간은 뺀다)
        "first_response_sec": round(t_ready - t_start + requests[0]["wall_sec"], 2),
        "idle_mem_mib": idle_health["mem_mib"],
        "idle_docker_stats_mib": round(statistics.median(idle_stats), 1) if idle_stats else None,
        # 커널이 기록한 컨테이너 최고값. 10ms 측정은 CPU 한도에 걸려 멈춘 사이 최고값을 놓칠 때가 있다
        "peak_mem_mib": max(end_health["mem_peak_total_mib"], max(r["peak_mem_mib"] for r in requests)),
        "peak_sampled_mib": max(r["peak_mem_mib"] for r in requests),
        "peak_docker_stats_mib": max((r["docker_stats_peak_mib"] or 0) for r in requests),
        "peak_total_mib": end_health["mem_peak_total_mib"],
        "mem_after_all_mib": end_health["mem_mib"],
        "first_request_sec": requests[0]["elapsed_sec"],
        "avg_sec": round(statistics.mean(r["elapsed_sec"] for r in warm), 2),
        "max_sec": round(max(r["elapsed_sec"] for r in warm), 2),
        "avg_cpu_sec": round(statistics.mean(r["cpu_sec"] for r in warm), 2),
        "requests": requests,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, help="사진 묶음 폴더들이 든 폴더 (저장소 밖). /data로 읽기 전용 연결")
    ap.add_argument("--sets", nargs="+", default=["receipts", "small"], help="--data 아래 폴더 이름")
    ap.add_argument("--det", nargs="+", default=["server", "mobile"], choices=["server", "mobile"])
    ap.add_argument("--image", default="paddleocr-exp")
    ap.add_argument("--cpus", type=float, default=2, help="컨테이너 CPU 한도. 0이면 한도 없음")
    ap.add_argument("--memory", default="8g",
                    help="컨테이너 메모리 한도. 기본 8g는 Railway Hobby의 replica 하나 최대치. 빈 문자열이면 한도 없음")
    ap.add_argument("--mkldnn", action="store_true", help="oneDNN을 켠다 (paddlepaddle 3.3.1에서는 오류가 난다)")
    ap.add_argument("--passes", type=int, default=2, help="사진 묶음을 몇 번 돌릴지. 처리 시간은 2회째부터 평균")
    ap.add_argument("--idle-sec", type=float, default=10)
    ap.add_argument("--out", required=True, help="측정 결과 JSON을 쓸 파일")
    ap.add_argument("--ocr-out", help="OCR 글자를 저장할 폴더 (저장소 밖)")
    args = ap.parse_args()

    repo = Path(__file__).resolve().parents[3]
    for p in [args.data, args.out, args.ocr_out]:
        if p and Path(p).resolve().is_relative_to(repo):
            sys.exit(f"영수증·OCR 결과는 저장소 밖에 둔다: {p}")

    info = {
        "image_size": docker("image", "inspect", args.image, "--format", "{{.Size}}"),
        "docker_mem_total": docker("info", "--format", "{{.MemTotal}}"),
        "docker_cpus": docker("info", "--format", "{{.NCPU}}"),
        "runs": [],
    }
    for det in args.det:
        for image_set in args.sets:
            info["runs"].append(run_set(args, image_set, det))
            Path(args.out).write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"\n이미지 {int(info['image_size']) / 1024**3:.2f} GiB, Docker 메모리 {int(info['docker_mem_total']) / 1024**3:.1f} GiB, CPU {info['docker_cpus']}")
    print("| det | 사진 | 첫 요청까지(s) | 쉬는 메모리(MiB) | 최고 메모리(MiB) | 처리 시간 평균/최대(s) | CPU 시간(s) |")
    print("|---|---|---|---|---|---|---|")
    for r in info["runs"]:
        if "failed" in r:
            print(f"| {r['det']} | {r['set']} | 불러오기 {r['ready_sec']} | {r['idle_mem_mib']:.0f} | "
                  f"실패: {r['failed']} (stats 최고 {r['peak_docker_stats_mib']}) | - | - |")
            continue
        print(f"| {r['det']} | {r['set']} | {r['first_response_sec']} (불러오기 {r['ready_sec']}) | "
              f"{r['idle_mem_mib']:.0f} | {r['peak_mem_mib']:.0f} (stats {r['peak_docker_stats_mib']:.0f}) | "
              f"{r['avg_sec']} / {r['max_sec']} | {r['avg_cpu_sec']} |")


if __name__ == "__main__":
    main()
