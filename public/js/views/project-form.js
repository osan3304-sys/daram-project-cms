import { api } from "../api.js";
import { icons } from "../icons.js";
import { esc, openModal, showToast } from "../utils.js";

const HOSTING_PROVIDERS = ["가비아", "카페24", "Netlify", "외부 서버"];

export function openProjectFormModal({
  project = null,
  hostingInfo = null,
  assignableUsers = [],
  isSuperAdmin = false,
  canManageCredentials = isSuperAdmin,
  onSaved
}) {
  const isEdit = Boolean(project);
  const p = project || {
    name: "",
    clientName: "",
    websiteUrl: "",
    assigneeId: "",
    status: "in_progress",
    startDate: "",
    dueDate: "",
    summary: ""
  };
  const h = hostingInfo || {
    domainName: "",
    domainRegistrar: "",
    domainExpiresAt: "",
    hostingProvider: "",
    serverHost: "",
    hostingExpiresAt: "",
    hostingAdminUrl: "",
    hostingAdminId: "",
    hasHostingAdminPassword: false,
    githubRepoUrl: "",
    deployProvider: "",
    deployAdminUrl: "",
    serverNotes: ""
  };

  const rawProvider = String(h.hostingProvider || "").trim();
  const hasLegacyProvider = Boolean(rawProvider) && !HOSTING_PROVIDERS.includes(rawProvider);
  const allowHostingSecretEdit = Boolean(isSuperAdmin || canManageCredentials);

  let isSubmitting = false;
  let dirty = false;
  let modalBodyRef = null;
  let lastFocusedField = null;
  let initialSnapshot = "";

  function getSelectedHostingProvider(bodyEl) {
    const checked = bodyEl.querySelector('input[name="pfHostingProvider"]:checked');
    return checked ? checked.value : "";
  }

  function readFormPayload(bodyEl) {
    const clearPwCb = bodyEl.querySelector("#pfClearHostingAdminPw");
    const hostingPwInput = bodyEl.querySelector("#pfHostingAdminPw");
    const hostingInfoPayload = {
      domainName: bodyEl.querySelector("#pfDomainName").value.trim(),
      domainRegistrar: bodyEl.querySelector("#pfDomainReg").value.trim(),
      domainExpiresAt: bodyEl.querySelector("#pfDomainExp").value,
      hostingProvider: getSelectedHostingProvider(bodyEl),
      serverHost: bodyEl.querySelector("#pfServerHost").value.trim(),
      hostingExpiresAt: bodyEl.querySelector("#pfHostExp").value,
      hostingAdminUrl: bodyEl.querySelector("#pfHostingAdminUrl").value.trim(),
      hostingAdminId: bodyEl.querySelector("#pfHostingAdminId").value.trim(),
      githubRepoUrl: bodyEl.querySelector("#pfGithub").value.trim(),
      deployProvider: bodyEl.querySelector("#pfDeployProvider").value.trim(),
      deployAdminUrl: bodyEl.querySelector("#pfDeployAdminUrl").value.trim(),
      serverNotes: bodyEl.querySelector("#pfServerNotes").value.trim()
    };

    if (allowHostingSecretEdit) {
      if (hostingPwInput && hostingPwInput.value) {
        hostingInfoPayload.hostingAdminPassword = hostingPwInput.value;
      }
      if (clearPwCb && clearPwCb.checked) {
        hostingInfoPayload.clearHostingAdminPassword = true;
      }
    }

    const payload = {
      name: bodyEl.querySelector("#pfName").value.trim(),
      clientName: bodyEl.querySelector("#pfClient").value.trim(),
      websiteUrl: bodyEl.querySelector("#pfWebsiteUrl").value.trim(),
      status: bodyEl.querySelector("#pfStatus").value,
      startDate: bodyEl.querySelector("#pfStartDate").value,
      dueDate: bodyEl.querySelector("#pfDueDate").value,
      summary: bodyEl.querySelector("#pfSummary").value.trim(),
      hostingInfo: hostingInfoPayload
    };
    if (isSuperAdmin) {
      payload.assigneeId = bodyEl.querySelector("#pfAssignee").value;
    }
    return payload;
  }

  const onBeforeUnload = (e) => {
    if (dirty && !isSubmitting) {
      e.preventDefault();
      e.returnValue = "";
    }
  };

  openModal({
    title: isEdit ? "프로젝트 정보 편집" : "새 프로젝트 등록",
    size: "lg",
    panelClass: "has-sticky-form",
    beforeClose() {
      if (!dirty || isSubmitting || !modalBodyRef) return true;
      const footerEl = modalBodyRef.querySelector(".modal-footer-sticky");
      const guardBar = modalBodyRef.querySelector("#pfUnsavedBar");
      if (guardBar) {
        guardBar.hidden = false;
        if (footerEl) {
          footerEl.classList.add("is-guard-open");
          footerEl.scrollTop = 0;
        }
        guardBar.scrollIntoView({ block: "nearest" });
        const keepBtn = guardBar.querySelector("#pfKeepEditingBtn");
        if (keepBtn) keepBtn.focus({ preventScroll: true });
      }
      return false;
    },
    onClose() {
      window.removeEventListener("beforeunload", onBeforeUnload);
      dirty = false;
      modalBodyRef = null;
      lastFocusedField = null;
    },
    bodyHtml: `
      <form id="projectForm" class="modal-sticky-form" novalidate>
        <nav class="form-section-tabs" aria-label="입력 구역 바로가기">
          <button type="button" class="form-section-tab is-active" data-scroll-sec="pfSecBasic">1. 기본 정보 (필수)</button>
          <button type="button" class="form-section-tab" data-scroll-sec="pfSecSchedule">2. 일정 · 작업 개요</button>
          <button type="button" class="form-section-tab" data-scroll-sec="pfSecHosting">3. 도메인 · 호스팅 (선택)</button>
        </nav>

        <div class="modal-scroll-area" id="pfScrollArea">
          <section class="form-section-box" id="pfSecBasic" aria-labelledby="pfSecBasicTitle">
            <div class="form-section-head">
              <h3 class="form-section-heading" id="pfSecBasicTitle">1. 기본 정보</h3>
              <span class="badge badge-success">필수 항목 포함</span>
            </div>
            <div class="form-grid-2">
              <div class="field col-span-2">
                <label for="pfName" class="field-label">프로젝트명 <span class="req">*</span></label>
                <input type="text" id="pfName" class="input" required value="${esc(p.name)}" placeholder="예: 솔빛 베이커리 공식 홈페이지 구축" />
              </div>

              <div class="field">
                <label for="pfClient" class="field-label">고객사명 <span class="req">*</span></label>
                <input type="text" id="pfClient" class="input" required value="${esc(p.clientName)}" placeholder="예: 솔빛 베이커리" />
              </div>

              <div class="field">
                <label for="pfStatus" class="field-label">진행 상태 <span class="req">*</span></label>
                <select id="pfStatus" class="select" required>
                  <option value="planned" ${p.status === "planned" ? "selected" : ""}>진행 예정</option>
                  <option value="in_progress" ${p.status === "in_progress" ? "selected" : ""}>제작 중</option>
                  <option value="maintenance" ${p.status === "maintenance" ? "selected" : ""}>유지보수</option>
                  <option value="completed" ${p.status === "completed" ? "selected" : ""}>완료</option>
                </select>
              </div>

              <div class="field">
                <label for="pfWebsiteUrl" class="field-label">홈페이지 URL (선택)</label>
                <input type="url" id="pfWebsiteUrl" class="input" value="${esc(p.websiteUrl)}" placeholder="https://example.com" />
              </div>

              <div class="field">
                <label for="pfAssignee" class="field-label">담당자 (선택)</label>
                <select id="pfAssignee" class="select" ${isSuperAdmin ? "" : "disabled"}>
                  <option value="">담당자 미지정</option>
                  ${assignableUsers.map((u) => `
                    <option value="${esc(u.id)}" ${p.assigneeId === u.id ? "selected" : ""}>${esc(u.displayName)} (${esc(u.username)})</option>
                  `).join("")}
                </select>
                ${!isSuperAdmin ? `<span class="field-hint">담당자 변경은 최고 관리자만 가능합니다.</span>` : ""}
              </div>
            </div>
          </section>

          <section class="form-section-box" id="pfSecSchedule" aria-labelledby="pfSecScheduleTitle">
            <div class="form-section-head">
              <h3 class="form-section-heading" id="pfSecScheduleTitle">2. 일정 및 작업 개요</h3>
              <span class="badge badge-neutral">선택 입력</span>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label for="pfStartDate" class="field-label">시작일</label>
                <input type="date" id="pfStartDate" class="input" value="${esc(p.startDate)}" />
              </div>

              <div class="field">
                <label for="pfDueDate" class="field-label">완료 예정일</label>
                <input type="date" id="pfDueDate" class="input" value="${esc(p.dueDate)}" />
                <span class="field-hint">입력 시 대시보드 마감 임박·초과 우선순위에 자동 반영됩니다.</span>
              </div>

              <div class="field col-span-2">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <label for="pfSummary" class="field-label">작업 개요 (업체 기본 설명)</label>
                  <span id="pfSummaryCount" class="field-hint tabular-nums">${esc(String(p.summary || "").length)}자</span>
                </div>
                <textarea id="pfSummary" class="textarea textarea-summary" rows="6"
                  placeholder="업체 소개, 주요 사업 분야, 홈페이지 제작 범위, 메뉴 구성, 유지보수 참고 사항 등을 여러 줄로 충분히 작성해 주세요.">${esc(p.summary)}</textarea>
                <span class="field-hint">줄바꿈이 상세 화면에 그대로 표시됩니다. 우측 하단을 드래그해 입력 칸을 더 넓힐 수 있습니다.</span>
              </div>
            </div>
          </section>

          <section class="form-section-box is-optional" id="pfSecHosting" aria-labelledby="pfSecHostingTitle">
            <div class="form-section-head">
              <h3 class="form-section-heading" id="pfSecHostingTitle">3. 도메인 · 호스팅 · 개발 링크</h3>
              <span class="badge badge-neutral">모두 선택</span>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label for="pfDomainName" class="field-label">도메인 주소</label>
                <input type="text" id="pfDomainName" class="input" value="${esc(h.domainName)}" placeholder="홈페이지 URL과 다를 때만 입력" />
              </div>
              <div class="field">
                <label for="pfDomainReg" class="field-label">도메인 등록업체</label>
                <input type="text" id="pfDomainReg" class="input" value="${esc(h.domainRegistrar)}" placeholder="예: 가비아, 후이즈" />
              </div>
              <div class="field">
                <label for="pfDomainExp" class="field-label">도메인 만료일</label>
                <input type="date" id="pfDomainExp" class="input" value="${esc(h.domainExpiresAt)}" />
              </div>
              <div class="field">
                <label for="pfHostExp" class="field-label">호스팅 만료일</label>
                <input type="date" id="pfHostExp" class="input" value="${esc(h.hostingExpiresAt)}" />
              </div>

              <div class="field col-span-2">
                <fieldset class="radio-fieldset">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <legend class="field-label">호스팅 업체</legend>
                    <button type="button" class="btn btn-ghost btn-sm" id="pfClearHostingProviderBtn">선택 해제</button>
                  </div>
                  <div class="radio-pill-group" role="radiogroup" aria-label="호스팅 업체 선택">
                    ${HOSTING_PROVIDERS.map((opt, idx) => `
                      <label class="radio-pill" for="pfHostOpt_${idx}">
                        <input type="radio" id="pfHostOpt_${idx}" name="pfHostingProvider" value="${esc(opt)}" ${rawProvider === opt ? "checked" : ""} />
                        <span>${esc(opt)}</span>
                      </label>
                    `).join("")}
                    ${hasLegacyProvider ? `
                      <label class="radio-pill is-legacy" for="pfHostOpt_legacy">
                        <input type="radio" id="pfHostOpt_legacy" name="pfHostingProvider" value="${esc(rawProvider)}" checked />
                        <span>기존 값 유지: ${esc(rawProvider)}</span>
                      </label>
                    ` : ""}
                  </div>
                  ${hasLegacyProvider ? `<span class="field-hint">기존 호스팅 값('${esc(rawProvider)}')이 손실되지 않도록 유지 중입니다. 위 4개 항목 중 하나를 선택하면 변경됩니다.</span>` : ""}
                </fieldset>
              </div>

              <div class="field">
                <label for="pfServerHost" class="field-label">서버 주소 / IP</label>
                <input type="text" id="pfServerHost" class="input" value="${esc(h.serverHost)}" placeholder="예: 203.0.113.10" />
              </div>

              <div class="field">
                <label for="pfHostingAdminUrl" class="field-label">호스팅 관리자 주소</label>
                <input type="url" id="pfHostingAdminUrl" class="input" value="${esc(h.hostingAdminUrl)}" placeholder="https://my.gabia.com 또는 https://hosting.cafe24.com" />
              </div>

              <div class="field">
                <label for="pfHostingAdminId" class="field-label">호스팅 관리자 아이디</label>
                <input type="text" id="pfHostingAdminId" class="input" autocomplete="off" value="${esc(h.hostingAdminId)}" placeholder="호스팅 관리 계정 아이디" />
              </div>

              <div class="field">
                <label for="pfHostingAdminPw" class="field-label">호스팅 관리자 패스워드 ${isEdit && h.hasHostingAdminPassword ? "(변경 시에만 입력)" : "(암호화 저장)"}</label>
                <div class="input-pw-wrap">
                  <input type="password" id="pfHostingAdminPw" class="input" autocomplete="new-password"
                    ${allowHostingSecretEdit ? "" : "disabled"}
                    placeholder="${!allowHostingSecretEdit ? "접속 비밀번호 권한 필요" : isEdit && h.hasHostingAdminPassword ? "비워두면 기존 패스워드 유지" : "호스팅 관리 패스워드 입력"}" />
                  <button type="button" id="pfToggleHostingPwBtn" class="pw-toggle-btn" ${allowHostingSecretEdit ? "" : "disabled"} aria-label="패스워드 표시" title="패스워드 표시">
                    ${icons.eye}
                  </button>
                </div>
                ${!allowHostingSecretEdit
                  ? `<span class="field-hint">호스팅 패스워드 등록·변경은 접속 비밀번호 권한이 있는 사용자만 가능합니다.</span>`
                  : isEdit && h.hasHostingAdminPassword
                    ? `<label class="checkbox-label" style="min-height:36px;"><input type="checkbox" id="pfClearHostingAdminPw" /><span>저장된 호스팅 패스워드 삭제</span></label>`
                    : `<span class="field-hint">서버에서 암호화 저장되며 기본 화면에는 마스킹 표시됩니다.</span>`}
              </div>

              <div class="field">
                <label for="pfGithub" class="field-label">GitHub Repository URL</label>
                <input type="url" id="pfGithub" class="input" value="${esc(h.githubRepoUrl)}" placeholder="https://github.com/..." />
              </div>
              <div class="field">
                <label for="pfDeployProvider" class="field-label">배포 서비스</label>
                <input type="text" id="pfDeployProvider" class="input" value="${esc(h.deployProvider)}" placeholder="예: Netlify, SFTP" />
              </div>
              <div class="field col-span-2">
                <label for="pfDeployAdminUrl" class="field-label">배포 관리 페이지 URL</label>
                <input type="url" id="pfDeployAdminUrl" class="input" value="${esc(h.deployAdminUrl)}" placeholder="https://app.netlify.com/..." />
              </div>
              <div class="field col-span-2">
                <label for="pfServerNotes" class="field-label">서버 관련 메모 (비밀번호 입력 금지)</label>
                <textarea id="pfServerNotes" class="textarea" style="min-height:84px;" placeholder="운영 주의사항만 기록하세요. 비밀번호는 위 호스팅 패스워드 또는 상세 화면의 접속 정보에 암호화 저장합니다.">${esc(h.serverNotes)}</textarea>
              </div>
            </div>
          </section>
        </div>

        <div class="modal-footer-sticky">
          <div id="pfError" class="inline-alert inline-alert-danger" role="alert" hidden></div>

          <div id="pfUnsavedBar" class="unsaved-guard-bar" role="alertdialog" aria-label="저장되지 않은 변경사항 경고" hidden>
            <span>저장하지 않은 변경사항이 있습니다. 닫으면 입력 내용이 사라집니다.</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary btn-sm" id="pfKeepEditingBtn">계속 작성</button>
              <button type="button" class="btn btn-danger-outline btn-sm" id="pfDiscardCloseBtn">저장 안 하고 닫기</button>
            </div>
          </div>

          <div class="modal-footer-row">
            <div class="modal-footer-meta">
              <span id="pfDirtyBadge" class="badge badge-warning" hidden>미저장 변경사항 있음</span>
              <span id="pfCleanHint" class="field-hint">필수 항목(*) 입력 후 저장해 주세요.</span>
            </div>
            <div class="form-actions-row" style="margin-top:0;">
              <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
              <button type="submit" class="btn btn-primary" id="pfSubmitBtn">${isEdit ? "변경사항 저장" : "프로젝트 저장"}</button>
            </div>
          </div>
        </div>
      </form>
    `,
    onMount(bodyEl, requestClose) {
      modalBodyRef = bodyEl;
      const form = bodyEl.querySelector("#projectForm");
      const scrollArea = bodyEl.querySelector("#pfScrollArea");
      const errBox = bodyEl.querySelector("#pfError");
      const submitBtn = bodyEl.querySelector("#pfSubmitBtn");
      const dirtyBadge = bodyEl.querySelector("#pfDirtyBadge");
      const cleanHint = bodyEl.querySelector("#pfCleanHint");
      const footerEl = bodyEl.querySelector(".modal-footer-sticky");
      const unsavedBar = bodyEl.querySelector("#pfUnsavedBar");
      const summaryInput = bodyEl.querySelector("#pfSummary");
      const summaryCount = bodyEl.querySelector("#pfSummaryCount");

      initialSnapshot = JSON.stringify(readFormPayload(bodyEl));
      window.addEventListener("beforeunload", onBeforeUnload);

      const updateDirty = () => {
        const nowSnap = JSON.stringify(readFormPayload(bodyEl));
        dirty = nowSnap !== initialSnapshot;
        dirtyBadge.hidden = !dirty;
        cleanHint.hidden = dirty;
        if (!dirty) {
          unsavedBar.hidden = true;
          if (footerEl) footerEl.classList.remove("is-guard-open");
        }
      };

      summaryInput.addEventListener("input", () => {
        summaryCount.textContent = `${summaryInput.value.length}자`;
      });

      const clearProviderBtn = bodyEl.querySelector("#pfClearHostingProviderBtn");
      if (clearProviderBtn) {
        clearProviderBtn.addEventListener("click", () => {
          bodyEl.querySelectorAll('input[name="pfHostingProvider"]').forEach((r) => { r.checked = false; });
          updateDirty();
        });
      }

      const hostingPwInput = bodyEl.querySelector("#pfHostingAdminPw");
      const toggleHostingPwBtn = bodyEl.querySelector("#pfToggleHostingPwBtn");
      if (hostingPwInput && toggleHostingPwBtn && allowHostingSecretEdit) {
        toggleHostingPwBtn.addEventListener("click", () => {
          const showing = hostingPwInput.type === "text";
          hostingPwInput.type = showing ? "password" : "text";
          toggleHostingPwBtn.innerHTML = showing ? icons.eye : icons.eyeOff;
          toggleHostingPwBtn.setAttribute("aria-label", showing ? "패스워드 표시" : "패스워드 숨기기");
        });
      }

      const clearPwCb = bodyEl.querySelector("#pfClearHostingAdminPw");
      if (clearPwCb && hostingPwInput) {
        clearPwCb.addEventListener("change", () => {
          if (clearPwCb.checked) hostingPwInput.value = "";
          hostingPwInput.disabled = clearPwCb.checked;
        });
      }

      form.addEventListener("input", updateDirty);
      form.addEventListener("change", updateDirty);

      const tabBtns = bodyEl.querySelectorAll("[data-scroll-sec]");
      tabBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const secId = btn.getAttribute("data-scroll-sec");
          const target = bodyEl.querySelector(`#${secId}`);
          tabBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
          if (target && scrollArea) {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        });
      });

      if (scrollArea) {
        scrollArea.addEventListener("focusin", (e) => {
          if (e.target && e.target.matches("input, select, textarea, button")) {
            lastFocusedField = e.target;
          }
        });
      }

      bodyEl.querySelector('[data-act="cancel"]').addEventListener("click", () => requestClose(false));
      bodyEl.querySelector("#pfKeepEditingBtn").addEventListener("click", () => {
        unsavedBar.hidden = true;
        if (footerEl) {
          footerEl.classList.remove("is-guard-open");
          footerEl.scrollTop = 0;
        }
        bodyEl.scrollTop = 0;
        form.scrollTop = 0;
        const focusTarget = (lastFocusedField && lastFocusedField.isConnected && !lastFocusedField.disabled)
          ? lastFocusedField
          : bodyEl.querySelector("#pfName");
        if (focusTarget) {
          if (typeof focusTarget.scrollIntoView === "function") {
            focusTarget.scrollIntoView({ block: "nearest" });
          }
          focusTarget.focus({ preventScroll: true });
        }
      });
      bodyEl.querySelector("#pfDiscardCloseBtn").addEventListener("click", () => {
        dirty = false;
        requestClose(true);
      });

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        unsavedBar.hidden = true;
        if (footerEl) footerEl.classList.remove("is-guard-open");

        const payload = readFormPayload(bodyEl);
        if (!payload.name || !payload.clientName) {
          errBox.textContent = "프로젝트명과 고객사명은 필수 입력 항목입니다.";
          errBox.hidden = false;
          const secBasic = bodyEl.querySelector("#pfSecBasic");
          if (secBasic) secBasic.scrollIntoView({ behavior: "smooth", block: "start" });
          (!payload.name ? bodyEl.querySelector("#pfName") : bodyEl.querySelector("#pfClient")).focus();
          return;
        }

        isSubmitting = true;
        submitBtn.disabled = true;
        try {
          const res = isEdit
            ? await api.updateProject(p.id, payload)
            : await api.createProject(payload);
          dirty = false;
          requestClose(true);
          showToast(isEdit ? "프로젝트 정보가 저장되었습니다." : "새 프로젝트가 등록되었습니다.", "success");
          if (typeof onSaved === "function") onSaved(res.project);
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        } finally {
          isSubmitting = false;
          submitBtn.disabled = false;
        }
      });
    }
  });
}
