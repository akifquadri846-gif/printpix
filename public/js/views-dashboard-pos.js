import { apiFetch, closeModal, escapeHtml, formatDate, formatInr, openModal, openPreviewModal, showToast, todayIst } from './api.js';

let activeCharts = [];

function destroyCharts() {
  for (const c of activeCharts) {
    try { c.destroy(); } catch { /* ignore */ }
  }
  activeCharts = [];
}

function makeChart(canvasId, config) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof window.Chart !== 'function') return;
  const chart = new window.Chart(canvas.getContext('2d'), config);
  activeCharts.push(chart);
}

export async function renderDashboard(container, state) {
  const dashState = state.dashboardFilter || { preset: 'today', startDate: todayIst(), endDate: todayIst() };
  state.dashboardFilter = dashState;

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Business Performance Overview</h2>
            <div class="muted" id="dash-period-label" style="font-size:12.5px;margin-top:2px;">Loading figures from Aiven MySQL...</div>
          </div>
          <div class="toolbar" style="gap:8px;">
            <div class="segmented-bar" id="dash-presets">
              <button type="button" class="seg-btn ${dashState.preset === 'today' ? 'active' : ''}" data-preset="today">Today</button>
              <button type="button" class="seg-btn ${dashState.preset === 'yesterday' ? 'active' : ''}" data-preset="yesterday">Yesterday</button>
              <button type="button" class="seg-btn ${dashState.preset === 'last7days' ? 'active' : ''}" data-preset="last7days">Last 7 days</button>
              <button type="button" class="seg-btn ${dashState.preset === 'this_month' ? 'active' : ''}" data-preset="this_month">This month</button>
              <button type="button" class="seg-btn ${dashState.preset === 'previous_month' ? 'active' : ''}" data-preset="previous_month">Previous month</button>
              <button type="button" class="seg-btn ${dashState.preset === 'custom' ? 'active' : ''}" data-preset="custom">Custom</button>
            </div>
            <div id="dash-custom-dates" class="btn-row ${dashState.preset === 'custom' ? '' : 'hidden'}">
              <input type="date" id="dash-start" value="${escapeHtml(dashState.startDate)}" style="width:142px;" />
              <input type="date" id="dash-end" value="${escapeHtml(dashState.endDate)}" style="width:142px;" />
              <button type="button" class="btn btn-secondary btn-sm" id="dash-apply-custom">Apply</button>
            </div>
          </div>
        </div>
      </div>

      <div class="kpi-grid" id="dash-kpis">
        ${Array.from({ length: 14 }).map(() => `<div class="kpi-card"><div class="kpi-label">Loading...</div><div class="kpi-value">—</div></div>`).join('')}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Daily Sales &amp; Collections (14 Days)</h3></div>
          <div class="chart-box"><canvas id="chart-daily-sales"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Monthly Sales &amp; Profit</h3></div>
          <div class="chart-box"><canvas id="chart-monthly-profit"></canvas></div>
        </div>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Department-Wise Revenue</h3></div>
          <div class="chart-box"><canvas id="chart-dept-rev"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Expenses Breakdown</h3></div>
          <div class="chart-box"><canvas id="chart-expenses"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Payment Methods</h3></div>
          <div class="chart-box"><canvas id="chart-pay-modes"></canvas></div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Customer Growth (6 Months)</h3></div>
          <div class="chart-box"><canvas id="chart-cust-growth"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Low-Stock Inventory Alerts</h3>
            <button type="button" class="btn btn-secondary btn-sm" id="dash-goto-inv">Manage Inventory</button>
          </div>
          <div id="dash-low-stock"></div>
        </div>
      </div>
    </div>
  `;

  async function loadDashboardData() {
    destroyCharts();
    const qs = new URLSearchParams({
      preset: dashState.preset,
      start_date: dashState.startDate,
      end_date: dashState.endDate,
    });
    const data = await apiFetch(`/api/reports/dashboard?${qs.toString()}`);
    const k = data.kpis;

    const labelEl = document.getElementById('dash-period-label');
    if (labelEl) {
      labelEl.textContent = `Period: ${data.range.startDate} to ${data.range.endDate} · Currency: INR (₹) · Timezone: Asia/Kolkata`;
    }

    const kpiCards = [
      { label: 'Total Sales', val: formatInr(k.total_sales), sub: 'POS + active orders billed' },
      { label: 'Actual Collections', val: formatInr(k.actual_collections), sub: 'Verified payments received' },
      { label: 'Cash Received', val: formatInr(k.cash_received), sub: 'Physical cash drawer inflows' },
      { label: 'UPI Received', val: formatInr(k.upi_received), sub: `Bank: ${formatInr(k.bank_received)}` },
      { label: 'Expenses', val: formatInr(k.total_expenses), sub: `Var: ${formatInr(k.variable_expenses)} · Fix: ${formatInr(k.fixed_expenses)}` },
      { label: 'Gross Contribution', val: formatInr(k.gross_contribution), sub: 'Revenue minus variable costs' },
      { label: 'Estimated Operating Result', val: formatInr(k.estimated_operating_result), sub: `Finalized: ${formatInr(k.finalized_operating_result)}`, cls: k.estimated_operating_result >= 0 ? 'state-ok' : 'state-err' },
      { label: 'Pending Customer Payments', val: formatInr(k.pending_customer_payments), sub: 'Total customer receivables', cls: k.pending_customer_payments > 0 ? 'state-warn' : '' },
      { label: 'Total Orders', val: String(k.total_orders), sub: 'In selected period' },
      { label: 'Completed Orders', val: String(k.completed_orders), sub: 'Delivered jobs' },
      { label: 'Pending Orders', val: String(k.pending_orders), sub: 'Enquiry through Ready' },
      { label: 'New Customers', val: String(k.new_customers), sub: `Total CRM: ${k.total_customers}` },
      { label: 'Repeat Customers', val: String(k.repeat_customers), sub: '2+ orders or bills' },
      { label: 'Inventory Alerts', val: String(k.inventory_alert_count), sub: `Stock value: ${formatInr(k.inventory_value)}`, cls: k.inventory_alert_count > 0 ? 'state-err' : 'state-ok' },
    ];

    const kpiRoot = document.getElementById('dash-kpis');
    if (kpiRoot) {
      kpiRoot.innerHTML = kpiCards.map((c) => `
        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(c.label)}</div>
          <div class="kpi-value ${c.cls || ''}">${escapeHtml(c.val)}</div>
          <div class="kpi-sub">${escapeHtml(c.sub)}</div>
        </div>
      `).join('');
    }

    // Charts
    const daily = data.charts.dailySales || [];
    makeChart('chart-daily-sales', {
      type: 'bar',
      data: {
        labels: daily.map((r) => formatDate(r.dt)),
        datasets: [
          { label: 'Sales (₹)', data: daily.map((r) => Number(r.total_sales)), backgroundColor: '#162d50', borderRadius: 4 },
          { label: 'Collections (₹)', data: daily.map((r) => Number(r.collections)), backgroundColor: '#3b82f6', borderRadius: 4 },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false },
    });

    const monthly = data.charts.monthlySeries || [];
    makeChart('chart-monthly-profit', {
      type: 'line',
      data: {
        labels: monthly.map((r) => r.ym),
        datasets: [
          { label: 'Monthly Revenue (₹)', data: monthly.map((r) => Number(r.revenue)), borderColor: '#0f213e', backgroundColor: 'rgba(15,33,62,0.08)', fill: true, tension: 0.25 },
          { label: 'Monthly Profit (₹)', data: monthly.map((r) => Number(r.profit)), borderColor: '#16a34a', backgroundColor: 'rgba(22,163,74,0.08)', fill: true, tension: 0.25 },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false },
    });

    const depts = data.charts.departmentRevenue || [];
    makeChart('chart-dept-rev', {
      type: 'bar',
      data: {
        labels: depts.map((d) => d.department_name),
        datasets: [{ label: 'Revenue (₹)', data: depts.map((d) => Number(d.revenue)), backgroundColor: '#2563eb', borderRadius: 4 }],
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false },
    });

    const expCats = data.charts.expensesByCategory || [];
    makeChart('chart-expenses', {
      type: 'doughnut',
      data: {
        labels: expCats.length ? expCats.map((e) => e.category_name) : ['No Expenses Recorded'],
        datasets: [{
          data: expCats.length ? expCats.map((e) => Number(e.total)) : [1],
          backgroundColor: expCats.length
            ? ['#0f213e', '#2563eb', '#3b82f6', '#64748b', '#d97706', '#dc2626', '#16a34a', '#0284c7']
            : ['#e2e8f0'],
        }],
      },
      options: { responsive: true, maintainAspectRatio: false },
    });

    const payModes = data.charts.paymentMethods || [];
    makeChart('chart-pay-modes', {
      type: 'doughnut',
      data: {
        labels: payModes.map((p) => p.mode),
        datasets: [{
          data: payModes.some((p) => p.amount > 0) ? payModes.map((p) => p.amount) : [1, 0, 0, 0],
          backgroundColor: ['#0f213e', '#2563eb', '#0284c7', '#94a3b8'],
        }],
      },
      options: { responsive: true, maintainAspectRatio: false },
    });

    const growth = data.charts.customerGrowth || [];
    makeChart('chart-cust-growth', {
      type: 'line',
      data: {
        labels: growth.map((g) => g.ym),
        datasets: [{ label: 'New Customers', data: growth.map((g) => Number(g.new_customers)), borderColor: '#2563eb', tension: 0.25 }],
      },
      options: { responsive: true, maintainAspectRatio: false },
    });

    const lowRoot = document.getElementById('dash-low-stock');
    if (lowRoot) {
      const alerts = data.lowStockItems || [];
      if (alerts.length === 0) {
        lowRoot.innerHTML = `<div class="empty-state">All tracked inventory items are above their reorder levels.</div>`;
      } else {
        lowRoot.innerHTML = `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Item</th><th>Category</th><th class="num-right">Closing</th><th class="num-right">Reorder At</th></tr></thead>
              <tbody>
                ${alerts.map((a) => `
                  <tr>
                    <td><strong>${escapeHtml(a.name)}</strong></td>
                    <td>${escapeHtml(a.category)}</td>
                    <td class="num-right state-err">${escapeHtml(a.closing_stock)} ${escapeHtml(a.unit)}</td>
                    <td class="num-right">${escapeHtml(a.reorder_level)} ${escapeHtml(a.unit)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }
  }

  document.getElementById('dash-presets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-preset]');
    if (!btn) return;
    dashState.preset = btn.dataset.preset;
    document.querySelectorAll('#dash-presets .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    const customBox = document.getElementById('dash-custom-dates');
    if (dashState.preset === 'custom') {
      customBox?.classList.remove('hidden');
    } else {
      customBox?.classList.add('hidden');
      loadDashboardData().catch((err) => showToast(err.message, 'error'));
    }
  });

  document.getElementById('dash-apply-custom')?.addEventListener('click', () => {
    dashState.startDate = document.getElementById('dash-start')?.value || todayIst();
    dashState.endDate = document.getElementById('dash-end')?.value || dashState.startDate;
    loadDashboardData().catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('dash-goto-inv')?.addEventListener('click', () => state.navigate('inventory'));

  await loadDashboardData();
}

export async function renderQuickSalePos(container, state) {
  const [custRes, prodRes, deptRes, salesRes] = await Promise.all([
    apiFetch('/api/customers'),
    apiFetch('/api/products?active_only=1'),
    apiFetch('/api/departments'),
    apiFetch('/api/sales'),
  ]);

  let customers = custRes.customers || [];
  const products = prodRes.products || [];
  const departments = deptRes.departments || [];
  let recentSales = salesRes.sales || [];

  const cart = [];

  container.innerHTML = `
    <div class="section-stack">
      <div class="grid-pos">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Quick Sale Catalog</h2>
              <div class="muted" style="font-size:12.5px;">Click a product to add to bill or enter a custom print item</div>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="pos-add-custom-item">+ Custom Print Line</button>
          </div>

          <div class="toolbar" style="margin-bottom:12px;">
            <input type="text" id="pos-prod-search" placeholder="Search product, SKU, or department..." style="flex:1;min-width:200px;" />
            <select id="pos-dept-filter" style="width:180px;">
              <option value="">All Departments</option>
              ${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
            </select>
            <select id="pos-tier-select" style="width:150px;" title="Price Tier">
              <option value="Retail">Retail Price</option>
              <option value="Wholesale">Wholesale Price</option>
              <option value="Shopkeeper">Shopkeeper Price</option>
              <option value="Bulk">Bulk Price</option>
              <option value="Budget">Budget Price</option>
              <option value="Standard">Standard Price</option>
              <option value="Premium">Premium Price</option>
            </select>
          </div>

          <div class="pos-catalog-grid" id="pos-catalog-grid"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Current Bill / Counter Checkout</h2>
            <button type="button" class="btn btn-secondary btn-sm" id="pos-new-cust-btn">+ New Customer</button>
          </div>

          <div class="form-field" style="margin-bottom:12px;">
            <label for="pos-customer">Customer</label>
            <select id="pos-customer"></select>
          </div>

          <div class="table-wrap" style="margin-bottom:14px;">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th style="width:76px;">Qty</th>
                  <th style="width:94px;">Rate (₹)</th>
                  <th class="num-right">Total</th>
                  <th style="width:36px;"></th>
                </tr>
              </thead>
              <tbody id="pos-cart-body"></tbody>
            </table>
          </div>

          <div class="form-grid" style="margin-bottom:14px;">
            <div class="form-field">
              <label for="pos-discount">Bill Discount (₹)</label>
              <input type="number" id="pos-discount" min="0" step="0.01" value="0" />
            </div>
            <div class="form-field">
              <label for="pos-pay-mode">Payment Mode</label>
              <select id="pos-pay-mode">
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank">Bank</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div class="form-field">
              <label for="pos-pay-received">Payment Received (₹)</label>
              <input type="number" id="pos-pay-received" min="0" step="0.01" value="0" />
            </div>
            <div class="form-field">
              <label for="pos-due-date">Due Date (if partial/unpaid)</label>
              <input type="date" id="pos-due-date" />
            </div>
          </div>

          <div class="notice-box" style="margin-bottom:14px;">
            <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
              <span>Subtotal</span><strong class="mono" id="pos-sum-sub">₹0.00</strong>
            </div>
            <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
              <span>Bill Total</span><strong class="mono" id="pos-sum-total" style="font-size:16px;">₹0.00</strong>
            </div>
            <div style="display:flex;justify-content:space-between;">
              <span>Pending Balance</span><strong class="mono" id="pos-sum-bal">₹0.00</strong>
            </div>
          </div>

          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="pos-complete-btn" style="flex:1;">Complete Sale &amp; Generate Bill</button>
            <button type="button" class="btn btn-secondary" id="pos-clear-btn">Clear</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Recent POS Sales</h3>
          <span class="muted" style="font-size:12.5px;">A4 Invoice PDF &amp; 80mm Thermal Receipt ready on every bill</span>
        </div>
        <div id="pos-sales-table"></div>
      </div>
    </div>
  `;

  function populateCustomers(selectId) {
    const sel = document.getElementById(selectId || 'pos-customer');
    if (!sel) return;
    if (customers.length === 0) {
      sel.innerHTML = `<option value="">No customers yet — click + New Customer</option>`;
      return;
    }
    const prev = sel.value;
    sel.innerHTML = customers.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} · ${escapeHtml(c.phone)} (${escapeHtml(c.category)})</option>`).join('');
    if (prev && customers.some((c) => String(c.id) === String(prev))) {
      sel.value = prev;
    }
  }

  function renderCatalog() {
    const search = (document.getElementById('pos-prod-search')?.value || '').toLowerCase().trim();
    const deptId = document.getElementById('pos-dept-filter')?.value || '';
    const tier = document.getElementById('pos-tier-select')?.value || 'Retail';

    const filtered = products.filter((p) => {
      if (deptId && String(p.department_id) !== deptId) return false;
      if (search && !`${p.name} ${p.sku} ${p.department_name}`.toLowerCase().includes(search)) return false;
      return true;
    });

    const grid = document.getElementById('pos-catalog-grid');
    if (!grid) return;

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No matching products. Add products under Products &amp; Pricing or use "+ Custom Print Line".</div>`;
      return;
    }

    grid.innerHTML = filtered.map((p) => {
      const tierPrice = p.tiers?.[tier]?.price > 0 ? p.tiers[tier].price : p.selling_price;
      return `
        <button type="button" class="pos-product-tile" data-prod-id="${p.id}">
          <div class="pos-tile-title">${escapeHtml(p.name)}</div>
          <div class="pos-tile-meta">${escapeHtml(p.department_name)} · ${escapeHtml(p.unit)}</div>
          <div class="pos-tile-price">${escapeHtml(formatInr(tierPrice))}</div>
        </button>
      `;
    }).join('');
  }

  let payTouched = false;

  function renderCart() {
    const body = document.getElementById('pos-cart-body');
    if (!body) return;

    if (cart.length === 0) {
      body.innerHTML = `<tr><td colspan="5" class="muted" style="text-align:center;padding:20px;">Select products from the left to build a bill.</td></tr>`;
    } else {
      body.innerHTML = cart.map((item, idx) => `
        <tr>
          <td>
            <strong>${escapeHtml(item.product_name)}</strong>
            <div class="muted" style="font-size:11.5px;">${escapeHtml(item.price_tier)}</div>
          </td>
          <td><input type="number" min="0.01" step="0.01" value="${item.quantity}" data-cart-qty="${idx}" style="min-height:32px;padding:4px 6px;" /></td>
          <td><input type="number" min="0" step="0.01" value="${item.unit_price}" data-cart-price="${idx}" style="min-height:32px;padding:4px 6px;" /></td>
          <td class="num-right">${escapeHtml(formatInr(item.quantity * item.unit_price))}</td>
          <td><button type="button" class="btn-icon" data-cart-rm="${idx}" style="font-size:16px;">&times;</button></td>
        </tr>
      `).join('');
    }

    const subtotal = cart.reduce((acc, i) => acc + i.quantity * i.unit_price, 0);
    const discount = Math.max(0, Number(document.getElementById('pos-discount')?.value || 0));
    const total = Math.max(0, subtotal - discount);
    const payInput = document.getElementById('pos-pay-received');
    if (payInput && !payTouched) {
      payInput.value = total.toFixed(2);
    }
    const received = Math.max(0, Number(payInput?.value || 0));
    const bal = Math.max(0, total - received);

    document.getElementById('pos-sum-sub').textContent = formatInr(subtotal);
    document.getElementById('pos-sum-total').textContent = formatInr(total);
    document.getElementById('pos-sum-bal').textContent = formatInr(bal);
  }

  function renderSalesTable() {
    const root = document.getElementById('pos-sales-table');
    if (!root) return;
    if (recentSales.length === 0) {
      root.innerHTML = `<div class="empty-state">No POS sales recorded yet.</div>`;
      return;
    }
    root.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Bill No</th>
              <th>Date</th>
              <th>Customer</th>
              <th class="num-right">Total</th>
              <th class="num-right">Received</th>
              <th class="num-right">Balance</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${recentSales.map((s) => `
              <tr>
                <td class="mono"><strong>${escapeHtml(s.sale_number)}</strong></td>
                <td>${escapeHtml(String(s.sale_date).slice(0, 16))}</td>
                <td>${escapeHtml(s.customer_name)}<div class="muted" style="font-size:11.5px;">${escapeHtml(s.customer_phone)}</div></td>
                <td class="num-right">${escapeHtml(formatInr(s.total_amount))}</td>
                <td class="num-right">${escapeHtml(formatInr(s.payment_received))} · ${escapeHtml(s.payment_mode)}</td>
                <td class="num-right">${escapeHtml(formatInr(s.balance_amount))}</td>
                <td><span class="state-text ${s.payment_status === 'Paid' ? 'state-ok' : s.payment_status === 'Partially paid' ? 'state-warn' : 'state-err'}">${escapeHtml(s.payment_status)}</span></td>
                <td>
                  <div class="btn-row">
                    <button type="button" class="btn btn-secondary btn-sm" data-pos-preview="/api/receipts/sale/${s.id}/pdf?inline=1" data-title="80mm Receipt — ${escapeHtml(s.sale_number)}" data-filename="Receipt_${escapeHtml(s.sale_number)}.pdf">80mm Receipt</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-pos-preview="/api/invoices/sale/${s.id}/pdf?inline=1&archive=1" data-title="A4 Invoice — ${escapeHtml(s.sale_number)}" data-filename="Invoice_${escapeHtml(s.sale_number)}.pdf">A4 PDF</button>
                    ${Number(s.balance_amount) > 0 ? `<button type="button" class="btn btn-primary btn-sm" data-pay-sale="${s.id}" data-bal="${s.balance_amount}">Collect</button>` : ''}
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  populateCustomers();
  renderCatalog();
  renderCart();
  renderSalesTable();

  document.getElementById('pos-prod-search')?.addEventListener('input', renderCatalog);
  document.getElementById('pos-dept-filter')?.addEventListener('change', renderCatalog);
  document.getElementById('pos-tier-select')?.addEventListener('change', renderCatalog);

  document.getElementById('pos-catalog-grid')?.addEventListener('click', (e) => {
    const tile = e.target.closest('button[data-prod-id]');
    if (!tile) return;
    const prod = products.find((p) => String(p.id) === tile.dataset.prodId);
    if (!prod) return;
    const tier = document.getElementById('pos-tier-select')?.value || 'Retail';
    const price = prod.tiers?.[tier]?.price > 0 ? Number(prod.tiers[tier].price) : Number(prod.selling_price);

    const existing = cart.find((c) => c.product_id === prod.id && c.price_tier === tier);
    if (existing) {
      existing.quantity += 1;
    } else {
      cart.push({
        product_id: prod.id,
        department_id: prod.department_id,
        product_name: prod.name,
        price_tier: tier,
        quantity: 1,
        unit_price: price,
        unit_cost: Number(prod.total_production_cost || 0),
      });
    }
    payTouched = false;
    renderCart();
  });

  document.getElementById('pos-cart-body')?.addEventListener('input', (e) => {
    const qIdx = e.target.dataset.cartQty;
    const pIdx = e.target.dataset.cartPrice;
    if (qIdx !== undefined) {
      cart[Number(qIdx)].quantity = Math.max(0.01, Number(e.target.value || 1));
      renderCart();
    } else if (pIdx !== undefined) {
      cart[Number(pIdx)].unit_price = Math.max(0, Number(e.target.value || 0));
      renderCart();
    }
  });

  document.getElementById('pos-cart-body')?.addEventListener('click', (e) => {
    const rm = e.target.closest('button[data-cart-rm]');
    if (!rm) return;
    cart.splice(Number(rm.dataset.cartRm), 1);
    payTouched = false;
    renderCart();
  });

  document.getElementById('pos-discount')?.addEventListener('input', () => {
    payTouched = false;
    renderCart();
  });

  document.getElementById('pos-pay-received')?.addEventListener('input', () => {
    payTouched = true;
    renderCart();
  });

  document.getElementById('pos-clear-btn')?.addEventListener('click', () => {
    cart.length = 0;
    payTouched = false;
    document.getElementById('pos-discount').value = '0';
    renderCart();
  });

  document.getElementById('pos-add-custom-item')?.addEventListener('click', () => {
    openModal('Add Custom Print / Service Item', `
      <form id="custom-line-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field">
            <label>Department</label>
            <select name="department_id" required>
              ${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label>Item / Service Name</label>
            <input type="text" name="product_name" required placeholder="e.g. A4 Colour Printout" />
          </div>
          <div class="form-field">
            <label>Quantity</label>
            <input type="number" name="quantity" min="1" step="1" value="1" required />
          </div>
          <div class="form-field">
            <label>Unit Price (₹)</label>
            <input type="number" name="unit_price" min="0" step="0.01" value="10" required />
          </div>
          <div class="form-field">
            <label>Estimated Unit Cost (₹)</label>
            <input type="number" name="unit_cost" min="0" step="0.01" value="3" />
          </div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Add to Bill</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#custom-line-form')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        cart.push({
          product_id: null,
          department_id: Number(fd.get('department_id')),
          product_name: String(fd.get('product_name')),
          price_tier: 'Custom',
          quantity: Number(fd.get('quantity') || 1),
          unit_price: Number(fd.get('unit_price') || 0),
          unit_cost: Number(fd.get('unit_cost') || 0),
        });
        payTouched = false;
        closeModal();
        renderCart();
      });
    });
  });

  document.getElementById('pos-new-cust-btn')?.addEventListener('click', () => {
    openModal('Quick Add Customer', `
      <form id="quick-cust-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Name</label><input type="text" name="name" required /></div>
          <div class="form-field"><label>Phone</label><input type="tel" name="phone" required /></div>
          <div class="form-field">
            <label>Category</label>
            <select name="category">
              <option>Individual</option><option>Student</option><option>Stationery shop</option>
              <option>Tuition centre</option><option>School</option><option>Restaurant</option>
              <option>Office</option><option>Business</option><option>Wholesale</option>
            </select>
          </div>
          <div class="form-field"><label>Address</label><input type="text" name="address" /></div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Customer</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#quick-cust-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          const resp = await apiFetch('/api/customers', {
            method: 'POST',
            body: JSON.stringify(Object.fromEntries(fd.entries())),
          });
          customers = [resp.customer, ...customers];
          populateCustomers();
          document.getElementById('pos-customer').value = String(resp.customer.id);
          closeModal();
          showToast('Customer added and selected.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('pos-complete-btn')?.addEventListener('click', async () => {
    const completeBtn = document.getElementById('pos-complete-btn');
    if (completeBtn?.disabled) return;
    if (completeBtn) {
      completeBtn.disabled = true;
      completeBtn.textContent = 'Processing Bill...';
    }
    try {
      const customerId = Number(document.getElementById('pos-customer')?.value);
      if (!customerId) throw new Error('Please select or create a customer first.');
      if (cart.length === 0) throw new Error('Add at least one item to the bill.');

      const payload = {
        customer_id: customerId,
        items: cart,
        discount_amount: Number(document.getElementById('pos-discount')?.value || 0),
        payment_mode: document.getElementById('pos-pay-mode')?.value || 'Cash',
        payment_received: Number(document.getElementById('pos-pay-received')?.value || 0),
        due_date: document.getElementById('pos-due-date')?.value || null,
      };

      const res = await apiFetch('/api/sales', { method: 'POST', body: JSON.stringify(payload) });
      const created = res.sale;
      showToast(`Sale ${created.sale_number} recorded!`, 'success');

      cart.length = 0;
      payTouched = false;
      document.getElementById('pos-discount').value = '0';
      renderCart();

      const updatedList = await apiFetch('/api/sales');
      recentSales = updatedList.sales || [];
      renderSalesTable();

      openModal(`Bill Completed — ${created.sale_number}`, `
        <div class="section-stack">
          <div class="notice-box">
            <div><strong>Customer:</strong> ${escapeHtml(created.customer_name)}</div>
            <div><strong>Bill Total:</strong> ${escapeHtml(formatInr(created.total_amount))} · <strong>Paid:</strong> ${escapeHtml(formatInr(created.payment_received))} (${escapeHtml(created.payment_mode)}) · <strong>Balance:</strong> ${escapeHtml(formatInr(created.balance_amount))}</div>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="pos-open-receipt-btn">Preview &amp; Print 80mm Receipt</button>
            <button type="button" class="btn btn-navy" id="pos-open-a4-btn">Preview &amp; Download A4 PDF Invoice</button>
            <button type="button" class="btn btn-secondary" id="pos-done-modal">Done</button>
          </div>
        </div>
      `, (bodyEl) => {
        bodyEl.querySelector('#pos-open-receipt-btn')?.addEventListener('click', () => {
          openPreviewModal(
            `/api/receipts/sale/${created.id}/pdf?inline=1&archive=1`,
            `80mm Receipt — ${created.sale_number}`,
            `Receipt_${created.sale_number}.pdf`
          );
        });
        bodyEl.querySelector('#pos-open-a4-btn')?.addEventListener('click', () => {
          openPreviewModal(
            `/api/invoices/sale/${created.id}/pdf?inline=1&archive=1`,
            `A4 Invoice — ${created.sale_number}`,
            `Invoice_${created.sale_number}.pdf`
          );
        });
        bodyEl.querySelector('#pos-done-modal')?.addEventListener('click', closeModal);
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (completeBtn) {
        completeBtn.disabled = false;
        completeBtn.textContent = 'Complete Sale & Generate Bill';
      }
    }
  });

  document.getElementById('pos-sales-table')?.addEventListener('click', (e) => {
    const prevBtn = e.target.closest('button[data-pos-preview]');
    if (prevBtn) {
      openPreviewModal(prevBtn.dataset.posPreview, prevBtn.dataset.title, prevBtn.dataset.filename);
      return;
    }

    const btn = e.target.closest('button[data-pay-sale]');
    if (!btn) return;
    const saleId = Number(btn.dataset.paySale);
    const bal = Number(btn.dataset.bal);
    openModal('Record Subsequent Sale Payment', `
      <form id="sale-pay-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Amount Received (₹)</label><input type="number" name="amount" min="0.01" max="${bal}" step="0.01" value="${bal}" required /></div>
          <div class="form-field"><label>Mode</label><select name="payment_mode"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
          <div class="form-field"><label>Reference / UPI ID</label><input type="text" name="reference_no" /></div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Record Payment</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#sale-pay-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          await apiFetch('/api/payments', {
            method: 'POST',
            body: JSON.stringify({
              source_type: 'sale',
              source_id: saleId,
              amount: Number(fd.get('amount')),
              payment_mode: fd.get('payment_mode'),
              reference_no: fd.get('reference_no'),
            }),
          });
          closeModal();
          showToast('Payment recorded.', 'success');
          const updated = await apiFetch('/api/sales');
          recentSales = updated.sales || [];
          renderSalesTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });
}
