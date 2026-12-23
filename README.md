# 콩잎 질병 분류 API

콩잎 사진 한 장을 **각진잎반점병 · 녹병 · 정상**으로 분류하는 서비스입니다.
ResNet-18을 미세조정하고, 같은 추론 함수를 FastAPI 동기 API와 Celery 비동기 작업으로 제공합니다.

`PyTorch` `FastAPI` `Celery` `Redis` `PostgreSQL` `Docker`

| Test 정확도 | 녹병 재현율 (Val) | 동기 응답 | 캐시 응답 |
|:---:|:---:|:---:|:---:|
| **97.7%** (125 / 128장)<br/><sub>기준선 71.9%</sub> | **95.6%** (43 / 45장)<br/><sub>기준선 64.4%</sub> | **22 ms**<br/><sub>CPU 추론</sub> | **1.4 ms**<br/><sub>Redis HIT</sub> |

<table>
<tr>
<td width="50%" align="center"><img src="reports/evidence/ui_sync_miss.png" alt="동기 분류 화면"/><br/><sub>동기: 요청 안에서 바로 결과</sub></td>
<td width="50%" align="center"><img src="reports/evidence/ui_async_done.png" alt="비동기 분류 화면"/><br/><sub>비동기: 202 접수 후 상태 조회</sub></td>
</tr>
</table>

## 구조

```mermaid
flowchart LR
    B["브라우저"] -->|"동기 요청 (200)"| F["FastAPI"]
    B -->|"비동기 요청 (202 + job_id)"| F
    F <-->|"캐시"| R[("Redis")]
    F -->|"작업 등록"| R
    F -->|"queued"| P[("PostgreSQL")]
    R --> W["Celery Worker"]
    W -->|"done / failed"| P
    F & W --> M["ResNet-18<br/>classify_with_cache()"]
```

- 추론 코드는 `ai/services.py` 한 곳에만 있습니다. FastAPI와 Worker가 같은 함수를 쓰므로 두 경로의 결과가 갈라지지 않습니다.
- 작업 상태는 PostgreSQL `image_jobs`에 남습니다. Worker가 꺼져 있어도 작업은 `queued`로 남고, 다시 켜면 처리됩니다.
- Redis가 꺼지면 동기 API는 캐시 없이 응답하고, 비동기 API는 `503`과 함께 DB에 `failed`를 남깁니다.

## 모델

[`microsoft/resnet-18`](https://huggingface.co/microsoft/resnet-18)의 출력층을 3클래스로 바꾸고 [beans](https://huggingface.co/datasets/AI-Lab-Makerere/beans) 데이터(Train 1,034 · Val 133 · Test 128)로 학습했습니다.
모델은 Validation으로만 고르고, 선정 기록을 커밋한 뒤 Test를 한 번 평가했습니다.

| 실험 | 학습 범위 | 설정 | Val | Test |
|---|---|---|:---:|:---:|
| E0 기준선 | 출력층만 | 3 epoch, lr 2e-4 | 0.7669 | 0.7188 |
| E1 | 출력층만 | 10 epoch, lr 2e-4 | 0.8947 | — |
| **E2 최종** | **전체** | 5 epoch, lr 5e-5 | **0.9850** | **0.9766** |

**왜 좋아졌나.** 백본을 고정하면 ImageNet용 특징으로는 녹병이 잘 갈리지 않았습니다(45장 중 16장 오판). 전체를 낮은 학습률로 조정하자 특징이 병반에 맞춰졌고, 병든 잎을 정상으로 놓친 경우가 11장에서 1장으로 줄었습니다.

**확신도 보류 규칙.** 점수 0.9 미만을 "사람 확인 필요"로 넘기면 Test의 14.1%를 보류하고, 나머지는 99.1% 정확했습니다. 실험 결과이며 API에는 아직 없습니다.

**효과가 없던 시도.** HSV 병반 면적비는 병든 잎의 4.8%만 걸러내 쓰지 않았습니다.

## 서비스 성능

같은 사진으로 조건마다 5회 측정한 중앙값입니다.

| 경로 | 첫 요청 | 캐시 HIT |
|---|:---:|:---:|
| 동기 응답 | 22.0 ms | 1.4 ms |
| 비동기 접수 (202) | 10.6 ms | — |
| 비동기 결과 확인 | 117.8 ms | — |

비동기는 추론을 빠르게 하지 않습니다. 접수와 처리를 나눠 웹 서버를 빨리 풀어 줄 뿐입니다. Worker 1개로 사진 10장을 동시에 보내면 동기 144 ms, 비동기 486 ms로 동기가 더 빨랐습니다.

## 실행

Python 3.11, Docker가 필요합니다. 모델 가중치는 저장소에 없으므로 먼저 학습합니다.

```bash
git clone https://github.com/wlgptjd333/bean-leaf-disease-api.git
cd bean-leaf-disease-api
uv venv --python 3.11 .venv && source .venv/bin/activate
uv pip install -r requirements.txt

python scripts/prepare_data.py --download
python -m training.finetune --data dataset --output artifacts/beans_resnet18_full --epochs 5 --batch-size 8 --lr 0.00005
```

```bash
cp .env.example .env
sed -i 's#^MODEL_PATH=.*#MODEL_PATH=artifacts/beans_resnet18_full#' .env
docker compose up -d redis postgres
```

Worker와 API는 터미널을 나눠 실행합니다.

```bash
celery -A ai.celery_app:celery_app worker --loglevel=info --pool=solo --concurrency=1
```

```bash
uvicorn main:app --host 127.0.0.1 --port 8000
```

| 주소 | |
|---|---|
| http://127.0.0.1:8000/vision/sync/ | 동기 화면 |
| http://127.0.0.1:8000/vision/async/ | 비동기 화면 |
| http://127.0.0.1:8000/docs | API 문서 |

```bash
python -m pytest -q tests/test_api.py                                                      # 가짜 모델 · SQLite
python -m training.evaluate --model artifacts/beans_resnet18_full --split val              # 클래스별 지표 · 혼동행렬
```

`training.evaluate`의 Test 평가는 `--split test --final`로만 실행되고 `reports/data/test_runs.log`에 기록됩니다.

## 한계

- 실험마다 한 번씩 학습해 시드별 편차를 재지 않았습니다.
- Test가 128장이라 한 장이 0.78%p입니다. 틀린 3장은 모두 초기 녹병입니다.
- Worker 수를 늘린 부하 시험은 하지 않았습니다.
- 비동기 경로는 캐시에 결과가 있어도 큐를 한 번 거칩니다. 접수 전에 캐시를 먼저 확인하면 줄일 수 있습니다.

## 문서

| | |
|---|---|
| [모델 실험](reports/01_FineTuning_결과보고서.md) | 데이터, 실험 비교, 혼동행렬, 규칙 실험 |
| [아키텍처](reports/02_시스템_아키텍처.md) · [요청 흐름](reports/05_AI버튼_처리흐름.md) | 구성요소, 단계별 처리 |
| [API](reports/03_API_명세서.md) · [DB](reports/04_DB_구조_작업이력.md) | 엔드포인트, 스키마, 상태 흐름 |
| [성능 측정](reports/06_성능비교_보고서.md) · [기능 테스트](reports/07_기능테스트_오류분석.md) | 측정 조건, 테스트 18개, 오류 분석 |
| [기술 보고서](reports/08_최종기술보고서.md) | 전체 요약과 개선안 |

## 코드 출처

서빙과 학습의 뼈대(`ai/`, `training/finetune.py`, `templates/`, `static/`, `main.py`, `compose.yaml`, `tests/`)는 외부 스타터 코드를 사용했습니다.
이 저장소에서 더한 것은 실험 설계와 결과, `training/evaluate.py`, `scripts/`(데이터 준비 · 벤치마크 · 규칙 실험 · 캡처), `reports/`입니다.
