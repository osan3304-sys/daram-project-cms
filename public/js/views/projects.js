import { api } from "../api.js";
import { icons } from "../icons.js";
import {
  esc,
  renderStatusBadge,
  renderExpiryBadge,
  formatDateShort,
  safeExternalUrl,
  confirmDialog,
  showToast
} from "../utils.js";
import { openProjectFormModal } from "./project-form.js";

const FILTER_TABS = [
  { key: "all", label: "전체" },
  { key: "planned", label: "진행 예정" },
  { key: "in_progress", label: "제작 중" },
  { key: "maintenance", label: "유지보수" },
  { key: "completed", label: "완료" }
];

const EXPIRY_LABELS = {
  all: "만료 전체",
  overdue: "만료 초과",
  soon_7: "7일 이내 만료",
  soon_30: "30일 이내 만료",
  soon_60: "60일 이내 만료",
  soon: "기간 내 만료 임박",
  attention: "만료 초과 + 임박",
  none: "만료일 미입력"
};

export async function renderProjectsView(container, ctx, queryParams = {}) {
  const state = {
    status: queryParams.status || "all",
    assignee: queryParams.assignee || "all",
    expiry: queryParams.expiry || "all",
    due: queryParams.due || "all",
    days: Number(queryParams.days || 30) || 30,
    q: queryParams.q || "",
    archived: queryParams.archived === "true",
    sort: queryParams.sort || "updated_desc",
    page: Number(queryParams.page || 1) || 1,
    pageSize: Number(queryParams.pageSize || 25) || 25,
    assignableUsers: []
  };
  const isSuperAdmin = ctx.user.role === "super_admin";

  let abortCtrl = null;
  let debounceTimer = null;
  let reqSeq = 0;

  // Render static header & filter toolbar ONCE so typing/filtering never loses focus (large-list UX)
  container.innerHTML = `
    <div class="page-header">
      <div class="page-title-group">
        <h1 class="page-title" id="projectsPageTitle">프로젝트 관리</h1>
        <p class="page-subtitle tabular-nums" id="projectsCountSubtitle">프로젝트 목록을 불러오는 중...</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-secondary" id="toggleArchiveViewBtn">
          ${state.archived ? "운영 프로젝트 보기" : "보관함 보기"}
        </button>
        ${isSuperAdmin ? `<button type="button" class="btn btn-primary" id="listNewProjectBtn">${icons.plus}<span>새 프로젝트</span></button>` : ""}
      </div>
    </div>

    <section class="toolbar-card" aria-label="프로젝트 필터 및 검색">
      <div class="filter-row">
        <div class="filter-pills" role="tablist" aria-label="진행 상태 필터" id="statusFilterTabs">
          ${FILTER_TABS.map((t) => `
            <button type="button" role="tab" aria-selected="${state.status === t.key ? "true" : "false"}"
              class="filter-pill ${state.status === t.key ? "is-active" : ""}" data-status="${t.key}">
              <span>${t.label}</span>
              <span class="filter-count" data-status-count="${t.key}">-</span>
            </button>
          `).join("")}
        </div>
      </div>

      <form id="projectFilterForm" class="controls-row">
        <div class="controls-search">
          <input type="search" id="projectSearchInput" class="input" value="${esc(state.q)}"
            placeholder="프로젝트명, 고객사, 담당자, 도메인 검색 (비밀번호 제외)" aria-label="프로젝트 목록 검색" />
        </div>

        <select id="projectAssigneeSelect" class="select filter-select" aria-label="담당자 필터">
          <option value="all" ${state.assignee === "all" ? "selected" : ""}>전체 담당자</option>
          <option value="unassigned" ${state.assignee === "unassigned" ? "selected" : ""}>미배정</option>
        </select>

        <select id="projectExpirySelect" class="select filter-select" aria-label="만료 상태 필터">
          <option value="all" ${state.expiry === "all" ? "selected" : ""}>만료 전체</option>
          <option value="overdue" ${state.expiry === "overdue" ? "selected" : ""}>만료 초과</option>
          <option value="soon_7" ${state.expiry === "soon_7" ? "selected" : ""}>7일 이내 만료</option>
          <option value="soon_30" ${state.expiry === "soon_30" ? "selected" : ""}>30일 이내 만료</option>
          <option value="soon_60" ${state.expiry === "soon_60" ? "selected" : ""}>60일 이내 만료</option>
          <option value="attention" ${state.expiry === "attention" ? "selected" : ""}>만료 초과 + 임박</option>
          <option value="none" ${state.expiry === "none" ? "selected" : ""}>만료일 미입력</option>
          ${state.expiry === "soon" ? `<option value="soon" selected>${esc(state.days)}일 이내 만료 임박</option>` : ""}
        </select>

        <select id="projectSortSelect" class="select filter-select" aria-label="정렬 기준">
          <option value="updated_desc" ${state.sort === "updated_desc" ? "selected" : ""}>최신 수정순</option>
          <option value="expiry_asc" ${state.sort === "expiry_asc" ? "selected" : ""}>만료일 임박순</option>
          <option value="due_asc" ${state.sort === "due_asc" ? "selected" : ""}>완료 예정일순</option>
          <option value="name_asc" ${state.sort === "name_asc" ? "selected" : ""}>프로젝트명순</option>
        </select>

        <select id="projectPageSizeSelect" class="select" style="width:auto;min-width:118px;" aria-label="페이지당 표시 건수">
          <option value="10" ${state.pageSize === 10 ? "selected" : ""}>10건씩</option>
          <option value="25" ${state.pageSize === 25 ? "selected" : ""}>25건씩</option>
          <option value="50" ${state.pageSize === 50 ? "selected" : ""}>50건씩</option>
          <option value="100" ${state.pageSize === 100 ? "selected" : ""}>100건씩</option>
        </select>

        <button type="submit" class="btn btn-secondary">검색</button>
        <button type="button" class="btn btn-ghost" id="resetFiltersBtn" hidden>필터 초기화</button>
      </form>

      <div id="activeFilterChips" class="active-filter-chips" hidden></div>
    </section>

    <div id="projectsResultsRegion" aria-live="polite">
      <div class="loading-box"><div class="spinner" aria-hidden="true"></div><p>프로젝트 목록을 불러오는 중입니다...</p></div>
    </div>
  `;

  const titleEl = container.querySelector("#projectsPageTitle");
  const subtitleEl = container.querySelector("#projectsCountSubtitle");
  const resultsEl = container.querySelector("#projectsResultsRegion");
  const searchInput = container.querySelector("#projectSearchInput");
  const assigneeSelect = container.querySelector("#projectAssigneeSelect");
  const expirySelect = container.querySelector("#projectExpirySelect");
  const sortSelect = container.querySelector("#projectSortSelect");
  const pageSizeSelect = container.querySelector("#projectPageSizeSelect");
  const resetBtn = container.querySelector("#resetFiltersBtn");
  const chipsEl = container.querySelector("#activeFilterChips");
  const archiveBtn = container.querySelector("#toggleArchiveViewBtn");

  function syncAssigneeOptions(users) {
    const prevVal = state.assignee;
    const opts = [
      `<option value="all"${prevVal === "all" ? " selected" : ""}>전체 담당자</option>`,
      `<option value="unassigned"${prevVal === "unassigned" ? " selected" : ""}>미배정</option>`,
      ...users.map((u) => `<option value="${esc(u.id)}"${prevVal === u.id ? " selected" : ""}>${esc(u.displayName)} (${esc(u.username)})</option>`)
    ];
    assigneeSelect.innerHTML = opts.join("");
  }

  function syncFilterUI() {
    titleEl.innerHTML = `프로젝트 관리 ${state.archived ? `<span class="badge badge-neutral" style="vertical-align:middle;">보관함</span>` : ""}`;
    archiveBtn.textContent = state.archived ? "운영 프로젝트 보기" : "보관함 보기";

    container.querySelectorAll("[data-status]").forEach((btn) => {
      const active = btn.getAttribute("data-status") === state.status;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    const hasActive = Boolean(
      state.q ||
      state.status !== "all" ||
      state.assignee !== "all" ||
      state.expiry !== "all" ||
      state.due !== "all"
    );
    resetBtn.hidden = !hasActive;

    const chips = [];
    if (state.assignee !== "all") {
      const u = state.assignableUsers.find((x) => x.id === state.assignee);
      const label = state.assignee === "unassigned" ? "미배정" : (u ? u.displayName : "선택 담당자");
      chips.push(`<span class="badge badge-neutral">담당자: ${esc(label)}</span>`);
    }
    if (state.expiry !== "all") {
      const label = state.expiry === "soon"
        ? `${state.days}일 이내 만료 임박`
        : (EXPIRY_LABELS[state.expiry] || state.expiry);
      chips.push(`<span class="badge badge-warning">만료: ${esc(label)}</span>`);
    }
    if (state.due !== "all") {
      chips.push(`<span class="badge badge-warning">마감: 초과 또는 ${esc(state.days)}일 이내 <button type="button" class="btn btn-ghost btn-sm" style="min-height:28px;padding:0 6px;" id="clearDueChipBtn" aria-label="마감 필터 해제">✕</button></span>`);
    }
    if (state.q) {
      chips.push(`<span class="badge badge-neutral">검색어: "${esc(state.q)}"</span>`);
    }

    chipsEl.hidden = chips.length === 0;
    chipsEl.innerHTML = chips.join("");
    const clearDueBtn = chipsEl.querySelector("#clearDueChipBtn");
    if (clearDueBtn) {
      clearDueBtn.addEventListener("click", () => {
        state.due = "all";
        state.page = 1;
        fetchAndRenderResults();
      });
    }
  }

  async function fetchAndRenderResults() {
    if (abortCtrl) abortCtrl.abort();
    abortCtrl = new AbortController();
    const mySeq = ++reqSeq;

    syncFilterUI();
    resultsEl.innerHTML = `<div class="loading-box"><div class="spinner" aria-hidden="true"></div><p>프로젝트 목록을 불러오는 중입니다...</p></div>`;

    let data;
    try {
      data = await api.listProjects({
        status: state.status,
        assignee: state.assignee,
        expiry: state.expiry,
        due: state.due,
        days: state.days,
        q: state.q,
        archived: state.archived ? "true" : "false",
        sort: state.sort,
        page: state.page,
        pageSize: state.pageSize
      }, { signal: abortCtrl.signal });
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (mySeq !== reqSeq) return;
      resultsEl.innerHTML = `
        <div class="card">
          <div class="inline-alert inline-alert-danger">${esc(err.message)}</div>
        </div>`;
      return;
    }

    if (mySeq !== reqSeq) return;

    state.assignableUsers = data.assignableUsers || [];
    syncAssigneeOptions(state.assignableUsers);
    syncFilterUI();

    const items = data.items || [];
    const counts = data.countsByStatus || {};

    subtitleEl.textContent = `총 ${data.total}건의 ${state.archived ? "보관된" : "운영"} 프로젝트 (페이지 ${data.page} / ${data.totalPages})`;
    FILTER_TABS.forEach((t) => {
      const cEl = container.querySelector(`[data-status-count="${t.key}"]`);
      if (cEl) cEl.textContent = String(counts[t.key] ?? 0);
    });

    if (items.length === 0) {
      resultsEl.innerHTML = `
        <section class="card">
          <div class="empty-state">
            <h3>${state.q || state.assignee !== "all" || state.expiry !== "all" || state.due !== "all" ? "조건에 맞는 프로젝트가 없습니다" : state.archived ? "보관된 프로젝트가 없습니다" : "등록된 프로젝트가 없습니다"}</h3>
            <p>${state.q || state.assignee !== "all" || state.expiry !== "all" || state.due !== "all"
              ? "검색어 또는 담당자·만료 필터 조건을 변경하거나 초기화해 보세요."
              : "우측 상단의 '새 프로젝트' 버튼으로 첫 프로젝트를 등록할 수 있습니다."}</p>
          </div>
        </section>
      `;
      return;
    }

    resultsEl.innerHTML = `
      <section class="table-card table-desktop-wrap" aria-label="프로젝트 목록 표">
        <div class="table-scroll-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>프로젝트명 · 고객사</th>
                <th>도메인 · 만료</th>
                <th>담당자</th>
                <th>상태</th>
                <th>최근 수정일</th>
                <th style="text-align:right;">관리</th>
              </tr>
            </thead>
            <tbody>
              ${items.map((p) => {
                const ext = safeExternalUrl(p.websiteUrl);
                const hasExpiryDays = p.nearestExpiryDays !== null && p.nearestExpiryDays !== undefined;
                const showExpiryBadge = hasExpiryDays && (Number(p.nearestExpiryDays) <= 30 || state.expiry !== "all" || state.sort === "expiry_asc");
                const expiryLink = `#/projects/${encodeURIComponent(p.id)}?section=domain&focus=${encodeURIComponent(p.nearestExpiryKind || "domain")}`;
                return `
                  <tr>
                    <td>
                      <div class="cell-stack">
                        <a href="#/projects/${encodeURIComponent(p.id)}" class="project-link">${esc(p.name)}</a>
                        <span class="cell-sub">${esc(p.clientName)}${p.dueDate ? ` · 완료예정 ${esc(p.dueDate)}` : ""}</span>
                      </div>
                    </td>
                    <td>
                      <div class="cell-stack">
                        ${ext
                          ? `<a href="${esc(ext)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(p.domainName || ext)} ${icons.external}</a>`
                          : `<span class="cell-sub">${esc(p.domainName || "-")}</span>`}
                        ${showExpiryBadge
                          ? `<a href="${expiryLink}" style="display:inline-flex;width:fit-content;" title="도메인·호스팅 정보 바로 열기">${renderExpiryBadge(p.nearestExpiryDays, p.nearestExpiryKindLabel || "")}</a>`
                          : ""}
                      </div>
                    </td>
                    <td>${p.assigneeName ? esc(p.assigneeName) : `<span class="badge badge-neutral">미지정</span>`}</td>
                    <td>${renderStatusBadge(p.status)}</td>
                    <td class="tabular-nums" style="color:var(--color-text-secondary);white-space:nowrap;">${esc(formatDateShort(p.updatedAt))}</td>
                    <td style="text-align:right;">
                      <div class="table-actions">
                        <a href="#/projects/${encodeURIComponent(p.id)}" class="btn btn-secondary btn-sm">상세</a>
                        ${isSuperAdmin ? `
                          <button type="button" class="btn btn-ghost btn-sm" data-archive-id="${esc(p.id)}" data-archive-name="${esc(p.name)}">
                            ${state.archived ? "복원" : "보관"}
                          </button>
                        ` : ""}
                      </div>
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>

        <div class="pagination-bar">
          <span class="pagination-info tabular-nums">
            페이지 ${esc(data.page)} / ${esc(data.totalPages)} (총 ${esc(data.total)}건 중 ${esc((data.page - 1) * data.pageSize + 1)}–${esc(Math.min(data.page * data.pageSize, data.total))}건)
          </span>
          <div class="pagination-btns">
            <button type="button" class="btn btn-secondary btn-sm" id="firstPageBtn" ${data.page <= 1 ? "disabled" : ""}>처음</button>
            <button type="button" class="btn btn-secondary btn-sm" id="prevPageBtn" ${data.page <= 1 ? "disabled" : ""}>이전</button>
            <button type="button" class="btn btn-secondary btn-sm" id="nextPageBtn" ${data.page >= data.totalPages ? "disabled" : ""}>다음</button>
            <button type="button" class="btn btn-secondary btn-sm" id="lastPageBtn" ${data.page >= data.totalPages ? "disabled" : ""}>마지막</button>
          </div>
        </div>
      </section>

      <!-- Mobile / 200% Zoom Card List (<= 900px, zero horizontal scroll) -->
      <section class="mobile-card-list" aria-label="프로젝트 목록">
        ${items.map((p) => {
          const ext = safeExternalUrl(p.websiteUrl);
          const hasExpiryDays = p.nearestExpiryDays !== null && p.nearestExpiryDays !== undefined;
          const showExpiryBadge = hasExpiryDays && (Number(p.nearestExpiryDays) <= 30 || state.expiry !== "all" || state.sort === "expiry_asc");
          const expiryLink = `#/projects/${encodeURIComponent(p.id)}?section=domain&focus=${encodeURIComponent(p.nearestExpiryKind || "domain")}`;
          return `
            <article class="mobile-project-card">
              <div class="mobile-project-top">
                <div class="item-main">
                  <a href="#/projects/${encodeURIComponent(p.id)}" class="project-link">${esc(p.name)}</a>
                  <span class="item-sub">${esc(p.clientName)}</span>
                </div>
                ${renderStatusBadge(p.status)}
              </div>
              <div class="mobile-project-meta">
                <div><strong style="color:var(--color-text-muted);font-weight:650;">담당자</strong><br/>${esc(p.assigneeName || "미지정")}</div>
                <div><strong style="color:var(--color-text-muted);font-weight:650;">최근 수정</strong><br/><span class="tabular-nums">${esc(formatDateShort(p.updatedAt))}</span></div>
              </div>
              ${ext ? `<a href="${esc(ext)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(p.domainName || ext)} ${icons.external}</a>` : ""}
              ${showExpiryBadge ? `<a href="${expiryLink}" style="width:fit-content;">${renderExpiryBadge(p.nearestExpiryDays, p.nearestExpiryKindLabel || "")}</a>` : ""}
              <div class="form-actions-row" style="justify-content:flex-start;margin-top:4px;">
                <a href="#/projects/${encodeURIComponent(p.id)}" class="btn btn-secondary btn-sm">상세 보기</a>
                ${isSuperAdmin ? `
                  <button type="button" class="btn btn-ghost btn-sm" data-archive-id="${esc(p.id)}" data-archive-name="${esc(p.name)}">
                    ${state.archived ? "보관 해제" : "보관"}
                  </button>
                ` : ""}
              </div>
            </article>
          `;
        }).join("")}

        <div class="card card-compact" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span class="pagination-info tabular-nums">${esc(data.page)} / ${esc(data.totalPages)} 페이지 (총 ${esc(data.total)}건)</span>
          <div class="pagination-btns">
            <button type="button" class="btn btn-secondary btn-sm" data-mobile-page="prev" ${data.page <= 1 ? "disabled" : ""}>이전</button>
            <button type="button" class="btn btn-secondary btn-sm" data-mobile-page="next" ${data.page >= data.totalPages ? "disabled" : ""}>다음</button>
          </div>
        </div>
      </section>
    `;

    resultsEl.querySelectorAll("[data-archive-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pid = btn.getAttribute("data-archive-id");
        const pname = btn.getAttribute("data-archive-name");
        const nextArchived = !state.archived;
        const ok = await confirmDialog({
          title: nextArchived ? "프로젝트 보관 확인" : "프로젝트 보관 해제",
          message: nextArchived
            ? `'${pname}' 프로젝트를 보관함으로 이동할까요? 삭제되지 않으며 언제든 복원할 수 있습니다.`
            : `'${pname}' 프로젝트를 운영 목록으로 복원할까요?`,
          confirmLabel: nextArchived ? "보관하기" : "복원하기"
        });
        if (!ok) return;
        try {
          await api.archiveProject(pid, nextArchived);
          showToast(nextArchived ? "프로젝트가 보관되었습니다." : "프로젝트가 복원되었습니다.", "success");
          fetchAndRenderResults();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    const goPage = (pNum) => {
      const clamped = Math.max(1, Math.min(data.totalPages, pNum));
      if (clamped !== state.page) {
        state.page = clamped;
        fetchAndRenderResults();
      }
    };
    const firstBtn = resultsEl.querySelector("#firstPageBtn");
    const prevBtn = resultsEl.querySelector("#prevPageBtn");
    const nextBtn = resultsEl.querySelector("#nextPageBtn");
    const lastBtn = resultsEl.querySelector("#lastPageBtn");
    if (firstBtn) firstBtn.addEventListener("click", () => goPage(1));
    if (prevBtn) prevBtn.addEventListener("click", () => goPage(state.page - 1));
    if (nextBtn) nextBtn.addEventListener("click", () => goPage(state.page + 1));
    if (lastBtn) lastBtn.addEventListener("click", () => goPage(data.totalPages));
    const mPrev = resultsEl.querySelector('[data-mobile-page="prev"]');
    const mNext = resultsEl.querySelector('[data-mobile-page="next"]');
    if (mPrev) mPrev.addEventListener("click", () => goPage(state.page - 1));
    if (mNext) mNext.addEventListener("click", () => goPage(state.page + 1));
  }

  container.querySelectorAll("[data-status]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.status = btn.getAttribute("data-status");
      state.page = 1;
      fetchAndRenderResults();
    });
  });

  searchInput.addEventListener("input", () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const nextQ = searchInput.value.trim();
      if (nextQ !== state.q) {
        state.q = nextQ;
        state.page = 1;
        fetchAndRenderResults();
      }
    }, 280);
  });

  container.querySelector("#projectFilterForm").addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(debounceTimer);
    state.q = searchInput.value.trim();
    state.page = 1;
    fetchAndRenderResults();
  });

  assigneeSelect.addEventListener("change", () => {
    state.assignee = assigneeSelect.value;
    state.page = 1;
    fetchAndRenderResults();
  });

  expirySelect.addEventListener("change", () => {
    state.expiry = expirySelect.value;
    state.page = 1;
    fetchAndRenderResults();
  });

  sortSelect.addEventListener("change", () => {
    state.sort = sortSelect.value;
    state.page = 1;
    fetchAndRenderResults();
  });

  pageSizeSelect.addEventListener("change", () => {
    state.pageSize = Number(pageSizeSelect.value) || 25;
    state.page = 1;
    fetchAndRenderResults();
  });

  resetBtn.addEventListener("click", () => {
    clearTimeout(debounceTimer);
    state.status = "all";
    state.assignee = "all";
    state.expiry = "all";
    state.due = "all";
    state.q = "";
    state.page = 1;
    searchInput.value = "";
    assigneeSelect.value = "all";
    expirySelect.value = "all";
    fetchAndRenderResults();
  });

  archiveBtn.addEventListener("click", () => {
    state.archived = !state.archived;
    state.status = "all";
    state.page = 1;
    fetchAndRenderResults();
  });

  const newBtn = container.querySelector("#listNewProjectBtn");
  if (newBtn) {
    newBtn.addEventListener("click", () => {
      openProjectFormModal({
        assignableUsers: state.assignableUsers,
        isSuperAdmin,
        onSaved: () => fetchAndRenderResults()
      });
    });
  }

  await fetchAndRenderResults();

  return () => {
    clearTimeout(debounceTimer);
    if (abortCtrl) abortCtrl.abort();
  };
}
