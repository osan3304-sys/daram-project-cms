# DARAM Project CMS 1.0

내부 웹사이트 제작·유지보수 프로젝트를 관리하기 위한 경량 CMS입니다.  
**Netlify Functions(TypeScript) + Netlify Database(PostgreSQL) + Netlify Blobs** 백엔드(`netlify/`)와 바닐라 HTML/CSS/ESM 프런트엔드(`public/`)로 구성되어 있습니다.

> **검증 상태 안내**: TypeScript 타입검사(`tsc --noEmit`)는 통과했습니다. 로컬 격리 환경의 가상 데이터 통합 검수(API·인증·권한·첨부(Blobs)·PGlite 마이그레이션)는 자동 점검 39개 중 38개가 통과했고 1건은 테스트 스크립트 오류(`dashboard.summary_loaded`에서 응답 키를 잘못 참조한 오류; `/api/dashboard` 자체는 HTTP 200 확인)가 남아 있습니다. 실제 Netlify 호스팅 DB 프로비저닝·마이그레이션과 HTTPS 브라우저 UI는 아직 미검증 상태입니다. 정적 파일(`public/`)만 단독 배포하면 `/api/*` 백엔드 없이 동작하지 않습니다.

## 주요 기능

- **인증 및 권한 관리**: 관리자 생성 내부 계정 전용(일반 회원가입 없음), PBKDF2-SHA256(120,000회) 비밀번호 해시, `HttpOnly + SameSite=Strict` 세션 쿠키(`Secure` 기본 활성화), CSRF·Origin 검증, DB 기반 로그인 시도 제한(10분 내 5회 실패 시 429), 첫 로그인 비밀번호 변경 강제
- **대시보드 및 프로젝트 관리**: 상태별 집계, 만료 초과·임박(도메인·호스팅)·마감·미배정 우선 점검, 담당자·기간·만료·검색·정렬 필터, 보관/복원
- **도메인·호스팅 및 접속 정보 보호**: 호스팅 업체 4종 선택(가비아/카페24/Netlify/외부 서버 및 기존 값 유지), 호스팅 관리자 패스워드 및 FTP/SFTP·DB·웹 어드민 비밀번호 AES-256-CBC + HMAC-SHA256 암호화 보관, 권한자 대상 15초 일시 열람
- **작업 기록 및 비공개 첨부**: 프로젝트 댓글 CRUD·복구 및 권한자 전용 비공개 첨부파일 관리(Netlify Blobs, 컨텍스트별 스토어 분리)

## 구성 및 요구 환경

### 런타임 및 패키지
- **Node.js**: `>= 22.12.0` (`@netlify/database@^2.0.6` 및 `@netlify/functions@^7.1.1` 요구 버전)
  - Netlify 빌드 이미지는 `package.json`의 `engines.node`를 자동으로 적용하지 않으므로, Netlify 프로젝트 환경변수에 `NODE_VERSION=22`(또는 `24`)를 설정하거나 `.nvmrc`를 사용해 Node 22 이상을 지정하세요.
- **Netlify CLI** (로컬 개발·마이그레이션 테스트 시): `>= 26.0.0` (검증 버전 `27.33.0`)
- **런타임 의존성**: `@netlify/functions`, `@netlify/database`, `@netlify/blobs`
- **개발 의존성**: `typescript`, `@types/node`

### 필수 환경변수 (Netlify Secret, Functions 스코프)
- `NETLIFY_DB_URL`: `@netlify/database` 포함 프로젝트 배포 시 Netlify Database가 자동 주입 (수동 하드코딩 금지)
- `DARAM_CREDENTIAL_KEY` (**필수**): 호스팅·접속 비밀번호 암호화 마스터 키 (32바이트 이상 랜덤 Base64/Hex 권장)
- `DARAM_CREDENTIAL_KEY_VERSION` (선택, 기본값 `v1`): 키 버전 식별자
- `COOKIE_SECURE` (선택, 기본값 `true`; 로컬 HTTP 개발 환경에서만 `false` 지정)
- `DARAM_BOOTSTRAP_ADMIN_PASSWORD` (최초 1회, 8자 이상 — 16자 이상 강력 비밀번호 권장): `users` 테이블이 비어 있을 때 최초 최고 관리자(`admin`) 계정을 생성하며, 첫 로그인 시 비밀번호 변경을 강제합니다. 초기 계정 생성 및 비밀번호 변경 완료 후 이 환경변수는 제거하세요.
- `DARAM_BOOTSTRAP_MUST_CHANGE` (선택, 기본값 `true` 유지 권장)

### DB 마이그레이션 및 배포 주의사항
- `netlify/database/migrations/20261224000000_init_daram_cms.sql`은 Netlify Database(Credit 기반 플랜 전용) 배포 시 자동 적용됩니다. PostgreSQL 13+ 내장 `gen_random_uuid()`를 사용하며 별도 `pgcrypto` 확장을 요구하지 않습니다.
- 호스팅 DB에 한 번 적용된 마이그레이션 파일은 수정·이름 변경·삭제하지 마세요(체크섬 불일치로 배포 실패).
- 내부 업무용 CMS이므로 Netlify 프로젝트는 가능하면 **Private** 공개 범위로 운영하고, 테스트 단계에서는 가상 데이터만 사용하세요.

### 로컬 검증 명령

```bash
npm install
npm run typecheck
# 로컬 HTTP 개발용 환경변수 설정 후:
# DARAM_CREDENTIAL_KEY, DARAM_BOOTSTRAP_ADMIN_PASSWORD, COOKIE_SECURE=false
netlify dev
# 별도 터미널에서 로컬 DB 마이그레이션 적용:
netlify database migrations apply
```

### 첨부파일 용량 제약
- Netlify Functions 버퍼 페이로드 상한(6 MB, Base64 실효 ~4.5 MB)으로 인해 `/api/projects/:id/attachments`는 **업로드 합산 4 MB 이하**로 제한됩니다. 4 MB 초과 대용량 파일이 필요하면 외부 S3 호환 비공개 버킷 + Presigned URL 방식으로 확장해야 합니다.

## 보안 · 브랜드 자산 · 제3자 참조 안내

- 실제 고객 정보, 운영 비밀번호, `.env`, `.secrets/`, `data/`, `storage/`, `node_modules/`, `.netlify/`는 절대 저장소에 커밋하지 마세요.
- **브랜드 로고**: `public/assets/brand/logo-light.svg` 및 `logo-dark.svg`는 공개 저장소용 중립 자체 SVG 플레이스홀더입니다.
- **외부 웹폰트 참조**: `public/index.html`은 jsDelivr CDN의 `Pretendard`(`orioncactus/pretendard@v1.3.9`, SIL OFL 1.1) 스타일시트를 외부 링크로 참조하며 폰트 파일 자체는 저장소에 재배포하지 않습니다.
- **저장소 라이선스**: `LICENSE` 파일은 아직 지정되지 않았습니다.
