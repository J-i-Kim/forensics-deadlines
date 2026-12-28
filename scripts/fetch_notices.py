#!/usr/bin/env python3
"""
KR Forensics Deadlines — 8시간 간격(00:00 / 08:00 / 16:00 KST) 자동 공고 수집 & 자동 확정 엔진

1. 나라일터(gojobs.go.kr)에서 핵심 키워드(포렌식, 과학수사, 디지털증거, 사이버수사, 중대범죄수사청, 사이버)를
   직접 검색해 실제 공고명·기관명·접수 시작일·접수 마감일·상세 URL을 파싱합니다.
2. 현재 접수 중이거나 예정된 실제 채용공고(합격자 발표 제외)가 추적 중인 기관과 일치하면
   `autoConfirmed`에 등록하여 웹사이트에서 '예상/수시 → 확정'으로 자동 승격시킵니다.
3. GitHub Actions(.github/workflows/update-twice-daily.yml)에서 매일 00:00 / 08:00 / 16:00 KST 실행됩니다.
"""
from __future__ import annotations

import json
import re
import ssl
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
OUT_FILE = ROOT / "live_notices.js"

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
    "Accept-Language": "ko-KR,ko;q=0.9",
}

GOJOBS_KEYWORDS = [
    "포렌식",
    "과학수사",
    "디지털증거",
    "사이버수사",
    "중대범죄수사청",
    "사이버",
]

# 합격자 발표·결과 안내·비관련 직종 필터링
EXCLUDE_TITLE_KEYWORDS = [
    "합격자",
    "최종 결과",
    "최종결과",
    "면접시험 일정",
    "면접전형 안내",
    "서류전형 합격",
    "서류 합격",
    "후보자 등록",
    "진로교육원",
    "교무행정",
    "사이버상담원",
    "사이버공정선거",
    "교육생 모집",
    "청원경찰",
    "운전직",
    "운전원",
    "방호",
    "시설관리",
    "조리",
    "미화",
    "청사관리",
    "속기",
]

# 기관명/제목 키워드 -> data.js 카드 ID 매핑 (자동 '예상/수시 -> 확정' 승격용)
AGENCY_MAP = [
    (["중대범죄수사청", "중수청"], "sci-2026-67", "수사기관", "중대범죄수사청 (중수청)"),
    (["국립과학수사연구원", "국과수"], "nfs-researcher", "연구기관", "국립과학수사연구원 (국과수)"),
    (["공정거래위원회", "공정위"], "ftc-forensics", "행정조사·사정", "공정거래위원회"),
    (["특허청", "지식재산처"], "kipo-forensics", "중앙부처·특사경", "특허청(지식재산처)"),
    (["관세청", "세관"], "customs-forensics", "중앙부처·특사경", "관세청 (세관 특사경)"),
    (["국세청", "지방국세청"], "nts-forensics", "행정조사·사정", "국세청 (전산조사)"),
    (["고용노동부"], "moel-forensics", "중앙부처·특사경", "고용노동부"),
    (["개인정보보호위원회", "개보위"], "pipc-forensics", "행정조사·사정", "개인정보보호위원회"),
    (["고위공직자범죄수사처", "공수처", "감사원"], "cio-bai-forensics", "행정조사·사정", "공수처 · 감사원"),
    (["해양경찰청", "해경"], "kcg-forensics-2027-h1", "수사기관", "해양경찰청 (해경)"),
    (["경찰청"], "police-cyber-2027-h2", "수사기관", "경찰청"),
    (["공소청"], "prosecution-office-new", "수사기관", "공소청"),
    (["국가정보원", "국정원"], "nis-2027-h1", "보안·정보기관", "국가정보원 (국정원)"),
    (["국방부", "사이버작전사령부", "조사본부", "군무원"], "mnd-gunmuwon-2027", "지자체·군", "국방부 · 군 수사/사이버"),
    (["서울특별시", "서울시"], "seoul-local-police", "지자체·군", "서울시 민생사법경찰"),
]

# '사이버' 단독 검색 시 관련 기관이거나 보안·수사 키워드가 있어야 포함
STRICT_CYBER_ALLOW = [
    "포렌식", "수사", "침해", "보안", "모의해킹", "위협", "사이버작전",
    "국정원", "국가정보원", "경찰", "해경", "중수청", "국방", "공정",
    "특허", "지식재산", "관세", "국세", "개인정보", "감사원", "공수처",
]


def http_post_or_get(url: str, form: dict | None = None, timeout: int = 18) -> str:
    data = urllib.parse.urlencode(form).encode("utf-8") if form else None
    req = urllib.request.Request(url, data=data, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        raw = resp.read()
        for enc in ("utf-8", "cp949", "euc-kr"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")


def fetch_with_retry(url: str, form: dict, attempts: int = 3) -> str:
    # 나라일터가 GitHub Actions 러너(해외 IP) 요청에 자주 응답하지 않아 재시도가 필요함
    for i in range(1, attempts + 1):
        try:
            return http_post_or_get(url, form=form)
        except Exception as e:
            print(f"[{form['searchKeyword']}] {i}/{attempts} 실패: {type(e).__name__}: {e}")
            if i == attempts:
                raise
            time.sleep(5 * i)


def load_previous() -> dict:
    try:
        text = OUT_FILE.read_text(encoding="utf-8")
        return json.loads(text[text.index("{") : text.rindex("}") + 1])
    except (OSError, ValueError) as e:
        print(f"이전 데이터 없음: {type(e).__name__}: {e}")
        return {}


def keep_previous(prev: dict, notices: list, confirmed: dict, new_cards: list, today_str: str) -> None:
    """조회 실패한 키워드의 공고가 사라지지 않도록 이전 결과를 새 결과에 합칩니다."""
    # shortcut: 어느 키워드의 공고인지 구분하지 않고 모두 유지, 내려간 공고는 전체 성공 시 정리됨
    ids = {n["id"] for n in notices}
    for n in prev.get("notices", []):
        if n["id"].startswith("gojobs-") and n["id"] not in ids:
            notices.append({**n, "active": n["deadline"][:10] >= today_str})

    for card_id, card in prev.get("autoConfirmed", {}).items():
        is_sooner = card_id not in confirmed or card["end"] < confirmed[card_id]["end"]
        if card["end"][:10] >= today_str and is_sooner:
            confirmed[card_id] = card

    ids = {c["id"] for c in new_cards}
    new_cards.extend(c for c in prev.get("autoNewCards", []) if c["id"] not in ids and c["end"][:10] >= today_str)


def strip_tags(s: str) -> str:
    return " ".join(re.sub(r"<[^>]+>", " ", s).split())


def parse_date(s: str) -> str:
    m = re.search(r"(202\d)[.\-/](\d{1,2})[.\-/](\d{1,2})", s or "")
    if not m:
        return ""
    return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"


def match_agency(org: str, title: str):
    hay = f"{org} {title}"
    for kws, card_id, cat, display_name in AGENCY_MAP:
        if any(k in hay for k in kws):
            return card_id, cat, display_name
    return None, None, None


def scrape_gojobs(now_kst: datetime) -> tuple[list[dict], dict, list[dict], list[str]]:
    notices: list[dict] = []
    auto_confirmed: dict[str, dict] = {}
    auto_new_cards: list[dict] = []
    seen_ids: set[str] = set()
    failed: list[str] = []

    today_str = now_kst.strftime("%Y-%m-%d")

    for kw in GOJOBS_KEYWORDS:
        try:
            html = fetch_with_retry(
                "https://www.gojobs.go.kr/apmList.do",
                form={
                    "menuNo": "401",
                    "mngrMenuYn": "N",
                    "selMenuNo": "400",
                    "upperMenuNo": "",
                    "searchKeyword": kw,
                },
            )
        except Exception:
            failed.append(kw)
            continue

        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.S):
            tds = [strip_tags(td) for td in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
            if len(tds) < 5:
                continue
            m_id = re.search(r"['\"](\d{5,})['\"]", tr)
            emp_id = m_id.group(1) if m_id else ""
            title = tds[1]
            org = tds[2]
            start_d = parse_date(tds[3])
            end_d = parse_date(tds[4])

            if not title or not end_d:
                continue
            if any(ex in title for ex in EXCLUDE_TITLE_KEYWORDS):
                continue
            if kw == "사이버" and not any(al in f"{org} {title}" for al in STRICT_CYBER_ALLOW):
                continue
            if kw == "중대범죄수사청" and not any(
                al in title for al in ["과학수사", "포렌식", "연구직", "전산", "전문경력관", "사이버", "수사관", "정보"]
            ):
                continue

            dedup_key = emp_id or f"{org}:{title}:{end_d}"
            if dedup_key in seen_ids:
                continue
            seen_ids.add(dedup_key)

            detail_url = (
                f"https://www.gojobs.go.kr/apmView.do?empmnsn={emp_id}&menuNo=401&mngrMenuYn=N&selMenuNo=400"
                if emp_id
                else "https://www.gojobs.go.kr/apmList.do?menuNo=401&mngrMenuYn=N&selMenuNo=400&upperMenuNo="
            )

            is_active = end_d >= today_str
            matched_kws = [k for k in GOJOBS_KEYWORDS if k in f"{org} {title}"] or [kw]

            notice_obj = {
                "id": f"gojobs-{emp_id}" if emp_id else f"gojobs-{len(notices)}",
                "source": f"나라일터 · {org}",
                "org": org,
                "title": title[:160],
                "date": start_d or today_str,
                "deadline": f"{end_d} 18:00",
                "active": is_active,
                "keywords": matched_kws[:3],
                "url": detail_url,
            }
            notices.append(notice_obj)

            # 진행 중/예정 공고면 '예상/수시 -> 확정' 자동 승격 데이터 생성
            if is_active:
                card_id, cat, display_name = match_agency(org, title)
                start_iso = f"{start_d or today_str}T09:00:00+09:00"
                end_iso = f"{end_d}T18:00:00+09:00"

                # 기존 카드 매핑 및 자동 확정 분기
                if card_id:
                    # 중수청 연구직/전산/전문경력관 공고는 sci-future-89 카드를 자동 확정으로 승격!
                    if card_id == "sci-2026-67" and any(t in title for t in ["연구직", "전산", "전문경력관", "8급", "9급", "임기제"]):
                        card_id = "sci-future-89"
                    # 이미 공고문으로 정밀 입력된 sci-2026-67(6,7급 수사관)은 덮어쓰지 않음
                    if card_id == "sci-2026-67":
                        continue

                    # 연구사/포렌식 본 카드와 별개인 공무직/단기 공고는 별도 자동 확정 카드로 추가
                    is_sub_track = any(t in title for t in ["공무직", "기간제", "한시", "대체인력", "인턴", "경력직"])
                    if is_sub_track and card_id in ("nfs-researcher", "nis-2027-h1", "mnd-gunmuwon-2027"):
                        auto_new_cards.append(
                            {
                                "id": f"auto-gojobs-{emp_id or len(auto_new_cards)}",
                                "category": cat or "중앙부처·특사경",
                                "agency": display_name or org,
                                "role": title[:120],
                                "status": "confirmed",
                                "autoConfirmed": True,
                                "start": start_iso,
                                "end": end_iso,
                                "periodNote": f"🤖 나라일터 자동 수집·확정 ({start_d} ~ {end_d})",
                                "eligibility": ["학사(경력0년)", "석사(경력0년)"],
                                "bachelorReq": "상세 자격요건은 나라일터 공고문 확인",
                                "masterReq": "상세 자격요건은 나라일터 공고문 확인",
                                "process": "나라일터 실시간 감지 공고 · 클릭하여 원문 확인",
                                "url": detail_url,
                                "urlLabel": "나라일터 공고 원문",
                                "starred": False,
                            }
                        )
                    else:
                        prev = auto_confirmed.get(card_id)
                        # 같은 기관 공고가 여러 개면 마감일이 더 임박한 최신 공고 우선
                        if not prev or end_iso < prev["end"]:
                            auto_confirmed[card_id] = {
                                "status": "confirmed",
                                "autoConfirmed": True,
                                "role": title[:120],
                                "start": start_iso,
                                "end": end_iso,
                                "periodNote": f"🤖 나라일터 자동 확정: {start_d} ~ {end_d} (원문 확인 권장)",
                                "url": detail_url,
                                "urlLabel": "나라일터 확정 공고",
                                "detectedAt": now_kst.strftime("%Y-%m-%d %H:%M KST"),
                            }
                else:
                    # 추적 목록에 없던 새 기관의 포렌식/과학수사 공고도 자동 확정 카드로 추가!
                    auto_new_cards.append(
                        {
                            "id": f"auto-gojobs-{emp_id or len(auto_new_cards)}",
                            "category": "중앙부처·특사경",
                            "agency": org,
                            "role": title[:120],
                            "status": "confirmed",
                            "autoConfirmed": True,
                            "start": start_iso,
                            "end": end_iso,
                            "periodNote": f"🤖 나라일터 신규 자동 감지 ({start_d} ~ {end_d})",
                            "eligibility": ["석사(경력0년)"],
                            "bachelorReq": "상세 자격요건은 나라일터 공고문 확인",
                            "masterReq": "상세 자격요건은 나라일터 공고문 확인",
                            "process": "나라일터 실시간 감지 공고",
                            "url": detail_url,
                            "urlLabel": "나라일터 공고 원문",
                            "starred": False,
                        }
                    )

    return notices, auto_confirmed, auto_new_cards, failed


def collect() -> dict:
    now_kst = datetime.now(KST)
    gojobs_notices, auto_confirmed, auto_new_cards, failed = scrape_gojobs(now_kst)
    updated = now_kst.strftime("%Y-%m-%d %H:%M KST")

    if failed:
        prev = load_previous()
        keep_previous(prev, gojobs_notices, auto_confirmed, auto_new_cards, now_kst.strftime("%Y-%m-%d"))
        if len(failed) == len(GOJOBS_KEYWORDS):
            # 새로 받은 게 없으면 '마지막 갱신' 시각을 올리지 않음
            updated = prev.get("lastUpdatedKST", updated)

    # Sort: active first, then most recent date
    gojobs_notices.sort(key=lambda n: (n["active"], n["date"]), reverse=True)

    ok_count = len(GOJOBS_KEYWORDS) - len(failed)
    active_count = sum(1 for n in gojobs_notices if n["active"])
    gojobs_status = f"나라일터({ok_count}/{len(GOJOBS_KEYWORDS)}키워드, 진행중 {active_count}건)"
    if failed:
        gojobs_status += f" · {', '.join(failed)} 조회 실패, 이전 결과 유지"

    # 중수청 6·7급 확정 공고는 접수 마감 전까지 피드 최상단에 고정
    if now_kst <= datetime(2026, 12, 10, 18, 0, tzinfo=KST):
        if not any("중대범죄수사청" in n.get("title", "") for n in gojobs_notices):
            gojobs_notices.insert(
                0,
                {
                    "id": "pinned-sci-2026-67",
                    "source": "중대범죄수사청",
                    "org": "중대범죄수사청",
                    "title": "중대범죄수사청수사관 경력경쟁채용시험 공고(6,7급) — 과학수사 10명 포함",
                    "date": "2026-11-30",
                    "deadline": "2026-12-10 18:00",
                    "active": True,
                    "keywords": ["과학수사", "디지털포렌식"],
                    "url": "https://www.sci.go.kr/",
                },
            )

    return {
        "lastUpdatedKST": updated,
        "schedule": "매일 00:00 / 08:00 / 16:00 KST (8시간 간격)",
        "sourcesChecked": [gojobs_status, "중대범죄수사청(확정연동)"],
        "autoConfirmed": auto_confirmed,
        "autoNewCards": auto_new_cards,
        "notices": gojobs_notices[:25],
    }


def main() -> None:
    payload = collect()
    js = (
        "// 자동 수집·확정 엔진(scripts/fetch_notices.py)이 매일 00:00 / 08:00 / 16:00 KST에 갱신합니다.\n"
        f"window.LIVE_NOTICES = {json.dumps(payload, ensure_ascii=False, indent=2)};\n"
    )
    OUT_FILE.write_text(js, encoding="utf-8")
    print(
        f"Updated {OUT_FILE} at {payload['lastUpdatedKST']} | "
        f"notices={len(payload['notices'])}, autoConfirmed={len(payload['autoConfirmed'])}, autoNewCards={len(payload['autoNewCards'])}"
    )


if __name__ == "__main__":
    main()
