import { api } from "../api.js";
import { icons } from "../icons.js";
import {
  esc,
  renderStatusBadge,
  renderExpiryBadge,
  renderDueBadge,
  formatDateTime,
  formatDateShort,
  safeExternalUrl
} from "../utils.js";
import { openProjectFormModal } from "./project-form.js";

const PERIOD_OPTIONS = [
  { value: 7, label: "최근 7일" },
  { value: 14, label: "최근 14일" },
  { value: 30, label: "최근 30일" },
  { value: 60, label: "최근 60일" },
  { value: 90, label: "최근 90일" }
];

function formatKoreanToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "long"
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value || "";
  const month = parts.find((p) => p.type === "month")?.value || "";
  const day = parts.find((p) => p.type === "day")?.value || "";
  const weekday = parts.find((p) => p.type === "weekday")?.value || "";
  return `${year}년 ${month}월 ${day}일 ${weekday}`;
}

export async function renderDashboardView(container, ctx, queryParams = {}) {
  const state = {
    assignee: queryParams.assignee || "all",
    days: Number(queryParams.days || 30) || 30
  };
  const isSuperAdmin = ctx.user.role === "super_admin";
  let abortCtrl = null;

  async function loadAndRender() {
    if (abortCtrl) abortCtrl.abort();
    abortCtrl = new AbortController();

    container.innerHTML = `<div class="loading-box"><div class="spinner" aria-hidden="true"></div><p>대시보드 데이터를 불러오는 중입니다...</p></div>`;

    let data;
    try {
      data = await api.dashboard({ assignee: state.assignee, days: state.days }, { signal: abortCtrl.signal });
    } catch (err) {
      if (err && err.name === "AbortError") return;
      container.innerHTML = `
        <div class="card">
          <div class="inline-alert inline-alert-danger">${esc(err.message)}</div>
        </div>`;
      return;
    }

    const m = data.metrics || {};
    const pr = data.priority || {
      overdueExpiryCount: 0,
      soonExpiryCount: (data.expiringSoon || []).filter((x) => Number(x.daysLeft) >= 0).length,
      overdueDueCount: 0,
      soonDueCount: 0,
      unassignedCount: 0
    };
    const recentProjects = data.recentProjects || [];
    const expiringSoon = data.expiringSoon || [];
    const dueAttention = data.dueAttention || [];
    const recentActivity = data.recentActivity || [];
    const filterUsers = data.assignableUsers || [];
    const hasCustomFilter = state.assignee !== "all" || state.days !== 30;
    const dueTotal = Number(pr.overdueDueCount || 0) + Number(pr.soonDueCount || 0);

    const activeTotal = Number(m.total || 0);
    const pct = (n) => (activeTotal > 0 ? Math.round((Number(n || 0) / activeTotal) * 100) : 0);

    const statusBars = [
      { key: "in_progress", label: "제작 중", count: Number(m.inProgress || 0), cls: "is-in-progress" },
      { key: "maintenance", label: "유지보수", count: Number(m.maintenance || 0), cls: "is-maintenance" },
      { key: "planned", label: "진행 예정", count: Number(m.planned || 0), cls: "is-planned" },
      { key: "completed", label: "완료", count: Number(m.completed || 0), cls: "is-completed" }
    ];

    const buildProjectsHash = (extra = {}) => {
      const params = new URLSearchParams();
      if (state.assignee !== "all" && !extra.assignee) params.set("assignee", state.assignee);
      Object.entries(extra).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "" && v !== "all") params.set(k, String(v));
      });
      const qs = params.toString();
      return qs ? `#/projects?${qs}` : "#/projects";
    };

    container.innerHTML = `
      <!-- Editorial Greeting & Compact Filter Bar -->
      <section class="dash-intro" aria-label="대시보드 헤더">
        <div class="dash-greeting-group">
          <span class="dash-date">${esc(formatKoreanToday())}</span>
          <h1 class="dash-greeting">안녕하세요, ${esc(ctx.user.displayName)}님.</h1>
        </div>
        <div class="dash-controls">
          <select id="dashAssigneeSelect" class="select filter-select" aria-label="담당자 필터">
            <option value="all" ${state.assignee === "all" ? "selected" : ""}>전체 담당자</option>
            <option value="unassigned" ${state.assignee === "unassigned" ? "selected" : ""}>미배정 프로젝트</option>
            ${filterUsers.map((u) => `
              <option value="${esc(u.id)}" ${state.assignee === u.id ? "selected" : ""}>${esc(u.displayName)} (${esc(u.username)})</option>
            `).join("")}
          </select>

          <select id="dashDaysSelect" class="select filter-select" aria-label="집계 기간">
            ${PERIOD_OPTIONS.map((opt) => `
              <option value="${opt.value}" ${state.days === opt.value ? "selected" : ""}>${opt.label}</option>
            `).join("")}
          </select>

          ${hasCustomFilter ? `<button type="button" class="btn btn-ghost" id="dashResetFilterBtn">초기화</button>` : ""}
          ${isSuperAdmin ? `<button type="button" class="btn btn-primary" id="dashNewProjectBtn">${icons.plus}<span>새 프로젝트</span></button>` : ""}
        </div>
      </section>

      <!-- Row 1: 4 Flat Hairline Core Status KPI Cards -->
      <section class="kpi-grid" aria-label="핵심 프로젝트 지표">
        <button type="button" class="kpi-card" data-jump-status="all">
          <div class="kpi-top">
            <span class="kpi-label">전체 프로젝트</span>
            <span class="kpi-dot is-green" aria-hidden="true"></span>
          </div>
          <div class="kpi-value">${esc(m.total ?? 0)}</div>
          <div class="kpi-meta">진행 예정 ${esc(m.planned ?? 0)}건 · 보관 ${esc(m.archived ?? 0)}건</div>
        </button>

        <button type="button" class="kpi-card" data-jump-status="in_progress">
          <div class="kpi-top">
            <span class="kpi-label">제작 중</span>
            <span class="kpi-dot is-info" aria-hidden="true"></span>
          </div>
          <div class="kpi-value">${esc(m.inProgress ?? 0)}</div>
          <div class="kpi-meta">시안 · 퍼블리싱 · 개발 진행</div>
        </button>

        <button type="button" class="kpi-card" data-jump-status="maintenance">
          <div class="kpi-top">
            <span class="kpi-label">유지보수</span>
            <span class="kpi-dot is-lime" aria-hidden="true"></span>
          </div>
          <div class="kpi-value">${esc(m.maintenance ?? 0)}</div>
          <div class="kpi-meta">운영 관리 및 정기 점검</div>
        </button>

        <button type="button" class="kpi-card" data-jump-status="completed">
          <div class="kpi-top">
            <span class="kpi-label">완료</span>
            <span class="kpi-dot" aria-hidden="true"></span>
          </div>
          <div class="kpi-value">${esc(m.completed ?? 0)}</div>
          <div class="kpi-meta">구축 완료 및 인수인계</div>
        </button>
      </section>

      <!-- Row 2: Structured Overview Panels (100% Real Data) -->
      <section class="dash-overview-grid" aria-label="프로젝트 현황 및 우선 점검">
        <!-- Left Panel: Real Status Distribution -->
        <div class="panel-card">
          <div>
            <div class="card-header">
              <div>
                <h2 class="card-title">프로젝트 상태 분포</h2>
                <p class="card-subtitle">실제 등록된 활성 프로젝트의 상태별 비중입니다. 항목을 누르면 목록으로 이동합니다.</p>
              </div>
              <span class="badge badge-neutral tabular-nums">활성 ${esc(activeTotal)}건</span>
            </div>

            <div class="panel-legend" style="margin-bottom:16px;">
              <span class="legend-item"><span class="legend-dot is-in-progress" aria-hidden="true"></span>제작 중</span>
              <span class="legend-item"><span class="legend-dot is-maintenance" aria-hidden="true"></span>유지보수</span>
              <span class="legend-item"><span class="legend-dot is-planned" aria-hidden="true"></span>진행 예정</span>
              <span class="legend-item"><span class="legend-dot is-completed" aria-hidden="true"></span>완료</span>
            </div>

            <div class="dist-list">
              ${statusBars.map((bar) => {
                const ratio = pct(bar.count);
                return `
                  <button type="button" class="dist-row" data-jump-status="${esc(bar.key)}">
                    <span class="dist-name">
                      <span class="legend-dot ${bar.cls}" aria-hidden="true"></span>
                      <span>${esc(bar.label)}</span>
                    </span>
                    <span class="dist-track" aria-hidden="true">
                      <span class="dist-fill ${bar.cls} ${bar.count === 0 ? "is-zero" : ""}" style="width:${ratio}%;"></span>
                    </span>
                    <span class="dist-num">${esc(bar.count)}건 (${ratio}%)</span>
                  </button>
                `;
              }).join("")}
            </div>
          </div>

          <div class="panel-stat-strip">
            <div class="strip-stat">
              <span class="strip-label">진행 예정</span>
              <span class="strip-value">${esc(m.planned ?? 0)}건</span>
            </div>
            <div class="strip-stat">
              <span class="strip-label">제작 중</span>
              <span class="strip-value">${esc(m.inProgress ?? 0)}건</span>
            </div>
            <div class="strip-stat">
              <span class="strip-label">유지보수</span>
              <span class="strip-value">${esc(m.maintenance ?? 0)}건</span>
            </div>
            <div class="strip-stat">
              <span class="strip-label">보관</span>
              <span class="strip-value">${esc(m.archived ?? 0)}건</span>
            </div>
          </div>
        </div>

        <!-- Right Panel: Real Actionable Priorities -->
        <div class="panel-card">
          <div>
            <div class="card-header">
              <div>
                <h2 class="card-title">우선 점검 현황</h2>
                <p class="card-subtitle">날짜가 입력된 실제 만료·마감 항목과 담당자 미배정 건을 집계합니다.</p>
              </div>
              <span class="badge badge-neutral">${esc(state.days)}일 기준</span>
            </div>

            <div class="priority-list">
              <button type="button" class="priority-row-btn ${Number(pr.overdueExpiryCount) > 0 ? "is-danger" : ""}" data-priority-link="overdue_expiry">
                <span class="priority-row-main">
                  <span class="priority-row-title">만료 초과 (도메인·호스팅)</span>
                  <span class="priority-row-desc">만료일이 오늘 이전인 도메인 또는 호스팅 항목</span>
                </span>
                <span class="priority-row-right">
                  <span class="badge ${Number(pr.overdueExpiryCount) > 0 ? "badge-danger" : "badge-neutral"}">${Number(pr.overdueExpiryCount) > 0 ? "긴급" : "정상"}</span>
                  <span class="priority-row-count">${esc(pr.overdueExpiryCount ?? 0)}건</span>
                </span>
              </button>

              <button type="button" class="priority-row-btn ${Number(pr.soonExpiryCount) > 0 ? "is-warning" : ""}" data-priority-link="soon_expiry">
                <span class="priority-row-main">
                  <span class="priority-row-title">만료 임박 (${esc(state.days)}일 이내)</span>
                  <span class="priority-row-desc">앞으로 ${esc(state.days)}일 이내 갱신 예정 항목</span>
                </span>
                <span class="priority-row-right">
                  <span class="badge ${Number(pr.soonExpiryCount) > 0 ? "badge-warning" : "badge-neutral"}">${Number(pr.soonExpiryCount) > 0 ? "확인 필요" : "없음"}</span>
                  <span class="priority-row-count">${esc(pr.soonExpiryCount ?? 0)}건</span>
                </span>
              </button>

              <button type="button" class="priority-row-btn ${Number(pr.overdueDueCount) > 0 ? "is-danger" : dueTotal > 0 ? "is-warning" : ""}" data-priority-link="due_attention">
                <span class="priority-row-main">
                  <span class="priority-row-title">마감 초과 · 임박</span>
                  <span class="priority-row-desc">초과 ${esc(pr.overdueDueCount ?? 0)}건 · ${esc(state.days)}일 이내 ${esc(pr.soonDueCount ?? 0)}건 (미완료 기준)</span>
                </span>
                <span class="priority-row-right">
                  <span class="badge ${Number(pr.overdueDueCount) > 0 ? "badge-danger" : dueTotal > 0 ? "badge-warning" : "badge-neutral"}">${dueTotal > 0 ? "점검" : "없음"}</span>
                  <span class="priority-row-count">${esc(dueTotal)}건</span>
                </span>
              </button>

              <button type="button" class="priority-row-btn" data-priority-link="unassigned">
                <span class="priority-row-main">
                  <span class="priority-row-title">담당자 미배정</span>
                  <span class="priority-row-desc">담당자가 지정되지 않은 활성 프로젝트</span>
                </span>
                <span class="priority-row-right">
                  <span class="badge ${Number(pr.unassignedCount) > 0 ? "badge-warning" : "badge-success"}">${Number(pr.unassignedCount) > 0 ? "배정 필요" : "모두 배정"}</span>
                  <span class="priority-row-count">${esc(pr.unassignedCount ?? 0)}건</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Row 3: Structured Task & Operations Lists -->
      <div class="dashboard-grid">
        <!-- Left Column: Expiring + Recent Projects -->
        <div class="dashboard-side-col">
          <section class="card" aria-label="만료 초과 및 임박 도메인·호스팅">
            <div class="card-header">
              <div>
                <h2 class="card-title">만료 초과 · 임박 (${esc(state.days)}일 이내)</h2>
                <p class="card-subtitle">항목을 클릭하면 프로젝트 상세의 도메인·호스팅 영역이 바로 열립니다.</p>
              </div>
              <a href="${esc(buildProjectsHash({ expiry: "attention", days: state.days, sort: "expiry_asc" }))}" class="btn btn-secondary btn-sm">목록 보기</a>
            </div>
            ${expiringSoon.length === 0 ? `
              <div class="empty-state" style="padding:24px 12px;">
                <p>현재 조건에서 만료 초과 또는 ${esc(state.days)}일 이내 만료 예정인 도메인·호스팅이 없습니다.</p>
              </div>
            ` : `
              <div class="simple-list">
                ${expiringSoon.map((item) => {
                  const detailHash = `#/projects/${encodeURIComponent(item.projectId)}?section=domain&focus=${encodeURIComponent(item.kind || "domain")}`;
                  return `
                    <div class="simple-list-item">
                      <div class="item-main">
                        <a href="${detailHash}" class="item-title project-link">${esc(item.projectName)}</a>
                        <div class="item-sub">
                          <strong>${esc(item.kindLabel)}</strong> · ${esc(item.provider || item.target || "업체 미입력")}
                          ${item.assigneeName ? ` · 담당 ${esc(item.assigneeName)}` : " · 미배정"}
                        </div>
                      </div>
                      <div class="item-right">
                        ${renderExpiryBadge(item.daysLeft)}
                        <span class="comment-time">${esc(item.expiresAt)}</span>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            `}
          </section>

          <section class="card" aria-label="최근 프로젝트">
            <div class="card-header">
              <div>
                <h2 class="card-title">최근 프로젝트</h2>
                <p class="card-subtitle">최근 작업일 기준 상위 ${recentProjects.length}건</p>
              </div>
              <a href="${esc(buildProjectsHash())}" class="btn btn-secondary btn-sm">전체 보기</a>
            </div>
            ${recentProjects.length === 0 ? `
              <div class="empty-state">
                <h3>표시할 프로젝트가 없습니다</h3>
                <p>필터 조건을 초기화하거나 새 프로젝트를 등록해 주세요.</p>
              </div>
            ` : `
              <div class="simple-list">
                ${recentProjects.map((p) => {
                  const ext = safeExternalUrl(p.websiteUrl);
                  return `
                    <div class="simple-list-item">
                      <div class="item-main">
                        <a href="#/projects/${encodeURIComponent(p.id)}" class="item-title project-link">${esc(p.name)}</a>
                        <div class="item-sub">
                          ${esc(p.clientName)}
                          ${p.assigneeName ? ` · 담당 ${esc(p.assigneeName)}` : " · 담당자 미지정"}
                          ${ext ? ` · <a href="${esc(ext)}" target="_blank" rel="noopener noreferrer" class="ext-link">${esc(p.domainName || ext)} ${icons.external}</a>` : ""}
                        </div>
                      </div>
                      <div class="item-right">
                        ${renderStatusBadge(p.status)}
                        <span class="comment-time">${esc(formatDateShort(p.updatedAt))}</span>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            `}
          </section>
        </div>

        <!-- Right Column: Due Attention + Recent Activity -->
        <div class="dashboard-side-col">
          <section class="card" aria-label="마감 초과 및 임박 프로젝트">
            <div class="card-header">
              <div>
                <h2 class="card-title">마감 초과 · 임박 프로젝트</h2>
                <p class="card-subtitle">완료 예정일이 입력된 미완료 프로젝트 (${esc(state.days)}일 기준)</p>
              </div>
              <span class="badge ${dueTotal > 0 ? "badge-warning" : "badge-neutral"} tabular-nums">${esc(dueTotal)}건</span>
            </div>
            ${dueAttention.length === 0 ? `
              <div class="empty-state" style="padding:24px 12px;">
                <p>현재 조건에서 마감 초과 또는 ${esc(state.days)}일 이내 마감 예정인 프로젝트가 없습니다.</p>
              </div>
            ` : `
              <div class="simple-list">
                ${dueAttention.map((d) => `
                  <div class="simple-list-item">
                    <div class="item-main">
                      <a href="#/projects/${encodeURIComponent(d.projectId)}" class="item-title project-link">${esc(d.projectName)}</a>
                      <div class="item-sub">${esc(d.clientName)}${d.assigneeName ? ` · 담당 ${esc(d.assigneeName)}` : " · 미배정"}</div>
                    </div>
                    <div class="item-right">
                      ${renderDueBadge(d.daysLeft)}
                      <span class="comment-time">${esc(d.dueDate)}</span>
                    </div>
                  </div>
                `).join("")}
              </div>
            `}
          </section>

          <section class="card" aria-label="최근 작업 이력">
            <div class="card-header">
              <div>
                <h2 class="card-title">최근 작업</h2>
                <p class="card-subtitle">최근 ${esc(state.days)}일 이내 변경 · 댓글 · 권한 이력</p>
              </div>
            </div>
            ${recentActivity.length === 0 ? `
              <div class="empty-state" style="padding:24px 12px;">
                <p>최근 ${esc(state.days)}일 이내 기록된 작업 이력이 없습니다.</p>
              </div>
            ` : `
              <div class="simple-list">
                ${recentActivity.map((a) => `
                  <div class="simple-list-item">
                    <div class="item-main">
                      <div class="item-title">
                        ${a.projectId
                          ? `<a href="#/projects/${encodeURIComponent(a.projectId)}" class="project-link">${esc(a.summary)}</a>`
                          : esc(a.summary)}
                      </div>
                      <div class="item-sub">${esc(a.actorName || "시스템")} · ${esc(formatDateTime(a.createdAt))}</div>
                    </div>
                  </div>
                `).join("")}
              </div>
            `}
          </section>
        </div>
      </div>
    `;

    // Bind Dashboard filters
    container.querySelector("#dashAssigneeSelect").addEventListener("change", (e) => {
      state.assignee = e.target.value;
      loadAndRender();
    });
    container.querySelector("#dashDaysSelect").addEventListener("change", (e) => {
      state.days = Number(e.target.value) || 30;
      loadAndRender();
    });
    const resetBtn = container.querySelector("#dashResetFilterBtn");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        state.assignee = "all";
        state.days = 30;
        loadAndRender();
      });
    }

    // Status KPI & Distribution bars jump -> Projects list (preserving assignee filter)
    container.querySelectorAll("[data-jump-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const status = btn.getAttribute("data-jump-status");
        ctx.navigate(buildProjectsHash({ status: status === "all" ? "" : status }));
      });
    });

    // Priority rows jump -> Exact filtered Projects list
    container.querySelectorAll("[data-priority-link]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.getAttribute("data-priority-link");
        if (kind === "overdue_expiry") {
          ctx.navigate(buildProjectsHash({ expiry: "overdue", sort: "expiry_asc" }));
        } else if (kind === "soon_expiry") {
          ctx.navigate(buildProjectsHash({ expiry: "soon", days: state.days, sort: "expiry_asc" }));
        } else if (kind === "due_attention") {
          ctx.navigate(buildProjectsHash({ due: "attention", days: state.days, sort: "due_asc" }));
        } else if (kind === "unassigned") {
          ctx.navigate(buildProjectsHash({ assignee: "unassigned" }));
        }
      });
    });

    const newBtn = container.querySelector("#dashNewProjectBtn");
    if (newBtn) {
      newBtn.addEventListener("click", async () => {
        try {
          const listRes = await api.listProjects({ pageSize: 5 });
          openProjectFormModal({
            assignableUsers: listRes.assignableUsers || filterUsers,
            isSuperAdmin,
            onSaved: () => loadAndRender()
          });
        } catch {
          openProjectFormModal({
            assignableUsers: filterUsers,
            isSuperAdmin,
            onSaved: () => loadAndRender()
          });
        }
      });
    }
  }

  await loadAndRender();
  return () => {
    if (abortCtrl) abortCtrl.abort();
  };
}
