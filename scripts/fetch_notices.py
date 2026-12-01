#!/usr/bin/env python3
"""
KR Forensics Deadlines — 아침·저녁(09:00 / 21:00 KST) 자동 공고 수집기
GitHub Actions 또는 Windows 작업 스케줄러에서 실행하여 live_notices.js를 갱신합니다.
"""
from __future__ import annotations

import json
import re
import urllib.request
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
OUT_FILE = ROOT / "live_notices.js"

DOMAIN_KEYWORDS = [
    "포렌식",
    "디지털포렌식",
    "과학수사",
    "디지털증거",
    "디지털수사",
    "사이버수사",
    "사이버",
    "침해사고",
    "전자적 증거",
    "디지털분석",
]

HIRING_KEYWORDS = [
    "채용",
    "공고",
    "모집",
    "경채",
    "경력경쟁",
    "임기제",
    "선발",
    "시험",
    "인턴",
    "연구원",
    "연구사",
    "수사관",
]

# 모니터링 대상 게시판 (공개 HTML 목록 기준 — 사이트 구조 변경 시 selector/URL 보완 가능)
TARGETS = [
    {
        "source": "나라일터",
        "url": "https://www.gojobs.go.kr/apmList.do?menuNo=401&mngrMenuYn=N&selMenuNo=400&upperMenuNo=",
        "base": "https://www.gojobs.go.kr",
    },
    {
        "source": "중대범죄수사청",
        "url": "https://www.sci.go.kr/",
        "base": "https://www.sci.go.kr",
    },
    {
        "source": "경찰청 원서접수",
        "url": "https://gosi.police.go.kr/",
        "base": "https://gosi.police.go.kr",
    },
    {
        "source": "해양경찰청 채용",
        "url": "https://gosi.kcg.go.kr/",
        "base": "https://gosi.kcg.go.kr",
    },
    {
        "source": "국립과학수사연구원",
        "url": "https://www.nfs.go.kr/",
        "base": "https://www.nfs.go.kr",
    },
    {
        "source": "잡알리오",
        "url": "https://job.alio.go.kr/recruit.do",
        "base": "https://job.alio.go.kr",
    },
]


class LinkExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._in_a = False
        self._href = ""
        self._buf: list[str] = []
        self.links: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            self._in_a = True
            self._buf = []
            self._href = dict(attrs).get("href") or ""

    def handle_data(self, data: str) -> None:
        if self._in_a:
            self._buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self._in_a:
            text = " ".join("".join(self._buf).split())
            if text and len(text) >= 4:
                self.links.append((text, self._href))
            self._in_a = False


def fetch_html(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; KR-Forensics-Deadlines-Bot/1.0)",
            "Accept-Language": "ko-KR,ko;q=0.9",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        for enc in ("utf-8", "cp949", "euc-kr"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")


def resolve_url(href: str, base: str, fallback: str) -> str:
    href = (href or "").strip()
    if not href or href.startswith("#") or href.lower().startswith("javascript:"):
        return fallback
    if href.startswith("http://") or href.startswith("https://"):
        return href
    if href.startswith("/"):
        return base.rstrip("/") + href
    return base.rstrip("/") + "/" + href


def collect() -> dict:
    now_kst = datetime.now(KST)
    found: list[dict] = []
    seen: set[tuple[str, str]] = set()
    statuses: list[str] = []

    for target in TARGETS:
        src = target["source"]
        try:
            html = fetch_html(target["url"])
            parser = LinkExtractor()
            parser.feed(html)
            matched_cnt = 0
            for text, href in parser.links:
                if len(text) < 10:
                    continue
                low_href = (href or "").lower()
                if any(s in low_href for s in ("instagram.com", "facebook.com", "youtube.com", "blog.naver.com", "twitter.com")):
                    continue
                cleaned = text.replace("국립과학수사연구원", "")
                domain_hits = [kw for kw in DOMAIN_KEYWORDS if kw in text]
                hiring_hits = [kw for kw in HIRING_KEYWORDS if kw in cleaned]
                if not domain_hits or not hiring_hits:
                    continue
                key = (src, text)
                if key in seen:
                    continue
                seen.add(key)
                date_match = re.search(r"(202\d[.\-/]\d{1,2}[.\-/]\d{1,2})", text)
                found.append(
                    {
                        "source": src,
                        "title": text[:160],
                        "date": date_match.group(1) if date_match else now_kst.strftime("%Y-%m-%d"),
                        "deadline": "",
                        "keywords": domain_hits[:3],
                        "url": resolve_url(href, target["base"], target["url"]),
                    }
                )
                matched_cnt += 1
            statuses.append(f"{src}({matched_cnt})")
        except Exception as exc:
            statuses.append(f"{src}(오류:{type(exc).__name__})")

    # Keep pinned confirmed notice if none scraped from sci.go.kr homepage
    if not any(n["source"] == "중대범죄수사청" and "6,7급" in n["title"] for n in found):
        if now_kst <= datetime(2026, 12, 10, 18, 0, tzinfo=KST):
            found.insert(
                0,
                {
                    "source": "중대범죄수사청",
                    "title": "중대범죄수사청수사관 경력경쟁채용시험 공고(6,7급) — 과학수사 10명 포함",
                    "date": "2026-11-30",
                    "deadline": "2026-12-10 18:00",
                    "keywords": ["과학수사", "디지털포렌식"],
                    "url": "https://www.sci.go.kr/",
                },
            )

    return {
        "lastUpdatedKST": now_kst.strftime("%Y-%m-%d %H:%M KST"),
        "schedule": "매일 00:00 / 08:00 / 16:00 KST (8시간 간격)",
        "sourcesChecked": statuses,
        "notices": found[:40],
    }


def main() -> None:
    payload = collect()
    js = (
        "// 자동 수집 스크립트(scripts/fetch_notices.py)가 매일 09:00 / 21:00 KST에 갱신합니다.\n"
        f"window.LIVE_NOTICES = {json.dumps(payload, ensure_ascii=False, indent=2)};\n"
    )
    OUT_FILE.write_text(js, encoding="utf-8")
    print(f"Updated {OUT_FILE} at {payload['lastUpdatedKST']} ({len(payload['notices'])} notices)")


if __name__ == "__main__":
    main()
