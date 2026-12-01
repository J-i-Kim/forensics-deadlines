# KR Forensics Deadlines

디지털 포렌식 공공·수사기관·특사경 채용 공고 및 마감 카운트다운 트래커 (`sec-deadlines.github.io` 스타일)

## 구성 파일
- `index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icons/` — 정적 웹 + 설치형 PWA (앱 아이콘·홈 화면 추가 지원)
- `data.js` — 확정/예상/수시 기관 마스터 데이터 (구분·기관명·모집기간·학사/석사 요건·공고 링크)
- `live_notices.js` — 자동 수집 공고 피드 + 자동 확정(`autoConfirmed`, `autoNewCards`) 데이터
- `scripts/fetch_notices.py` — 나라일터 실시간 키워드 수집 & 예상/수시 → 확정 자동 승격 스크립트
- `.github/workflows/update-twice-daily.yml` — **매일 00:00 / 08:00 / 16:00 KST (8시간 간격, 하루 3회)** 자동 갱신 GitHub Actions

## 바로 실행하기 (로컬)
`index.html` 파일을 크롬/엣지로 더블클릭해 열면 별도 서버 없이 바로 동작합니다.

## 무료 웹 배포 + 8시간 간격 자동 업데이트 (추천)
1. GitHub에 새 저장소(예: `forensics-deadlines`)를 만들고 이 폴더를 푸시합니다.
2. 저장소 **Settings → Pages → Source: Deploy from a branch (`main` / `/ (root)`)** 설정.
3. **Actions** 탭에서 `Update Forensics Notices (Every 8 Hours KST)` 워크플로우를 활성화하면 매일 한국시간 **00:00 / 08:00 / 16:00** 자동 갱신됩니다.
4. 스마트폰 브라우저(Safari/Chrome)에서 배포된 URL을 열고 **홈 화면에 추가**하면 앱처럼 쓸 수 있습니다.
