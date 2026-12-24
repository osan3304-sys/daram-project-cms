import { api } from "../api.js";
import { icons } from "../icons.js";
import {
  esc,
  renderStatusBadge,
  renderExpiryBadge,
  CRED_TYPE_LABELS,
  formatDateTime,
  formatBytes,
  safeExternalUrl,
  openModal,
  confirmDialog,
  showToast,
  readFileAsBase64
} from "../utils.js";
import { openProjectFormModal } from "./project-form.js";

const BUSINESS_TIME_ZONE = "Asia/Seoul";

function getBusinessTodayUtcMs(now = new Date(), timeZone = BUSINESS_TIME_ZONE) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const y = Number(parts.find((p) => p.type === "year")?.value);
  const mo = Number(parts.find((p) => p.type === "month")?.value);
  const d = Number(parts.find((p) => p.type === "day")?.value);
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return null;
  return Date.UTC(y, mo - 1, d);
}

function computeDaysFromIsoDate(isoDate, now = new Date()) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const parts = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (dt.getUTCFullYear() !== parts[0] || dt.getUTCMonth() !== parts[1] - 1 || dt.getUTCDate() !== parts[2]) {
    return null;
  }
  const todayMs = getBusinessTodayUtcMs(now);
  if (todayMs === null) return null;
  return Math.round((dt.getTime() - todayMs) / (24 * 60 * 60 * 1000));
}

export async function renderProjectDetailView(container, ctx, projectId, queryParams = {}) {
  let revealTimers = [];
  const wantsDomainOpen = queryParams.section === "domain" || queryParams.section === "hosting";
  const focusKind = queryParams.focus || "";
  let domainAccordionOpen = wantsDomainOpen;
  let credsAccordionOpen = queryParams.section === "credentials";
  let didAutoScroll = false;

  function clearRevealTimers() {
    revealTimers.forEach((t) => clearInterval(t));
    revealTimers = [];
  }

  async function loadAndRender() {
    clearRevealTimers();
    container.innerHTML = `<div class="loading-box"><div class="spinner" aria-hidden="true"></div><p>프로젝트 상세 정보를 불러오는 중입니다...</p></div>`;

    let data;
    try {
      data = await api.getProject(projectId);
    } catch (err) {
      container.innerHTML = `
        <div class="card">
          <div class="inline-alert inline-alert-danger">${esc(err.message)}</div>
          <div style="margin-top:16px;"><a href="#/projects" class="btn btn-secondary">목록으로 돌아가기</a></div>
        </div>`;
      return;
    }

    const p = data.project;
    const h = data.hostingInfo || {};
    const creds = data.credentials || [];
    const comments = data.comments || [];
    const attachments = data.attachments || [];
    const perms = data.permissions || {};
    const assignableUsers = data.assignableUsers || [];
    const accessList = data.accessList || [];
    const extWebsite = safeExternalUrl(p.websiteUrl);
    const extGithub = safeExternalUrl(h.githubRepoUrl);
    const extDeploy = safeExternalUrl(h.deployAdminUrl);
    const extHostingAdmin = safeExternalUrl(h.hostingAdminUrl);

    const domainDaysLeft =
      typeof h.domainDaysLeft === "number" ? h.domainDaysLeft : computeDaysFromIsoDate(h.domainExpiresAt);
    const hostingDaysLeft =
      typeof h.hostingDaysLeft === "number" ? h.hostingDaysLeft : computeDaysFromIsoDate(h.hostingExpiresAt);
    const standaloneAttachments = attachments.filter((a) => !a.commentId);
    const hasSummary = Boolean(String(p.summary || "").trim());
    const hasHostingAdminInfo = Boolean(h.hostingAdminUrl || h.hostingAdminId || h.hasHostingAdminPassword);

    container.innerHTML = `
      <div>
        <a href="#/projects" class="btn btn-ghost btn-sm" style="margin-bottom:8px;padding-left:6px;">← 프로젝트 목록</a>
        <div class="page-header">
          <div class="page-title-group">
            <h1 class="page-title">${esc(p.name)}</h1>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:6px;">
              ${renderStatusBadge(p.status)}
              ${p.isArchived ? `<span class="badge badge-neutral">보관됨</span>` : ""}
              <span class="page-subtitle">${esc(p.clientName)} · 담당자: <strong>${esc(p.assigneeName || "미지정")}</strong></span>
            </div>
          </div>
          <div class="page-actions">
            ${perms.canManageAccess ? `<button type="button" class="btn btn-secondary" id="manageAccessBtn">접근 권한</button>` : ""}
            ${perms.canEdit ? `<button type="button" class="btn btn-primary" id="editProjectBtn">정보 편집</button>` : ""}
            ${perms.canArchive ? `
              <button type="button" class="btn btn-secondary" id="archiveToggleBtn">
                ${p.isArchived ? "보관 해제" : "보관"}
              </button>
            ` : ""}
          </div>
        </div>
      </div>

      <div class="detail-layout">
        <div class="detail-top-grid">
          <section class="card" aria-label="프로젝트 기본 정보">
            <div class="card-header">
              <h2 class="card-title">프로젝트 기본 정보</h2>
              <span class="comment-time">최종 수정 ${esc(formatDateTime(p.updatedAt))}</span>
            </div>
            <div class="kv-grid">
              <div class="kv-item">
                <span class="kv-label">고객사명</span>
                <span class="kv-value">${esc(p.clientName)}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">담당자</span>
                <span class="kv-value">${esc(p.assigneeName || "미지정")}</span>
              </div>
              <div class="kv-item span-2">
                <span class="kv-label">홈페이지 주소</span>
                <span class="kv-value">
                  ${extWebsite
                    ? `<a href="${esc(extWebsite)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(extWebsite)} ${icons.external}</a>`
                    : `<span style="color:var(--color-text-muted);">미등록</span>`}
                </span>
              </div>
              <div class="kv-item">
                <span class="kv-label">시작일</span>
                <span class="kv-value tabular-nums">${esc(p.startDate || "-")}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">완료 예정일</span>
                <span class="kv-value tabular-nums">${esc(p.dueDate || "-")}</span>
              </div>
              <div class="kv-item span-2">
                <span class="kv-label">작업 개요</span>
                <div class="summary-box ${hasSummary ? "" : "is-empty"}">${hasSummary ? esc(p.summary) : "등록된 작업 개요가 없습니다. 상단 '정보 편집'에서 업체 소개와 제작 범위를 기록할 수 있습니다."}</div>
              </div>
            </div>
          </section>

          <div class="detail-col">
            <section class="accordion-card ${domainAccordionOpen ? "is-open" : ""} ${wantsDomainOpen ? "is-highlighted" : ""}" id="domainAccordion" aria-label="도메인 및 호스팅 정보">
              <button type="button" class="accordion-trigger" id="domainAccordionBtn" aria-expanded="${domainAccordionOpen ? "true" : "false"}">
                <div class="accordion-title-wrap">
                  <span aria-hidden="true">${icons.server}</span>
                  <span class="card-title">도메인 · 호스팅 · 개발 링크</span>
                  <span class="badge ${h.hasData ? "badge-success" : "badge-neutral"}">${h.hasData ? "입력됨" : "선택 항목"}</span>
                  ${domainDaysLeft !== null && domainDaysLeft <= 30 ? renderExpiryBadge(domainDaysLeft, "도메인") : ""}
                  ${hostingDaysLeft !== null && hostingDaysLeft <= 30 ? renderExpiryBadge(hostingDaysLeft, "호스팅") : ""}
                </div>
                <span class="accordion-chevron" aria-hidden="true">${icons.chevronDown}</span>
              </button>
              <div class="accordion-body" id="domainAccordionBody" ${domainAccordionOpen ? "" : "hidden"}>
                ${!h.hasData ? `
                  <p style="margin:0;color:var(--color-text-muted);">등록된 도메인·호스팅 정보가 없습니다. 상단 '정보 편집'에서 필요한 항목만 선택 입력할 수 있습니다.</p>
                ` : `
                  <div class="kv-grid">
                    <div class="kv-item"><span class="kv-label">도메인 주소</span><span class="kv-value">${esc(h.domainName || "-")}</span></div>
                    <div class="kv-item"><span class="kv-label">도메인 등록업체</span><span class="kv-value">${esc(h.domainRegistrar || "-")}</span></div>
                    <div class="kv-item ${focusKind === "domain" ? "is-focused-field" : ""}" data-expiry-field="domain">
                      <span class="kv-label">도메인 만료일</span>
                      <span class="kv-value tabular-nums" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span>${esc(h.domainExpiresAt || "-")}</span>
                        ${domainDaysLeft !== null ? renderExpiryBadge(domainDaysLeft) : ""}
                      </span>
                    </div>
                    <div class="kv-item"><span class="kv-label">호스팅 업체</span><span class="kv-value">${h.hostingProvider ? `<span class="badge badge-neutral">${esc(h.hostingProvider)}</span>` : "-"}</span></div>
                    <div class="kv-item"><span class="kv-label">서버 주소 / IP</span><span class="kv-value mono">${esc(h.serverHost || "-")}</span></div>
                    <div class="kv-item ${focusKind === "hosting" ? "is-focused-field" : ""}" data-expiry-field="hosting">
                      <span class="kv-label">호스팅 만료일</span>
                      <span class="kv-value tabular-nums" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span>${esc(h.hostingExpiresAt || "-")}</span>
                        ${hostingDaysLeft !== null ? renderExpiryBadge(hostingDaysLeft) : ""}
                      </span>
                    </div>
                    <div class="kv-item"><span class="kv-label">GitHub Repository</span><span class="kv-value">${extGithub ? `<a href="${esc(extGithub)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(extGithub)} ${icons.external}</a>` : "-"}</span></div>
                    <div class="kv-item"><span class="kv-label">배포 서비스</span><span class="kv-value">${esc(h.deployProvider || "-")}</span></div>
                    <div class="kv-item span-2"><span class="kv-label">배포 관리 페이지</span><span class="kv-value">${extDeploy ? `<a href="${esc(extDeploy)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(extDeploy)} ${icons.external}</a>` : "-"}</span></div>
                  </div>

                  ${hasHostingAdminInfo ? `
                    <div class="hosting-auth-panel" aria-label="호스팅 관리자 접속 정보">
                      <h3 class="hosting-auth-title">
                        <span aria-hidden="true">${icons.lock}</span>
                        <span>호스팅 관리자 정보</span>
                        ${!perms.canViewCredentials && h.hasHostingAdminPassword ? `<span class="badge badge-warning">패스워드 열람 권한 필요</span>` : ""}
                      </h3>
                      <div class="kv-grid" style="gap:12px 16px;">
                        <div class="kv-item span-2">
                          <span class="kv-label">호스팅 관리자 주소</span>
                          <span class="kv-value mono">
                            ${extHostingAdmin
                              ? `<a href="${esc(extHostingAdmin)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(extHostingAdmin)} ${icons.external}</a>`
                              : "-"}
                          </span>
                        </div>
                        <div class="kv-item">
                          <span class="kv-label">호스팅 관리자 아이디</span>
                          <span class="kv-value mono">${esc(h.hostingAdminId || "-")}</span>
                        </div>
                      </div>
                      <div class="cred-secret-bar">
                        <div>
                          <span class="kv-label" style="display:block;">호스팅 관리자 패스워드</span>
                          <span class="secret-value" id="hostingPwDisplay">${h.hasHostingAdminPassword ? "••••••••••••" : "미등록"}</span>
                        </div>
                        <div class="table-actions" id="hostingPwActions">
                          ${!h.hasHostingAdminPassword ? "" : perms.canViewCredentials
                            ? `<button type="button" class="btn btn-secondary btn-sm" id="revealHostingPwBtn">일시 보기 (15초)</button>`
                            : `<span class="badge badge-warning">권한 없음</span>`}
                        </div>
                      </div>
                    </div>
                  ` : ""}

                  ${h.serverNotes ? `<div style="margin-top:16px;"><span class="kv-label" style="display:block;margin-bottom:6px;">서버 메모</span><div class="summary-box">${esc(h.serverNotes)}</div></div>` : ""}
                `}
              </div>
            </section>

            <section class="accordion-card ${credsAccordionOpen ? "is-open" : ""}" id="credsAccordion" aria-label="접속 정보">
              <button type="button" class="accordion-trigger" id="credsAccordionBtn" aria-expanded="${credsAccordionOpen ? "true" : "false"}">
                <div class="accordion-title-wrap">
                  <span aria-hidden="true">${icons.lock}</span>
                  <span class="card-title">접속 정보 (FTP/SFTP · DB · 웹 어드민)</span>
                  <span class="badge badge-neutral tabular-nums">${creds.length}건</span>
                  ${!perms.canViewCredentials ? `<span class="badge badge-warning">암호 열람 권한 필요</span>` : ""}
                </div>
                <span class="accordion-chevron" aria-hidden="true">${icons.chevronDown}</span>
              </button>
              <div class="accordion-body" id="credsAccordionBody" ${credsAccordionOpen ? "" : "hidden"}>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">
                  <p class="card-subtitle" style="margin:0;">
                    비밀번호는 서버에서 암호화 보관되며 기본 화면에 표시되지 않습니다.
                  </p>
                  ${perms.canManageCredentials ? `<button type="button" class="btn btn-secondary btn-sm" id="addCredentialBtn">${icons.plus}<span>접속 정보 추가</span></button>` : ""}
                </div>

                ${creds.length === 0 ? `
                  <div class="empty-state" style="padding:20px 12px;">
                    <p>등록된 서버·DB·관리자 접속 정보가 없습니다. 사용하는 유형만 선택적으로 추가하세요.</p>
                  </div>
                ` : `
                  <div class="cred-list">
                    ${creds.map((c) => {
                      const isLegacyFtp = c.credType === "ftp_sftp" && String(c.protocol || "").toLowerCase() === "ftp";
                      const adminUrl = c.credType === "web_admin" ? safeExternalUrl(c.hostOrUrl) : "";
                      return `
                        <div class="cred-item" data-cred-id="${esc(c.id)}">
                          <div class="cred-header">
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                              <span class="badge badge-neutral">${esc(CRED_TYPE_LABELS[c.credType] || c.credType)}</span>
                              <strong>${esc(c.label)}</strong>
                              ${c.protocol ? `<span class="badge ${isLegacyFtp ? "badge-warning" : "badge-success"}">${esc(c.protocol.toUpperCase())}</span>` : ""}
                            </div>
                            <div class="table-actions">
                              ${perms.canManageCredentials ? `<button type="button" class="btn btn-ghost btn-sm" data-edit-cred="${esc(c.id)}">수정</button>` : ""}
                              ${perms.canArchive ? `<button type="button" class="btn btn-ghost btn-sm" style="color:var(--color-danger);" data-del-cred="${esc(c.id)}" data-del-label="${esc(c.label)}">삭제</button>` : ""}
                            </div>
                          </div>

                          ${isLegacyFtp ? `<div class="inline-alert inline-alert-warning">FTP는 기존 호환 기록용입니다. 가능하면 암호화 전송(SFTP/FTPS) 사용을 권장합니다.</div>` : ""}

                          <div class="kv-grid" style="gap:10px 16px;">
                            <div class="kv-item">
                              <span class="kv-label">${c.credType === "web_admin" ? "관리자 URL" : "접속 주소 / 호스트"}</span>
                              <span class="kv-value mono">
                                ${adminUrl
                                  ? `<a href="${esc(adminUrl)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(adminUrl)} ${icons.external}</a>`
                                  : esc(c.hostOrUrl || "-")}
                              </span>
                            </div>
                            ${c.port ? `<div class="kv-item"><span class="kv-label">포트</span><span class="kv-value mono">${esc(c.port)}</span></div>` : ""}
                            ${c.credType === "db" ? `<div class="kv-item"><span class="kv-label">DB 종류 / DB명</span><span class="kv-value">${esc(c.dbType || "-")} / <span class="mono">${esc(c.dbName || "-")}</span></span></div>` : ""}
                            <div class="kv-item"><span class="kv-label">사용자 ID</span><span class="kv-value mono">${esc(c.username || "-")}</span></div>
                            ${c.secretRef ? `<div class="kv-item"><span class="kv-label">보안 저장소 참조</span><span class="kv-value mono">${esc(c.secretRef)}</span></div>` : ""}
                          </div>

                          <div class="cred-secret-bar">
                            <div>
                              <span class="kv-label" style="display:block;">접속 비밀번호</span>
                              <span class="secret-value" data-secret-display="${esc(c.id)}">${c.hasSecret ? "••••••••••••" : "미등록"}</span>
                            </div>
                            <div class="table-actions" data-secret-actions="${esc(c.id)}">
                              ${!c.hasSecret ? "" : perms.canViewCredentials
                                ? `<button type="button" class="btn btn-secondary btn-sm" data-reveal-cred="${esc(c.id)}">일시 보기 (15초)</button>`
                                : `<span class="badge badge-warning">권한 없음</span>`}
                            </div>
                          </div>

                          ${c.notes ? `<div class="card-subtitle" style="margin:0;color:var(--color-text-secondary);">메모: ${esc(c.notes)}</div>` : ""}
                        </div>
                      `;
                    }).join("")}
                  </div>
                `}
              </div>
            </section>

            <section class="card card-compact" aria-label="프로젝트 첨부파일">
              <div class="card-header">
                <div>
                  <h2 class="card-title">프로젝트 자료 첨부</h2>
                  <p class="card-subtitle">비공개 저장소 보관 · 접근 권한자 전용 (1회 합산 최대 4MB, 최대 5개)</p>
                </div>
                ${perms.canEdit ? `
                  <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                    ${icons.paperclip}<span>파일 추가</span>
                    <input type="file" id="projectFilesInput" multiple hidden />
                  </label>
                ` : `<span class="badge badge-neutral">열람 전용</span>`}
              </div>
              ${standaloneAttachments.length === 0 ? `
                <p class="card-subtitle" style="margin:0;">등록된 프로젝트 자료가 없습니다.</p>
              ` : `
                <div class="attachment-list">
                  ${standaloneAttachments.map((a) => `
                    <div class="attachment-chip">
                      <a href="${esc(a.downloadUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.originalFilename)}</a>
                      <span class="attachment-size">${esc(formatBytes(a.sizeBytes))}</span>
                      ${(ctx.user.role === "super_admin" || (perms.canEdit && a.uploaderId === ctx.user.id))
                        ? `<button type="button" class="btn btn-ghost btn-sm" style="min-height:32px;padding:0 8px;color:var(--color-danger);" data-del-att="${esc(a.id)}" aria-label="첨부파일 삭제">✕</button>`
                        : ""}
                    </div>
                  `).join("")}
                </div>
              `}
            </section>
          </div>
        </div>

        <section class="card" aria-label="댓글 및 작업 이력">
          <div class="card-header">
            <div>
              <h2 class="card-title">댓글 · 작업 이력</h2>
              <p class="card-subtitle">총 ${comments.length}건의 작업 기록</p>
            </div>
          </div>

          ${perms.canEdit ? `
            <div class="inline-alert inline-alert-info" style="margin-bottom:14px;">
              댓글은 프로젝트 작업 기록입니다. 비밀번호, API 키, 고객 개인정보를 본문에 입력하지 마세요.
            </div>

            <form id="commentForm" class="comment-composer">
              <label for="commentBodyInput" class="field-label">새 작업 기록 작성</label>
              <textarea id="commentBodyInput" class="textarea" required placeholder="진행 내용, 고객사 요청사항, 배포 확인 내역 등을 기록하세요..."></textarea>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                    ${icons.paperclip}<span>파일 첨부 (다중)</span>
                    <input type="file" id="commentFilesInput" multiple hidden />
                  </label>
                  <span id="commentFilesPreview" class="field-hint">선택된 파일 없음</span>
                </div>
                <button type="submit" class="btn btn-primary btn-sm" id="commentSubmitBtn">댓글 등록</button>
              </div>
            </form>
          ` : `
            <div class="inline-alert inline-alert-info" style="margin-bottom:14px;">
              열람 전용 권한입니다. 댓글 작성 및 파일 첨부는 편집 권한이 필요합니다.
            </div>
          `}

          ${comments.length === 0 ? `
            <div class="empty-state" style="padding:28px 12px;">
              <p>아직 등록된 작업 댓글이 없습니다.</p>
            </div>
          ` : `
            <div class="comment-list">
              ${comments.map((c) => `
                <article class="comment-item ${c.isDeleted ? "is-deleted" : ""}" data-comment-id="${esc(c.id)}">
                  <div class="comment-meta">
                    <div class="comment-author">
                      <span>${esc(c.authorName)}</span>
                      <span class="badge badge-neutral">${c.authorRole === "super_admin" ? "최고 관리자" : "담당자"}</span>
                      <span class="comment-time">${esc(formatDateTime(c.createdAt))}${c.isEdited && !c.isDeleted ? " · 수정됨" : ""}</span>
                    </div>
                    <div class="table-actions">
                      ${c.canEdit ? `<button type="button" class="btn btn-ghost btn-sm" data-edit-comment="${esc(c.id)}">수정</button>` : ""}
                      ${c.canDelete ? `<button type="button" class="btn btn-ghost btn-sm" style="color:var(--color-danger);" data-del-comment="${esc(c.id)}">삭제</button>` : ""}
                      ${c.canRestore ? `<button type="button" class="btn btn-secondary btn-sm" data-restore-comment="${esc(c.id)}">복구</button>` : ""}
                    </div>
                  </div>

                  ${c.isDeleted
                    ? `<p class="comment-body" style="font-style:italic;color:var(--color-text-muted);">삭제된 댓글입니다.</p>`
                    : `<p class="comment-body" data-comment-body="${esc(c.id)}">${esc(c.body)}</p>`}

                  ${!c.isDeleted && c.attachments && c.attachments.length > 0 ? `
                    <div class="attachment-list">
                      ${c.attachments.map((a) => `
                        <div class="attachment-chip">
                          <a href="${esc(a.downloadUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.originalFilename)}</a>
                          <span class="attachment-size">${esc(formatBytes(a.sizeBytes))}</span>
                        </div>
                      `).join("")}
                    </div>
                  ` : ""}
                </article>
              `).join("")}
            </div>
          `}
        </section>
      </div>
    `;

    if (wantsDomainOpen && !didAutoScroll) {
      didAutoScroll = true;
      requestAnimationFrame(() => {
        const target = container.querySelector("#domainAccordion");
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
          const trigger = container.querySelector("#domainAccordionBtn");
          if (trigger) trigger.focus({ preventScroll: true });
        }
      });
    }

    const toggleAccordion = (cardId, btnId, bodyId, setter) => {
      const btn = container.querySelector(`#${btnId}`);
      const card = container.querySelector(`#${cardId}`);
      const body = container.querySelector(`#${bodyId}`);
      btn.addEventListener("click", () => {
        const next = body.hidden;
        body.hidden = !next;
        card.classList.toggle("is-open", next);
        btn.setAttribute("aria-expanded", next ? "true" : "false");
        setter(next);
      });
    };
    toggleAccordion("domainAccordion", "domainAccordionBtn", "domainAccordionBody", (v) => { domainAccordionOpen = v; });
    toggleAccordion("credsAccordion", "credsAccordionBtn", "credsAccordionBody", (v) => { credsAccordionOpen = v; });

    const editBtn = container.querySelector("#editProjectBtn");
    if (editBtn) {
      editBtn.addEventListener("click", () => {
        openProjectFormModal({
          project: p,
          hostingInfo: h,
          assignableUsers,
          isSuperAdmin: ctx.user.role === "super_admin",
          canManageCredentials: Boolean(perms.canManageCredentials),
          onSaved: () => loadAndRender()
        });
      });
    }

    const bindHostingPwReveal = () => {
      const revealBtn = container.querySelector("#revealHostingPwBtn");
      if (!revealBtn) return;
      revealBtn.addEventListener("click", async () => {
        const displayEl = container.querySelector("#hostingPwDisplay");
        const actionsEl = container.querySelector("#hostingPwActions");
        revealBtn.disabled = true;
        try {
          const res = await api.revealHostingPassword(p.id);
          let remaining = res.revealSeconds || 15;
          displayEl.textContent = res.secret;

          const hideSecret = () => {
            clearInterval(timer);
            displayEl.textContent = "••••••••••••";
            actionsEl.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" id="revealHostingPwBtn">일시 보기 (15초)</button>`;
            bindHostingPwReveal();
          };

          actionsEl.innerHTML = `
            <span class="badge badge-warning tabular-nums" id="hostingPwCountdown">${remaining}초 후 숨김</span>
            <button type="button" class="btn btn-secondary btn-sm" id="copyHostingPwBtn">복사</button>
            <button type="button" class="btn btn-ghost btn-sm" id="hideHostingPwBtn">숨기기</button>
          `;

          actionsEl.querySelector("#copyHostingPwBtn").addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(res.secret);
              showToast("호스팅 패스워드가 복사되었습니다.", "success");
            } catch {
              showToast("클립보드 복사를 지원하지 않는 환경입니다.", "error");
            }
          });

          const timer = setInterval(() => {
            remaining -= 1;
            const cd = actionsEl.querySelector("#hostingPwCountdown");
            if (remaining <= 0) {
              hideSecret();
            } else if (cd) {
              cd.textContent = `${remaining}초 후 숨김`;
            }
          }, 1000);
          revealTimers.push(timer);

          actionsEl.querySelector("#hideHostingPwBtn").addEventListener("click", hideSecret);
        } catch (err) {
          revealBtn.disabled = false;
          showToast(err.message, "error");
        }
      });
    };
    bindHostingPwReveal();

    const archiveBtn = container.querySelector("#archiveToggleBtn");
    if (archiveBtn) {
      archiveBtn.addEventListener("click", async () => {
        const nextArchived = !p.isArchived;
        const ok = await confirmDialog({
          title: nextArchived ? "프로젝트 보관" : "프로젝트 보관 해제",
          message: nextArchived ? `'${p.name}' 프로젝트를 보관 처리할까요?` : `'${p.name}' 프로젝트를 다시 운영 목록으로 복원할까요?`,
          confirmLabel: nextArchived ? "보관하기" : "복원하기"
        });
        if (!ok) return;
        try {
          await api.archiveProject(p.id, nextArchived);
          showToast(nextArchived ? "보관 처리되었습니다." : "보관이 해제되었습니다.", "success");
          loadAndRender();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }

    const accessBtn = container.querySelector("#manageAccessBtn");
    if (accessBtn) {
      accessBtn.addEventListener("click", () => openAccessModal(p, assignableUsers, accessList, loadAndRender));
    }

    const addCredBtn = container.querySelector("#addCredentialBtn");
    if (addCredBtn) {
      addCredBtn.addEventListener("click", () => openCredentialModal(p.id, null, () => {
        credsAccordionOpen = true;
        loadAndRender();
      }));
    }

    container.querySelectorAll("[data-edit-cred]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.getAttribute("data-edit-cred");
        const cred = creds.find((x) => x.id === cid);
        if (!cred) return;
        openCredentialModal(p.id, cred, () => {
          credsAccordionOpen = true;
          loadAndRender();
        });
      });
    });

    container.querySelectorAll("[data-del-cred]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cid = btn.getAttribute("data-del-cred");
        const label = btn.getAttribute("data-del-label");
        const ok = await confirmDialog({
          title: "접속 정보 삭제",
          message: `'${label}' 접속 정보를 삭제할까요? 이 작업은 되돌릴 수 없습니다.`,
          confirmLabel: "삭제",
          danger: true
        });
        if (!ok) return;
        try {
          await api.deleteCredential(p.id, cid);
          showToast("접속 정보가 삭제되었습니다.", "success");
          credsAccordionOpen = true;
          loadAndRender();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    const bindCredReveal = (btn) => {
      btn.addEventListener("click", async () => {
        const cid = btn.getAttribute("data-reveal-cred");
        const displayEl = container.querySelector(`[data-secret-display="${cid}"]`);
        const actionsEl = container.querySelector(`[data-secret-actions="${cid}"]`);
        btn.disabled = true;
        try {
          const res = await api.revealCredential(p.id, cid);
          let remaining = res.revealSeconds || 15;
          displayEl.textContent = res.secret;

          const hideSecret = () => {
            clearInterval(timer);
            displayEl.textContent = "••••••••••••";
            actionsEl.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" data-reveal-cred="${esc(cid)}">일시 보기 (15초)</button>`;
            bindCredReveal(actionsEl.querySelector("[data-reveal-cred]"));
          };

          actionsEl.innerHTML = `
            <span class="badge badge-warning tabular-nums" data-countdown="${esc(cid)}">${remaining}초 후 숨김</span>
            <button type="button" class="btn btn-secondary btn-sm" data-copy-secret>복사</button>
            <button type="button" class="btn btn-ghost btn-sm" data-hide-secret>숨기기</button>
          `;

          actionsEl.querySelector("[data-copy-secret]").addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(res.secret);
              showToast("비밀번호가 복사되었습니다.", "success");
            } catch {
              showToast("클립보드 복사를 지원하지 않는 환경입니다.", "error");
            }
          });

          const timer = setInterval(() => {
            remaining -= 1;
            const cd = actionsEl.querySelector(`[data-countdown="${cid}"]`);
            if (remaining <= 0) {
              hideSecret();
            } else if (cd) {
              cd.textContent = `${remaining}초 후 숨김`;
            }
          }, 1000);
          revealTimers.push(timer);

          actionsEl.querySelector("[data-hide-secret]").addEventListener("click", hideSecret);
        } catch (err) {
          btn.disabled = false;
          showToast(err.message, "error");
        }
      });
    };
    container.querySelectorAll("[data-reveal-cred]").forEach(bindCredReveal);

    const projFilesInput = container.querySelector("#projectFilesInput");
    if (projFilesInput) {
      projFilesInput.addEventListener("change", async () => {
        const files = Array.from(projFilesInput.files || []);
        if (files.length === 0) return;
        try {
          await uploadSelectedFiles(p.id, null, files);
          showToast(`파일 ${files.length}건이 첨부되었습니다.`, "success");
          loadAndRender();
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          projFilesInput.value = "";
        }
      });
    }

    container.querySelectorAll("[data-del-att]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const aid = btn.getAttribute("data-del-att");
        const ok = await confirmDialog({
          title: "첨부파일 삭제",
          message: "이 첨부파일을 삭제할까요?",
          confirmLabel: "삭제",
          danger: true
        });
        if (!ok) return;
        try {
          await api.deleteAttachment(aid);
          showToast("첨부파일이 삭제되었습니다.", "success");
          loadAndRender();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    const commentFilesInput = container.querySelector("#commentFilesInput");
    const commentFilesPreview = container.querySelector("#commentFilesPreview");
    if (commentFilesInput && commentFilesPreview) {
      commentFilesInput.addEventListener("change", () => {
        const files = Array.from(commentFilesInput.files || []);
        commentFilesPreview.textContent = files.length === 0
          ? "선택된 파일 없음"
          : `${files.length}개 선택됨: ${files.map((f) => f.name).join(", ")}`;
      });
    }

    const commentForm = container.querySelector("#commentForm");
    if (commentForm) {
      commentForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const bodyInput = container.querySelector("#commentBodyInput");
        const submitBtn = container.querySelector("#commentSubmitBtn");
        const text = bodyInput.value.trim();
        const files = commentFilesInput ? Array.from(commentFilesInput.files || []) : [];
        if (!text) return;

        submitBtn.disabled = true;
        try {
          const res = await api.createComment(p.id, text);
          if (files.length > 0 && res.comment && res.comment.id) {
            await uploadSelectedFiles(p.id, res.comment.id, files);
          }
          showToast("작업 댓글이 등록되었습니다.", "success");
          loadAndRender();
        } catch (err) {
          showToast(err.message, "error");
          submitBtn.disabled = false;
        }
      });
    }

    container.querySelectorAll("[data-edit-comment]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.getAttribute("data-edit-comment");
        const current = comments.find((x) => x.id === cid);
        if (!current) return;
        openModal({
          title: "댓글 수정",
          size: "sm",
          bodyHtml: `
            <form id="editCommentForm" class="auth-form">
              <textarea id="editCommentBody" class="textarea" required>${esc(current.body)}</textarea>
              <div class="form-actions-row">
                <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
                <button type="submit" class="btn btn-primary">저장</button>
              </div>
            </form>
          `,
          onMount(bodyEl, close) {
            bodyEl.querySelector('[data-act="cancel"]').onclick = () => close(true);
            bodyEl.querySelector("#editCommentForm").addEventListener("submit", async (e) => {
              e.preventDefault();
              const nextBody = bodyEl.querySelector("#editCommentBody").value.trim();
              if (!nextBody) return;
              try {
                await api.updateComment(p.id, cid, nextBody);
                close(true);
                showToast("댓글이 수정되었습니다.", "success");
                loadAndRender();
              } catch (err) {
                showToast(err.message, "error");
              }
            });
          }
        });
      });
    });

    container.querySelectorAll("[data-del-comment]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cid = btn.getAttribute("data-del-comment");
        const ok = await confirmDialog({
          title: "댓글 삭제",
          message: "이 댓글을 삭제할까요? 추후 복구할 수 있습니다.",
          confirmLabel: "삭제",
          danger: true
        });
        if (!ok) return;
        try {
          await api.deleteComment(p.id, cid);
          showToast("댓글이 삭제되었습니다.", "success");
          loadAndRender();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelectorAll("[data-restore-comment]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cid = btn.getAttribute("data-restore-comment");
        try {
          await api.restoreComment(p.id, cid);
          showToast("댓글이 복구되었습니다.", "success");
          loadAndRender();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  await loadAndRender();
  return clearRevealTimers;
}

async function uploadSelectedFiles(projectId, commentId, files) {
  if (files.length > 5) throw new Error("한 번에 최대 5개까지 첨부할 수 있습니다.");
  const maxBytes = 4 * 1024 * 1024;
  let totalBytes = 0;
  const encoded = [];
  for (const file of files) {
    if (file.size > maxBytes) {
      throw new Error(`Netlify Functions 업로드 제한으로 파일 크기는 4MB 이하만 허용됩니다: ${file.name}`);
    }
    totalBytes += file.size;
    if (totalBytes > maxBytes) {
      throw new Error("한 번에 업로드하는 파일 합계는 4MB 이하만 허용됩니다.");
    }
    const dataBase64 = await readFileAsBase64(file);
    encoded.push({
      filename: file.name,
      mimeType: file.type || "application/octet-stream",
      dataBase64
    });
  }
  return api.uploadAttachments(projectId, { commentId: commentId || "", files: encoded });
}

function openAccessModal(project, assignableUsers, accessList, onSaved) {
  const managers = assignableUsers.filter((u) => u.role !== "super_admin");
  const accessMap = new Map(accessList.map((a) => [a.userId, a]));

  openModal({
    title: "담당자 접근 및 접속정보 열람 권한",
    bodyHtml: `
      <p class="card-subtitle" style="margin:0 0 16px;color:var(--color-text-secondary);">
        최고 관리자는 모든 프로젝트와 접속 정보에 접근할 수 있습니다. 아래에서 담당자별 허용 범위를 설정하세요.
      </p>
      <form id="accessForm" class="auth-form">
        ${managers.length === 0 ? `<p class="card-subtitle" style="margin:0;">등록된 활성 담당자 계정이 없습니다.</p>` : `
          <div class="cred-list">
            ${managers.map((u) => {
              const cur = accessMap.get(u.id);
              const hasAccess = Boolean(cur);
              return `
                <div class="cred-item" data-user-row="${esc(u.id)}">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                    <div>
                      <strong>${esc(u.displayName)}</strong>
                      <span class="comment-time">(${esc(u.username)})</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
                      <label class="checkbox-label">
                        <input type="checkbox" data-role="access" ${hasAccess ? "checked" : ""} />
                        <span>프로젝트 열람/편집</span>
                      </label>
                      <label class="checkbox-label">
                        <input type="checkbox" data-role="creds" ${cur && cur.canViewCredentials ? "checked" : ""} />
                        <span>접속 비밀번호 열람 허용</span>
                      </label>
                    </div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        `}
        <div class="form-actions-row">
          <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
          <button type="submit" class="btn btn-primary">권한 저장</button>
        </div>
      </form>
    `,
    onMount(bodyEl, close) {
      bodyEl.querySelector('[data-act="cancel"]').onclick = () => close(true);
      bodyEl.querySelectorAll("[data-user-row]").forEach((row) => {
        const accCb = row.querySelector('[data-role="access"]');
        const credCb = row.querySelector('[data-role="creds"]');
        credCb.addEventListener("change", () => { if (credCb.checked) accCb.checked = true; });
        accCb.addEventListener("change", () => { if (!accCb.checked) credCb.checked = false; });
      });

      bodyEl.querySelector("#accessForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const entries = [];
        bodyEl.querySelectorAll("[data-user-row]").forEach((row) => {
          const userId = row.getAttribute("data-user-row");
          const canEdit = row.querySelector('[data-role="access"]').checked;
          const canViewCredentials = row.querySelector('[data-role="creds"]').checked;
          if (canEdit) entries.push({ userId, canEdit: true, canViewCredentials });
        });
        try {
          await api.updateProjectAccess(project.id, entries);
          close(true);
          showToast("접근 권한이 저장되었습니다.", "success");
          onSaved();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }
  });
}

function openCredentialModal(projectId, cred, onSaved) {
  const isEdit = Boolean(cred);
  const c = cred || {
    credType: "ftp_sftp",
    label: "",
    protocol: "sftp",
    hostOrUrl: "",
    port: "",
    dbType: "",
    dbName: "",
    username: "",
    secretRef: "",
    notes: ""
  };

  openModal({
    title: isEdit ? "접속 정보 수정" : "접속 정보 추가",
    bodyHtml: `
      <form id="credForm" class="auth-form" novalidate>
        <div class="form-grid-2">
          <div class="field">
            <label for="cfType" class="field-label">접속 유형 <span class="req">*</span></label>
            <select id="cfType" class="select" ${isEdit ? "disabled" : ""}>
              <option value="ftp_sftp" ${c.credType === "ftp_sftp" ? "selected" : ""}>FTP / SFTP</option>
              <option value="db" ${c.credType === "db" ? "selected" : ""}>데이터베이스 (DB)</option>
              <option value="web_admin" ${c.credType === "web_admin" ? "selected" : ""}>홈페이지 관리자</option>
            </select>
          </div>
          <div class="field">
            <label for="cfLabel" class="field-label">항목 이름 <span class="req">*</span></label>
            <input type="text" id="cfLabel" class="input" required value="${esc(c.label)}" placeholder="예: 운영 SFTP, 홈페이지 관리자" />
          </div>
          <div class="field" id="cfProtocolWrap">
            <label for="cfProtocol" class="field-label">프로토콜</label>
            <select id="cfProtocol" class="select">
              <option value="sftp" ${c.protocol === "sftp" ? "selected" : ""}>SFTP (권장)</option>
              <option value="ftps" ${c.protocol === "ftps" ? "selected" : ""}>FTPS</option>
              <option value="ftp" ${c.protocol === "ftp" ? "selected" : ""}>FTP (기존 호환 기록용)</option>
              <option value="https" ${c.protocol === "https" ? "selected" : ""}>HTTPS</option>
              <option value="tls" ${c.protocol === "tls" ? "selected" : ""}>TLS</option>
            </select>
          </div>
          <div class="field">
            <label for="cfPort" class="field-label">포트 (선택)</label>
            <input type="number" id="cfPort" class="input" min="1" max="65535" value="${esc(c.port ?? "")}" placeholder="예: 22, 5432, 443" />
          </div>
          <div class="field col-span-2">
            <label for="cfHost" class="field-label">접속 주소 / URL</label>
            <input type="text" id="cfHost" class="input" value="${esc(c.hostOrUrl)}" placeholder="예: sftp.example.com 또는 https://example.com/admin" />
          </div>
          <div class="field" id="cfDbTypeWrap">
            <label for="cfDbType" class="field-label">DB 종류</label>
            <input type="text" id="cfDbType" class="input" value="${esc(c.dbType)}" placeholder="예: PostgreSQL, MySQL" />
          </div>
          <div class="field" id="cfDbNameWrap">
            <label for="cfDbName" class="field-label">DB 이름</label>
            <input type="text" id="cfDbName" class="input" value="${esc(c.dbName)}" placeholder="예: client_prod" />
          </div>
          <div class="field">
            <label for="cfUsername" class="field-label">사용자 ID</label>
            <input type="text" id="cfUsername" class="input" value="${esc(c.username)}" placeholder="접속 계정 아이디" />
          </div>
          <div class="field">
            <label for="cfSecret" class="field-label">비밀번호 ${isEdit ? "(변경 시에만 입력)" : "(암호화 저장)"}</label>
            <input type="password" id="cfSecret" class="input" autocomplete="new-password" placeholder="${isEdit && c.hasSecret ? "비워두면 기존 암호 유지" : "비밀번호 입력"}" />
          </div>
          <div class="field col-span-2">
            <label for="cfSecretRef" class="field-label">외부 보안 저장소 참조 (선택)</label>
            <input type="text" id="cfSecretRef" class="input" value="${esc(c.secretRef)}" placeholder="예: 1password://..., vault://..." />
          </div>
          <div class="field col-span-2">
            <label for="cfNotes" class="field-label">메모 (비밀값 입력 금지)</label>
            <textarea id="cfNotes" class="textarea" style="min-height:76px;">${esc(c.notes)}</textarea>
          </div>
        </div>
        <div id="cfError" class="inline-alert inline-alert-danger" role="alert" hidden></div>
        <div class="form-actions-row">
          <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "수정 저장" : "추가 저장"}</button>
        </div>
      </form>
    `,
    onMount(bodyEl, close) {
      const typeSel = bodyEl.querySelector("#cfType");
      const dbTypeWrap = bodyEl.querySelector("#cfDbTypeWrap");
      const dbNameWrap = bodyEl.querySelector("#cfDbNameWrap");
      const syncFields = () => {
        const isDb = typeSel.value === "db";
        dbTypeWrap.hidden = !isDb;
        dbNameWrap.hidden = !isDb;
      };
      syncFields();
      typeSel.addEventListener("change", syncFields);

      bodyEl.querySelector('[data-act="cancel"]').onclick = () => close(true);
      const errBox = bodyEl.querySelector("#cfError");

      bodyEl.querySelector("#credForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const payload = {
          credType: typeSel.value,
          label: bodyEl.querySelector("#cfLabel").value.trim(),
          protocol: bodyEl.querySelector("#cfProtocol").value,
          hostOrUrl: bodyEl.querySelector("#cfHost").value.trim(),
          port: bodyEl.querySelector("#cfPort").value.trim(),
          dbType: bodyEl.querySelector("#cfDbType").value.trim(),
          dbName: bodyEl.querySelector("#cfDbName").value.trim(),
          username: bodyEl.querySelector("#cfUsername").value.trim(),
          secret: bodyEl.querySelector("#cfSecret").value,
          secretRef: bodyEl.querySelector("#cfSecretRef").value.trim(),
          notes: bodyEl.querySelector("#cfNotes").value.trim()
        };
        if (!payload.label) {
          errBox.textContent = "항목 이름을 입력해 주세요.";
          errBox.hidden = false;
          return;
        }
        try {
          if (isEdit) await api.updateCredential(projectId, c.id, payload);
          else await api.createCredential(projectId, payload);
          close(true);
          showToast(isEdit ? "접속 정보가 수정되었습니다." : "접속 정보가 안전하게 저장되었습니다.", "success");
          onSaved();
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
      });
    }
  });
}
