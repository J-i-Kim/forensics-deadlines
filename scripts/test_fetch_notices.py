"""실행: python scripts/test_fetch_notices.py (네트워크 불필요)"""
import json
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

import fetch_notices as f

NOW = datetime.now(f.KST)
FUTURE = (NOW + timedelta(days=5)).strftime("%Y-%m-%d")
PAST = (NOW - timedelta(days=5)).strftime("%Y-%m-%d")


def notice(emp_id, deadline):
    return {"id": f"gojobs-{emp_id}", "title": "이전 공고", "date": PAST, "deadline": f"{deadline} 18:00", "active": True}


PREV = {
    "lastUpdatedKST": "이전 시각",
    "notices": [notice(11111, FUTURE), notice(22222, PAST)],
    "autoConfirmed": {
        "open-card": {"end": f"{FUTURE}T18:00:00+09:00"},
        "closed-card": {"end": f"{PAST}T18:00:00+09:00"},
    },
    "autoNewCards": [
        {"id": "auto-gojobs-1", "end": f"{FUTURE}T18:00:00+09:00"},
        {"id": "auto-gojobs-2", "end": f"{PAST}T18:00:00+09:00"},
    ],
}
ROW = (
    "<tr><td>1</td><td><a onclick=\"go('99999')\">디지털포렌식 채용</a></td><td>테스트기관</td>"
    f"<td>{PAST}</td><td>{FUTURE}</td></tr>"
)


def run(failing, prev_text):
    calls = []

    def fake(url, form=None, timeout=18):
        calls.append(form["searchKeyword"])
        if form["searchKeyword"] in failing:
            raise TimeoutError("timed out")
        return ROW

    f.http_post_or_get = fake
    f.time.sleep = lambda s: None
    with tempfile.TemporaryDirectory() as d:
        f.OUT_FILE = Path(d) / "live_notices.js"
        if prev_text is not None:
            f.OUT_FILE.write_text(prev_text, encoding="utf-8")
        f.main()
        text = f.OUT_FILE.read_text(encoding="utf-8")
    out = json.loads(text[text.index("{") : text.rindex("}") + 1])
    active = {n["id"]: n["active"] for n in out["notices"] if n["id"].startswith("gojobs-")}
    return out, active, calls


prev_js = f"// 주석\nwindow.LIVE_NOTICES = {json.dumps(PREV, ensure_ascii=False)};\n"
ALL = f.GOJOBS_KEYWORDS

# 전부 실패: 이전 공고 유지, 마감 지난 건 종료 처리, 갱신 시각은 그대로
out, active, calls = run(ALL, prev_js)
assert active == {"gojobs-11111": True, "gojobs-22222": False}
assert list(out["autoConfirmed"]) == ["open-card"]
assert [c["id"] for c in out["autoNewCards"]] == ["auto-gojobs-1"]
assert out["lastUpdatedKST"] == "이전 시각"
assert len(calls) == 3 * len(ALL)

# 일부 실패: 새 결과 + 이전 결과
out, active, _ = run(["중대범죄수사청"], prev_js)
assert active == {"gojobs-99999": True, "gojobs-11111": True, "gojobs-22222": False}
assert {c["id"] for c in out["autoNewCards"]} == {"auto-gojobs-99999", "auto-gojobs-1"}
assert out["lastUpdatedKST"] != "이전 시각"
assert "중대범죄수사청 조회 실패" in out["sourcesChecked"][0]

# 전부 성공: 내려간 공고는 사라짐
out, active, _ = run([], prev_js)
assert active == {"gojobs-99999": True}
assert out["autoConfirmed"] == {}
assert "실패" not in out["sourcesChecked"][0]

# 이전 파일이 없거나 깨져도 죽지 않음
for broken in (None, "", "window.LIVE_NOTICES = {oops};"):
    out, active, _ = run(ALL, broken)
    assert active == {}

print("OK")
