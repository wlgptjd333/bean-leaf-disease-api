// 동기 · 비동기 화면이 함께 쓰는 부분: 사진 미리보기와 결과 그리기
const $ = (id) => document.getElementById(id);
const LEAF_KO = { healthy: "건강한 잎", angular_leaf_spot: "모무늬병", bean_rust: "녹병" };
const percent = (x) => `${(x * 100).toFixed(1)}%`;

$("image").onchange = () => {
  const file = $("image").files[0];
  if (!file) return;
  if ($("preview").src) URL.revokeObjectURL($("preview").src);
  $("preview").src = URL.createObjectURL(file);
  $("preview").hidden = false;
  $("photo-empty").hidden = true;
  $("answer").hidden = true;
  setState("사진을 골랐습니다.");
};

function setState(text, failed = false) {
  $("state").textContent = text;
  $("state").classList.toggle("failed", failed);
}

function pickedFile() {
  const file = $("image").files[0];
  if (!file) setState("먼저 잎 사진을 고르세요.", true);
  return file;
}

function element(tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  return el;
}

// data: { top1: {label, score}, all?: [...], inference_ms?, cache_hit? }
function showResult(data) {
  $("output").textContent = JSON.stringify(data, null, 2);
  $("answer").hidden = !data.top1;
  $("answer").dataset.leaf = data.top1?.label ?? "";
  if (!data.top1) return;
  const name = $("answer-name");
  name.replaceChildren(LEAF_KO[data.top1.label] ?? data.top1.label);
  name.append(element("small", data.top1.label));
  $("odds").replaceChildren(...(data.all ?? [data.top1]).map((item) => {
    const row = element("div");
    row.dataset.leaf = item.label;
    const bar = element("i");
    bar.style.setProperty("--p", percent(item.score));
    row.append(element("dt", LEAF_KO[item.label] ?? item.label), element("dd", percent(item.score)), bar);
    return row;
  }));
  const times = [];
  if (data.inference_ms != null) times.push(`모델 추론 ${Math.round(data.inference_ms)}ms`);
  if (data.cache_hit != null) times.push(data.cache_hit ? "저장해 둔 결과를 사용" : "새로 추론");
  $("times").textContent = times.join(", ");
}
