import {
  apiFetch,
  closeModal,
  downloadAuthenticatedFile,
  escapeHtml,
  formatDate,
  formatInr,
  openModal,
  openPreviewModal,
  showToast,
  todayIst,
} from './api.js';

const ORDER_STATUSES = [
  'Enquiry',
  'Quotation',
  'Confirmed',
  'Advance received',
  'In production',
  'Quality checking',
  'Ready',
  'Delivered',
  'Cancelled',
];

export async function renderOrders(container, state) {
  const [ordRes, custRes, deptRes, prodRes] = await Promise.all([
    apiFetch('/api/orders'),
    apiFetch('/api/customers'),
    apiFetch('/api/departments'),
    apiFetch('/api/products?active_only=1'),
  ]);

  let orders = ordRes.orders || [];
  const customers = custRes.customers || [];
  const departments = deptRes.departments || [];
  const products = prodRes.products || [];

  const prefillCalc = state.pendingCalculatorForOrder || null;

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Order &amp; Quotation Pipeline</h2>
            <div class="muted" style="font-size:12.5px;">Track every custom print, publishing, handwriting, creative &amp; digital order from Enquiry to Delivered</div>
          </div>
          <div class="btn-row">
            <input type="text" id="ord-search" placeholder="Search order #, customer, specs..." style="width:220px;" />
            <select id="ord-status-filter" style="width:170px;">
              <option value="">All Statuses</option>
              ${ORDER_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-primary" id="ord-new-btn">+ New Order / Quote</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div id="orders-table-root"></div>
      </div>
    </div>
  `;

  function renderTable() {
    const q = (document.getElementById('ord-search')?.value || '').toLowerCase().trim();
    const st = document.getElementById('ord-status-filter')?.value || '';
    const filtered = orders.filter((o) => {
      if (st && o.status !== st) return false;
      if (q && !`${o.order_number} ${o.customer_name} ${o.customer_phone} ${o.specifications || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const root = document.getElementById('orders-table-root');
    if (!root) return;
    if (filtered.length === 0) {
      root.innerHTML = `<div class="empty-state">No orders found matching the current filters.</div>`;
      return;
    }

    root.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order #</th>
              <th>Date / Deadline</th>
              <th>Customer</th>
              <th>Department &amp; Specs</th>
              <th class="num-right">Quotation</th>
              <th class="num-right">Received</th>
              <th class="num-right">Balance</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((o) => `
              <tr>
                <td class="mono"><strong>${escapeHtml(o.order_number)}</strong></td>
                <td>
                  <div>${escapeHtml(formatDate(o.order_date))}</div>
                  <div class="muted" style="font-size:11.5px;">Due: ${escapeHtml(formatDate(o.deadline))}</div>
                </td>
                <td>
                  <strong>${escapeHtml(o.customer_name)}</strong>
                  <div class="muted" style="font-size:11.5px;">${escapeHtml(o.customer_phone)}</div>
                </td>
                <td>
                  <div>${escapeHtml(o.department_name)}</div>
                  <div class="muted" style="font-size:11.5px;max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${escapeHtml([o.paper_size, o.gsm, o.color_mode, o.sides_mode, o.finishing].filter(Boolean).join(' · ') || o.specifications || '—')}
                  </div>
                </td>
                <td class="num-right">${escapeHtml(formatInr(o.total_quotation))}</td>
                <td class="num-right">${escapeHtml(formatInr(o.amount_received))}</td>
                <td class="num-right ${Number(o.balance_amount) > 0 ? 'state-warn' : ''}">${escapeHtml(formatInr(o.balance_amount))}</td>
                <td>
                  <select class="ord-status-select" data-ord-id="${o.id}" style="min-height:30px;padding:3px 8px;font-size:12px;">
                    ${ORDER_STATUSES.map((s) => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <div class="btn-row">
                    <button type="button" class="btn btn-secondary btn-sm" data-view-ord="${o.id}">Manage</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-pdf-ord="${o.id}" data-ord-num="${escapeHtml(o.order_number)}">A4 PDF</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  async function refreshOrdersTable() {
    const refreshed = await apiFetch('/api/orders');
    orders = refreshed.orders || [];
    renderTable();
  }

  function openNewOrderModal(calcData) {
    if (customers.length === 0) {
      showToast('Please add a customer in Customers CRM first.', 'error');
      return;
    }

    const calcSizeLabel = calcData?.inputs?.paper_size === 'Custom' && calcData.inputs.custom_width_mm && calcData.inputs.custom_height_mm
      ? `Custom (${calcData.inputs.custom_width_mm}x${calcData.inputs.custom_height_mm} mm)`
      : (calcData?.inputs?.paper_size || 'A4');

    const defaultSpecs = calcData
      ? `${calcSizeLabel} ${calcData.inputs.gsm} · ${calcData.inputs.color_mode} · ${calcData.inputs.duplex ? 'Double-sided' : 'Single-sided'} · ${calcData.inputs.physical_sheets} sheets (${calcData.inputs.printed_sides} sides)`
      : '';

    openModal('Create New Order / Quotation', `
      <form id="new-order-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field">
            <label>Customer</label>
            <select name="customer_id" required>
              ${customers.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.phone)})</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label>Department</label>
            <select name="department_id" id="ord-dept-sel" required>
              ${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field"><label>Order Date</label><input type="date" name="order_date" value="${todayIst()}" required /></div>
          <div class="form-field"><label>Deadline</label><input type="date" name="deadline" /></div>
          <div class="form-field">
            <label>Initial Status</label>
            <select name="status">
              ${ORDER_STATUSES.slice(0, 5).map((s) => `<option value="${s}">${s}</option>`).join('')}
            </select>
          </div>
          <div class="form-field"><label>Paper Size</label><input type="text" name="paper_size" value="${escapeHtml(calcSizeLabel)}" /></div>
          <div class="form-field"><label>GSM</label><input type="text" name="gsm" value="${escapeHtml(calcData?.inputs?.gsm || '80 GSM')}" /></div>
          <div class="form-field">
            <label>Colour / B&amp;W</label>
            <select name="color_mode">
              <option value="Color" ${calcData?.inputs?.color_mode === 'Color' ? 'selected' : ''}>Colour</option>
              <option value="B&W" ${calcData?.inputs?.color_mode === 'B&W' ? 'selected' : ''}>Black &amp; White</option>
              <option value="Mixed">Mixed</option>
            </select>
          </div>
          <div class="form-field">
            <label>Single / Double Sided</label>
            <select name="sides_mode">
              <option value="Single-sided" ${calcData && !calcData.inputs.duplex ? 'selected' : ''}>Single-sided</option>
              <option value="Double-sided" ${calcData?.inputs?.duplex ? 'selected' : ''}>Double-sided</option>
            </select>
          </div>
          <div class="form-field"><label>Finishing (Binding/Lamination)</label><input type="text" name="finishing" placeholder="e.g. Spiral binding + Gloss lamination" /></div>
        </div>

        <div class="form-field">
          <label>Product / Job Title &amp; Quantity</label>
          <div class="form-grid">
            <select id="ord-prod-pick">
              <option value="">-- Custom Job --</option>
              ${products.map((p) => `<option value="${p.id}" data-name="${escapeHtml(p.name)}" data-price="${p.selling_price}" data-cost="${p.total_production_cost}" data-dept="${p.department_id}">${escapeHtml(p.name)} (${formatInr(p.selling_price)})</option>`).join('')}
            </select>
            <input type="text" name="item_name" id="ord-item-name" required value="${calcData ? 'Custom Printing Job' : ''}" placeholder="Job or product description" />
            <input type="number" name="quantity" id="ord-qty" min="1" step="1" value="${calcData ? calcData.inputs.requested_sheets : 1}" required />
            <input type="number" name="unit_price" id="ord-unit-price" min="0" step="0.01" value="${calcData ? (calcData.breakdown.final_selling_price / Math.max(1, calcData.inputs.requested_sheets)).toFixed(2) : 0}" />
          </div>
        </div>

        <div class="form-grid">
          <div class="form-field"><label>Design Charges (₹)</label><input type="number" name="design_charges" min="0" step="0.01" value="0" /></div>
          <div class="form-field"><label>Printing Charges (₹)</label><input type="number" name="printing_charges" min="0" step="0.01" value="0" /></div>
          <div class="form-field"><label>Delivery Charges (₹)</label><input type="number" name="delivery_charges" min="0" step="0.01" value="0" /></div>
          <div class="form-field"><label>Discount (₹)</label><input type="number" name="discount_amount" min="0" step="0.01" value="0" /></div>
          <div class="form-field"><label>Est. Variable Cost (₹)</label><input type="number" name="estimated_variable_cost" id="ord-est-cost" min="0" step="0.01" value="${calcData ? calcData.breakdown.total_production_cost : 0}" /></div>
          <div class="form-field"><label>Advance Received (₹)</label><input type="number" name="advance_paid" min="0" step="0.01" value="0" /></div>
          <div class="form-field"><label>Advance Mode</label><select name="payment_mode"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
        </div>

        <div class="form-field"><label>Specifications &amp; Notes</label><textarea name="specifications">${escapeHtml(defaultSpecs)}</textarea></div>
        <label class="checkbox-row"><input type="checkbox" name="create_quotation" value="1" checked /> <span>Also generate formal Quotation reference</span></label>

        <div class="btn-row">
          <button type="submit" class="btn btn-primary" id="ord-save-submit">Save Order</button>
          <button type="button" class="btn btn-secondary" id="ord-cancel-modal">Cancel</button>
        </div>
      </form>
    `, (bodyEl) => {
      const prodPick = bodyEl.querySelector('#ord-prod-pick');
      const qtyInput = bodyEl.querySelector('#ord-qty');
      const costInput = bodyEl.querySelector('#ord-est-cost');
      const deptSel = bodyEl.querySelector('#ord-dept-sel');

      function syncSelectedProductCost() {
        const opt = prodPick?.selectedOptions[0];
        if (!opt || !opt.value) return;
        const qty = Math.max(1, Number(qtyInput?.value || 1));
        const unitCost = Number(opt.dataset.cost || 0);
        if (costInput && unitCost >= 0) {
          costInput.value = (unitCost * qty).toFixed(2);
        }
      }

      prodPick?.addEventListener('change', () => {
        const opt = prodPick.selectedOptions[0];
        if (!opt || !opt.value) return;
        bodyEl.querySelector('#ord-item-name').value = opt.dataset.name || '';
        bodyEl.querySelector('#ord-unit-price').value = opt.dataset.price || '0';
        if (deptSel && opt.dataset.dept) {
          deptSel.value = opt.dataset.dept;
        }
        syncSelectedProductCost();
      });

      qtyInput?.addEventListener('input', syncSelectedProductCost);
      bodyEl.querySelector('#ord-cancel-modal')?.addEventListener('click', closeModal);

      bodyEl.querySelector('#new-order-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const submitBtn = bodyEl.querySelector('#ord-save-submit');
        if (submitBtn?.disabled) return;
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Saving...';
        }
        try {
          const fd = new FormData(ev.target);
          const opt = prodPick?.selectedOptions[0];
          const unitCost = opt?.value ? Number(opt.dataset.cost || 0) : 0;
          const payload = {
            customer_id: Number(fd.get('customer_id')),
            department_id: Number(fd.get('department_id')),
            order_date: fd.get('order_date'),
            deadline: fd.get('deadline') || null,
            status: fd.get('status'),
            paper_size: fd.get('paper_size'),
            gsm: fd.get('gsm'),
            color_mode: fd.get('color_mode'),
            sides_mode: fd.get('sides_mode'),
            finishing: fd.get('finishing'),
            specifications: fd.get('specifications'),
            design_charges: Number(fd.get('design_charges') || 0),
            printing_charges: Number(fd.get('printing_charges') || 0),
            delivery_charges: Number(fd.get('delivery_charges') || 0),
            discount_amount: Number(fd.get('discount_amount') || 0),
            estimated_variable_cost: Number(fd.get('estimated_variable_cost') || 0),
            advance_paid: Number(fd.get('advance_paid') || 0),
            payment_mode: fd.get('payment_mode'),
            create_quotation: Boolean(fd.get('create_quotation')),
            calculator_snapshot: calcData || null,
            items: [{
              product_id: prodPick?.value ? Number(prodPick.value) : null,
              item_name: fd.get('item_name'),
              quantity: Number(fd.get('quantity') || 1),
              unit_price: Number(fd.get('unit_price') || 0),
              unit_cost: unitCost,
            }],
          };
          const created = await apiFetch('/api/orders', { method: 'POST', body: JSON.stringify(payload) });
          state.pendingCalculatorForOrder = null;
          closeModal();
          showToast(`Order ${created.order.order_number} created!`, 'success');
          await refreshOrdersTable();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Save Order';
          }
        }
      });
    });
  }

  function openEditOrderDetailsModal(o) {
    openModal(`Edit Order Details — ${o.order_number}`, `
      <form id="ord-edit-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Deadline</label><input type="date" name="deadline" value="${escapeHtml(o.deadline ? String(o.deadline).slice(0, 10) : '')}" /></div>
          <div class="form-field"><label>Paper Size</label><input type="text" name="paper_size" value="${escapeHtml(o.paper_size || '')}" /></div>
          <div class="form-field"><label>GSM</label><input type="text" name="gsm" value="${escapeHtml(o.gsm || '')}" /></div>
          <div class="form-field">
            <label>Colour / B&amp;W</label>
            <select name="color_mode">
              <option value="Color" ${o.color_mode === 'Color' ? 'selected' : ''}>Colour</option>
              <option value="B&W" ${o.color_mode === 'B&W' ? 'selected' : ''}>Black &amp; White</option>
              <option value="Mixed" ${o.color_mode === 'Mixed' ? 'selected' : ''}>Mixed</option>
            </select>
          </div>
          <div class="form-field">
            <label>Sides</label>
            <select name="sides_mode">
              <option value="Single-sided" ${o.sides_mode === 'Single-sided' ? 'selected' : ''}>Single-sided</option>
              <option value="Double-sided" ${o.sides_mode === 'Double-sided' ? 'selected' : ''}>Double-sided</option>
            </select>
          </div>
          <div class="form-field"><label>Finishing</label><input type="text" name="finishing" value="${escapeHtml(o.finishing || '')}" /></div>
          <div class="form-field"><label>Design Charges (₹)</label><input type="number" name="design_charges" min="0" step="0.01" value="${Number(o.design_charges || 0)}" /></div>
          <div class="form-field"><label>Printing Charges (₹)</label><input type="number" name="printing_charges" min="0" step="0.01" value="${Number(o.printing_charges || 0)}" /></div>
          <div class="form-field"><label>Delivery Charges (₹)</label><input type="number" name="delivery_charges" min="0" step="0.01" value="${Number(o.delivery_charges || 0)}" /></div>
          <div class="form-field"><label>Discount (₹)</label><input type="number" name="discount_amount" min="0" step="0.01" value="${Number(o.discount_amount || 0)}" /></div>
          <div class="form-field"><label>Est. Variable Cost (₹)</label><input type="number" name="estimated_variable_cost" min="0" step="0.01" value="${Number(o.estimated_variable_cost || 0)}" /></div>
        </div>
        <div class="form-field"><label>Specifications</label><textarea name="specifications">${escapeHtml(o.specifications || '')}</textarea></div>
        <div class="form-field"><label>Internal Notes</label><textarea name="notes">${escapeHtml(o.notes || '')}</textarea></div>
        <div class="btn-row">
          <button type="submit" class="btn btn-primary" id="ord-edit-save-btn">Update Order</button>
          <button type="button" class="btn btn-secondary" id="ord-edit-back-btn">Back</button>
        </div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#ord-edit-back-btn')?.addEventListener('click', () => {
        openOrderDetailModal(o.id).catch((err) => showToast(err.message, 'error'));
      });
      bodyEl.querySelector('#ord-edit-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const btn = bodyEl.querySelector('#ord-edit-save-btn');
        if (btn?.disabled) return;
        if (btn) btn.disabled = true;
        try {
          const fd = new FormData(ev.target);
          await apiFetch(`/api/orders/${o.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              deadline: fd.get('deadline') || null,
              paper_size: fd.get('paper_size'),
              gsm: fd.get('gsm'),
              color_mode: fd.get('color_mode'),
              sides_mode: fd.get('sides_mode'),
              finishing: fd.get('finishing'),
              design_charges: Number(fd.get('design_charges') || 0),
              printing_charges: Number(fd.get('printing_charges') || 0),
              delivery_charges: Number(fd.get('delivery_charges') || 0),
              discount_amount: Number(fd.get('discount_amount') || 0),
              estimated_variable_cost: Number(fd.get('estimated_variable_cost') || 0),
              specifications: fd.get('specifications'),
              notes: fd.get('notes'),
            }),
          });
          showToast('Order details and totals updated.', 'success');
          await refreshOrdersTable();
          await openOrderDetailModal(o.id);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    });
  }

  async function openOrderDetailModal(orderId) {
    const [detail, invRes] = await Promise.all([
      apiFetch(`/api/orders/${orderId}`),
      apiFetch('/api/inventory'),
    ]);
    const o = detail.order;
    const items = detail.items || [];
    const files = detail.files || [];
    const payments = detail.payments || [];
    const materialUsage = detail.materialUsage || [];
    const invItems = invRes.items || [];

    openModal(`Order ${o.order_number} — ${o.customer_name}`, `
      <div class="section-stack">
        <div class="notice-box">
          <div><strong>Department:</strong> ${escapeHtml(o.department_name)} · <strong>Status:</strong> ${escapeHtml(o.status)} · <strong>Deadline:</strong> ${escapeHtml(formatDate(o.deadline))}</div>
          <div><strong>Quotation:</strong> ${escapeHtml(formatInr(o.total_quotation))} · <strong>Received:</strong> ${escapeHtml(formatInr(o.amount_received))} · <strong>Balance:</strong> ${escapeHtml(formatInr(o.balance_amount))} · <strong>Est. Cost:</strong> ${escapeHtml(formatInr(o.estimated_variable_cost))}</div>
          <div class="muted" style="margin-top:4px;">Specs: ${escapeHtml([o.paper_size, o.gsm, o.color_mode, o.sides_mode, o.finishing, o.specifications].filter(Boolean).join(' · ') || '—')}</div>
        </div>

        <div class="btn-row">
          <button type="button" class="btn btn-navy btn-sm" id="ord-preview-invoice-btn">Preview / Print A4 Invoice</button>
          <button type="button" class="btn btn-secondary btn-sm" id="ord-edit-details-btn">Edit Order Specs &amp; Charges</button>
          ${Number(o.balance_amount) > 0 ? `<button type="button" class="btn btn-primary btn-sm" id="ord-add-payment-btn">Record Payment (${formatInr(o.balance_amount)} due)</button>` : ''}
        </div>

        ${items.length > 0 ? `
          <div>
            <h4 style="margin-bottom:8px;">Order Items</h4>
            <div class="table-wrap"><table>
              <thead><tr><th>Item</th><th class="num-right">Qty</th><th class="num-right">Unit Price</th><th class="num-right">Total</th></tr></thead>
              <tbody>
                ${items.map((it) => `<tr>
                  <td>${escapeHtml(it.item_name)}</td>
                  <td class="num-right">${escapeHtml(it.quantity)}</td>
                  <td class="num-right">${escapeHtml(formatInr(it.unit_price))}</td>
                  <td class="num-right">${escapeHtml(formatInr(it.line_total))}</td>
                </tr>`).join('')}
              </tbody>
            </table></div>
          </div>
        ` : ''}

        <div>
          <h4 style="margin-bottom:8px;">Production Material Usage (Deduct Inventory)</h4>
          ${invItems.length === 0 ? '<div class="muted">No inventory stock items defined yet.</div>' : `
            <form id="ord-usage-form" class="btn-row" style="margin-bottom:10px;">
              <select name="inventory_item_id" required style="flex:2;min-width:180px;">
                ${invItems.map((i) => `<option value="${i.id}">${escapeHtml(i.name)} (${i.closing_stock} ${escapeHtml(i.unit)} avail)</option>`).join('')}
              </select>
              <select name="txn_type" style="width:120px;">
                <option value="Usage">Usage</option>
                <option value="Wastage">Wastage</option>
              </select>
              <input type="number" name="quantity" min="0.01" step="0.01" placeholder="Qty" required style="width:90px;" />
              <input type="text" name="reason" placeholder="Note (e.g. Covers)" style="width:150px;" />
              <button type="submit" class="btn btn-secondary btn-sm">Deduct Stock</button>
            </form>
          `}
          ${materialUsage.length === 0 ? '<div class="muted">No inventory materials deducted for this order yet.</div>' : `
            <div class="table-wrap"><table>
              <thead><tr><th>Date</th><th>Material</th><th>Type</th><th class="num-right">Qty</th><th>Note</th></tr></thead>
              <tbody>
                ${materialUsage.map((u) => `<tr>
                  <td>${escapeHtml(String(u.created_at).slice(0, 16))}</td>
                  <td>${escapeHtml(u.item_name)}</td>
                  <td>${escapeHtml(u.txn_type)}</td>
                  <td class="num-right">${escapeHtml(u.quantity)} ${escapeHtml(u.unit)}</td>
                  <td>${escapeHtml(u.reason || '—')}</td>
                </tr>`).join('')}
              </tbody>
            </table></div>
          `}
        </div>

        <div>
          <h4 style="margin-bottom:8px;">Payments History</h4>
          ${payments.length === 0 ? '<div class="muted">No payments recorded yet.</div>' : `
            <div class="table-wrap"><table>
              <thead><tr><th>Receipt #</th><th>Date</th><th>Mode</th><th class="num-right">Amount</th><th>Print</th></tr></thead>
              <tbody>
                ${payments.map((p) => `<tr>
                  <td class="mono">${escapeHtml(p.receipt_number)}</td>
                  <td>${escapeHtml(String(p.payment_date).slice(0, 16))}</td>
                  <td>${escapeHtml(p.payment_mode)}</td>
                  <td class="num-right">${escapeHtml(formatInr(p.amount))}</td>
                  <td><button type="button" class="btn btn-secondary btn-sm" data-preview-receipt="${p.id}" data-rec-num="${escapeHtml(p.receipt_number)}">Receipt</button></td>
                </tr>`).join('')}
              </tbody>
            </table></div>
          `}
        </div>

        <div>
          <h4 style="margin-bottom:8px;">Customer Artwork, Design &amp; Order Files</h4>
          <form id="ord-file-upload-form" class="btn-row" style="margin-bottom:10px;">
            <input type="file" name="file" required style="flex:1;" />
            <input type="text" name="description" placeholder="File note (e.g. Print-ready PDF)" style="width:200px;" />
            <button type="submit" class="btn btn-secondary btn-sm">Upload File</button>
          </form>
          ${files.length === 0 ? '<div class="muted">No files attached to this order yet.</div>' : `
            <div class="table-wrap"><table>
              <thead><tr><th>File</th><th>Category</th><th>Actions</th></tr></thead>
              <tbody>
                ${files.map((f) => `<tr>
                  <td>${escapeHtml(f.original_name)}</td>
                  <td>${escapeHtml(f.category)}</td>
                  <td>
                    <div class="btn-row">
                      <button type="button" class="btn btn-secondary btn-sm" data-preview-file="${f.id}" data-file-name="${escapeHtml(f.original_name)}">Preview</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-dl-file="${f.id}" data-file-name="${escapeHtml(f.original_name)}">Download</button>
                    </div>
                  </td>
                </tr>`).join('')}
              </tbody>
            </table></div>
          `}
        </div>
      </div>
    `, (bodyEl) => {
      bodyEl.querySelector('#ord-preview-invoice-btn')?.addEventListener('click', () => {
        openPreviewModal(`/api/invoices/order/${o.id}/pdf?inline=1&archive=1`, `A4 Invoice — ${o.order_number}`, `${o.order_number}.pdf`);
      });

      bodyEl.querySelector('#ord-edit-details-btn')?.addEventListener('click', () => {
        openEditOrderDetailsModal(o);
      });

      bodyEl.querySelector('#ord-usage-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          await apiFetch(`/api/orders/${o.id}/usage`, {
            method: 'POST',
            body: JSON.stringify({
              inventory_item_id: Number(fd.get('inventory_item_id')),
              txn_type: fd.get('txn_type'),
              quantity: Number(fd.get('quantity')),
              reason: fd.get('reason'),
            }),
          });
          showToast('Material usage deducted from inventory.', 'success');
          await refreshOrdersTable();
          await openOrderDetailModal(o.id);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      bodyEl.querySelectorAll('button[data-preview-receipt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openPreviewModal(
            `/api/receipts/payment/${btn.dataset.previewReceipt}/pdf?inline=1`,
            `Receipt — ${btn.dataset.recNum}`,
            `${btn.dataset.recNum}.pdf`
          );
        });
      });

      bodyEl.querySelectorAll('button[data-preview-file]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openPreviewModal(
            `/api/files/${btn.dataset.previewFile}?inline=1`,
            btn.dataset.fileName,
            btn.dataset.fileName
          );
        });
      });

      bodyEl.querySelectorAll('button[data-dl-file]').forEach((btn) => {
        btn.addEventListener('click', () => {
          downloadAuthenticatedFile(`/api/files/${btn.dataset.dlFile}`, btn.dataset.fileName)
            .catch((err) => showToast(err.message, 'error'));
        });
      });

      bodyEl.querySelector('#ord-add-payment-btn')?.addEventListener('click', () => {
        openModal(`Record Payment — ${o.order_number}`, `
          <form id="ord-pay-form" class="section-stack">
            <div class="form-grid">
              <div class="form-field"><label>Amount (₹)</label><input type="number" name="amount" min="0.01" max="${o.balance_amount}" step="0.01" value="${o.balance_amount}" required /></div>
              <div class="form-field"><label>Mode</label><select name="payment_mode"><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></div>
              <div class="form-field"><label>Reference No</label><input type="text" name="reference_no" /></div>
            </div>
            <div class="btn-row"><button type="submit" class="btn btn-primary">Save Payment</button></div>
          </form>
        `, (pBody) => {
          pBody.querySelector('#ord-pay-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            try {
              const fd = new FormData(ev.target);
              await apiFetch('/api/payments', {
                method: 'POST',
                body: JSON.stringify({
                  source_type: 'order',
                  source_id: o.id,
                  amount: Number(fd.get('amount')),
                  payment_mode: fd.get('payment_mode'),
                  reference_no: fd.get('reference_no'),
                }),
              });
              showToast('Order payment recorded.', 'success');
              await refreshOrdersTable();
              await openOrderDetailModal(o.id);
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        });
      });

      bodyEl.querySelector('#ord-file-upload-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          fd.append('category', 'customer-files');
          fd.append('entity_type', 'order');
          fd.append('entity_id', String(o.id));
          await apiFetch('/api/files/upload', { method: 'POST', body: fd });
          showToast('Order file uploaded.', 'success');
          await openOrderDetailModal(o.id);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  renderTable();

  document.getElementById('ord-search')?.addEventListener('input', renderTable);
  document.getElementById('ord-status-filter')?.addEventListener('change', renderTable);
  document.getElementById('ord-new-btn')?.addEventListener('click', () => openNewOrderModal(null));

  document.getElementById('orders-table-root')?.addEventListener('change', async (e) => {
    const sel = e.target.closest('select.ord-status-select');
    if (!sel) return;
    try {
      await apiFetch(`/api/orders/${sel.dataset.ordId}`, {
        method: 'PUT',
        body: JSON.stringify({ status: sel.value }),
      });
      showToast('Order status updated.', 'success');
      await refreshOrdersTable();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('orders-table-root')?.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('button[data-view-ord]');
    if (viewBtn) {
      openOrderDetailModal(Number(viewBtn.dataset.viewOrd)).catch((err) => showToast(err.message, 'error'));
      return;
    }
    const pdfBtn = e.target.closest('button[data-pdf-ord]');
    if (pdfBtn) {
      const ordId = pdfBtn.dataset.pdfOrd;
      const ordNum = pdfBtn.dataset.ordNum || `ORD-${ordId}`;
      openPreviewModal(`/api/invoices/order/${ordId}/pdf?inline=1`, `A4 Invoice — ${ordNum}`, `${ordNum}.pdf`);
    }
  });

  if (prefillCalc) {
    openNewOrderModal(prefillCalc);
  }
}

export async function renderPrintingCalculator(container, state) {
  const profRes = await apiFetch('/api/printer-profiles');
  const profiles = profRes.profiles || [];

  let lastResult = null;
  let calcTimer = null;

  container.innerHTML = `
    <div class="section-stack">
      <div class="grid-pos">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Advanced Printing Cost Calculator</h2>
              <div class="muted" style="font-size:12.5px;">Supports A4, A5 (2-up on A4), A3, Custom sizes, Duplex physical sheets vs. printed sides &amp; printer profiles</div>
            </div>
          </div>

          <form id="calc-form" class="section-stack">
            <div class="form-grid">
              <div class="form-field">
                <label>Printer Profile</label>
                <select name="printer_profile_id" id="calc-profile">
                  <option value="">Manual Rates</option>
                  ${profiles.map((p) => `<option value="${p.id}" data-ink-c="${p.ink_cost_per_color_side}" data-ink-bw="${p.ink_cost_per_bw_side}" data-maint="${p.maintenance_cost_per_sheet}" data-elec="${p.electricity_cost_per_sheet}" data-wastage="${p.default_wastage_pct}">${escapeHtml(p.name)}</option>`).join('')}
                </select>
              </div>
              <div class="form-field">
                <label>Paper Size</label>
                <select name="paper_size" id="calc-paper-size">
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                  <option value="A3">A3</option>
                  <option value="Custom">Custom</option>
                </select>
              </div>
              <div class="form-field"><label>GSM / Paper Type</label><input type="text" name="gsm" value="80 GSM" /></div>
              <div class="form-field"><label>Paper Cost / Sheet (₹)</label><input type="number" name="paper_purchase_price" min="0" step="0.01" value="0.90" required /></div>
              <div class="form-field"><label>Pages / Sheets Qty</label><input type="number" name="number_of_sheets" min="1" step="1" value="100" required /></div>
              <div class="form-field">
                <label>Color Mode</label>
                <select name="color_mode" id="calc-color-mode">
                  <option value="Color">Colour</option>
                  <option value="B&W">B&amp;W</option>
                </select>
              </div>
            </div>

            <div class="form-grid hidden" id="calc-custom-size-wrap">
              <div class="form-field"><label>Custom Width (mm)</label><input type="number" name="custom_width_mm" min="10" step="1" value="210" /></div>
              <div class="form-field"><label>Custom Height (mm)</label><input type="number" name="custom_height_mm" min="10" step="1" value="297" /></div>
            </div>

            <div class="btn-row">
              <label class="checkbox-row"><input type="checkbox" name="duplex" id="calc-duplex" /> <span>Duplex (Double-Sided Printing)</span></label>
              <label class="checkbox-row hidden" id="calc-a5-wrap"><input type="checkbox" name="a5_two_up_on_a4" checked /> <span>Print 2 A5 pages per A4 sheet</span></label>
            </div>

            <div class="form-grid">
              <div class="form-field"><label>Ink Cost / Printed Side (₹)</label><input type="number" name="ink_cost" id="calc-ink" min="0" step="0.01" value="1.50" /></div>
              <div class="form-field"><label>Wastage (%)</label><input type="number" name="wastage_pct" id="calc-wastage" min="0" step="0.1" value="3" /></div>
              <div class="form-field"><label>Labour Total (₹)</label><input type="number" name="labour_cost" min="0" step="0.01" value="50" /></div>
              <div class="form-field"><label>Electricity / Sheet (₹)</label><input type="number" name="electricity_cost" id="calc-elec" min="0" step="0.01" value="0.15" /></div>
              <div class="form-field"><label>Maintenance / Sheet (₹)</label><input type="number" name="maintenance_cost" id="calc-maint" min="0" step="0.01" value="0.25" /></div>
              <div class="form-field"><label>Packaging Total (₹)</label><input type="number" name="packaging_cost" min="0" step="0.01" value="15" /></div>
              <div class="form-field"><label>Delivery Total (₹)</label><input type="number" name="delivery_cost" min="0" step="0.01" value="0" /></div>
              <div class="form-field"><label>Outsourcing Total (₹)</label><input type="number" name="outsourcing_cost" min="0" step="0.01" value="0" /></div>
              <div class="form-field"><label>Target Profit Margin (%)</label><input type="number" name="target_margin_pct" min="0" max="90" step="0.5" value="35" /></div>
              <div class="form-field"><label>Custom Selling Price (₹ optional)</label><input type="number" name="proposed_selling_price" min="0" step="0.01" placeholder="Auto-suggested if empty" /></div>
            </div>

            <div class="btn-row">
              <button type="submit" class="btn btn-primary">Calculate Exact Costs &amp; Margin</button>
            </div>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Costing Breakdown &amp; Margin</h3>
            <button type="button" class="btn btn-navy btn-sm hidden" id="calc-send-order-btn">Save Result into Order</button>
          </div>
          <div id="calc-output">
            <div class="empty-state">Adjust parameters on the left to view live physical sheets, printed sides, unit costs, and suggested price.</div>
          </div>
        </div>
      </div>
    </div>
  `;

  function syncProfileRates() {
    const sel = document.getElementById('calc-profile');
    const opt = sel?.selectedOptions[0];
    if (!opt || !opt.value) return;
    const mode = document.getElementById('calc-color-mode')?.value;
    document.getElementById('calc-ink').value = mode === 'Color' ? opt.dataset.inkC : opt.dataset.inkBw;
    document.getElementById('calc-maint').value = opt.dataset.maint;
    document.getElementById('calc-elec').value = opt.dataset.elec;
    document.getElementById('calc-wastage').value = opt.dataset.wastage;
  }

  function scheduleCalc() {
    if (calcTimer) clearTimeout(calcTimer);
    calcTimer = setTimeout(() => {
      runCalc().catch(() => {});
    }, 220);
  }

  document.getElementById('calc-profile')?.addEventListener('change', () => {
    syncProfileRates();
    scheduleCalc();
  });
  document.getElementById('calc-color-mode')?.addEventListener('change', () => {
    syncProfileRates();
    scheduleCalc();
  });
  document.getElementById('calc-paper-size')?.addEventListener('change', (e) => {
    const val = e.target.value;
    document.getElementById('calc-a5-wrap')?.classList.toggle('hidden', val !== 'A5');
    document.getElementById('calc-custom-size-wrap')?.classList.toggle('hidden', val !== 'Custom');
  });

  async function runCalc() {
    const form = document.getElementById('calc-form');
    if (!form) return;
    const fd = new FormData(form);
    const qtyVal = Number(fd.get('number_of_sheets') || 0);
    if (!qtyVal || qtyVal <= 0) return;

    const payload = {
      printer_profile_id: fd.get('printer_profile_id') ? Number(fd.get('printer_profile_id')) : null,
      paper_size: fd.get('paper_size'),
      custom_width_mm: fd.get('paper_size') === 'Custom' && fd.get('custom_width_mm') ? Number(fd.get('custom_width_mm')) : null,
      custom_height_mm: fd.get('paper_size') === 'Custom' && fd.get('custom_height_mm') ? Number(fd.get('custom_height_mm')) : null,
      gsm: fd.get('gsm'),
      paper_purchase_price: Number(fd.get('paper_purchase_price') || 0),
      number_of_sheets: qtyVal,
      color_mode: fd.get('color_mode'),
      duplex: Boolean(fd.get('duplex')),
      a5_two_up_on_a4: Boolean(fd.get('a5_two_up_on_a4')),
      ink_cost: Number(fd.get('ink_cost') || 0),
      wastage_pct: Number(fd.get('wastage_pct') || 0),
      labour_cost: Number(fd.get('labour_cost') || 0),
      electricity_cost: Number(fd.get('electricity_cost') || 0),
      maintenance_cost: Number(fd.get('maintenance_cost') || 0),
      packaging_cost: Number(fd.get('packaging_cost') || 0),
      delivery_cost: Number(fd.get('delivery_cost') || 0),
      outsourcing_cost: Number(fd.get('outsourcing_cost') || 0),
      target_margin_pct: Number(fd.get('target_margin_pct') || 35),
      proposed_selling_price: fd.get('proposed_selling_price') ? Number(fd.get('proposed_selling_price')) : null,
    };

    const res = await apiFetch('/api/calculator/calculate', { method: 'POST', body: JSON.stringify(payload) });
    lastResult = res;
    const b = res.breakdown;
    const inp = res.inputs;

    document.getElementById('calc-send-order-btn')?.classList.remove('hidden');

    document.getElementById('calc-output').innerHTML = `
      <div class="section-stack">
        <div class="notice-box">
          <strong>Physical Sheets Used:</strong> <span class="mono">${inp.physical_sheets}</span> ·
          <strong>Printed Sides:</strong> <span class="mono">${inp.printed_sides}</span>
          ${inp.paper_size === 'Custom' && inp.custom_width_mm && inp.custom_height_mm ? ` · <span>Custom ${escapeHtml(inp.custom_width_mm)}×${escapeHtml(inp.custom_height_mm)} mm</span>` : ''}
          ${inp.a5_two_up_on_a4 ? ' · <span>2 A5 pages / A4 sheet applied</span>' : ''}
        </div>

        <div class="table-wrap">
          <table>
            <tbody>
              <tr><td>1. Paper Cost</td><td class="num-right">${escapeHtml(formatInr(b.paper_cost))}</td></tr>
              <tr><td>2. Ink Cost</td><td class="num-right">${escapeHtml(formatInr(b.ink_cost))}</td></tr>
              <tr><td>3. Wastage</td><td class="num-right">${escapeHtml(formatInr(b.wastage_cost))}</td></tr>
              <tr><td>4. Labour</td><td class="num-right">${escapeHtml(formatInr(b.labour_cost))}</td></tr>
              <tr><td>5. Electricity</td><td class="num-right">${escapeHtml(formatInr(b.electricity_cost))}</td></tr>
              <tr><td>6. Machine Maintenance</td><td class="num-right">${escapeHtml(formatInr(b.maintenance_cost))}</td></tr>
              <tr><td>7. Packaging</td><td class="num-right">${escapeHtml(formatInr(b.packaging_cost))}</td></tr>
              <tr><td>8. Delivery &amp; Outsourcing</td><td class="num-right">${escapeHtml(formatInr(b.delivery_cost + b.outsourcing_cost))}</td></tr>
              <tr><td><strong>9. Total Production Cost</strong></td><td class="num-right"><strong>${escapeHtml(formatInr(b.total_production_cost))}</strong></td></tr>
              <tr><td>10. Cost per Physical Sheet</td><td class="num-right">${escapeHtml(formatInr(b.cost_per_sheet))}</td></tr>
              <tr><td>11. Cost per Printed Side</td><td class="num-right">${escapeHtml(formatInr(b.cost_per_printed_side))}</td></tr>
              <tr><td><strong>12. Suggested Selling Price</strong></td><td class="num-right state-info"><strong>${escapeHtml(formatInr(b.suggested_selling_price))}</strong></td></tr>
              <tr><td><strong>13. Expected Contribution</strong></td><td class="num-right state-ok"><strong>${escapeHtml(formatInr(b.expected_contribution))}</strong></td></tr>
              <tr><td><strong>14. Profit Margin</strong></td><td class="num-right state-ok"><strong>${escapeHtml(b.profit_margin_pct)}%</strong></td></tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  const calcFormEl = document.getElementById('calc-form');
  calcFormEl?.addEventListener('input', scheduleCalc);
  calcFormEl?.addEventListener('change', scheduleCalc);
  calcFormEl?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (calcTimer) clearTimeout(calcTimer);
    runCalc().catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('calc-send-order-btn')?.addEventListener('click', () => {
    if (!lastResult) return;
    state.pendingCalculatorForOrder = lastResult;
    state.navigate('orders');
  });

  await runCalc();
}
