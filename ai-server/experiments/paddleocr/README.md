# PaddleOCR 메모리 측정 (#79)

Docker 안에서 PaddleOCR을 돌려 메모리와 처리 시간을 재고 Railway 월 비용을 계산한 실험이다. `ai-server` 본 이미지와 따로 만든 실험용 이미지라서 본 코드·`requirements.txt`는 건드리지 않는다.

결과는 [결과](#결과)에, 설계 문서 반영은 3장 예상 월 비용과 10장에 있다.

## 파일

| 파일 | 하는 일 |
|---|---|
| `Dockerfile` | `python:3.12-slim` + paddlepaddle 3.3.1(CPU) + paddleocr 3.8.0. 모델은 빌드할 때 이미지 안에 받아 둔다 |
| `ocr_common.py` | PaddleOCR 설정. 글자 찾기(det)는 `PP-OCRv5_server_det` / `PP-OCRv5_mobile_det`, 글자 읽기(rec)는 `korean_PP-OCRv5_mobile_rec` |
| `server.py` | 컨테이너 안 측정 서버(표준 라이브러리만). 모델을 다 불러온 뒤 포트를 열고, 사진 한 장마다 처리 시간·CPU 시간·메모리 최고값을 돌려준다 |
| `measure.py` | 내 컴퓨터에서 돌리는 측정 스크립트(표준 라이브러리만). 사진 묶음마다 컨테이너를 새로 켜고 `docker stats`를 같이 읽는다 |
| `resize.py` | 긴 변을 줄인 사본 만들기. 컨테이너 안에서 돌린다 |

## 다시 재는 법

영수증 사진, 줄인 사본, OCR 결과, 측정 결과는 **모두 저장소 밖**에 둔다. 영수증에 카드번호·전화번호가 남아 있다. `measure.py`는 저장소 안 경로를 주면 멈춘다.

아래는 평가 데이터가 `C:\task\냉장고를 부탁해\평가데이터\korie\receipts\`에 있을 때다 (#76). PowerShell에서 이 폴더(`ai-server/experiments/paddleocr`)에서 실행한다.

1. Docker Desktop을 켠다. Settings → Resources에서 메모리가 8 GB보다 넉넉한지 본다 (이번에는 15.4 GiB, CPU 8개).
2. 이미지를 만든다. 5분쯤 걸린다.

   ```powershell
   docker build -t paddleocr-exp .
   ```

3. 줄인 사본을 만든다 (긴 변 1600px·2400px, EXIF 지움).

   ```powershell
   docker run --rm -v "C:\task\냉장고를 부탁해\평가데이터\korie:/data" paddleocr-exp python resize.py /data/receipts /data/small 1600
   docker run --rm -v "C:\task\냉장고를 부탁해\평가데이터\korie:/data" paddleocr-exp python resize.py /data/receipts /data/mid2400 2400
   ```

4. 잰다. 조합 하나에 2~8분 걸린다.

   ```powershell
   $K = "C:\task\냉장고를 부탁해\평가데이터\korie"
   python measure.py --data $K --sets receipts mid2400 small --det server mobile --out "$K\측정\cpus2.json" --ocr-out "$K\ocr"
   ```

   server 모델은 8 GB 한도에서 죽는다. 한도 없이 보려면 `--memory ""`를 붙인다 (Docker에 준 메모리를 다 쓸 수 있다).

   oneDNN을 켠 비교(paddlepaddle 3.2.2)는 이미지를 따로 만들어 잰다.

   ```powershell
   docker build --build-arg PADDLE_VERSION=3.2.2 -t paddleocr-exp:paddle322 .
   python measure.py --image paddleocr-exp:paddle322 --mkldnn --data $K --sets receipts mid2400 small --det server mobile --out "$K\측정\paddle322-mkldnn.json"
   ```

   마지막에 표가 찍히고, 장마다 값은 `--out` JSON에 남는다. `--ocr-out`을 주면 1회째 OCR 글자를 `det-사진묶음/장번호.txt`(줄로 묶은 글자)와 `.json`(상자 좌표·점수)으로 저장한다.

### 어떻게 재나

- 컨테이너 한도: CPU 2개(`--cpus 2`, Paddle 스레드도 2개), 메모리 8 GB(`--memory 8g`, swap 없음). 8 GB는 Railway Hobby에서 replica 하나에 줄 수 있는 최대치다.
- 사진 묶음 하나마다 컨테이너를 새로 켜서, 큰 사진의 메모리가 작은 사진 측정에 섞이지 않게 한다.
- 다섯 장을 2번 돌린다. 처리 시간은 2회째 평균이다 (1회째는 처음 보는 크기라 느릴 수 있다).
- **메모리**는 `docker stats`와 같은 값(cgroup `memory.current` − `inactive_file`)이다.
  - 쉬는 메모리: 모델을 다 불러오고 10초 뒤.
  - 최고 메모리: 커널이 기록한 컨테이너 최고값(`memory.peak`). 사진 묶음마다 컨테이너를 새로 켜서 그 묶음의 최고값이 된다. 장마다 값은 따로 띄운 프로세스가 10ms마다 잰다(같은 프로세스의 스레드로 재면 추론이 GIL을 잡는 동안 못 재서 절반 넘게 적게 나왔다). 10ms 측정도 큰 사진에서는 CPU 한도에 걸려 최고값을 놓칠 때가 있어서 표에는 `memory.peak`를 쓴다. `docker stats`는 1~2초 간격이라 참고로만 같이 적는다.
  - 다 돌린 뒤 메모리: 마지막 장을 처리하고 1초 뒤. Paddle이 잡은 메모리를 다 돌려주지 않아서 쉬는 메모리보다 높다. Railway 요금은 이 값으로 계산한다.
- **첫 요청까지 시간**: "불러오기"(`docker run`을 부른 때부터 `/health`가 처음 응답한 때, 곧 모델을 다 불러온 때까지) + 첫 장 처리 시간. 실제로는 쉬는 메모리를 재려고 첫 장 전에 10초 기다리는데, 그 시간은 뺐다.
- **CPU 시간**: cgroup `cpu.stat`의 `usage_usec` 차이. Railway는 CPU를 쓴 만큼 받으므로 비용 계산에 쓴다.

### 알아 둘 것

- paddlepaddle 3.3.1은 oneDNN(`enable_mkldnn`)을 켜면 PP-OCRv5에서 `ConvertPirAttribute2RuntimeAttribute not support` 오류가 나서 끄고 쟀다. 켜면 더 빨라질 수 있지만 메모리는 늘 수 있다. 본 이미지에 넣을 때 paddlepaddle 버전을 올려 다시 확인한다.
- 문서 방향 돌리기·휘어짐 펴기·줄 방향 판단 모델은 끄고 쟀다. 켜면 모델이 3개 더 올라간다.
- 측정용 프로세스(10ms 측정)도 메모리를 조금(약 10 MiB) 쓰고 그 값이 같이 잡힌다.

## 결과

2026-12-21, KORIE 영수증 5장(#76, 휴대폰 원본 3024×4032). Docker Desktop(WSL2)에 메모리 15.4 GiB·CPU 8개를 줬고, 컨테이너 한도는 CPU 2개·메모리 8 GB(swap 없음)다. 원본, 긴 변 2400px(1800×2400, #100의 영수증 임시 값), 긴 변 1600px(1200×1600)로 나눠 쟀다.

### 다섯 가지 값

이미지 크기: **2.31 GiB** (paddlepaddle 3.3.1 기준, 압축 전. 모델 108 MB 포함). 지금 `ai-server` 본 이미지는 0.19 GiB다.

paddlepaddle 3.3.1, oneDNN 끔 (AGENTS.md 버전 그대로):

| 글자 찾기 모델 | 사진 | 첫 요청까지 (불러오기) | 쉬는 메모리 | 한 장 최고 메모리 | 한 장 처리 시간 평균 / 최대 | 한 장 CPU 시간 | 10장 뒤 메모리 |
|---|---|---|---|---|---|---|---|
| mobile | 원본 | 26.2초 (5.1초) | 263 MiB | **4,692 MiB** | 18.4 / 22.2초 | 32.1초 | 625 MiB |
| mobile | 2400px | 15.7초 (3.6초) | 244 MiB | 1,645 MiB | 9.1 / 12.2초 | 17.5초 | 486 MiB |
| mobile | 1600px | 10.7초 (2.7초) | 244 MiB | 979 MiB | 6.3 / 9.1초 | 12.6초 | 439 MiB |
| server | 원본 | - | 352 MiB | 8 GB 넘어 죽음 | - | - | - |
| server | 1600px | 41.6초 (3.5초) | 325 MiB | **10,515 MiB** (한도 없이 잼) | 30.8 / 37.9초 | 48.7초 | 533 MiB |

paddlepaddle 3.2.2, oneDNN 켬 (비교용. 3.3.1은 oneDNN을 켜면 오류가 난다):

| 글자 찾기 모델 | 사진 | 첫 요청까지 (불러오기) | 쉬는 메모리 | 한 장 최고 메모리 | 한 장 처리 시간 평균 / 최대 | 한 장 CPU 시간 | 10장 뒤 메모리 |
|---|---|---|---|---|---|---|---|
| mobile | 원본 | 9.5초 (3.0초) | 247 MiB | 2,384 MiB | 5.4 / 6.5초 | 10.5초 | 944 MiB |
| mobile | 2400px | 6.4초 (2.8초) | 248 MiB | 1,230 MiB | 2.5 / 3.4초 | 5.0초 | 750 MiB |
| mobile | 1600px | 6.0초 (3.5초) | 248 MiB | 837 MiB | 1.8 / 2.5초 | 3.6초 | 686 MiB |
| server | 원본 | 41.4초 (4.3초) | 330 MiB | 7,560 MiB | 35.9 / 36.7초 | 71.6초 | 1,148 MiB |
| server | 2400px | 20.0초 (3.6초) | 330 MiB | 3,401 MiB | 13.5 / 14.2초 | 27.0초 | 1,090 MiB |
| server | 1600px | 11.7초 (3.8초) | 330 MiB | 1,905 MiB | 7.2 / 8.1초 | 14.4초 | 866 MiB |

- 첫 요청까지: 컨테이너를 켠 뒤 바로 첫 장을 보냈을 때 결과를 받기까지. 괄호는 그중 모델을 다 불러오기까지(이미지 안에 모델을 넣어 두어서 내려받는 시간은 없다).
- 한 장 최고 메모리: 커널이 기록한 컨테이너 최고값(`memory.peak`). 10장 뒤 메모리: 다섯 장을 두 번 읽고 1초 뒤. 처리 시간·CPU 시간은 2회째 평균이다.
- server 모델은 원본에서 찾은 글자 줄이 눈에 띄게 적었다(RK00717에서 8줄, mobile은 72줄). 정확도 비교는 이번에 하지 않았다.

### 알게 된 것

1. **돈은 CPU가 아니라 계속 잡고 있는 메모리로 나간다.** Railway는 쓴 만큼 받는데, 한 장에 CPU 3~32초라 월 1,000장이면 CPU 몫은 0.03~0.25달러다. 최고 메모리도 몇 초뿐이라 몫이 작다. 반면 PaddleOCR이 처리 뒤에도 놓지 않는 메모리(0.4~1.1 GB)는 한 달 내내 청구된다.
2. **최고 메모리는 "돌아가느냐"를 정한다.** server 모델은 oneDNN을 끄면 1600px 사진에서도 10.5 GB라 쓸 수 없다. mobile 모델도 원본을 그대로 읽으면 4.7 GB까지 오른다. Railway Free(서비스당 0.5 GB)·Trial(1 GB)로는 어떤 조합도 못 돌린다. Hobby는 replica 하나에 8 GB까지라 돌아가지만, 원본 두 장을 동시에 읽으면 넘는다.
3. **사진을 줄이면 최고 메모리와 시간이 같이 준다.** mobile·3.3.1 기준 원본 → 2400px → 1600px에서 최고 메모리 4.7 → 1.6 → 1.0 GB, 한 장 18 → 9 → 6초.
4. **oneDNN을 켜면(3.2.2) 3~4배 빠르고 최고 메모리도 낮지만, 처리 뒤 잡고 있는 메모리가 250~320 MiB 더 많다** (월 2.5~3달러 더).
5. 모델 불러오기는 3~5초다. Cloud Run처럼 쉬다가 깨는 곳에서도 첫 요청은 "불러오기 + 한 장"(6~16초)이면 된다.

### Railway 월 비용

요금은 [Railway Pricing](https://railway.com/pricing)에서 2026-12-21에 확인했다.

- Hobby: 최소 월 5달러이고, 5달러어치 사용량이 포함된다. 넘는 만큼만 더 낸다.
- 메모리 0.00000386달러/GB·초 (한 달 30일이면 GB당 약 10달러), CPU 0.00000772달러/vCPU·초 (vCPU당 약 20달러). 쓴 만큼 초 단위로 받는다.
- Free: 월 0달러, 서비스당 1 vCPU·0.5 GB, 쉬면 잠든다. Hobby: replica 하나에 8 vCPU·8 GB까지.

계산 가정: 서버를 한 달(30일) 내내 켜 두고, 영수증을 월 1,000장 읽는다(설계 문서 3장 가정). 계속 잡는 메모리는 "10장 뒤 메모리" + FastAPI 본 서버 40 MiB(지금 `ai-server` 이미지를 가짜 응답 모드로 켜고 잰 값). 최고 메모리는 한 장 처리 시간 동안만 더 낸다고 본다. 1달러는 1,400원으로 계산했다. 네트워크 요금(GB당 0.05달러)은 결과 글자뿐이라 뺐다.

| 설정 | 계속 잡는 메모리 | 메모리 | CPU | 최고 메모리 | 사용량 합 | 낼 돈 (Hobby) |
|---|---|---|---|---|---|---|
| 3.3.1·mobile·1600px | 479 MiB | 4.68 | 0.10 | 0.01 | 4.79달러 | **5달러 (7,000원)** |
| 3.3.1·mobile·2400px | 526 MiB | 5.14 | 0.14 | 0.04 | 5.31달러 | 5.3달러 (7,400원) |
| 3.3.1·mobile·원본 | 665 MiB | 6.50 | 0.25 | 0.28 | 7.03달러 | 7.0달러 (9,800원) |
| 3.2.2 oneDNN·mobile·1600px | 726 MiB | 7.09 | 0.03 | 0.00 | 7.12달러 | 7.1달러 (10,000원) |
| 3.2.2 oneDNN·mobile·2400px | 790 MiB | 7.72 | 0.04 | 0.00 | 7.76달러 | 7.8달러 (10,900원) |
| 3.2.2 oneDNN·server·1600px | 906 MiB | 8.85 | 0.11 | 0.03 | 8.99달러 | 9.0달러 (12,600원) |
| 3.2.2 oneDNN·server·2400px | 1,130 MiB | 11.04 | 0.21 | 0.12 | 11.37달러 | 11.4달러 (15,900원) |

- 영수증이 월 1만 장으로 늘어도 CPU 몫은 0.3~2.5달러다.
- 계속 잡는 메모리는 10장을 읽은 뒤 값이다. 사진 크기가 제각각인 요청을 오래 받으면 더 늘 수 있다. 실제로 Railway에 올려 지표로 확인해야 한다 (설계 문서 10장).
