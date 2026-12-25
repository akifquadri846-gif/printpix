import { apiFetch, closeModal, escapeHtml, formatDate, formatInr, openModal, openPreviewModal, showToast } from './api.js';

const CUSTOMER_CATEGORIES = [
  'Individual', 'Student', 'Stationery shop', 'Tuition centre',
  'School', 'Restaurant', 'Office', 'Business', 'Wholesale',
];

const PRICE_TIERS = ['Retail', 'Wholesale', 'Shopkeeper', 'Bulk', 'Budget', 'Standard', 'Premium'];

export async function renderCustomersCrm(container) {
  const [custRes, folRes] = await Promise.all([
    apiFetch('/api/customers'),
    apiFetch('/api/followups'),
  ]);
  let customers = custRes.customers || [];
  let followups = folRes.followups || [];

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Customer CRM &amp; Follow-Ups</h2>
            <div class="muted" style="font-size:12.5px;">Track repeat buyers, inactive accounts, pending receivables &amp; scheduled reminders</div>
          </div>
          <div class="btn-row">
            <input type="text" id="cust-search" placeholder="Search name, phone, code..." style="width:210px;" />
            <select id="cust-cat-filter" style="width:160px;">
              <option value="">All Categories</option>
              ${CUSTOMER_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
            <select id="cust-seg-filter" style="width:150px;">
              <option value="">All Customers</option>
              <option value="repeat">Repeat (2+ orders)</option>
              <option value="inactive">Inactive (60+ days)</option>
              <option value="pending">With Pending Balance</option>
            </select>
            <button type="button" class="btn btn-primary" id="cust-add-btn">+ Add Customer</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div id="cust-table-root"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Follow-Up Reminders</h3>
          <button type="button" class="btn btn-secondary btn-sm" id="fol-add-btn">+ Schedule Follow-Up</button>
        </div>
        <div id="fol-table-root"></div>
      </div>
    </div>
  `;

  function renderCustTable() {
    const q = (document.getElementById('cust-search')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('cust-cat-filter')?.value || '';
    const seg = document.getElementById('cust-seg-filter')?.value || '';

    const filtered = customers.filter((c) => {
      if (cat && c.category !== cat) return false;
      if (seg === 'repeat' && !c.is_repeat) return false;
      if (seg === 'inactive' && !c.is_inactive) return false;
      if (seg === 'pending' && Number(c.pending_balance) <= 0) return false;
      if (q && !`${c.name} ${c.phone} ${c.customer_code}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const root = document.getElementById('cust-table-root');
    if (!root) return;
    if (filtered.length === 0) {
      root.innerHTML = `<div class="empty-state">No customers match this filter. Click "+ Add Customer" to register your first customer.</div>`;
      return;
    }

    root.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Code / Name</th>
              <th>Category · Comm Pref</th>
              <th>Registered / Last Order</th>
              <th class="num-right">Orders</th>
              <th class="num-right">Total Purchases</th>
              <th class="num-right">Paid</th>
              <th class="num-right">Pending</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((c) => `
              <tr>
                <td>
                  <strong>${escapeHtml(c.name)}</strong>
                  <div class="muted" style="font-size:11.5px;">${escapeHtml(c.customer_code)} · ${escapeHtml(c.phone)}</div>
                </td>
                <td>
                  <div>${escapeHtml(c.category)} · ${escapeHtml(c.communication_pref)}</div>
                  <div class="muted" style="font-size:11.5px;">
                    ${c.is_repeat ? '<span class="state-ok">Repeat Customer</span>' : 'Single / New'}
                    ${c.is_inactive ? ' · <span class="state-warn">Inactive</span>' : ''}
                  </div>
                </td>
                <td>
                  <div>Reg: ${escapeHtml(formatDate(c.registration_date))}</div>
                  <div class="muted" style="font-size:11.5px;">Last: ${escapeHtml(formatDate(c.last_order_date))}</div>
                </td>
                <td class="num-right">${escapeHtml(c.total_orders)}</td>
                <td class="num-right">${escapeHtml(formatInr(c.total_purchases))}</td>
                <td class="num-right">${escapeHtml(formatInr(c.amount_paid))}</td>
                <td class="num-right ${Number(c.pending_balance) > 0 ? 'state-err' : 'state-ok'}">${escapeHtml(formatInr(c.pending_balance))}</td>
                <td>
                  <div class="btn-row">
                    <button type="button" class="btn btn-secondary btn-sm" data-cust-history="${c.id}">History</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-cust-edit="${c.id}">Edit</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderFollowupsTable() {
    const root = document.getElementById('fol-table-root');
    if (!root) return;
    if (followups.length === 0) {
      root.innerHTML = `<div class="empty-state">No follow-up reminders scheduled.</div>`;
      return;
    }
    root.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Reminder Date</th><th>Customer</th><th>Channel</th><th>Subject</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${followups.map((f) => `
              <tr>
                <td>${escapeHtml(formatDate(f.reminder_date))}</td>
                <td><strong>${escapeHtml(f.customer_name)}</strong> · ${escapeHtml(f.customer_phone)}</td>
                <td>${escapeHtml(f.channel)}</td>
                <td>${escapeHtml(f.subject)}</td>
                <td><span class="state-text ${f.status === 'Completed' ? 'state-ok' : f.status === 'Cancelled' ? 'muted' : 'state-warn'}">${escapeHtml(f.status)}</span></td>
                <td>
                  ${f.status === 'Pending' ? `<button type="button" class="btn btn-secondary btn-sm" data-fol-done="${f.id}">Mark Done</button>` : '—'}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function openCustomerForm(existing) {
    openModal(existing ? `Edit Customer — ${existing.name}` : 'Add New Customer', `
      <form id="cust-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Name</label><input type="text" name="name" value="${escapeHtml(existing?.name || '')}" required /></div>
          <div class="form-field"><label>Phone</label><input type="tel" name="phone" value="${escapeHtml(existing?.phone || '')}" required /></div>
          <div class="form-field"><label>Email</label><input type="email" name="email" value="${escapeHtml(existing?.email || '')}" /></div>
          <div class="form-field">
            <label>Category</label>
            <select name="category">
              ${CUSTOMER_CATEGORIES.map((cat) => `<option value="${cat}" ${existing?.category === cat ? 'selected' : ''}>${cat}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label>Communication Preference</label>
            <select name="communication_pref">
              ${['WhatsApp', 'Phone', 'Email', 'In-Person'].map((p) => `<option value="${p}" ${existing?.communication_pref === p ? 'selected' : ''}>${p}</option>`).join('')}
            </select>
          </div>
          <div class="form-field"><label>Address</label><input type="text" name="address" value="${escapeHtml(existing?.address || '')}" /></div>
        </div>
        <div class="form-field"><label>Notes</label><textarea name="notes">${escapeHtml(existing?.notes || '')}</textarea></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">${existing ? 'Update Customer' : 'Save Customer'}</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#cust-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const payload = Object.fromEntries(new FormData(ev.target).entries());
          if (existing) {
            await apiFetch(`/api/customers/${existing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
          } else {
            await apiFetch('/api/customers', { method: 'POST', body: JSON.stringify(payload) });
          }
          closeModal();
          showToast('Customer saved.', 'success');
          const res = await apiFetch('/api/customers');
          customers = res.customers || [];
          renderCustTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  renderCustTable();
  renderFollowupsTable();

  document.getElementById('cust-search')?.addEventListener('input', renderCustTable);
  document.getElementById('cust-cat-filter')?.addEventListener('change', renderCustTable);
  document.getElementById('cust-seg-filter')?.addEventListener('change', renderCustTable);
  document.getElementById('cust-add-btn')?.addEventListener('click', () => openCustomerForm(null));

  document.getElementById('cust-table-root')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('button[data-cust-edit]');
    if (editBtn) {
      const c = customers.find((x) => String(x.id) === editBtn.dataset.custEdit);
      if (c) openCustomerForm(c);
      return;
    }
    const histBtn = e.target.closest('button[data-cust-history]');
    if (histBtn) {
      try {
        const data = await apiFetch(`/api/customers/${histBtn.dataset.custHistory}`);
        const c = data.customer;
        openModal(`Customer Profile & History — ${c.name}`, `
          <div class="section-stack">
            <div class="notice-box">
              <strong>Phone:</strong> ${escapeHtml(c.phone)} · <strong>Category:</strong> ${escapeHtml(c.category)} · <strong>Pref:</strong> ${escapeHtml(c.communication_pref)}<br/>
              <strong>Total Purchases:</strong> ${escapeHtml(formatInr(c.total_purchases))} · <strong>Paid:</strong> ${escapeHtml(formatInr(c.amount_paid))} · <strong>Balance:</strong> ${escapeHtml(formatInr(c.pending_balance))}
            </div>
            <h4>Orders (${data.orders.length})</h4>
            ${data.orders.length === 0 ? '<div class="muted">No orders yet.</div>' : `
              <div class="table-wrap"><table>
                <thead><tr><th>Order #</th><th>Date</th><th>Dept</th><th>Status</th><th class="num-right">Total</th><th class="num-right">Balance</th></tr></thead>
                <tbody>${data.orders.map((o) => `<tr><td class="mono">${escapeHtml(o.order_number)}</td><td>${escapeHtml(formatDate(o.order_date))}</td><td>${escapeHtml(o.department_name)}</td><td>${escapeHtml(o.status)}</td><td class="num-right">${escapeHtml(formatInr(o.total_quotation))}</td><td class="num-right">${escapeHtml(formatInr(o.balance_amount))}</td></tr>`).join('')}</tbody>
              </table></div>
            `}
            <h4>POS Sales (${data.sales.length})</h4>
            ${data.sales.length === 0 ? '<div class="muted">No POS sales yet.</div>' : `
              <div class="table-wrap"><table>
                <thead><tr><th>Bill #</th><th>Date</th><th class="num-right">Total</th><th class="num-right">Paid</th><th>Status</th></tr></thead>
                <tbody>${data.sales.map((s) => `<tr><td class="mono">${escapeHtml(s.sale_number)}</td><td>${escapeHtml(formatDate(s.sale_date))}</td><td class="num-right">${escapeHtml(formatInr(s.total_amount))}</td><td class="num-right">${escapeHtml(formatInr(s.payment_received))}</td><td>${escapeHtml(s.payment_status)}</td></tr>`).join('')}</tbody>
              </table></div>
            `}
          </div>
        `);
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('fol-add-btn')?.addEventListener('click', () => {
    if (customers.length === 0) {
      showToast('Add a customer first before scheduling a follow-up.', 'error');
      return;
    }
    openModal('Schedule Customer Follow-Up', `
      <form id="fol-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Customer</label><select name="customer_id">${customers.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.phone)})</option>`).join('')}</select></div>
          <div class="form-field"><label>Reminder Date</label><input type="date" name="reminder_date" required /></div>
          <div class="form-field"><label>Channel</label><select name="channel"><option>WhatsApp</option><option>Phone</option><option>Email</option><option>In-Person</option></select></div>
          <div class="form-field"><label>Subject</label><input type="text" name="subject" required placeholder="e.g. Payment reminder / Proof approval" /></div>
        </div>
        <div class="form-field"><label>Notes</label><textarea name="notes"></textarea></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Reminder</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#fol-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await apiFetch('/api/followups', {
            method: 'POST',
            body: JSON.stringify(Object.fromEntries(new FormData(ev.target).entries())),
          });
          closeModal();
          showToast('Follow-up reminder scheduled.', 'success');
          const res = await apiFetch('/api/followups');
          followups = res.followups || [];
          renderFollowupsTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('fol-table-root')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-fol-done]');
    if (!btn) return;
    try {
      await apiFetch(`/api/followups/${btn.dataset.folDone}`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'Completed' }),
      });
      showToast('Follow-up marked completed.', 'success');
      const res = await apiFetch('/api/followups');
      followups = res.followups || [];
      renderFollowupsTable();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

export async function renderProductsPricing(container, state) {
  const [prodRes, deptRes] = await Promise.all([
    apiFetch('/api/products'),
    apiFetch('/api/departments'),
  ]);
  let products = prodRes.products || [];
  let departments = deptRes.departments || [];
  const canEdit = state.user?.role === 'Owner' || state.user?.role === 'Manager';

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Products, Services &amp; 7-Tier Pricing</h2>
            <div class="muted" style="font-size:12.5px;">Configurable across Printing, Publishing, Handwriting, Creative Products &amp; Digital Services — all prices editable</div>
          </div>
          <div class="btn-row">
            <input type="text" id="prod-search" placeholder="Search product or SKU..." style="width:200px;" />
            <select id="prod-dept-filter" style="width:180px;">
              <option value="">All Departments</option>
              ${departments.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
            </select>
            ${canEdit ? `<button type="button" class="btn btn-secondary" id="dept-manage-btn">Departments</button>` : ''}
            ${canEdit ? `<button type="button" class="btn btn-primary" id="prod-add-btn">+ Add Product / Service</button>` : ''}
          </div>
        </div>
      </div>

      <div class="card">
        <div id="prod-table-root"></div>
      </div>
    </div>
  `;

  function renderTable() {
    const q = (document.getElementById('prod-search')?.value || '').toLowerCase().trim();
    const deptId = document.getElementById('prod-dept-filter')?.value || '';
    const filtered = products.filter((p) => {
      if (deptId && String(p.department_id) !== deptId) return false;
      if (q && !`${p.name} ${p.sku} ${p.product_code}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const root = document.getElementById('prod-table-root');
    if (!root) return;
    if (filtered.length === 0) {
      root.innerHTML = `<div class="empty-state">No products or services created yet. Add your Printing, Publishing, Handwriting, Creative, or Digital services above.</div>`;
      return;
    }

    root.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>SKU / Name</th>
              <th>Department · Unit</th>
              <th class="num-right">Retail / Selling</th>
              <th class="num-right">Prod. Cost</th>
              <th class="num-right">Contribution</th>
              <th class="num-right">Margin %</th>
              <th>Price Tiers</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((p) => `
              <tr>
                <td>
                  <strong>${escapeHtml(p.name)}</strong>
                  <div class="muted" style="font-size:11.5px;">${escapeHtml(p.sku)} · ${escapeHtml(p.product_code)}</div>
                </td>
                <td>${escapeHtml(p.department_name)} · ${escapeHtml(p.unit)}</td>
                <td class="num-right"><strong>${escapeHtml(formatInr(p.selling_price))}</strong></td>
                <td class="num-right">${escapeHtml(formatInr(p.total_production_cost))}</td>
                <td class="num-right state-ok">${escapeHtml(formatInr(p.expected_contribution))}</td>
                <td class="num-right">${escapeHtml(p.profit_margin_pct)}%</td>
                <td style="font-size:11.5px;" class="muted">
                  ${PRICE_TIERS.filter((t) => Number(p.tiers?.[t]?.price || 0) > 0).map((t) => `${t}: ${formatInr(p.tiers[t].price)}`).join(' · ') || 'Default'}
                </td>
                <td>
                  <div class="btn-row">
                    ${p.image_file_id ? `<button type="button" class="btn btn-secondary btn-sm" data-preview-prod-img="${p.image_file_id}" data-prod-name="${escapeHtml(p.name)}">Image</button>` : ''}
                    ${canEdit ? `<button type="button" class="btn btn-secondary btn-sm" data-edit-prod="${p.id}">Edit</button>` : '—'}
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function openProductModal(existing) {
    openModal(existing ? `Edit Product — ${existing.name}` : 'Add Product / Service', `
      <form id="prod-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Product / Service Name</label><input type="text" name="name" value="${escapeHtml(existing?.name || '')}" required /></div>
          <div class="form-field">
            <label>Department</label>
            <select name="department_id" required>
              ${departments.map((d) => `<option value="${d.id}" ${Number(existing?.department_id) === Number(d.id) ? 'selected' : ''}>${escapeHtml(d.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field"><label>SKU</label><input type="text" name="sku" value="${escapeHtml(existing?.sku || '')}" placeholder="Auto if blank" /></div>
          <div class="form-field"><label>Unit</label><input type="text" name="unit" value="${escapeHtml(existing?.unit || 'Piece')}" required /></div>
          <div class="form-field"><label>Base Selling Price (₹)</label><input type="number" name="selling_price" min="0" step="0.01" value="${existing?.selling_price ?? 0}" required /></div>
          <div class="form-field"><label>Material Cost (₹)</label><input type="number" name="material_cost" min="0" step="0.01" value="${existing?.material_cost ?? 0}" /></div>
          <div class="form-field"><label>Ink Cost (₹)</label><input type="number" name="ink_cost" min="0" step="0.01" value="${existing?.ink_cost ?? 0}" /></div>
          <div class="form-field"><label>Labour Cost (₹)</label><input type="number" name="labour_cost" min="0" step="0.01" value="${existing?.labour_cost ?? 0}" /></div>
          <div class="form-field"><label>Packaging Cost (₹)</label><input type="number" name="packaging_cost" min="0" step="0.01" value="${existing?.packaging_cost ?? 0}" /></div>
          <div class="form-field"><label>Other Costs (₹)</label><input type="number" name="other_cost" min="0" step="0.01" value="${existing?.other_cost ?? 0}" /></div>
          <div class="form-field">
            <label>Product Photo (Optional)</label>
            <input type="file" name="product_image" accept="image/png,image/jpeg,image/webp" />
          </div>
        </div>
        ${existing?.image_file_id ? `
          <div class="btn-row">
            <button type="button" class="btn btn-secondary btn-sm" id="prod-preview-img-btn">Preview Saved Photo</button>
          </div>
        ` : ''}
        <div class="form-field"><label>Description</label><textarea name="description">${escapeHtml(existing?.description || '')}</textarea></div>
        <div>
          <h4 style="margin-bottom:8px;">7-Tier Pricing Matrix (₹)</h4>
          <div class="form-grid">
            ${PRICE_TIERS.map((tier) => `
              <div class="form-field">
                <label>${tier} Price</label>
                <input type="number" name="tier_${tier}" min="0" step="0.01" value="${existing?.tiers?.[tier]?.price ?? existing?.selling_price ?? 0}" />
              </div>
            `).join('')}
          </div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">${existing ? 'Update Product' : 'Save Product'}</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#prod-preview-img-btn')?.addEventListener('click', () => {
        if (existing?.image_file_id) {
          openPreviewModal(`/api/files/${existing.image_file_id}?inline=1`, existing.name, `${existing.name}.png`);
        }
      });

      bodyEl.querySelector('#prod-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          let imageFileId = existing?.image_file_id ?? null;
          const imgFile = fd.get('product_image');
          if (imgFile instanceof File && imgFile.size > 0) {
            const upFd = new FormData();
            upFd.append('file', imgFile);
            upFd.append('category', 'product-images');
            upFd.append('entity_type', 'product');
            if (existing?.id) upFd.append('entity_id', String(existing.id));
            upFd.append('description', `Product image for ${fd.get('name')}`);
            const upRes = await apiFetch('/api/files/upload', { method: 'POST', body: upFd });
            imageFileId = upRes.file.id;
          }

          const tiers = {};
          for (const t of PRICE_TIERS) {
            tiers[t] = { price: Number(fd.get(`tier_${t}`) || 0), min_quantity: 1 };
          }
          const payload = {
            name: fd.get('name'),
            department_id: Number(fd.get('department_id')),
            sku: fd.get('sku') || undefined,
            unit: fd.get('unit'),
            description: fd.get('description'),
            image_file_id: imageFileId,
            selling_price: Number(fd.get('selling_price') || 0),
            material_cost: Number(fd.get('material_cost') || 0),
            ink_cost: Number(fd.get('ink_cost') || 0),
            labour_cost: Number(fd.get('labour_cost') || 0),
            packaging_cost: Number(fd.get('packaging_cost') || 0),
            other_cost: Number(fd.get('other_cost') || 0),
            tiers,
          };
          if (existing) {
            await apiFetch(`/api/products/${existing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
          } else {
            await apiFetch('/api/products', { method: 'POST', body: JSON.stringify(payload) });
          }
          closeModal();
          showToast('Product & pricing saved.', 'success');
          const res = await apiFetch('/api/products');
          products = res.products || [];
          renderTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function openDepartmentsModal() {
    openModal('Manage Business Departments', `
      <div class="section-stack">
        <div class="table-wrap"><table>
          <thead><tr><th>Name</th><th>Description</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${departments.map((d) => `
              <tr>
                <td><input type="text" class="dept-edit-name" data-id="${d.id}" value="${escapeHtml(d.name)}" /></td>
                <td><input type="text" class="dept-edit-desc" data-id="${d.id}" value="${escapeHtml(d.description || '')}" /></td>
                <td>
                  <select class="dept-edit-active" data-id="${d.id}">
                    <option value="1" ${d.is_active ? 'selected' : ''}>Active</option>
                    <option value="0" ${!d.is_active ? 'selected' : ''}>Inactive</option>
                  </select>
                </td>
                <td><button type="button" class="btn btn-secondary btn-sm" data-save-dept="${d.id}">Save</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>

        <form id="dept-form" class="section-stack">
          <h4>Add New Department</h4>
          <div class="form-grid">
            <div class="form-field"><label>Department Name</label><input type="text" name="name" required placeholder="e.g. LARGE FORMAT PRINTING" /></div>
            <div class="form-field"><label>Description</label><input type="text" name="description" placeholder="Optional description" /></div>
          </div>
          <div class="btn-row"><button type="submit" class="btn btn-primary">Add Department</button></div>
        </form>
      </div>
    `, (bodyEl) => {
      bodyEl.querySelectorAll('button[data-save-dept]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.saveDept;
          try {
            const name = bodyEl.querySelector(`input.dept-edit-name[data-id="${id}"]`)?.value || '';
            const description = bodyEl.querySelector(`input.dept-edit-desc[data-id="${id}"]`)?.value || '';
            const isActive = bodyEl.querySelector(`select.dept-edit-active[data-id="${id}"]`)?.value === '1';
            await apiFetch(`/api/departments/${id}`, {
              method: 'PUT',
              body: JSON.stringify({ name, description, is_active: isActive }),
            });
            showToast('Department updated.', 'success');
            await renderProductsPricing(container, state);
            openDepartmentsModal();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      bodyEl.querySelector('#dept-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await apiFetch('/api/departments', {
            method: 'POST',
            body: JSON.stringify(Object.fromEntries(new FormData(ev.target).entries())),
          });
          closeModal();
          showToast('Department added.', 'success');
          await renderProductsPricing(container, state);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  renderTable();

  document.getElementById('prod-search')?.addEventListener('input', renderTable);
  document.getElementById('prod-dept-filter')?.addEventListener('change', renderTable);
  document.getElementById('prod-add-btn')?.addEventListener('click', () => openProductModal(null));
  document.getElementById('dept-manage-btn')?.addEventListener('click', openDepartmentsModal);

  document.getElementById('prod-table-root')?.addEventListener('click', (e) => {
    const imgBtn = e.target.closest('button[data-preview-prod-img]');
    if (imgBtn) {
      openPreviewModal(
        `/api/files/${imgBtn.dataset.previewProdImg}?inline=1`,
        imgBtn.dataset.prodName || 'Product Image',
        `${imgBtn.dataset.prodName || 'product'}.png`
      );
      return;
    }
    const btn = e.target.closest('button[data-edit-prod]');
    if (!btn) return;
    const p = products.find((x) => String(x.id) === btn.dataset.editProd);
    if (p) openProductModal(p);
  });
}
