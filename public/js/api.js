let authToken = null;
let activeModalCleanup = null;

export function setAuthToken(token) {
  authToken = token || null;
}

export function getAuthToken() {
  return authToken;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatInr(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatDate(val) {
  if (!val) return '—';
  return String(val).slice(0, 10);
}

export function todayIst() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function buildAuthHeaders(extraHeaders = {}, includeJson = true) {
  const headers = {
    'X-Requested-With': 'PRINTPIX',
    ...(includeJson ? { 'Content-Type': 'application/json' } : {}),
    ...extraHeaders,
  };
  if (authToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  return headers;
}

export async function apiFetch(url, options = {}) {
  const isFormData = options.body instanceof FormData;
  const headers = buildAuthHeaders(options.headers || {}, !isFormData);

  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      throw new Error(`Request failed (${res.status})`);
    }
    return res;
  }

  const data = await res.json();
  if (!res.ok || data.ok === false) {
    throw new Error(data.message || `Request failed (${res.status})`);
  }
  return data;
}

function parseDispositionFilename(disposition, fallback) {
  if (!disposition) return fallback;
  const match = /filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i.exec(disposition);
  return match && match[1] ? decodeURIComponent(match[1]) : fallback;
}

export async function fetchAuthenticatedBlob(url, fallbackFilename = 'document') {
  const res = await fetch(url, {
    credentials: 'include',
    headers: buildAuthHeaders({}, false),
  });
  if (!res.ok) {
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.message || `Request failed (${res.status})`);
    }
    throw new Error(`Failed to load file (${res.status})`);
  }
  const blob = await res.blob();
  const contentType = res.headers.get('content-type') || blob.type || 'application/octet-stream';
  const filename = parseDispositionFilename(res.headers.get('content-disposition'), fallbackFilename);
  return { blob, contentType, filename };
}

export async function downloadAuthenticatedFile(url, fallbackFilename = 'download') {
  const { blob, filename } = await fetchAuthenticatedBlob(url, fallbackFilename);
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename || fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

export async function openPreviewModal(url, title = 'Document Preview', fallbackFilename = 'document.pdf') {
  openModal(title, `<div class="empty-state">Loading preview...</div>`, null, { wide: true });

  try {
    const { blob, contentType, filename } = await fetchAuthenticatedBlob(url, fallbackFilename);
    const objectUrl = URL.createObjectURL(blob);
    const isPdf = contentType.includes('pdf') || filename.toLowerCase().endsWith('.pdf');
    const isImage = contentType.startsWith('image/');

    const bodyEl = document.getElementById('modal-body');
    if (!bodyEl) {
      URL.revokeObjectURL(objectUrl);
      return;
    }

    bodyEl.innerHTML = `
      <div class="preview-toolbar">
        <span class="muted mono" style="font-size:12px;">${escapeHtml(filename)}</span>
        <div class="btn-row">
          ${(isPdf || isImage) ? `<button type="button" class="btn btn-primary btn-sm" id="preview-print-btn">Print</button>` : ''}
          <button type="button" class="btn btn-navy btn-sm" id="preview-download-btn">Download</button>
          <button type="button" class="btn btn-secondary btn-sm" id="preview-close-btn">Close</button>
        </div>
      </div>
      ${isPdf
        ? `<iframe id="preview-pdf-frame" class="preview-frame" src="${objectUrl}" title="${escapeHtml(title)}"></iframe>`
        : isImage
          ? `<img id="preview-img-el" class="preview-img" src="${objectUrl}" alt="${escapeHtml(filename)}" />`
          : `<div class="empty-state">Inline preview is not supported for this file type (${escapeHtml(contentType)}). Click Download above.</div>`
      }
    `;

    activeModalCleanup = () => {
      URL.revokeObjectURL(objectUrl);
    };

    bodyEl.querySelector('#preview-close-btn')?.addEventListener('click', closeModal);
    bodyEl.querySelector('#preview-download-btn')?.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    });

    bodyEl.querySelector('#preview-print-btn')?.addEventListener('click', () => {
      const frame = document.getElementById('preview-pdf-frame');
      if (frame && frame.contentWindow) {
        try {
          frame.contentWindow.focus();
          frame.contentWindow.print();
          return;
        } catch {
          // fallback below
        }
      }
      if (isImage) {
        const printFrame = document.createElement('iframe');
        printFrame.style.position = 'fixed';
        printFrame.style.right = '0';
        printFrame.style.bottom = '0';
        printFrame.style.width = '0';
        printFrame.style.height = '0';
        printFrame.style.border = '0';
        document.body.appendChild(printFrame);
        const doc = printFrame.contentWindow?.document;
        if (doc) {
          doc.open();
          doc.write(`<html><body style="margin:0;text-align:center;"><img src="${objectUrl}" style="max-width:100%;" onload="window.print()" /></body></html>`);
          doc.close();
          setTimeout(() => printFrame.remove(), 4000);
        }
      }
    });
  } catch (err) {
    showToast(err.message, 'error');
    closeModal();
  }
}

export function showToast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3800);
}

export function openModal(title, htmlContent, onMount, opts = {}) {
  if (typeof activeModalCleanup === 'function') {
    activeModalCleanup();
    activeModalCleanup = null;
  }
  const root = document.getElementById('modal-root');
  const dialog = document.getElementById('modal-dialog');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  if (!root || !titleEl || !bodyEl) return;

  if (dialog) {
    dialog.classList.toggle('modal-dialog-wide', Boolean(opts.wide));
  }
  titleEl.textContent = title;
  bodyEl.innerHTML = htmlContent;
  root.classList.remove('hidden');

  if (typeof onMount === 'function') {
    onMount(bodyEl);
  }
}

export function closeModal() {
  if (typeof activeModalCleanup === 'function') {
    activeModalCleanup();
    activeModalCleanup = null;
  }
  const root = document.getElementById('modal-root');
  const dialog = document.getElementById('modal-dialog');
  const bodyEl = document.getElementById('modal-body');
  if (root) root.classList.add('hidden');
  if (dialog) dialog.classList.remove('modal-dialog-wide');
  if (bodyEl) bodyEl.innerHTML = '';
}

export function initModalCloseHandlers() {
  const closeBtn = document.getElementById('modal-close-btn');
  const root = document.getElementById('modal-root');
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (root) {
    root.addEventListener('click', (e) => {
      if (e.target === root) closeModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root && !root.classList.contains('hidden')) {
      closeModal();
    }
  });
}
