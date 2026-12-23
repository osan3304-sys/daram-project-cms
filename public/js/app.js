import { api, setCsrfToken, onAuthEvent } from "./api.js";
import { icons } from "./icons.js";
import { openModal, closeModal, showToast } from "./utils.js";
import { renderDashboardView } from "./views/dashboard.js";
import { renderProjectsView } from "./views/projects.js";
import { renderProjectDetailView } from "./views/project-detail.js";
import { renderAccountsView } from "./views/accounts.js";

const state = {
  user: null,
  cleanupCurrentView: null,
  sidebarCollapsed: false
};

const loginView = document.getElementById("loginView");
const forcePasswordView = document.getElementById("forcePasswordView");
const appShell = document.getElementById("appShell");
const mainContent = document.getElementById("mainContent");
const sidebar = document.getElementById("appSidebar");
const mobileBackdrop = document.getElementById("mobileBackdrop");
const mobileMenuBtn = document.getElementById("mobileMenuBtn");
const topbarPageTitle = document.getElementById("topbarPageTitle");

function initStaticIcons() {
  document.getElementById("toggleLoginPwIcon").innerHTML = icons.eye;
  document.getElementById("mobileMenuIcon").innerHTML = icons.menu;
  document.getElementById("closeMobileMenuIcon").innerHTML = icons.close;
  document.getElementById("globalSearchIcon").innerHTML = icons.search;
  document.getElementById("sidebarCollapseIcon").innerHTML = icons.collapse;
  document.querySelectorAll("[data-icon]").forEach((el) => {
    const key = el.getAttribute("data-icon");
    if (icons[key]) el.innerHTML = icons[key];
  });
}

function showGate(mode) {
  loginView.hidden = mode !== "login";
  forcePasswordView.hidden = mode !== "force-password";
  appShell.hidden = mode !== "app";
  if (mode === "login") {
    document.getElementById("loginUsername").focus();
  } else if (mode === "force-password") {
    document.getElementById("forceCurrentPw").focus();
  }
}

function syncUserShell() {
  const u = state.user;
  if (!u) return;
  document.getElementById("topbarUserName").textContent = u.displayName;
  document.getElementById("topbarUserRole").textContent = u.roleLabel || (u.role === "super_admin" ? "최고 관리자" : "담당자");
  document.getElementById("topbarUserInitial").textContent = (u.displayName || "U").slice(0, 1);
  document.getElementById("navAccountsItem").hidden = u.role !== "super_admin";
}

function setMobileDrawer(open) {
  sidebar.classList.toggle("is-open", open);
  mobileBackdrop.hidden = !open;
  mobileMenuBtn.setAttribute("aria-expanded", open ? "true" : "false");
}

function parseHash() {
  const raw = window.location.hash || "#/dashboard";
  const withoutHash = raw.startsWith("#") ? raw.slice(1) : raw;
  const [pathPart, queryPart] = withoutHash.split("?");
  const path = pathPart || "/dashboard";
  const query = {};
  if (queryPart) {
    new URLSearchParams(queryPart).forEach((v, k) => { query[k] = v; });
  }
  return { path, query };
}

function updateActiveNav(activeKey, pageTitle) {
  document.querySelectorAll(".sidebar-nav .nav-item").forEach((a) => {
    a.classList.toggle("is-active", a.getAttribute("data-nav") === activeKey);
  });
  if (topbarPageTitle && pageTitle) {
    topbarPageTitle.textContent = pageTitle;
  }
}

let lastAcceptedHash = window.location.hash || "#/dashboard";

async function renderCurrentRoute() {
  if (!state.user || state.user.mustChangePassword) return;

  // Respect unsaved modal guard on hash navigation
  const modalRoot = document.getElementById("modalRoot");
  if (modalRoot && !modalRoot.hidden) {
    const closed = closeModal(false);
    if (!closed) {
      if (window.location.hash !== lastAcceptedHash) {
        window.history.replaceState(null, "", lastAcceptedHash);
      }
      return;
    }
  }
  lastAcceptedHash = window.location.hash || "#/dashboard";

  if (typeof state.cleanupCurrentView === "function") {
    state.cleanupCurrentView();
    state.cleanupCurrentView = null;
  }

  setMobileDrawer(false);
  const { path, query } = parseHash();
  const ctx = {
    user: state.user,
    navigate: (hash) => {
      if (window.location.hash === hash) renderCurrentRoute();
      else window.location.hash = hash;
    }
  };

  if (path === "/dashboard" || path === "/") {
    updateActiveNav("dashboard", "대시보드");
    const cleanup = await renderDashboardView(mainContent, ctx, query);
    if (typeof cleanup === "function") state.cleanupCurrentView = cleanup;
    return;
  }

  if (path === "/projects") {
    updateActiveNav("projects", "프로젝트 관리");
    const cleanup = await renderProjectsView(mainContent, ctx, query);
    if (typeof cleanup === "function") state.cleanupCurrentView = cleanup;
    return;
  }

  const detailMatch = path.match(/^\/projects\/([^/]+)$/);
  if (detailMatch) {
    updateActiveNav("projects", "프로젝트 상세");
    const cleanup = await renderProjectDetailView(mainContent, ctx, decodeURIComponent(detailMatch[1]), query);
    if (typeof cleanup === "function") state.cleanupCurrentView = cleanup;
    return;
  }

  if (path === "/accounts") {
    updateActiveNav("accounts", "계정 관리");
    await renderAccountsView(mainContent, ctx);
    return;
  }

  window.location.hash = "#/dashboard";
}

function openSelfPasswordChangeModal() {
  openModal({
    title: "내 비밀번호 변경",
    size: "sm",
    bodyHtml: `
      <form id="selfPwForm" class="auth-form" novalidate>
        <div class="field">
          <label for="spCurrent" class="field-label">현재 비밀번호 <span class="req">*</span></label>
          <input type="password" id="spCurrent" class="input" autocomplete="current-password" required />
        </div>
        <div class="field">
          <label for="spNew" class="field-label">새 비밀번호 (8자 이상) <span class="req">*</span></label>
          <input type="password" id="spNew" class="input" autocomplete="new-password" required minlength="8" />
        </div>
        <div class="field">
          <label for="spConfirm" class="field-label">새 비밀번호 확인 <span class="req">*</span></label>
          <input type="password" id="spConfirm" class="input" autocomplete="new-password" required minlength="8" />
        </div>
        <div id="spError" class="inline-alert inline-alert-danger" role="alert" hidden></div>
        <div class="form-actions-row">
          <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
          <button type="submit" class="btn btn-primary">비밀번호 변경</button>
        </div>
      </form>
    `,
    onMount(bodyEl, close) {
      bodyEl.querySelector('[data-act="cancel"]').onclick = () => close(true);
      const errBox = bodyEl.querySelector("#spError");
      bodyEl.querySelector("#selfPwForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const cur = bodyEl.querySelector("#spCurrent").value;
        const next = bodyEl.querySelector("#spNew").value;
        const conf = bodyEl.querySelector("#spConfirm").value;
        if (next !== conf) {
          errBox.textContent = "새 비밀번호와 확인 입력이 일치하지 않습니다.";
          errBox.hidden = false;
          return;
        }
        try {
          await api.changePassword(cur, next);
          close(true);
          showToast("비밀번호가 변경되었습니다.", "success");
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
      });
    }
  });
}

function bindGlobalHandlers() {
  // Login password show/hide
  const pwInput = document.getElementById("loginPassword");
  const toggleBtn = document.getElementById("toggleLoginPw");
  const toggleIcon = document.getElementById("toggleLoginPwIcon");
  toggleBtn.addEventListener("click", () => {
    const showing = pwInput.type === "text";
    pwInput.type = showing ? "password" : "text";
    toggleIcon.innerHTML = showing ? icons.eye : icons.eyeOff;
    toggleBtn.setAttribute("aria-label", showing ? "비밀번호 표시" : "비밀번호 숨기기");
  });

  // Login submit
  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("loginError");
    const btn = document.getElementById("loginSubmitBtn");
    errEl.hidden = true;
    btn.disabled = true;
    try {
      const username = document.getElementById("loginUsername").value.trim();
      const password = document.getElementById("loginPassword").value;
      const res = await api.login(username, password);
      state.user = res.user;
      setCsrfToken(res.csrfToken);
      document.getElementById("loginPassword").value = "";
      if (state.user.mustChangePassword) {
        showGate("force-password");
      } else {
        syncUserShell();
        showGate("app");
        await renderCurrentRoute();
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  // Forced first-login password change
  document.getElementById("forcePasswordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("forcePwError");
    const btn = document.getElementById("forcePwSubmitBtn");
    errEl.hidden = true;
    const cur = document.getElementById("forceCurrentPw").value;
    const next = document.getElementById("forceNewPw").value;
    const conf = document.getElementById("forceConfirmPw").value;
    if (next !== conf) {
      errEl.textContent = "새 비밀번호와 확인 입력이 일치하지 않습니다.";
      errEl.hidden = false;
      return;
    }
    btn.disabled = true;
    try {
      const res = await api.changePassword(cur, next);
      state.user = res.user;
      document.getElementById("forcePasswordForm").reset();
      showToast("비밀번호 변경이 완료되었습니다.", "success");
      syncUserShell();
      showGate("app");
      await renderCurrentRoute();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  const doLogout = async () => {
    closeModal(true);
    try { await api.logout(); } catch { /* ignore */ }
    state.user = null;
    setCsrfToken("");
    showGate("login");
  };
  document.getElementById("logoutBtn").addEventListener("click", doLogout);
  document.getElementById("forceLogoutBtn").addEventListener("click", doLogout);
  document.getElementById("topbarChangePwBtn").addEventListener("click", openSelfPasswordChangeModal);

  // Global quick search -> projects list
  document.getElementById("globalSearchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = document.getElementById("globalSearchInput").value.trim();
    setMobileDrawer(false);
    window.location.hash = q ? `#/projects?q=${encodeURIComponent(q)}` : "#/projects";
  });

  // Sidebar collapse (desktop)
  const collapseBtn = document.getElementById("sidebarCollapseBtn");
  const collapseIcon = document.getElementById("sidebarCollapseIcon");
  collapseBtn.addEventListener("click", () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    appShell.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    collapseBtn.setAttribute("aria-expanded", state.sidebarCollapsed ? "false" : "true");
    collapseBtn.setAttribute("aria-label", state.sidebarCollapsed ? "사이드바 펼치기" : "사이드바 접기");
    collapseIcon.innerHTML = state.sidebarCollapsed ? icons.expand : icons.collapse;
  });

  // Mobile drawer
  mobileMenuBtn.addEventListener("click", () => setMobileDrawer(true));
  document.getElementById("closeMobileMenuBtn").addEventListener("click", () => setMobileDrawer(false));
  mobileBackdrop.addEventListener("click", () => setMobileDrawer(false));

  // Route & auth events
  window.addEventListener("hashchange", renderCurrentRoute);
  onAuthEvent((code) => {
    closeModal(true);
    if (code === "PASSWORD_CHANGE_REQUIRED") {
      if (state.user) state.user.mustChangePassword = true;
      showGate("force-password");
    } else {
      state.user = null;
      setCsrfToken("");
      showGate("login");
    }
  });
}

async function bootstrap() {
  initStaticIcons();
  bindGlobalHandlers();

  try {
    const res = await api.me();
    if (res && res.authenticated && res.user) {
      state.user = res.user;
      setCsrfToken(res.csrfToken);
      if (state.user.mustChangePassword) {
        showGate("force-password");
      } else {
        syncUserShell();
        showGate("app");
        if (!window.location.hash) window.location.hash = "#/dashboard";
        await renderCurrentRoute();
      }
      return;
    }
  } catch {
    // Fall back to login gate
  }
  showGate("login");
}

bootstrap();
