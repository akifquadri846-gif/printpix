import {
  apiFetch,
  escapeHtml,
  fetchAuthenticatedBlob,
  initModalCloseHandlers,
  setAuthToken,
  showToast,
} from './api.js';
import { renderCustomersCrm, renderProductsPricing } from './views-crm-catalog.js';
import { renderDashboard, renderQuickSalePos } from './views-dashboard-pos.js';
import { renderOrders, renderPrintingCalculator } from './views-orders-calc.js';
import { renderBackups, renderFilesVault, renderReports, renderSettingsUsers } from './views-reports-admin.js';
import {
  renderCashbook,
  renderExpenses,
  renderInventory,
  renderPaymentsLedger,
  renderPurchasesSuppliers,
  renderQualityLogs,
} from './views-stock-finance.js';

const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [{ id: 'dashboard', title: 'Dashboard', roles: ['Owner', 'Manager', 'Employee'] }],
  },
  {
    label: 'Counter & Jobs',
    items: [
      { id: 'pos', title: 'Quick Sale POS', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'orders', title: 'Orders & Quotes', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'calculator', title: 'Printing Calculator', roles: ['Owner', 'Manager', 'Employee'] },
    ],
  },
  {
    label: 'Catalog & CRM',
    items: [
      { id: 'customers', title: 'Customers CRM', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'products', title: 'Products & Pricing', roles: ['Owner', 'Manager', 'Employee'] },
    ],
  },
  {
    label: 'Stock & Accounting',
    items: [
      { id: 'inventory', title: 'Inventory', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'purchases', title: 'Purchases & Suppliers', roles: ['Owner', 'Manager'] },
      { id: 'expenses', title: 'Expenses', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'ledger', title: 'Customer Ledger', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'cashbook', title: 'Daily Cashbook', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'quality', title: 'Quality & Reprints', roles: ['Owner', 'Manager', 'Employee'] },
    ],
  },
  {
    label: 'Reports & System',
    items: [
      { id: 'reports', title: 'Financial Reports', roles: ['Owner', 'Manager'] },
      { id: 'files', title: 'File Storage', roles: ['Owner', 'Manager', 'Employee'] },
      { id: 'backups', title: 'Backups & Restore', roles: ['Owner'] },
      { id: 'settings', title: 'Settings & Users', roles: ['Owner', 'Manager', 'Employee'] },
    ],
  },
];

const VIEW_RENDERERS = {
  dashboard: renderDashboard,
  pos: renderQuickSalePos,
  orders: renderOrders,
  calculator: renderPrintingCalculator,
  customers: renderCustomersCrm,
  products: renderProductsPricing,
  inventory: renderInventory,
  purchases: renderPurchasesSuppliers,
  expenses: renderExpenses,
  ledger: renderPaymentsLedger,
  cashbook: renderCashbook,
  quality: renderQualityLogs,
  reports: renderReports,
  files: renderFilesVault,
  backups: renderBackups,
  settings: renderSettingsUsers,
};

const state = {
  route: 'dashboard',
  user: null,
  brand: null,
  pendingCalculatorForOrder: null,
  dashboardFilter: null,
  navigate(routeId) {
    state.route = routeId;
    renderCurrentView();
  },
  refreshBrandHeader() {
    const titleEl = document.getElementById('sidebar-brand-title');
    const subEl = document.getElementById('sidebar-brand-sub');
    const tagEl = document.getElementById('topbar-tagline');
    if (titleEl) titleEl.textContent = state.brand?.brand_name || 'PRINTPIX STUDIOS';
    if (subEl) subEl.textContent = state.brand?.business_name || "AKIF'S CREATIVE HUB";
    if (tagEl) tagEl.textContent = state.brand?.tagline || 'Printing • Publishing • Creative Solutions';
    loadSidebarLogo();
  },
};

async function loadSidebarLogo() {
  const logoImg = document.getElementById('sidebar-logo-img');
  if (!logoImg) return;
  const fileId = state.brand?.logo_file_id;
  if (!fileId) {
    logoImg.classList.add('hidden');
    logoImg.removeAttribute('src');
    return;
  }
  try {
    const { blob } = await fetchAuthenticatedBlob(`/api/files/${fileId}?inline=1`, 'logo');
    const url = URL.createObjectURL(blob);
    logoImg.src = url;
    logoImg.classList.remove('hidden');
  } catch {
    logoImg.classList.add('hidden');
  }
}

function renderDbNotReadyScreen(root, status) {
  const errMsg = status.dbStatus?.error || 'Aiven MySQL environment variables are not configured.';
  root.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card auth-card-wide">
        <div class="auth-brand">PRINTPIX STUDIOS</div>
        <div class="auth-subtitle">Aiven MySQL Connection Setup Required</div>
        <div class="notice-box notice-warn" style="margin-bottom:16px;">
          <strong>Database Status:</strong> ${escapeHtml(errMsg)}
        </div>
        <div class="section-stack" style="font-size:13.5px;">
          <p style="margin:0;">Configure your Aiven for MySQL connection credentials in your environment Secrets or <code>.env</code> file on the server:</p>
          <div class="table-wrap"><table>
            <thead><tr><th>Environment Variable</th><th>Description</th></tr></thead>
            <tbody>
              <tr><td class="mono">DB_HOST</td><td>Aiven MySQL service host (e.g. <code>mysql-xxxx.aivencloud.com</code>)</td></tr>
              <tr><td class="mono">DB_PORT</td><td>Aiven MySQL port (e.g. <code>25060</code>)</td></tr>
              <tr><td class="mono">DB_USER</td><td>Aiven database username (e.g. <code>avnadmin</code>)</td></tr>
              <tr><td class="mono">DB_PASSWORD</td><td>Aiven service password</td></tr>
              <tr><td class="mono">DB_NAME</td><td>Database name (<code>printpix_studios</code>)</td></tr>
              <tr><td class="mono">DB_SSL_CA</td><td>Optional Aiven CA certificate path or PEM content</td></tr>
            </tbody>
          </table></div>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="retry-db-btn">Retry Aiven MySQL Connection</button>
          </div>
        </div>
      </div>
    </div>
  `;
  document.getElementById('retry-db-btn')?.addEventListener('click', () => bootApp());
}

function renderFirstRunSetupScreen(root, brand) {
  root.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card auth-card-wide">
        <div class="auth-brand">${escapeHtml(brand.brand_name || 'PRINTPIX STUDIOS')}</div>
        <div class="auth-subtitle">First-Run Owner Setup · ${escapeHtml(brand.business_name || "AKIF'S CREATIVE HUB")}</div>
        <form id="first-run-form" class="section-stack">
          <div class="form-grid">
            <div class="form-field"><label>Owner Full Name</label><input type="text" name="full_name" required placeholder="e.g. Akif Quadri" /></div>
            <div class="form-field"><label>Owner Email</label><input type="email" name="email" required placeholder="owner@printpix.in" /></div>
            <div class="form-field"><label>Phone Number</label><input type="tel" name="phone" placeholder="+91 ..." /></div>
            <div class="form-field"><label>Owner Password (min 8 chars)</label><input type="password" name="password" minlength="8" required /></div>
            <div class="form-field"><label>Business Name</label><input type="text" name="business_name" value="${escapeHtml(brand.business_name || "AKIF'S CREATIVE HUB")}" required /></div>
            <div class="form-field"><label>Business Address</label><input type="text" name="address" placeholder="Studio address" /></div>
          </div>
          <div class="btn-row">
            <button type="submit" class="btn btn-primary" id="first-run-submit-btn">Create Owner Account &amp; Launch Studio</button>
          </div>
        </form>
      </div>
    </div>
  `;

  document.getElementById('first-run-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('first-run-submit-btn');
    if (btn) btn.disabled = true;
    try {
      const payload = Object.fromEntries(new FormData(e.target).entries());
      const res = await apiFetch('/api/auth/setup-owner', { method: 'POST', body: JSON.stringify(payload) });
      if (res.token) setAuthToken(res.token);
      showToast('Owner account created! Welcome to PRINTPIX STUDIOS.', 'success');
      await bootApp();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

function renderLoginScreen(root, brand) {
  root.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card">
        <div class="auth-brand">${escapeHtml(brand.brand_name || 'PRINTPIX STUDIOS')}</div>
        <div class="auth-subtitle">${escapeHtml(brand.business_name || "AKIF'S CREATIVE HUB")} · ${escapeHtml(brand.tagline || 'Printing • Publishing • Creative Solutions')}</div>
        <form id="login-form" class="section-stack">
          <div class="form-field"><label>Email</label><input type="email" name="email" required autofocus /></div>
          <div class="form-field"><label>Password</label><input type="password" name="password" required /></div>
          <button type="submit" class="btn btn-primary" id="login-submit-btn" style="width:100%;">Sign In to Workspace</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('login-submit-btn');
    if (btn) btn.disabled = true;
    try {
      const payload = Object.fromEntries(new FormData(e.target).entries());
      const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) });
      if (res.token) setAuthToken(res.token);
      await bootApp();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

function renderWorkspaceShell(root) {
  const role = state.user.role;
  const brand = state.brand || {};

  const navHtml = NAV_GROUPS.map((grp) => {
    const visible = grp.items.filter((i) => i.roles.includes(role));
    if (visible.length === 0) return '';
    return `
      <div class="nav-group-label">${escapeHtml(grp.label)}</div>
      ${visible.map((i) => `
        <button type="button" class="nav-item ${state.route === i.id ? 'active' : ''}" data-route="${i.id}">
          <span>${escapeHtml(i.title)}</span>
        </button>
      `).join('')}
    `;
  }).join('');

  root.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" id="app-sidebar">
        <div class="sidebar-brand">
          <div class="sidebar-logo-row">
            <img id="sidebar-logo-img" class="sidebar-logo-img hidden" alt="Logo" />
            <div>
              <div class="sidebar-brand-title" id="sidebar-brand-title">${escapeHtml(brand.brand_name || 'PRINTPIX STUDIOS')}</div>
              <div class="sidebar-brand-sub" id="sidebar-brand-sub">${escapeHtml(brand.business_name || "AKIF'S CREATIVE HUB")}</div>
            </div>
          </div>
        </div>
        <nav class="sidebar-nav" id="sidebar-nav">${navHtml}</nav>
        <div class="sidebar-footer">
          <div><strong>${escapeHtml(state.user.full_name)}</strong> (${escapeHtml(role)})</div>
          <div style="margin-top:8px;">
            <button type="button" class="btn btn-secondary btn-sm" id="logout-btn" style="width:100%;">Sign Out</button>
          </div>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="mobile-menu-btn" id="mobile-menu-btn">Menu</button>
            <div class="topbar-breadcrumb" id="topbar-title">Dashboard</div>
          </div>
          <div class="topbar-right">
            <span class="topbar-user-meta" id="topbar-tagline">${escapeHtml(brand.tagline || 'Printing • Publishing • Creative Solutions')}</span>
            <button type="button" class="btn btn-primary btn-sm" id="topbar-quick-sale">+ Quick Sale</button>
          </div>
        </header>
        <main class="viewport" id="main-viewport"></main>
      </div>
    </div>
  `;

  loadSidebarLogo();

  document.getElementById('sidebar-nav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-route]');
    if (!btn) return;
    state.route = btn.dataset.route;
    document.getElementById('app-sidebar')?.classList.remove('open');
    renderCurrentView();
  });

  document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
    document.getElementById('app-sidebar')?.classList.toggle('open');
  });

  document.getElementById('topbar-quick-sale')?.addEventListener('click', () => {
    state.navigate('pos');
  });

  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch {
      // ignore network glitches on sign out
    }
    setAuthToken(null);
    state.user = null;
    await bootApp();
  });
}

async function renderCurrentView() {
  const viewport = document.getElementById('main-viewport');
  if (!viewport) return;

  document.querySelectorAll('#sidebar-nav .nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.route === state.route);
  });

  const activeItem = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === state.route);
  const titleEl = document.getElementById('topbar-title');
  if (titleEl && activeItem) {
    titleEl.textContent = activeItem.title;
  }

  viewport.innerHTML = `<div class="card"><div class="empty-state">Loading ${escapeHtml(activeItem?.title || 'view')}...</div></div>`;

  try {
    const renderer = VIEW_RENDERERS[state.route] || renderDashboard;
    await renderer(viewport, state);
  } catch (err) {
    viewport.innerHTML = `<div class="card"><div class="notice-box notice-warn">${escapeHtml(err.message)}</div></div>`;
  }
}

async function bootApp() {
  const root = document.getElementById('app-root');
  if (!root) return;

  try {
    const status = await apiFetch('/api/auth/status');
    state.brand = status.brand || {};

    if (!status.dbReady) {
      renderDbNotReadyScreen(root, status);
      return;
    }

    if (status.needsFirstRunSetup) {
      renderFirstRunSetupScreen(root, state.brand);
      return;
    }

    if (!status.authenticated || !status.user) {
      renderLoginScreen(root, state.brand);
      return;
    }

    state.user = status.user;
    renderWorkspaceShell(root);
    await renderCurrentView();
  } catch (err) {
    root.innerHTML = `
      <div class="auth-screen">
        <div class="auth-card">
          <div class="auth-brand">PRINTPIX STUDIOS</div>
          <p class="state-err">${escapeHtml(err.message)}</p>
          <button type="button" class="btn btn-primary" id="boot-retry-btn">Retry</button>
        </div>
      </div>
    `;
    document.getElementById('boot-retry-btn')?.addEventListener('click', () => bootApp());
  }
}

initModalCloseHandlers();
bootApp();
