import { apiFetch, closeModal, escapeHtml, formatDate, formatInr, openModal, openPreviewModal, showToast, todayIst } from './api.js';

const INV_CATEGORIES = [
  'A4 Paper', 'A3 Paper', 'A5 Paper', 'Photo Paper', 'Ivory Paper',
  'Card Paper', 'GSM Material', 'Ink', 'Packaging', 'Books', 'Bookmarks', 'Other Stock',
];

export async function renderInventory(container, state) {
  const [invRes, txnRes, supRes] = await Promise.all([
    apiFetch('/api/inventory'),
    apiFetch('/api/inventory/transactions'),
    apiFetch('/api/suppliers'),
  ]);
  let items = invRes.items || [];
  let txns = txnRes.transactions || [];
  const suppliers = supRes.suppliers || [];
  const canEdit = state.user?.role === 'Owner' || state.user?.role === 'Manager';

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Inventory Management &amp; Stock Ledger</h2>
            <div class="muted" style="font-size:12.5px;">Closing Stock = Opening Stock + Purchases - Usage - Wastage · Automatic low-stock alerts</div>
          </div>
          <div class="btn-row">
            <input type="text" id="inv-search" placeholder="Search stock item or GSM..." style="width:200px;" />
            <select id="inv-cat" style="width:160px;">
              <option value="">All Categories</option>
              ${INV_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
            <label class="checkbox-row"><input type="checkbox" id="inv-low-only" /> <span>Low Stock Only</span></label>
            ${canEdit ? `<button type="button" class="btn btn-primary" id="inv-add-btn">+ Add Stock Item</button>` : ''}
          </div>
        </div>
      </div>

      <div class="card"><div id="inv-table-root"></div></div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Stock Movement &amp; Adjustment Audit Log</h3></div>
        <div id="inv-txn-root"></div>
      </div>
    </div>
  `;

  function renderTables() {
    const q = (document.getElementById('inv-search')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('inv-cat')?.value || '';
    const lowOnly = Boolean(document.getElementById('inv-low-only')?.checked);

    const filtered = items.filter((i) => {
      if (cat && i.category !== cat) return false;
      if (lowOnly && !i.is_low_stock) return false;
      if (q && !`${i.name} ${i.item_code} ${i.gsm || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const root = document.getElementById('inv-table-root');
    if (root) {
      if (filtered.length === 0) {
        root.innerHTML = `<div class="empty-state">No inventory items found. Add paper, ink, packaging, or book stock above.</div>`;
      } else {
        root.innerHTML = `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Item / GSM</th>
                  <th>Category</th>
                  <th class="num-right">Opening</th>
                  <th class="num-right">Purchased</th>
                  <th class="num-right">Used</th>
                  <th class="num-right">Wastage</th>
                  <th class="num-right">Closing Stock</th>
                  <th class="num-right">Reorder At</th>
                  <th class="num-right">Unit Cost</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.map((i) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(i.name)}</strong>
                      <div class="muted" style="font-size:11.5px;">${escapeHtml(i.item_code)} ${i.gsm ? `· ${escapeHtml(i.gsm)}` : ''}</div>
                    </td>
                    <td>${escapeHtml(i.category)}</td>
                    <td class="num-right">${escapeHtml(i.opening_stock)}</td>
                    <td class="num-right">${escapeHtml(i.total_purchased)}</td>
                    <td class="num-right">${escapeHtml(i.total_used)}</td>
                    <td class="num-right">${escapeHtml(i.total_wastage)}</td>
                    <td class="num-right ${i.is_low_stock ? 'state-err' : 'state-ok'}">
                      <strong>${escapeHtml(i.closing_stock)} ${escapeHtml(i.unit)}</strong>
                      ${i.is_low_stock ? '<div style="font-size:11px;">Low Stock</div>' : ''}
                    </td>
                    <td class="num-right">${escapeHtml(i.reorder_level)}</td>
                    <td class="num-right">${escapeHtml(formatInr(i.unit_cost))}</td>
                    <td><button type="button" class="btn btn-secondary btn-sm" data-inv-move="${i.id}">Usage / Adjust</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    const txnRoot = document.getElementById('inv-txn-root');
    if (txnRoot) {
      if (txns.length === 0) {
        txnRoot.innerHTML = `<div class="empty-state">No stock movements logged yet.</div>`;
      } else {
        txnRoot.innerHTML = `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Item</th><th>Type</th><th class="num-right">Qty</th><th class="num-right">Balance After</th><th>Reason / Audit Note</th><th>By</th></tr></thead>
              <tbody>
                ${txns.slice(0, 60).map((t) => `
                  <tr>
                    <td>${escapeHtml(String(t.created_at).slice(0, 16))}</td>
                    <td>${escapeHtml(t.item_name)}</td>
                    <td>${escapeHtml(t.txn_type)}</td>
                    <td class="num-right">${escapeHtml(t.quantity)} ${escapeHtml(t.unit)}</td>
                    <td class="num-right">${escapeHtml(t.balance_after)} ${escapeHtml(t.unit)}</td>
                    <td>${escapeHtml(t.reason || '—')}</td>
                    <td>${escapeHtml(t.created_by_name || 'System')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }
  }

  renderTables();

  document.getElementById('inv-search')?.addEventListener('input', renderTables);
  document.getElementById('inv-cat')?.addEventListener('change', renderTables);
  document.getElementById('inv-low-only')?.addEventListener('change', renderTables);

  document.getElementById('inv-add-btn')?.addEventListener('click', () => {
    openModal('Add Inventory Stock Item', `
      <form id="inv-add-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Item Name</label><input type="text" name="name" required placeholder="e.g. A4 Copier Paper 80 GSM" /></div>
          <div class="form-field"><label>Category</label><select name="category">${INV_CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select></div>
          <div class="form-field"><label>GSM / Spec</label><input type="text" name="gsm" placeholder="e.g. 80 GSM" /></div>
          <div class="form-field"><label>Unit</label><input type="text" name="unit" value="Sheets" required /></div>
          <div class="form-field"><label>Opening Stock</label><input type="number" name="opening_stock" min="0" step="0.01" value="0" required /></div>
          <div class="form-field"><label>Reorder Alert Level</label><input type="number" name="reorder_level" min="0" step="0.01" value="100" required /></div>
          <div class="form-field"><label>Unit Purchase Cost (₹)</label><input type="number" name="unit_cost" min="0" step="0.01" value="0" /></div>
          <div class="form-field">
            <label>Preferred Supplier</label>
            <select name="preferred_supplier_id">
              <option value="">None</option>
              ${suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Stock Item</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#inv-add-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const payload = Object.fromEntries(new FormData(ev.target).entries());
          await apiFetch('/api/inventory', { method: 'POST', body: JSON.stringify(payload) });
          closeModal();
          showToast('Inventory item created.', 'success');
          const [r1, r2] = await Promise.all([apiFetch('/api/inventory'), apiFetch('/api/inventory/transactions')]);
          items = r1.items || [];
          txns = r2.transactions || [];
          renderTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('inv-table-root')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-inv-move]');
    if (!btn) return;
    const item = items.find((i) => String(i.id) === btn.dataset.invMove);
    if (!item) return;

    openModal(`Stock Movement — ${item.name}`, `
      <form id="inv-move-form" class="section-stack">
        <div class="notice-box">Current Closing Stock: <strong>${escapeHtml(item.closing_stock)} ${escapeHtml(item.unit)}</strong></div>
        <div class="form-grid">
          <div class="form-field">
            <label>Movement Type</label>
            <select name="txn_type">
              <option value="Usage">Production Usage (Deduct)</option>
              <option value="Wastage">Wastage (Deduct)</option>
              <option value="Adjustment">Manual Audit Adjustment (+ or -)</option>
            </select>
          </div>
          <div class="form-field"><label>Quantity (${escapeHtml(item.unit)})</label><input type="number" name="quantity" step="0.01" required /></div>
        </div>
        <div class="form-field"><label>Reason / Audit Note</label><input type="text" name="reason" required placeholder="e.g. Order #ORD-1002 production run" /></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Record Movement</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#inv-move-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const payload = Object.fromEntries(new FormData(ev.target).entries());
          await apiFetch(`/api/inventory/${item.id}/movement`, { method: 'POST', body: JSON.stringify(payload) });
          closeModal();
          showToast('Stock movement logged.', 'success');
          const [r1, r2] = await Promise.all([apiFetch('/api/inventory'), apiFetch('/api/inventory/transactions')]);
          items = r1.items || [];
          txns = r2.transactions || [];
          renderTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });
}

export async function renderPurchasesSuppliers(container, state) {
  const [supRes, purRes, invRes] = await Promise.all([
    apiFetch('/api/suppliers'),
    apiFetch('/api/purchases'),
    apiFetch('/api/inventory'),
  ]);
  let suppliers = supRes.suppliers || [];
  let purchases = purRes.purchases || [];
  const inventoryItems = invRes.items || [];
  const canEdit = state.user?.role === 'Owner' || state.user?.role === 'Manager';

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Purchases &amp; Supplier Management</h2>
            <div class="muted" style="font-size:12.5px;">Recording a purchase automatically updates Inventory Closing Stock, Supplier Payables &amp; Cashbook</div>
          </div>
          <div class="btn-row">
            ${canEdit ? `<button type="button" class="btn btn-secondary" id="sup-add-btn">+ Add Supplier</button>` : ''}
            ${canEdit ? `<button type="button" class="btn btn-primary" id="pur-add-btn">+ Record Purchase</button>` : ''}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Suppliers</h3></div>
        <div id="sup-table-root"></div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Purchase Register</h3></div>
        <div id="pur-table-root"></div>
      </div>
    </div>
  `;

  function renderTables() {
    const supRoot = document.getElementById('sup-table-root');
    if (supRoot) {
      supRoot.innerHTML = suppliers.length === 0
        ? `<div class="empty-state">No suppliers added yet.</div>`
        : `<div class="table-wrap"><table>
            <thead><tr><th>Supplier</th><th>Products Supplied</th><th class="num-right">Total Purchased</th><th class="num-right">Paid</th><th class="num-right">Payable Balance</th><th>Action</th></tr></thead>
            <tbody>
              ${suppliers.map((s) => `
                <tr>
                  <td><strong>${escapeHtml(s.name)}</strong><div class="muted" style="font-size:11.5px;">${escapeHtml(s.supplier_code)} · ${escapeHtml(s.phone || '—')}</div></td>
                  <td>${escapeHtml(s.products_supplied || '—')}</td>
                  <td class="num-right">${escapeHtml(formatInr(s.total_purchased))}</td>
                  <td class="num-right">${escapeHtml(formatInr(s.total_paid))}</td>
                  <td class="num-right ${Number(s.balance_payable) > 0 ? 'state-err' : 'state-ok'}">${escapeHtml(formatInr(s.balance_payable))}</td>
                  <td>
                    ${canEdit && Number(s.balance_payable) > 0 ? `<button type="button" class="btn btn-primary btn-sm" data-pay-sup="${s.id}" data-bal="${s.balance_payable}" data-name="${escapeHtml(s.name)}">Pay Balance</button>` : '—'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table></div>`;
    }

    const purRoot = document.getElementById('pur-table-root');
    if (purRoot) {
      purRoot.innerHTML = purchases.length === 0
        ? `<div class="empty-state">No purchases recorded yet.</div>`
        : `<div class="table-wrap"><table>
            <thead><tr><th>Purchase #</th><th>Date</th><th>Supplier</th><th>Items</th><th class="num-right">Total</th><th class="num-right">Paid</th><th class="num-right">Balance</th><th>Invoice File</th></tr></thead>
            <tbody>
              ${purchases.map((p) => `
                <tr>
                  <td class="mono"><strong>${escapeHtml(p.purchase_number)}</strong></td>
                  <td>${escapeHtml(formatDate(p.purchase_date))}</td>
                  <td>${escapeHtml(p.supplier_name)}</td>
                  <td style="font-size:12px;">${(p.items || []).map((it) => `${escapeHtml(it.item_name)} x${it.quantity}`).join(', ') || `${p.item_count} item(s)`}</td>
                  <td class="num-right">${escapeHtml(formatInr(p.total_amount))}</td>
                  <td class="num-right">${escapeHtml(formatInr(p.amount_paid))} (${escapeHtml(p.payment_mode)})</td>
                  <td class="num-right">${escapeHtml(formatInr(p.balance_amount))}</td>
                  <td>${p.invoice_file_id ? `<button type="button" class="btn btn-secondary btn-sm" data-view-pur-file="${p.invoice_file_id}" data-pur-num="${escapeHtml(p.purchase_number)}">View Bill</button>` : '—'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table></div>`;
    }
  }

  renderTables();

  document.getElementById('sup-add-btn')?.addEventListener('click', () => {
    openModal('Add Supplier', `
      <form id="sup-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Supplier Name</label><input type="text" name="name" required /></div>
          <div class="form-field"><label>Phone</label><input type="tel" name="phone" /></div>
          <div class="form-field"><label>Products Supplied</label><input type="text" name="products_supplied" placeholder="e.g. A4 Paper, Ink, Binding Spirals" /></div>
          <div class="form-field"><label>GSTIN</label><input type="text" name="gstin" /></div>
        </div>
        <div class="form-field"><label>Address</label><textarea name="address"></textarea></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Supplier</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#sup-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(ev.target).entries())) });
          closeModal();
          showToast('Supplier added.', 'success');
          suppliers = (await apiFetch('/api/suppliers')).suppliers || [];
          renderTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('pur-add-btn')?.addEventListener('click', () => {
    if (suppliers.length === 0 || inventoryItems.length === 0) {
      showToast('Ensure at least one Supplier and one Inventory Item exist first.', 'error');
      return;
    }
    openModal('Record Stock Purchase', `
      <form id="pur-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Supplier</label><select name="supplier_id" required>${suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}</select></div>
          <div class="form-field"><label>Purchase Date</label><input type="date" name="purchase_date" value="${todayIst()}" required /></div>
          <div class="form-field"><label>Inventory Item</label><select name="inventory_item_id" required>${inventoryItems.map((i) => `<option value="${i.id}">${escapeHtml(i.name)} (${escapeHtml(i.unit)})</option>`).join('')}</select></div>
          <div class="form-field"><label>Quantity</label><input type="number" name="quantity" min="0.01" step="0.01" required /></div>
          <div class="form-field"><label>Unit Price (₹)</label><input type="number" name="unit_price" min="0" step="0.01" required /></div>
          <div class="form-field"><label>Amount Paid Now (₹)</label><input type="number" name="amount_paid" min="0" step="0.01" value="0" /></div>
          <div class="form-field"><label>Payment Mode</label><select name="payment_mode"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
          <div class="form-field"><label>Purchase Invoice Attachment (Optional)</label><input type="file" name="invoice_file" /></div>
        </div>
        <div class="form-field"><label>Notes</label><textarea name="notes"></textarea></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Purchase &amp; Update Stock</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#pur-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          let invoiceFileId = null;
          const file = fd.get('invoice_file');
          if (file instanceof File && file.size > 0) {
            const upFd = new FormData();
            upFd.append('file', file);
            upFd.append('category', 'uploads');
            upFd.append('entity_type', 'purchase');
            upFd.append('description', 'Supplier purchase invoice');
            const upRes = await apiFetch('/api/files/upload', { method: 'POST', body: upFd });
            invoiceFileId = upRes.file.id;
          }

          await apiFetch('/api/purchases', {
            method: 'POST',
            body: JSON.stringify({
              supplier_id: Number(fd.get('supplier_id')),
              purchase_date: fd.get('purchase_date'),
              amount_paid: Number(fd.get('amount_paid') || 0),
              payment_mode: fd.get('payment_mode'),
              invoice_file_id: invoiceFileId,
              notes: fd.get('notes'),
              items: [{
                inventory_item_id: Number(fd.get('inventory_item_id')),
                quantity: Number(fd.get('quantity')),
                unit_price: Number(fd.get('unit_price')),
              }],
            }),
          });
          closeModal();
          showToast('Purchase recorded and inventory updated.', 'success');
          const [sRes, pRes] = await Promise.all([apiFetch('/api/suppliers'), apiFetch('/api/purchases')]);
          suppliers = sRes.suppliers || [];
          purchases = pRes.purchases || [];
          renderTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('sup-table-root')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-pay-sup]');
    if (!btn) return;
    const supId = Number(btn.dataset.paySup);
    const bal = Number(btn.dataset.bal);
    openModal(`Pay Supplier — ${btn.dataset.name}`, `
      <form id="sup-pay-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Amount (₹)</label><input type="number" name="amount" min="0.01" max="${bal}" step="0.01" value="${bal}" required /></div>
          <div class="form-field"><label>Mode</label><select name="payment_mode"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
          <div class="form-field"><label>Date</label><input type="date" name="payment_date" value="${todayIst()}" required /></div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Record Supplier Payment</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#sup-pay-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          await apiFetch(`/api/suppliers/${supId}/pay`, { method: 'POST', body: JSON.stringify(Object.fromEntries(fd.entries())) });
          closeModal();
          showToast('Supplier payment recorded.', 'success');
          suppliers = (await apiFetch('/api/suppliers')).suppliers || [];
          renderTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('pur-table-root')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-view-pur-file]');
    if (!btn) return;
    openPreviewModal(
      `/api/files/${btn.dataset.viewPurFile}?inline=1`,
      `Purchase Bill — ${btn.dataset.purNum || ''}`,
      `${btn.dataset.purNum || 'purchase-bill'}.pdf`
    );
  });
}

export async function renderExpenses(container, state) {
  const [catRes, expRes, supRes] = await Promise.all([
    apiFetch('/api/expense-categories'),
    apiFetch('/api/expenses'),
    apiFetch('/api/suppliers'),
  ]);
  const categories = catRes.categories || [];
  let expenses = expRes.expenses || [];
  const suppliers = supRes.suppliers || [];
  const canDelete = state.user?.role === 'Owner' || state.user?.role === 'Manager';

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Expense Register (Fixed &amp; Variable)</h2>
            <div class="muted" style="font-size:12.5px;">Every recorded expense posts automatically to the Daily Cashbook and Financial P&amp;L</div>
          </div>
          <div class="btn-row">
            <select id="exp-nature-filter" style="width:160px;">
              <option value="">All Cost Natures</option>
              <option value="Variable">Variable Expenses</option>
              <option value="Fixed">Fixed Expenses</option>
            </select>
            <button type="button" class="btn btn-primary" id="exp-add-btn">+ Record Expense</button>
          </div>
        </div>
      </div>

      <div class="card"><div id="exp-table-root"></div></div>
    </div>
  `;

  function renderTable() {
    const nat = document.getElementById('exp-nature-filter')?.value || '';
    const filtered = expenses.filter((e) => !nat || e.cost_nature === nat);
    const root = document.getElementById('exp-table-root');
    if (!root) return;
    if (filtered.length === 0) {
      root.innerHTML = `<div class="empty-state">No expenses recorded yet.</div>`;
      return;
    }
    root.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Code / Date</th><th>Category</th><th>Nature</th><th>Description</th><th>Mode</th><th class="num-right">Amount</th><th>Receipt</th><th>Action</th></tr></thead>
          <tbody>
            ${filtered.map((e) => `
              <tr>
                <td><span class="mono">${escapeHtml(e.expense_code)}</span><div class="muted" style="font-size:11.5px;">${escapeHtml(formatDate(e.expense_date))}</div></td>
                <td>${escapeHtml(e.category_name)}</td>
                <td><span class="state-text ${e.cost_nature === 'Fixed' ? 'state-info' : 'state-warn'}">${escapeHtml(e.cost_nature)}</span></td>
                <td>${escapeHtml(e.description)}${e.supplier_name ? `<div class="muted" style="font-size:11.5px;">Supplier: ${escapeHtml(e.supplier_name)}</div>` : ''}</td>
                <td>${escapeHtml(e.payment_method)}</td>
                <td class="num-right"><strong>${escapeHtml(formatInr(e.amount))}</strong></td>
                <td>${e.receipt_file_id ? `<button type="button" class="btn btn-secondary btn-sm" data-view-exp-file="${e.receipt_file_id}" data-exp-code="${escapeHtml(e.expense_code)}">View</button>` : '—'}</td>
                <td>${canDelete ? `<button type="button" class="btn btn-danger btn-sm" data-del-exp="${e.id}" data-exp-desc="${escapeHtml(e.description)}">Delete</button>` : '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  renderTable();

  document.getElementById('exp-nature-filter')?.addEventListener('change', renderTable);
  document.getElementById('exp-add-btn')?.addEventListener('click', () => {
    openModal('Record Business Expense', `
      <form id="exp-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Date</label><input type="date" name="expense_date" value="${todayIst()}" required /></div>
          <div class="form-field">
            <label>Category</label>
            <select name="category_id" id="exp-cat-sel" required>
              ${categories.map((c) => `<option value="${c.id}" data-nature="${c.cost_nature}">${escapeHtml(c.name)} (${c.cost_nature})</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label>Cost Classification</label>
            <select name="cost_nature" id="exp-nat-sel">
              <option value="Variable">Variable</option>
              <option value="Fixed">Fixed</option>
            </select>
          </div>
          <div class="form-field"><label>Amount (₹)</label><input type="number" name="amount" min="0.01" step="0.01" required /></div>
          <div class="form-field"><label>Payment Method</label><select name="payment_method"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
          <div class="form-field">
            <label>Supplier (Optional)</label>
            <select name="supplier_id">
              <option value="">None</option>
              ${suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-field"><label>Description</label><input type="text" name="description" required placeholder="e.g. Monthly electricity bill / Cyan ink refill" /></div>
        <div class="form-field"><label>Receipt Attachment (Optional)</label><input type="file" name="receipt_file" /></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Expense</button></div>
      </form>
    `, (bodyEl) => {
      const catSel = bodyEl.querySelector('#exp-cat-sel');
      const natSel = bodyEl.querySelector('#exp-nat-sel');
      catSel?.addEventListener('change', () => {
        const nat = catSel.selectedOptions[0]?.dataset.nature;
        if (nat && natSel) natSel.value = nat;
      });
      if (catSel?.selectedOptions[0]?.dataset.nature && natSel) {
        natSel.value = catSel.selectedOptions[0].dataset.nature;
      }

      bodyEl.querySelector('#exp-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          let receiptFileId = null;
          const file = fd.get('receipt_file');
          if (file instanceof File && file.size > 0) {
            const upFd = new FormData();
            upFd.append('file', file);
            upFd.append('category', 'receipts');
            upFd.append('entity_type', 'expense');
            upFd.append('description', String(fd.get('description')));
            const upRes = await apiFetch('/api/files/upload', { method: 'POST', body: upFd });
            receiptFileId = upRes.file.id;
          }
          await apiFetch('/api/expenses', {
            method: 'POST',
            body: JSON.stringify({
              expense_date: fd.get('expense_date'),
              category_id: Number(fd.get('category_id')),
              cost_nature: fd.get('cost_nature'),
              description: fd.get('description'),
              amount: Number(fd.get('amount')),
              payment_method: fd.get('payment_method'),
              supplier_id: fd.get('supplier_id') ? Number(fd.get('supplier_id')) : null,
              receipt_file_id: receiptFileId,
            }),
          });
          closeModal();
          showToast('Expense recorded.', 'success');
          expenses = (await apiFetch('/api/expenses')).expenses || [];
          renderTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('exp-table-root')?.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('button[data-view-exp-file]');
    if (viewBtn) {
      openPreviewModal(
        `/api/files/${viewBtn.dataset.viewExpFile}?inline=1`,
        `Expense Receipt — ${viewBtn.dataset.expCode || ''}`,
        `${viewBtn.dataset.expCode || 'expense-receipt'}.pdf`
      );
      return;
    }
    const btn = e.target.closest('button[data-del-exp]');
    if (!btn) return;
    openModal('Confirm Expense Deletion', `
      <div class="section-stack">
        <p>Delete expense <strong>${escapeHtml(btn.dataset.expDesc || '')}</strong>? This will also remove its linked Cashbook entry.</p>
        <div class="btn-row">
          <button type="button" class="btn btn-danger" id="confirm-exp-del">Delete Permanently</button>
          <button type="button" class="btn btn-secondary" id="cancel-exp-del">Cancel</button>
        </div>
      </div>
    `, (bodyEl) => {
      bodyEl.querySelector('#cancel-exp-del')?.addEventListener('click', closeModal);
      bodyEl.querySelector('#confirm-exp-del')?.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/expenses/${btn.dataset.delExp}`, { method: 'DELETE' });
          closeModal();
          showToast('Expense deleted.', 'success');
          expenses = (await apiFetch('/api/expenses')).expenses || [];
          renderTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });
}

export async function renderPaymentsLedger(container) {
  let data = await apiFetch('/api/payments/ledger');

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Payment &amp; Customer Ledger</h2>
            <div class="muted" style="font-size:12.5px;">Track Paid, Partially paid, Unpaid &amp; Overdue balances across all orders and POS bills</div>
          </div>
          <div class="btn-row">
            <input type="text" id="led-search" placeholder="Search customer, phone, ref #..." style="width:220px;" />
            <select id="led-status" style="width:160px;">
              <option value="">All Statuses</option>
              <option>Paid</option>
              <option>Partially paid</option>
              <option>Unpaid</option>
              <option>Overdue</option>
            </select>
          </div>
        </div>
      </div>

      <div class="card"><div id="led-table-root"></div></div>
      <div class="card">
        <div class="card-header"><h3 class="card-title">Payment Receipts Log</h3></div>
        <div id="led-pay-root"></div>
      </div>
    </div>
  `;

  function renderTables() {
    const q = (document.getElementById('led-search')?.value || '').toLowerCase().trim();
    const st = document.getElementById('led-status')?.value || '';
    const rows = (data.ledger || []).filter((r) => {
      if (st && r.computed_status !== st) return false;
      if (q && !`${r.ref_number} ${r.customer_name} ${r.customer_phone}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const root = document.getElementById('led-table-root');
    if (root) {
      root.innerHTML = rows.length === 0
        ? `<div class="empty-state">No ledger records match the current filter.</div>`
        : `<div class="table-wrap"><table>
            <thead><tr><th>Customer</th><th>Ref #</th><th>Bill Date / Due</th><th class="num-right">Total Bill</th><th class="num-right">Advance</th><th class="num-right">Received</th><th class="num-right">Outstanding</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${rows.map((r) => `
                <tr>
                  <td><strong>${escapeHtml(r.customer_name)}</strong><div class="muted" style="font-size:11.5px;">${escapeHtml(r.customer_phone)}</div></td>
                  <td class="mono">${escapeHtml(r.ref_number)} <span class="muted">(${escapeHtml(r.source_type)})</span></td>
                  <td>${escapeHtml(formatDate(r.bill_date))}<div class="muted" style="font-size:11.5px;">Due: ${escapeHtml(formatDate(r.due_date))}</div></td>
                  <td class="num-right">${escapeHtml(formatInr(r.total_bill))}</td>
                  <td class="num-right">${escapeHtml(formatInr(r.advance_amount))}</td>
                  <td class="num-right">${escapeHtml(formatInr(r.amount_received))}</td>
                  <td class="num-right ${Number(r.outstanding_amount) > 0 ? 'state-err' : 'state-ok'}"><strong>${escapeHtml(formatInr(r.outstanding_amount))}</strong></td>
                  <td><span class="state-text ${r.computed_status === 'Paid' ? 'state-ok' : r.computed_status === 'Overdue' ? 'state-err' : 'state-warn'}">${escapeHtml(r.computed_status)}</span></td>
                  <td>
                    ${Number(r.outstanding_amount) > 0
                      ? `<button type="button" class="btn btn-primary btn-sm" data-rec-pay="${r.source_type}:${r.source_id}" data-max="${r.outstanding_amount}" data-ref="${escapeHtml(r.ref_number)}">Receive Payment</button>`
                      : 'Settled'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table></div>`;
    }

    const payRoot = document.getElementById('led-pay-root');
    const pays = data.recentPayments || [];
    if (payRoot) {
      payRoot.innerHTML = pays.length === 0
        ? `<div class="empty-state">No payment receipts yet.</div>`
        : `<div class="table-wrap"><table>
            <thead><tr><th>Receipt #</th><th>Date</th><th>Customer</th><th>Against</th><th>Mode</th><th class="num-right">Amount</th><th>Receipt PDF</th></tr></thead>
            <tbody>
              ${pays.map((p) => `
                <tr>
                  <td class="mono">${escapeHtml(p.receipt_number)}</td>
                  <td>${escapeHtml(String(p.payment_date).slice(0, 16))}</td>
                  <td>${escapeHtml(p.customer_name)}</td>
                  <td class="mono">${escapeHtml(p.order_number || p.sale_number || '—')}</td>
                  <td>${escapeHtml(p.payment_mode)}</td>
                  <td class="num-right"><strong>${escapeHtml(formatInr(p.amount))}</strong></td>
                  <td><button type="button" class="btn btn-secondary btn-sm" data-view-pay-rec="${p.id}" data-rec-num="${escapeHtml(p.receipt_number)}">Print Receipt</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table></div>`;
    }
  }

  renderTables();
  document.getElementById('led-search')?.addEventListener('input', renderTables);
  document.getElementById('led-status')?.addEventListener('change', renderTables);

  document.getElementById('led-table-root')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-rec-pay]');
    if (!btn) return;
    const [sourceType, sourceId] = btn.dataset.recPay.split(':');
    const maxAmt = Number(btn.dataset.max);
    openModal(`Receive Payment — ${btn.dataset.ref}`, `
      <form id="led-pay-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Amount (₹)</label><input type="number" name="amount" min="0.01" max="${maxAmt}" step="0.01" value="${maxAmt}" required /></div>
          <div class="form-field"><label>Payment Mode</label><select name="payment_mode"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
          <div class="form-field"><label>Reference / Txn ID</label><input type="text" name="reference_no" /></div>
        </div>
        <div class="form-field"><label>Notes</label><input type="text" name="notes" /></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Payment &amp; Issue Receipt</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#led-pay-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          await apiFetch('/api/payments', {
            method: 'POST',
            body: JSON.stringify({
              source_type: sourceType,
              source_id: Number(sourceId),
              amount: Number(fd.get('amount')),
              payment_mode: fd.get('payment_mode'),
              reference_no: fd.get('reference_no'),
              notes: fd.get('notes'),
            }),
          });
          closeModal();
          showToast('Payment recorded.', 'success');
          data = await apiFetch('/api/payments/ledger');
          renderTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('led-pay-root')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-view-pay-rec]');
    if (!btn) return;
    openPreviewModal(
      `/api/receipts/payment/${btn.dataset.viewPayRec}/pdf?inline=1`,
      `Payment Receipt — ${btn.dataset.recNum || ''}`,
      `${btn.dataset.recNum || 'receipt'}.pdf`
    );
  });
}

export async function renderCashbook(container, state) {
  let startDate = todayIst();
  let endDate = todayIst();
  let channel = '';

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Daily Cashbook Register</h2>
            <div class="muted" style="font-size:12.5px;">Closing Cash = Opening Cash + Cash Inflows - Cash Outflows · Cash, UPI &amp; Bank kept separate</div>
          </div>
          <div class="btn-row">
            <input type="date" id="cb-start" value="${startDate}" style="width:142px;" />
            <input type="date" id="cb-end" value="${endDate}" style="width:142px;" />
            <select id="cb-channel" style="width:140px;">
              <option value="">All Channels</option>
              <option value="Cash">Cash</option>
              <option value="UPI">UPI</option>
              <option value="Bank">Bank</option>
              <option value="Other">Other</option>
            </select>
            <button type="button" class="btn btn-secondary" id="cb-refresh">Filter</button>
            <button type="button" class="btn btn-primary" id="cb-add-btn">+ Manual Entry</button>
          </div>
        </div>
      </div>

      <div class="kpi-grid" id="cb-kpis"></div>
      <div class="card"><div id="cb-entries-root"></div></div>
    </div>
  `;

  async function loadCashbook() {
    const qs = new URLSearchParams({ start_date: startDate, end_date: endDate });
    if (channel) qs.set('channel', channel);
    const res = await apiFetch(`/api/cashbook?${qs.toString()}`);

    const ch = res.channels;
    const t = res.totals;

    document.getElementById('cb-kpis').innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Total Opening Balance</div><div class="kpi-value">${escapeHtml(formatInr(t.opening))}</div><div class="kpi-sub">Prior to ${escapeHtml(res.startDate)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Inflows</div><div class="kpi-value state-ok">${escapeHtml(formatInr(t.inflows))}</div><div class="kpi-sub">All collections &amp; openings</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Outflows</div><div class="kpi-value state-err">${escapeHtml(formatInr(t.outflows))}</div><div class="kpi-sub">Expenses, suppliers, refunds, withdrawals</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Closing Balance</div><div class="kpi-value">${escapeHtml(formatInr(t.closing))}</div><div class="kpi-sub">Cash + UPI + Bank + Other</div></div>
      <div class="kpi-card"><div class="kpi-label">Cash Drawer Closing</div><div class="kpi-value">${escapeHtml(formatInr(ch.Cash.closing))}</div><div class="kpi-sub">Open ${formatInr(ch.Cash.opening)} + ${formatInr(ch.Cash.inflows)} - ${formatInr(ch.Cash.outflows)}</div></div>
      <div class="kpi-card"><div class="kpi-label">UPI Closing</div><div class="kpi-value">${escapeHtml(formatInr(ch.UPI.closing))}</div><div class="kpi-sub">In ${formatInr(ch.UPI.inflows)} · Out ${formatInr(ch.UPI.outflows)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Bank Closing</div><div class="kpi-value">${escapeHtml(formatInr(ch.Bank.closing))}</div><div class="kpi-sub">In ${formatInr(ch.Bank.inflows)} · Out ${formatInr(ch.Bank.outflows)}</div></div>
    `;

    const entries = res.entries || [];
    const root = document.getElementById('cb-entries-root');
    root.innerHTML = entries.length === 0
      ? `<div class="empty-state">No cashbook transactions recorded in this date range.</div>`
      : `<div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Channel</th><th>Entry Type</th><th>Direction</th><th>Description</th><th class="num-right">Amount</th><th>Recorded By</th></tr></thead>
          <tbody>
            ${entries.map((e) => `
              <tr>
                <td>${escapeHtml(formatDate(e.entry_date))}</td>
                <td><strong>${escapeHtml(e.channel)}</strong></td>
                <td>${escapeHtml(e.entry_type)}</td>
                <td><span class="state-text ${e.direction === 'Inflow' ? 'state-ok' : 'state-err'}">${escapeHtml(e.direction)}</span></td>
                <td>${escapeHtml(e.description)}</td>
                <td class="num-right"><strong>${escapeHtml(formatInr(e.amount))}</strong></td>
                <td>${escapeHtml(e.created_by_name || 'System')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>`;
  }

  document.getElementById('cb-refresh')?.addEventListener('click', () => {
    startDate = document.getElementById('cb-start')?.value || todayIst();
    endDate = document.getElementById('cb-end')?.value || startDate;
    channel = document.getElementById('cb-channel')?.value || '';
    loadCashbook().catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('cb-add-btn')?.addEventListener('click', () => {
    const isOwner = state.user?.role === 'Owner';
    openModal('Record Manual Cashbook Entry', `
      <form id="cb-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Date</label><input type="date" name="entry_date" value="${todayIst()}" required /></div>
          <div class="form-field"><label>Channel</label><select name="channel"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
          <div class="form-field">
            <label>Entry Type</label>
            <select name="entry_type" id="cb-type-sel">
              <option value="Opening">Opening Cash</option>
              <option value="Refund">Customer Refund (Outflow)</option>
              ${isOwner ? `<option value="Owner Withdrawal">Owner Withdrawal (Outflow)</option>` : ''}
              <option value="Adjustment">Adjustment</option>
            </select>
          </div>
          <div class="form-field hidden" id="cb-dir-wrap">
            <label>Direction</label>
            <select name="direction" id="cb-dir-sel"><option value="Inflow">Inflow</option><option value="Outflow">Outflow</option></select>
          </div>
          <div class="form-field"><label>Amount (₹)</label><input type="number" name="amount" min="0.01" step="0.01" required /></div>
        </div>
        <div class="form-field"><label>Description</label><input type="text" name="description" required placeholder="e.g. Morning opening drawer float / Owner withdrawal" /></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Cashbook Entry</button></div>
      </form>
    `, (bodyEl) => {
      const typeSel = bodyEl.querySelector('#cb-type-sel');
      const dirWrap = bodyEl.querySelector('#cb-dir-wrap');
      const dirSel = bodyEl.querySelector('#cb-dir-sel');

      function syncCashbookDirection() {
        const t = typeSel?.value || 'Opening';
        dirWrap?.classList.toggle('hidden', t !== 'Adjustment');
        if (t === 'Opening' && dirSel) dirSel.value = 'Inflow';
        else if ((t === 'Refund' || t === 'Owner Withdrawal') && dirSel) dirSel.value = 'Outflow';
      }
      typeSel?.addEventListener('change', syncCashbookDirection);
      syncCashbookDirection();

      bodyEl.querySelector('#cb-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const payload = Object.fromEntries(new FormData(ev.target).entries());
          await apiFetch('/api/cashbook', { method: 'POST', body: JSON.stringify(payload) });
          closeModal();
          showToast('Cashbook entry recorded.', 'success');
          await loadCashbook();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  await loadCashbook();
}

export async function renderQualityLogs(container) {
  const [qRes, ordRes, invRes] = await Promise.all([
    apiFetch('/api/quality-logs'),
    apiFetch('/api/orders'),
    apiFetch('/api/inventory'),
  ]);
  let data = qRes;
  const orders = ordRes.orders || [];
  const invItems = invRes.items || [];

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Quality Control &amp; Reprint Management</h2>
            <div class="muted" style="font-size:12.5px;">Track print defects, reprint quantities, additional wastage cost, and corrective actions</div>
          </div>
          <button type="button" class="btn btn-primary" id="qual-add-btn">+ Log Quality / Reprint Issue</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Monthly Wastage &amp; Reprint Summary</h3></div>
        <div id="qual-stats-root"></div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Quality &amp; Reprint Log</h3></div>
        <div id="qual-logs-root"></div>
      </div>
    </div>
  `;

  function renderTables() {
    const stats = data.monthlyStats || [];
    const logs = data.logs || [];

    document.getElementById('qual-stats-root').innerHTML = stats.length === 0
      ? `<div class="empty-state">No monthly reprint statistics recorded yet.</div>`
      : `<div class="table-wrap"><table>
          <thead><tr><th>Month</th><th class="num-right">Incidents</th><th class="num-right">Affected Qty</th><th class="num-right">Reprint Qty</th><th class="num-right">Stock Wasted</th><th class="num-right">Additional Cost</th></tr></thead>
          <tbody>
            ${stats.map((s) => `<tr>
              <td class="mono"><strong>${escapeHtml(s.month_key)}</strong></td>
              <td class="num-right">${escapeHtml(s.incidents)}</td>
              <td class="num-right">${escapeHtml(s.total_affected)}</td>
              <td class="num-right">${escapeHtml(s.total_reprints)}</td>
              <td class="num-right">${escapeHtml(s.total_stock_wasted)}</td>
              <td class="num-right state-err">${escapeHtml(formatInr(s.total_additional_cost))}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>`;

    document.getElementById('qual-logs-root').innerHTML = logs.length === 0
      ? `<div class="empty-state">No defects or reprints logged.</div>`
      : `<div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Order #</th><th>Defect &amp; Reason</th><th class="num-right">Affected / Reprint</th><th class="num-right">Extra Cost</th><th>Corrective Action</th></tr></thead>
          <tbody>
            ${logs.map((l) => `<tr>
              <td>${escapeHtml(formatDate(l.log_date))}</td>
              <td class="mono">${escapeHtml(l.order_number)}<div class="muted" style="font-size:11.5px;">${escapeHtml(l.customer_name)}</div></td>
              <td><strong>${escapeHtml(l.defect)}</strong><div class="muted" style="font-size:11.5px;">${escapeHtml(l.reason)}</div></td>
              <td class="num-right">${escapeHtml(l.affected_quantity)} / ${escapeHtml(l.reprint_quantity)}</td>
              <td class="num-right state-err">${escapeHtml(formatInr(l.additional_cost))}</td>
              <td>${escapeHtml(l.corrective_action || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>`;
  }

  renderTables();

  document.getElementById('qual-add-btn')?.addEventListener('click', () => {
    if (orders.length === 0) {
      showToast('Create an order first before logging a quality or reprint event.', 'error');
      return;
    }
    openModal('Log Defect / Reprint', `
      <form id="qual-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Order</label><select name="order_id" required>${orders.map((o) => `<option value="${o.id}">${escapeHtml(o.order_number)} · ${escapeHtml(o.customer_name)}</option>`).join('')}</select></div>
          <div class="form-field"><label>Date</label><input type="date" name="log_date" value="${todayIst()}" required /></div>
          <div class="form-field"><label>Defect</label><input type="text" name="defect" required placeholder="e.g. Color banding / Paper jam crease" /></div>
          <div class="form-field"><label>Reason</label><input type="text" name="reason" required placeholder="e.g. Printhead alignment" /></div>
          <div class="form-field"><label>Affected Qty</label><input type="number" name="affected_quantity" min="0" value="0" required /></div>
          <div class="form-field"><label>Reprint Qty</label><input type="number" name="reprint_quantity" min="0" value="0" required /></div>
          <div class="form-field"><label>Additional Cost (₹)</label><input type="number" name="additional_cost" min="0" step="0.01" value="0" /></div>
          <div class="form-field">
            <label>Deduct Wasted Stock Item (Optional)</label>
            <select name="inventory_item_id">
              <option value="">None</option>
              ${invItems.map((i) => `<option value="${i.id}">${escapeHtml(i.name)} (${i.closing_stock} ${escapeHtml(i.unit)})</option>`).join('')}
            </select>
          </div>
          <div class="form-field"><label>Wasted Stock Qty</label><input type="number" name="wastage_stock_qty" min="0" step="0.01" value="0" /></div>
        </div>
        <div class="form-field"><label>Corrective Action</label><textarea name="corrective_action" placeholder="e.g. Cleaned nozzle & recalibrated paper feed"></textarea></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Quality Log</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#qual-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const payload = Object.fromEntries(new FormData(ev.target).entries());
          await apiFetch('/api/quality-logs', { method: 'POST', body: JSON.stringify(payload) });
          closeModal();
          showToast('Quality log recorded.', 'success');
          data = await apiFetch('/api/quality-logs');
          renderTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });
}
