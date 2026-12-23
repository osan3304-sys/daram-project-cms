import { api } from "../api.js";
import { icons } from "../icons.js";
import { esc, formatDateTime, openModal, showToast, generateTempPassword } from "../utils.js";

export async function renderAccountsView(container, ctx) {
  if (ctx.user.role !== "super_admin") {
    container.innerHTML = `
      <div class="card">
        <div class="inline-alert inline-alert-danger">계정 관리는 최고 관리자만 접근할 수 있습니다.</div>
      </div>`;
    return;
  }

  async function loadAndRender() {
    container.innerHTML = `<div class="loading-box"><div class="spinner" aria-hidden="true"></div><p>계정 목록을 불러오는 중입니다...</p></div>`;

    let data;
    try {
      data = await api.listUsers();
    } catch (err) {
      container.innerHTML = `<div class="card"><div class="inline-alert inline-alert-danger">${esc(err.message)}</div></div>`;
      return;
    }

    const users = data.users || [];

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">계정 관리</h1>
          <p class="page-subtitle">최고 관리자 전용 · 일반 회원가입 없이 내부 계정을 직접 생성하고 권한을 관리합니다.</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-primary" id="newUserBtn">${icons.plus}<span>새 계정 생성</span></button>
        </div>
      </div>

      <section class="table-card table-desktop-wrap" aria-label="계정 목록 표">
        <div class="table-scroll-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>아이디</th>
              <th>표시 이름</th>
              <th>역할</th>
              <th>상태</th>
              <th>비밀번호 상태</th>
              <th>최근 로그인</th>
              <th style="text-align:right;">관리</th>
            </tr>
          </thead>
          <tbody>
            ${users.map((u) => `
              <tr>
                <td class="mono" style="font-weight:600;">${esc(u.username)}</td>
                <td><strong>${esc(u.displayName)}</strong></td>
                <td><span class="badge ${u.role === "super_admin" ? "badge-success" : "badge-neutral"}">${esc(u.roleLabel)}</span></td>
                <td>
                  <span class="badge ${u.isActive ? "badge-success" : "badge-danger"}">
                    <span class="badge-dot" aria-hidden="true"></span>${u.isActive ? "활성" : "비활성"}
                  </span>
                </td>
                <td>
                  ${u.mustChangePassword
                    ? `<span class="badge badge-warning">초기 변경 필요</span>`
                    : `<span style="color:var(--color-text-secondary);">설정 완료</span>`}
                </td>
                <td class="tabular-nums" style="color:var(--color-text-secondary);">${esc(formatDateTime(u.lastLoginAt))}</td>
                <td style="text-align:right;">
                  <div class="table-actions">
                    <button type="button" class="btn btn-secondary btn-sm" data-edit-user="${esc(u.id)}">정보/상태</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-reset-pw="${esc(u.id)}">비밀번호 재설정</button>
                  </div>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        </div>
      </section>

      <section class="mobile-card-list" aria-label="계정 목록">
        ${users.map((u) => `
          <article class="mobile-project-card">
            <div class="mobile-project-top">
              <div class="item-main">
                <strong>${esc(u.displayName)}</strong>
                <span class="item-sub mono">${esc(u.username)}</span>
              </div>
              <span class="badge ${u.isActive ? "badge-success" : "badge-danger"}">${u.isActive ? "활성" : "비활성"}</span>
            </div>
            <div class="mobile-project-meta">
              <div><strong style="color:var(--color-text-muted);">역할</strong><br/>${esc(u.roleLabel)}</div>
              <div><strong style="color:var(--color-text-muted);">최근 로그인</strong><br/>${esc(formatDateTime(u.lastLoginAt))}</div>
            </div>
            <div class="form-actions-row" style="justify-content:flex-start;">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-user="${esc(u.id)}">정보/상태</button>
              <button type="button" class="btn btn-ghost btn-sm" data-reset-pw="${esc(u.id)}">비밀번호 재설정</button>
            </div>
          </article>
        `).join("")}
      </section>
    `;

    container.querySelector("#newUserBtn").addEventListener("click", () => openCreateUserModal(loadAndRender));

    container.querySelectorAll("[data-edit-user]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.getAttribute("data-edit-user");
        const target = users.find((x) => x.id === uid);
        if (target) openEditUserModal(target, loadAndRender);
      });
    });

    container.querySelectorAll("[data-reset-pw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.getAttribute("data-reset-pw");
        const target = users.find((x) => x.id === uid);
        if (target) openResetPasswordModal(target, loadAndRender);
      });
    });
  }

  await loadAndRender();
}

function openCreateUserModal(onSaved) {
  openModal({
    title: "새 관리자/담당자 계정 생성",
    size: "sm",
    bodyHtml: `
      <form id="createUserForm" class="auth-form" novalidate>
        <div class="field">
          <label for="cuUsername" class="field-label">아이디 <span class="req">*</span></label>
          <input type="text" id="cuUsername" class="input" required placeholder="영문/숫자/._- 3~32자" />
        </div>
        <div class="field">
          <label for="cuDisplayName" class="field-label">표시 이름 <span class="req">*</span></label>
          <input type="text" id="cuDisplayName" class="input" required placeholder="예: 홍길동" />
        </div>
        <div class="field">
          <label for="cuRole" class="field-label">역할 <span class="req">*</span></label>
          <select id="cuRole" class="select">
            <option value="manager" selected>담당자 (허용된 프로젝트 열람/편집)</option>
            <option value="super_admin">최고 관리자 (전체 관리 및 계정 관리)</option>
          </select>
        </div>
        <div class="field">
          <label for="cuTempPw" class="field-label">초기 임시 비밀번호 <span class="req">*</span></label>
          <div style="display:flex;gap:8px;">
            <input type="text" id="cuTempPw" class="input mono" required minlength="8" placeholder="8자 이상" />
            <button type="button" class="btn btn-secondary btn-sm" id="genTempPwBtn">자동 생성</button>
          </div>
          <span class="field-hint">첫 로그인 시 사용자가 새 비밀번호로 변경해야 합니다. 비밀번호는 단방향 해시로 저장됩니다.</span>
        </div>
        <label class="checkbox-label">
          <input type="checkbox" id="cuActive" checked />
          <span>계정 활성 상태로 생성</span>
        </label>
        <div id="cuError" class="inline-alert inline-alert-danger" role="alert" hidden></div>
        <div class="form-actions-row">
          <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
          <button type="submit" class="btn btn-primary">계정 생성</button>
        </div>
      </form>
    `,
    onMount(bodyEl, close) {
      bodyEl.querySelector('[data-act="cancel"]').onclick = () => close(true);
      bodyEl.querySelector("#genTempPwBtn").onclick = () => {
        bodyEl.querySelector("#cuTempPw").value = generateTempPassword();
      };
      const errBox = bodyEl.querySelector("#cuError");
      bodyEl.querySelector("#createUserForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        try {
          await api.createUser({
            username: bodyEl.querySelector("#cuUsername").value.trim(),
            displayName: bodyEl.querySelector("#cuDisplayName").value.trim(),
            role: bodyEl.querySelector("#cuRole").value,
            temporaryPassword: bodyEl.querySelector("#cuTempPw").value,
            isActive: bodyEl.querySelector("#cuActive").checked
          });
          close(true);
          showToast("새 계정이 생성되었습니다.", "success");
          onSaved();
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
      });
    }
  });
}

function openEditUserModal(user, onSaved) {
  openModal({
    title: `계정 정보 수정 (${user.username})`,
    size: "sm",
    bodyHtml: `
      <form id="editUserForm" class="auth-form" novalidate>
        <div class="field">
          <label for="euDisplayName" class="field-label">표시 이름 <span class="req">*</span></label>
          <input type="text" id="euDisplayName" class="input" required value="${esc(user.displayName)}" />
        </div>
        <div class="field">
          <label for="euRole" class="field-label">역할 <span class="req">*</span></label>
          <select id="euRole" class="select">
            <option value="manager" ${user.role === "manager" ? "selected" : ""}>담당자</option>
            <option value="super_admin" ${user.role === "super_admin" ? "selected" : ""}>최고 관리자</option>
          </select>
        </div>
        <label class="checkbox-label">
          <input type="checkbox" id="euActive" ${user.isActive ? "checked" : ""} />
          <span>계정 활성화 (비활성화 시 진행 중인 세션이 즉시 철회됩니다)</span>
        </label>
        <div id="euError" class="inline-alert inline-alert-danger" role="alert" hidden></div>
        <div class="form-actions-row">
          <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
          <button type="submit" class="btn btn-primary">저장</button>
        </div>
      </form>
    `,
    onMount(bodyEl, close) {
      bodyEl.querySelector('[data-act="cancel"]').onclick = () => close(true);
      const errBox = bodyEl.querySelector("#euError");
      bodyEl.querySelector("#editUserForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        try {
          await api.updateUser(user.id, {
            displayName: bodyEl.querySelector("#euDisplayName").value.trim(),
            role: bodyEl.querySelector("#euRole").value,
            isActive: bodyEl.querySelector("#euActive").checked
          });
          close(true);
          showToast("계정 정보가 변경되었습니다.", "success");
          onSaved();
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
      });
    }
  });
}

function openResetPasswordModal(user, onSaved) {
  openModal({
    title: `비밀번호 재설정 (${user.displayName})`,
    size: "sm",
    bodyHtml: `
      <form id="resetPwForm" class="auth-form" novalidate>
        <p class="card-subtitle" style="margin:0;color:var(--color-text-secondary);">
          임시 비밀번호를 발급하면 기존 로그인 세션이 모두 종료되며, 사용자는 다음 로그인 시 비밀번호를 새로 설정해야 합니다.
        </p>
        <div class="field">
          <label for="rpTempPw" class="field-label">새 임시 비밀번호 <span class="req">*</span></label>
          <div style="display:flex;gap:8px;">
            <input type="text" id="rpTempPw" class="input mono" required minlength="8" placeholder="8자 이상" />
            <button type="button" class="btn btn-secondary btn-sm" id="rpGenBtn">자동 생성</button>
          </div>
        </div>
        <div id="rpError" class="inline-alert inline-alert-danger" role="alert" hidden></div>
        <div class="form-actions-row">
          <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
          <button type="submit" class="btn btn-primary">재설정 적용</button>
        </div>
      </form>
    `,
    onMount(bodyEl, close) {
      bodyEl.querySelector('[data-act="cancel"]').onclick = () => close(true);
      bodyEl.querySelector("#rpGenBtn").onclick = () => {
        bodyEl.querySelector("#rpTempPw").value = generateTempPassword();
      };
      const errBox = bodyEl.querySelector("#rpError");
      bodyEl.querySelector("#resetPwForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        try {
          await api.resetUserPassword(user.id, bodyEl.querySelector("#rpTempPw").value);
          close(true);
          showToast("비밀번호가 재설정되었습니다. 새 임시 비밀번호를 안전하게 전달해 주세요.", "success");
          onSaved();
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
      });
    }
  });
}
