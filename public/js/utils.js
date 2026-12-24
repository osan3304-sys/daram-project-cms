// Escaping, formatting, badges, modal (with beforeClose/onClose guards) & toast utilities

export function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const STATUS_LABELS = {
  planned: "진행 예정",
  in_progress: "제작 중",
  maintenance: "유지보수",
  completed: "완료"
};

export const CRED_TYPE_LABELS = {
  ftp_sftp: "FTP / SFTP",
  db: "데이터베이스 (DB)",
  web_admin: "홈페이지 관리자"
};

export function renderStatusBadge(status) {
  const label = STATUS_LABELS[status] || status;
  return `<span class="badge badge-${esc(status)}"><span class="badge-dot" aria-hidden="true"></span>${esc(label)}</span>`;
}

export function renderExpiryBadge(daysLeft, prefix = "") {
  if (daysLeft === null || daysLeft === undefined || Number.isNaN(Number(daysLeft))) return "";
  const n = Number(daysLeft);
  const head = prefix ? `${prefix} ` : "";
  if (n < 0) {
    return `<span class="badge badge-danger tabular-nums"><span class="badge-dot" aria-hidden="true"></span>${esc(head)}만료 초과 D+${esc(Math.abs(n))}</span>`;
  }
  if (n === 0) {
    return `<span class="badge badge-danger tabular-nums"><span class="badge-dot" aria-hidden="true"></span>${esc(head)}오늘 만료</span>`;
  }
  if (n <= 7) {
    return `<span class="badge badge-danger tabular-nums"><span class="badge-dot" aria-hidden="true"></span>${esc(head)}D-${esc(n)}</span>`;
  }
  if (n <= 30) {
    return `<span class="badge badge-warning tabular-nums"><span class="badge-dot" aria-hidden="true"></span>${esc(head)}D-${esc(n)}</span>`;
  }
  return `<span class="badge badge-neutral tabular-nums">${esc(head)}D-${esc(n)}</span>`;
}

export function renderDueBadge(daysLeft) {
  if (daysLeft === null || daysLeft === undefined || Number.isNaN(Number(daysLeft))) return "";
  const n = Number(daysLeft);
  if (n < 0) {
    return `<span class="badge badge-danger tabular-nums"><span class="badge-dot" aria-hidden="true"></span>마감 초과 D+${esc(Math.abs(n))}</span>`;
  }
  if (n === 0) {
    return `<span class="badge badge-danger tabular-nums"><span class="badge-dot" aria-hidden="true"></span>오늘 마감</span>`;
  }
  if (n <= 7) {
    return `<span class="badge badge-danger tabular-nums"><span class="badge-dot" aria-hidden="true"></span>마감 D-${esc(n)}</span>`;
  }
  return `<span class="badge badge-warning tabular-nums"><span class="badge-dot" aria-hidden="true"></span>마감 D-${esc(n)}</span>`;
}

export function formatDateTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function formatDateShort(iso) {
  if (!iso) return "-";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function safeExternalUrl(url) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  } catch {
    return "";
  }
  return "";
}

export function showToast(message, type = "default") {
  const root = document.getElementById("toastRoot");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast ${type === "success" ? "is-success" : type === "error" ? "is-error" : ""}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 200ms ease";
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

let activeModalEscHandler = null;
let activeBeforeClose = null;
let activeOnClose = null;
let previousActiveElement = null;

function getFocusableElements(container) {
  if (!container) return [];
  const candidates = container.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  return Array.from(candidates).filter(
    (el) => !el.hidden && !el.closest("[hidden]") && el.getClientRects().length > 0
  );
}

export function openModal({ title, bodyHtml, size = "default", panelClass = "", beforeClose = null, onClose = null, onMount }) {
  if (typeof activeOnClose === "function") {
    try { activeOnClose(); } catch { /* ignore */ }
  }

  const root = document.getElementById("modalRoot");
  const panel = document.getElementById("modalPanel");
  const titleEl = document.getElementById("modalTitle");
  const bodyEl = document.getElementById("modalBody");
  const closeBtn = document.getElementById("modalCloseBtn");

  if (!previousActiveElement && document.activeElement instanceof HTMLElement && !root.contains(document.activeElement)) {
    previousActiveElement = document.activeElement;
  }

  panel.className = "modal-panel";
  if (size === "sm") panel.classList.add("modal-sm");
  else if (size === "lg") panel.classList.add("modal-lg");
  if (panelClass) {
    panelClass.split(/\s+/).filter(Boolean).forEach((cls) => panel.classList.add(cls));
  }

  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  root.hidden = false;

  activeBeforeClose = beforeClose;
  activeOnClose = onClose;

  const requestClose = (force = false) => closeModal(force);
  closeBtn.onclick = () => requestClose(false);
  root.onclick = (e) => {
    if (e.target === root) requestClose(false);
  };

  if (activeModalEscHandler) document.removeEventListener("keydown", activeModalEscHandler);
  activeModalEscHandler = (e) => {
    if (e.key === "Escape") {
      requestClose(false);
      return;
    }
    if (e.key === "Tab") {
      const focusables = getFocusableElements(panel);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !panel.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !panel.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  document.addEventListener("keydown", activeModalEscHandler);

  if (typeof onMount === "function") onMount(bodyEl, requestClose);
  const firstInput = bodyEl.querySelector("input:not([type='hidden']), select, textarea, button");
  if (firstInput) firstInput.focus();
}

export function closeModal(force = false) {
  const root = document.getElementById("modalRoot");
  if (!root || root.hidden) return true;
  if (!force && typeof activeBeforeClose === "function") {
    const allowed = activeBeforeClose();
    if (allowed === false) return false;
  }

  const cleanup = activeOnClose;
  activeBeforeClose = null;
  activeOnClose = null;

  root.hidden = true;
  const panel = document.getElementById("modalPanel");
  if (panel) panel.className = "modal-panel";
  document.getElementById("modalBody").innerHTML = "";
  if (activeModalEscHandler) {
    document.removeEventListener("keydown", activeModalEscHandler);
    activeModalEscHandler = null;
  }
  const restoreEl = previousActiveElement;
  previousActiveElement = null;
  if (typeof cleanup === "function") {
    try { cleanup(); } catch { /* ignore */ }
  }
  if (restoreEl && restoreEl.isConnected && typeof restoreEl.focus === "function") {
    try { restoreEl.focus(); } catch { /* ignore */ }
  }
  return true;
}

export function confirmDialog({ title, message, confirmLabel = "확인", danger = false }) {
  return new Promise((resolve) => {
    openModal({
      title,
      size: "sm",
      bodyHtml: `
        <p style="margin:0 0 20px;color:var(--color-text-secondary);line-height:1.55;">${esc(message)}</p>
        <div class="form-actions-row">
          <button type="button" class="btn btn-secondary" data-act="cancel">취소</button>
          <button type="button" class="btn ${danger ? "btn-danger-outline" : "btn-primary"}" data-act="confirm">${esc(confirmLabel)}</button>
        </div>
      `,
      onMount(bodyEl, close) {
        bodyEl.querySelector('[data-act="cancel"]').onclick = () => {
          close(true);
          resolve(false);
        };
        bodyEl.querySelector('[data-act="confirm"]').onclick = () => {
          close(true);
          resolve(true);
        };
      }
    });
  });
}

export function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("파일을 읽을 수 없습니다."));
    reader.readAsDataURL(file);
  });
}

export function generateTempPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$";
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  let out = "Dm!";
  for (let i = 0; i < arr.length; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}
