# DARAM Project CMS 1.0 — Netlify Functions + Netlify Database + Netlify Blobs 전환 아키텍처

> 현재 단계: **전환 소스 구현 후보 (미설치·미컴파일·미실행·미배포)**

## 1. 운영 아키텍처

```text
GitHub Repository (daram-project-cms)
   ↓
Netlify Hosting (`public/` 정적 프런트엔드) + Netlify Functions (`netlify/functions/api.mts` → `/api/*`)
   ↓
Netlify Database (`@netlify/database`, 자동 주입 `NETLIFY_DB_URL`) — `netlify/database/migrations/` 자동 적용
   ↓
비공개 첨부 저장소 (`@netlify/blobs`, `consistency: "strong"`, 프로덕션/프리뷰 컨텍스트 분리)
   ↓
암호화 자격증명 (`DARAM_CREDENTIAL_KEY`, `DARAM_CREDENTIAL_KEY_VERSION`, Node `node:crypto`)
```

## 2. 로컬 C# 서버 대비 전환 매핑

| 구성 요소 | 기존 로컬 C# 서버 (`server/DaramCmsServer.cs`) | Netlify 전환 구현 (`netlify/`) |
|---|---|---|
| HTTP API | `TcpListener` (`127.0.0.1`) | `netlify/functions/api.mts` (`config.path = "/api/*"`) |
| DB 계층 | `data/local-db.json` | `@netlify/database` (`NETLIFY_DB_URL`, 10개 테이블) |
| 마이그레이션 | 코드 내 자동 시드 | `netlify/database/migrations/20261224000000_init_daram_cms.sql` |
| 인증/암호화 | `.NET` PBKDF2-SHA256 + AES-256-CBC-HMAC-SHA256 | `node:crypto` 동일 포맷(PBKDF2 120,000회 + AES-256-CBC-HMAC-SHA256) |
| 세션/CSRF | `daram_sid` HttpOnly + `X-CSRF-Token` | 동일 계약 (`COOKIE_SECURE` 기본 `true`) |
| 첨부파일 | `storage/attachments/<GUID>.bin` (최대 10 MB) | `@netlify/blobs` 비공개 스토어 (Functions 페이로드 상한 대응: 단건/합산 4 MB 이하) |

## 3. 중요 제약 및 보안 주의사항

1. **Netlify Functions 페이로드 한도 (6 MB 버퍼 / Base64 실효 ~4.5 MB)**:
   - 현재 `/api/projects/:id/attachments`는 Base64 JSON 업로드 계약을 유지하면서 Netlify Functions 환경에서 안전하게 동작하도록 **요청 합산 4 MB 이하**로 제한합니다.
   - 4 MB 초과(예: 10 MB × 5개) 대용량 첨부가 필요하면 외부 S3 호환 비공개 버킷 + Presigned URL 직전송으로 확장해야 합니다.
2. **Deploy Preview 데이터 격리**:
   - Netlify Database는 Deploy Preview마다 프로덕션 DB를 분기(fork)하며 Preview URL은 기본 공개이므로, 실데이터 운영 시 Preview 접근 보호 정책(Password Protection / Private Project)이 필수입니다.
   - Netlify Blobs의 `getStore()`는 사이트 전역 공유이므로, 본 구현은 `production` 컨텍스트에서만 `daram-attachments-prod`를 사용하고 비프로덕션 컨텍스트에서는 `getDeployStore()`(배포별 격리)를 사용합니다.
3. **환경변수 등록 (Netlify UI/CLI Secret, Functions 스코프)**:
   - 자동 주입: `NETLIFY_DB_URL`
   - 필수 등록: `DARAM_CREDENTIAL_KEY` (32바이트 이상 권장 랜덤 시크릿), `DARAM_CREDENTIAL_KEY_VERSION=v1`, `COOKIE_SECURE=true`
   - 최초 1회 부트스트랩용: `DARAM_BOOTSTRAP_ADMIN_PASSWORD` (8자 이상; 최초 로그인 후 비밀값 제거 권장)
4. **레거시 데이터 이관**:
   - 기존 레거시 프로젝트 데이터는 별도 백업·매핑 검증·승인 후 비공개 스크립트로 이관합니다(`projects.legacy_status`에 원본 단계 보존).
