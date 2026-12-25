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

export async function renderReports(container) {
  let preset = 'this_month';
  let startDate = `${todayIst().slice(0, 7)}-01`;
  let endDate = todayIst();

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Financial Reporting &amp; Profit / Loss</h2>
            <div class="muted" style="font-size:12.5px;">Gross Contribution = Revenue - Variable Costs · Operating Result = Gross Contribution - Fixed Expenses</div>
          </div>
          <div class="btn-row">
            <div class="segmented-bar" id="rep-presets">
              <button type="button" class="seg-btn" data-preset="today">Daily</button>
              <button type="button" class="seg-btn" data-preset="last7days">Weekly</button>
              <button type="button" class="seg-btn active" data-preset="this_month">Monthly</button>
              <button type="button" class="seg-btn" data-preset="previous_month">Prev Month</button>
              <button type="button" class="seg-btn" data-preset="custom">Custom</button>
            </div>
            <div id="rep-custom" class="btn-row hidden">
              <input type="date" id="rep-start" value="${startDate}" style="width:140px;" />
              <input type="date" id="rep-end" value="${endDate}" style="width:140px;" />
              <button type="button" class="btn btn-secondary btn-sm" id="rep-apply">Apply</button>
            </div>
          </div>
        </div>
        <div class="btn-row" style="margin-top:12px;">
          <button type="button" class="btn btn-navy btn-sm" id="rep-export-pdf">Preview / Export PDF</button>
          <button type="button" class="btn btn-secondary btn-sm" id="rep-export-xlsx">Export Excel (.xlsx)</button>
          <button type="button" class="btn btn-secondary btn-sm" id="rep-export-csv">Export CSV</button>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Estimated Operational P&amp;L (Includes Active Orders)</h3>
          </div>
          <div id="rep-est-table"></div>
        </div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Finalized Accounting Figures (POS + Delivered Orders)</h3>
          </div>
          <div id="rep-fin-table"></div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Department-Wise Revenue</h3></div>
          <div id="rep-dept-table"></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Expenses &amp; Balance Sheet Snapshot</h3></div>
          <div id="rep-exp-table"></div>
        </div>
      </div>
    </div>
  `;

  function buildExportUrl(format) {
    const qs = new URLSearchParams({ format, preset, start_date: startDate, end_date: endDate });
    return `/api/reports/export?${qs.toString()}`;
  }

  async function loadReport() {
    const qs = new URLSearchParams({ preset, start_date: startDate, end_date: endDate });
    const data = await apiFetch(`/api/reports/dashboard?${qs.toString()}`);
    const k = data.kpis;

    document.getElementById('rep-est-table').innerHTML = `
      <div class="table-wrap"><table>
        <tbody>
          <tr><td>Total Sales (POS + Non-Cancelled Orders)</td><td class="num-right"><strong>${escapeHtml(formatInr(k.total_sales))}</strong></td></tr>
          <tr><td>Variable Costs (COGS + Var. Expenses + Reprints)</td><td class="num-right state-err">- ${escapeHtml(formatInr(k.variable_costs_total))}</td></tr>
          <tr><td><strong>Gross Contribution (Estimated)</strong></td><td class="num-right"><strong>${escapeHtml(formatInr(k.gross_contribution))}</strong></td></tr>
          <tr><td>Fixed Operating Expenses</td><td class="num-right state-err">- ${escapeHtml(formatInr(k.fixed_expenses))}</td></tr>
          <tr><td><strong>Estimated Operating Result</strong></td><td class="num-right ${k.estimated_operating_result >= 0 ? 'state-ok' : 'state-err'}"><strong>${escapeHtml(formatInr(k.estimated_operating_result))}</strong></td></tr>
        </tbody>
      </table></div>
    `;

    document.getElementById('rep-fin-table').innerHTML = `
      <div class="table-wrap"><table>
        <tbody>
          <tr><td>Finalized Revenue (POS + Delivered Orders)</td><td class="num-right"><strong>${escapeHtml(formatInr(k.finalized_revenue))}</strong></td></tr>
          <tr><td>Actual Cash / UPI / Bank Collections</td><td class="num-right state-info"><strong>${escapeHtml(formatInr(k.actual_collections))}</strong></td></tr>
          <tr><td><strong>Finalized Gross Contribution</strong></td><td class="num-right"><strong>${escapeHtml(formatInr(k.finalized_gross_contribution))}</strong></td></tr>
          <tr><td>Fixed Operating Expenses</td><td class="num-right state-err">- ${escapeHtml(formatInr(k.fixed_expenses))}</td></tr>
          <tr><td><strong>Finalized Operating Result</strong></td><td class="num-right ${k.finalized_operating_result >= 0 ? 'state-ok' : 'state-err'}"><strong>${escapeHtml(formatInr(k.finalized_operating_result))}</strong></td></tr>
        </tbody>
      </table></div>
    `;

    document.getElementById('rep-dept-table').innerHTML = `
      <div class="table-wrap"><table>
        <thead><tr><th>Department</th><th class="num-right">Revenue</th></tr></thead>
        <tbody>
          ${(data.charts.departmentRevenue || []).map((d) => `
            <tr><td>${escapeHtml(d.department_name)}</td><td class="num-right">${escapeHtml(formatInr(d.revenue))}</td></tr>
          `).join('')}
        </tbody>
      </table></div>
    `;

    document.getElementById('rep-exp-table').innerHTML = `
      <div class="table-wrap"><table>
        <tbody>
          <tr><td>Pending Customer Receivables</td><td class="num-right state-warn"><strong>${escapeHtml(formatInr(k.pending_customer_payments))}</strong></td></tr>
          <tr><td>Inventory Asset Value (Closing * Unit Cost)</td><td class="num-right"><strong>${escapeHtml(formatInr(k.inventory_value))}</strong></td></tr>
          <tr><td>New Customers Registered (Period)</td><td class="num-right">${escapeHtml(k.new_customers)}</td></tr>
          <tr><td>Repeat Customers (All Time)</td><td class="num-right">${escapeHtml(k.repeat_customers)}</td></tr>
        </tbody>
      </table></div>
    `;
  }

  document.getElementById('rep-export-pdf')?.addEventListener('click', () => {
    openPreviewModal(buildExportUrl('pdf'), 'Financial Report PDF', `printpix-financial-report-${todayIst()}.pdf`);
  });
  document.getElementById('rep-export-xlsx')?.addEventListener('click', () => {
    downloadAuthenticatedFile(buildExportUrl('xlsx'), `printpix-financial-report-${todayIst()}.xlsx`)
      .catch((err) => showToast(err.message, 'error'));
  });
  document.getElementById('rep-export-csv')?.addEventListener('click', () => {
    downloadAuthenticatedFile(buildExportUrl('csv'), `printpix-financial-report-${todayIst()}.csv`)
      .catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('rep-presets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-preset]');
    if (!btn) return;
    preset = btn.dataset.preset;
    document.querySelectorAll('#rep-presets .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('rep-custom')?.classList.toggle('hidden', preset !== 'custom');
    if (preset !== 'custom') loadReport().catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('rep-apply')?.addEventListener('click', () => {
    startDate = document.getElementById('rep-start')?.value || todayIst();
    endDate = document.getElementById('rep-end')?.value || startDate;
    loadReport().catch((err) => showToast(err.message, 'error'));
  });

  await loadReport();
}

export async function renderFilesVault(container, state) {
  let files = (await apiFetch('/api/files')).files || [];
  const canDelete = state.user?.role === 'Owner' || state.user?.role === 'Manager';

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Local File Storage Vault</h2>
            <div class="muted" style="font-size:12.5px;">Authenticated storage inside server disk (uploads, invoices, receipts, customer-files, product-images)</div>
          </div>
          <div class="btn-row">
            <select id="file-cat-filter" style="width:160px;">
              <option value="">All Folders</option>
              <option value="uploads">uploads</option>
              <option value="invoices">invoices</option>
              <option value="receipts">receipts</option>
              <option value="customer-files">customer-files</option>
              <option value="product-images">product-images</option>
              <option value="backups">backups</option>
            </select>
            <input type="text" id="file-search" placeholder="Search filename..." style="width:180px;" />
            <button type="button" class="btn btn-primary" id="file-upload-btn">+ Upload File</button>
          </div>
        </div>
      </div>

      <div class="card"><div id="files-table-root"></div></div>
    </div>
  `;

  function renderTable() {
    const cat = document.getElementById('file-cat-filter')?.value || '';
    const q = (document.getElementById('file-search')?.value || '').toLowerCase().trim();
    const filtered = files.filter((f) => {
      if (cat && f.category !== cat) return false;
      if (q && !`${f.original_name} ${f.description || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const root = document.getElementById('files-table-root');
    if (filtered.length === 0) {
      root.innerHTML = `<div class="empty-state">No files stored in this folder yet.</div>`;
      return;
    }

    root.innerHTML = `
      <div class="table-wrap"><table>
        <thead><tr><th>Filename</th><th>Folder</th><th>Linked Entity</th><th class="num-right">Size</th><th>Uploaded</th><th>Actions</th></tr></thead>
        <tbody>
          ${filtered.map((f) => `
            <tr>
              <td><strong>${escapeHtml(f.original_name)}</strong><div class="muted" style="font-size:11.5px;">${escapeHtml(f.description || f.mime_type)}</div></td>
              <td class="mono">${escapeHtml(f.category)}</td>
              <td>${f.entity_type ? `${escapeHtml(f.entity_type)} #${escapeHtml(f.entity_id || '')}` : '—'}</td>
              <td class="num-right">${escapeHtml((Number(f.size_bytes) / 1024).toFixed(1))} KB</td>
              <td>${escapeHtml(formatDate(f.created_at))}</td>
              <td>
                <div class="btn-row">
                  ${['pdf', 'jpg', 'jpeg', 'png', 'webp'].includes(String(f.extension).toLowerCase()) ? `<button type="button" class="btn btn-secondary btn-sm" data-preview-file="${f.id}" data-name="${escapeHtml(f.original_name)}">Preview</button>` : ''}
                  <button type="button" class="btn btn-secondary btn-sm" data-dl-file="${f.id}" data-name="${escapeHtml(f.original_name)}">Download</button>
                  ${canDelete ? `<button type="button" class="btn btn-danger btn-sm" data-del-file="${f.id}" data-name="${escapeHtml(f.original_name)}">Delete</button>` : ''}
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    `;
  }

  renderTable();
  document.getElementById('file-cat-filter')?.addEventListener('change', renderTable);
  document.getElementById('file-search')?.addEventListener('input', renderTable);

  document.getElementById('file-upload-btn')?.addEventListener('click', () => {
    openModal('Upload File to Persistent Storage', `
      <form id="vault-upload-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field">
            <label>Storage Folder</label>
            <select name="category">
              <option value="uploads">uploads</option>
              <option value="customer-files">customer-files</option>
              <option value="product-images">product-images</option>
              <option value="invoices">invoices</option>
              <option value="receipts">receipts</option>
            </select>
          </div>
          <div class="form-field"><label>Select File (PDF, JPG, PNG, WEBP, Docs)</label><input type="file" name="file" required /></div>
        </div>
        <div class="form-field"><label>Description</label><input type="text" name="description" placeholder="e.g. Book cover artwork / Supplier bill" /></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Upload Securely</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#vault-upload-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const fd = new FormData(ev.target);
          await apiFetch('/api/files/upload', { method: 'POST', body: fd });
          closeModal();
          showToast('File uploaded to local storage.', 'success');
          files = (await apiFetch('/api/files')).files || [];
          renderTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('files-table-root')?.addEventListener('click', (e) => {
    const prevBtn = e.target.closest('button[data-preview-file]');
    if (prevBtn) {
      openPreviewModal(`/api/files/${prevBtn.dataset.previewFile}?inline=1`, prevBtn.dataset.name, prevBtn.dataset.name);
      return;
    }

    const dlBtn = e.target.closest('button[data-dl-file]');
    if (dlBtn) {
      downloadAuthenticatedFile(`/api/files/${dlBtn.dataset.dlFile}`, dlBtn.dataset.name)
        .catch((err) => showToast(err.message, 'error'));
      return;
    }

    const btn = e.target.closest('button[data-del-file]');
    if (!btn) return;
    openModal('Confirm File Deletion', `
      <div class="section-stack">
        <p>Delete <strong>${escapeHtml(btn.dataset.name)}</strong> permanently from disk and MySQL?</p>
        <div class="btn-row">
          <button type="button" class="btn btn-danger" id="confirm-file-del">Delete Permanently</button>
          <button type="button" class="btn btn-secondary" id="cancel-file-del">Cancel</button>
        </div>
      </div>
    `, (bodyEl) => {
      bodyEl.querySelector('#cancel-file-del')?.addEventListener('click', closeModal);
      bodyEl.querySelector('#confirm-file-del')?.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/files/${btn.dataset.delFile}`, { method: 'DELETE' });
          closeModal();
          showToast('File deleted.', 'success');
          files = (await apiFetch('/api/files')).files || [];
          renderTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });
}

export async function renderBackups(container) {
  let backups = (await apiFetch('/api/backups')).backups || [];

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="toolbar">
          <div>
            <h2 class="card-title">Backup &amp; Restore Center</h2>
            <div class="muted" style="font-size:12.5px;">Creates consistent ZIP snapshots combining all 26 MySQL tables and the local storage directory</div>
          </div>
          <button type="button" class="btn btn-primary" id="bak-create-btn">Create Full Backup Now</button>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Restore from Uploaded Backup Archive (.zip)</h3></div>
          <form id="bak-upload-restore-form" class="section-stack">
            <div class="form-field"><label>Select PRINTPIX Backup Archive (.zip)</label><input type="file" name="backup" accept=".zip" required /></div>
            <div class="notice-box notice-warn">Restoring overwrites current database records and uploaded files with the snapshot contents.</div>
            <div class="btn-row"><button type="submit" class="btn btn-danger">Upload &amp; Restore Archive</button></div>
          </form>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Aiven MySQL &amp; VPS Storage Backup Guide</h3></div>
          <div class="section-stack" style="font-size:13px;">
            <div>1. <strong>Aiven Native Backups:</strong> Aiven for MySQL automatically creates continuous point-in-time recovery (PITR) and daily snapshots in your Aiven Console.</div>
            <div>2. <strong>Consistent App Snapshots:</strong> Clicking "Create Full Backup Now" runs a repeatable-read MySQL snapshot alongside all files in <code>storage/</code> into <code>storage/backups/</code>.</div>
            <div>3. <strong>Off-Site Copy:</strong> Periodically download the latest <code>.zip</code> archive below to local cold storage, and ensure your VPS mounts <code>./storage</code> on a persistent volume.</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Saved Backup Archives</h3></div>
        <div id="bak-list-root"></div>
      </div>
    </div>
  `;

  function renderList() {
    const root = document.getElementById('bak-list-root');
    if (backups.length === 0) {
      root.innerHTML = `<div class="empty-state">No backups created yet. Click "Create Full Backup Now" to generate your first consistent snapshot.</div>`;
      return;
    }
    root.innerHTML = `
      <div class="table-wrap"><table>
        <thead><tr><th>Archive Name</th><th class="num-right">Size</th><th>Created</th><th>Actions</th></tr></thead>
        <tbody>
          ${backups.map((b) => `
            <tr>
              <td class="mono"><strong>${escapeHtml(b.original_name)}</strong></td>
              <td class="num-right">${escapeHtml((Number(b.size_bytes) / 1024).toFixed(1))} KB</td>
              <td>${escapeHtml(String(b.created_at).slice(0, 19))}</td>
              <td>
                <div class="btn-row">
                  <button type="button" class="btn btn-secondary btn-sm" data-dl-bak="${b.id}" data-name="${escapeHtml(b.original_name)}">Download .zip</button>
                  <button type="button" class="btn btn-danger btn-sm" data-restore-id="${b.id}" data-name="${escapeHtml(b.original_name)}">Restore</button>
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    `;
  }

  renderList();

  document.getElementById('bak-create-btn')?.addEventListener('click', async () => {
    try {
      showToast('Creating consistent database + storage backup...', 'info');
      await apiFetch('/api/backups', { method: 'POST', body: JSON.stringify({}) });
      showToast('Backup archive created successfully.', 'success');
      backups = (await apiFetch('/api/backups')).backups || [];
      renderList();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('bak-upload-restore-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const fd = new FormData(e.target);
      await apiFetch('/api/backups/restore', { method: 'POST', body: fd });
      showToast('Backup restored! Reloading workspace...', 'success');
      setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('bak-list-root')?.addEventListener('click', (e) => {
    const dlBtn = e.target.closest('button[data-dl-bak]');
    if (dlBtn) {
      downloadAuthenticatedFile(`/api/files/${dlBtn.dataset.dlBak}`, dlBtn.dataset.name)
        .catch((err) => showToast(err.message, 'error'));
      return;
    }

    const btn = e.target.closest('button[data-restore-id]');
    if (!btn) return;
    openModal('Confirm Backup Restoration', `
      <div class="section-stack">
        <p>Restore database and storage files from <strong>${escapeHtml(btn.dataset.name)}</strong>? Current unsaved changes since that snapshot will be replaced.</p>
        <div class="btn-row">
          <button type="button" class="btn btn-danger" id="confirm-restore-btn">Confirm Restore</button>
          <button type="button" class="btn btn-secondary" id="cancel-restore-btn">Cancel</button>
        </div>
      </div>
    `, (bodyEl) => {
      bodyEl.querySelector('#cancel-restore-btn')?.addEventListener('click', closeModal);
      bodyEl.querySelector('#confirm-restore-btn')?.addEventListener('click', async () => {
        try {
          await apiFetch('/api/backups/restore', {
            method: 'POST',
            body: JSON.stringify({ file_id: Number(btn.dataset.restoreId) }),
          });
          closeModal();
          showToast('System restored successfully.', 'success');
          setTimeout(() => window.location.reload(), 900);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });
}

export async function renderSettingsUsers(container, state) {
  const isOwner = state.user?.role === 'Owner';
  const [setRes, profRes, usersRes, logsRes] = await Promise.all([
    apiFetch('/api/settings'),
    apiFetch('/api/printer-profiles'),
    isOwner ? apiFetch('/api/auth/users') : Promise.resolve({ users: [] }),
    isOwner || state.user?.role === 'Manager' ? apiFetch('/api/settings/audit-logs?limit=60') : Promise.resolve({ logs: [] }),
  ]);

  const s = setRes.settings;
  const profiles = profRes.profiles || [];
  const users = usersRes.users || [];
  const auditLogs = logsRes.logs || [];

  container.innerHTML = `
    <div class="section-stack">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Business Profile &amp; System Settings</h2>
            <div class="muted" style="font-size:12.5px;">Currency: INR (₹) · Timezone: Asia/Kolkata · Editable Invoice &amp; Tax Settings</div>
          </div>
        </div>
        <form id="settings-form" class="section-stack">
          <div class="form-grid">
            <div class="form-field"><label>Business Name</label><input type="text" name="business_name" value="${escapeHtml(s.business_name)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Application Brand Name</label><input type="text" name="brand_name" value="${escapeHtml(s.brand_name)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Descriptor / Tagline</label><input type="text" name="tagline" value="${escapeHtml(s.tagline)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Phone</label><input type="text" name="phone" value="${escapeHtml(s.phone || '')}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Email</label><input type="email" name="email" value="${escapeHtml(s.email || '')}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>GSTIN (Optional)</label><input type="text" name="gstin" value="${escapeHtml(s.gstin || '')}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Invoice Prefix</label><input type="text" name="invoice_prefix" value="${escapeHtml(s.invoice_prefix)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Order Prefix</label><input type="text" name="order_prefix" value="${escapeHtml(s.order_prefix)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>POS Sale Prefix</label><input type="text" name="sale_prefix" value="${escapeHtml(s.sale_prefix)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Default Tax %</label><input type="number" step="0.01" name="default_tax_percent" value="${escapeHtml(s.default_tax_percent)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Max Upload Limit (MB)</label><input type="number" name="max_upload_mb" value="${escapeHtml(s.max_upload_mb)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field"><label>Daily Auto-Backup Hour (IST 0-23)</label><input type="number" min="0" max="23" name="auto_backup_hour" value="${escapeHtml(s.auto_backup_hour)}" ${isOwner ? '' : 'disabled'} /></div>
            <div class="form-field">
              <label>Business Logo (PNG / JPG for Sidebar &amp; A4 Invoices)</label>
              <input type="file" id="set-logo-file" name="logo_file" accept="image/png,image/jpeg,image/webp" ${isOwner ? '' : 'disabled'} />
            </div>
          </div>
          ${s.logo_file_id ? `
            <div class="btn-row">
              <button type="button" class="btn btn-secondary btn-sm" id="set-preview-logo-btn">Preview Current Logo</button>
              ${isOwner ? `<button type="button" class="btn btn-danger btn-sm" id="set-clear-logo-btn">Remove Logo</button>` : ''}
            </div>
          ` : ''}
          <div class="form-grid">
            <div class="form-field"><label>Address</label><textarea name="address" ${isOwner ? '' : 'disabled'}>${escapeHtml(s.address || '')}</textarea></div>
            <div class="form-field"><label>Invoice Terms &amp; Footer</label><textarea name="invoice_terms" ${isOwner ? '' : 'disabled'}>${escapeHtml(s.invoice_terms || '')}</textarea></div>
          </div>
          <div class="btn-row">
            <label class="checkbox-row"><input type="checkbox" name="tax_enabled" ${s.tax_enabled ? 'checked' : ''} ${isOwner ? '' : 'disabled'} /> <span>Enable Tax Calculation on Bills</span></label>
            <label class="checkbox-row"><input type="checkbox" name="auto_backup_enabled" ${s.auto_backup_enabled ? 'checked' : ''} ${isOwner ? '' : 'disabled'} /> <span>Enable Daily Scheduled Backups</span></label>
          </div>
          ${isOwner ? `<div class="btn-row"><button type="submit" class="btn btn-primary" id="set-save-btn">Save Settings</button></div>` : ''}
        </form>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Printer Profiles</h3>
            ${isOwner ? `<button type="button" class="btn btn-secondary btn-sm" id="add-prof-btn">+ Add Printer</button>` : ''}
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>Profile</th><th class="num-right">Color Ink</th><th class="num-right">B&amp;W Ink</th><th class="num-right">Maint/Sheet</th></tr></thead>
            <tbody>
              ${profiles.map((p) => `<tr>
                <td><strong>${escapeHtml(p.name)}</strong><div class="muted" style="font-size:11.5px;">${escapeHtml(p.model_info || '')}</div></td>
                <td class="num-right">${escapeHtml(formatInr(p.ink_cost_per_color_side))}</td>
                <td class="num-right">${escapeHtml(formatInr(p.ink_cost_per_bw_side))}</td>
                <td class="num-right">${escapeHtml(formatInr(p.maintenance_cost_per_sheet))}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Change My Password</h3></div>
          <form id="change-pw-form" class="section-stack">
            <div class="form-field"><label>Current Password</label><input type="password" name="current_password" required /></div>
            <div class="form-field"><label>New Password (min 8 chars)</label><input type="password" name="new_password" minlength="8" required /></div>
            <div class="btn-row"><button type="submit" class="btn btn-navy">Update Password</button></div>
          </form>
        </div>
      </div>

      ${isOwner ? `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">User Accounts &amp; Roles</h3>
            <button type="button" class="btn btn-primary btn-sm" id="add-user-btn">+ Add Staff Account</button>
          </div>
          <div class="table-wrap" id="users-table-root"><table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last Login</th><th>Action</th></tr></thead>
            <tbody>
              ${users.map((u) => `<tr>
                <td><strong>${escapeHtml(u.full_name)}</strong></td>
                <td>${escapeHtml(u.email)}</td>
                <td>${escapeHtml(u.role)}</td>
                <td><span class="state-text ${u.is_active ? 'state-ok' : 'state-err'}">${u.is_active ? 'Active' : 'Inactive'}</span></td>
                <td>${escapeHtml(u.last_login_at ? String(u.last_login_at).slice(0, 16) : 'Never')}</td>
                <td>${u.id !== state.user.id ? `<button type="button" class="btn btn-secondary btn-sm" data-toggle-user="${u.id}" data-active="${u.is_active ? 1 : 0}">${u.is_active ? 'Deactivate' : 'Activate'}</button>` : 'Current'}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        </div>
      ` : ''}

      ${auditLogs.length > 0 ? `
        <div class="card">
          <div class="card-header"><h3 class="card-title">Recent Security &amp; Financial Audit Logs</h3></div>
          <div class="table-wrap"><table>
            <thead><tr><th>Timestamp</th><th>User</th><th>Action</th><th>Summary</th></tr></thead>
            <tbody>
              ${auditLogs.map((l) => `<tr>
                <td>${escapeHtml(String(l.created_at).slice(0, 19))}</td>
                <td>${escapeHtml(l.user_name || 'System')} (${escapeHtml(l.user_role || '—')})</td>
                <td class="mono">${escapeHtml(l.action)}</td>
                <td>${escapeHtml(l.summary || '')}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        </div>
      ` : ''}
    </div>
  `;

  document.getElementById('set-preview-logo-btn')?.addEventListener('click', () => {
    if (s.logo_file_id) {
      openPreviewModal(`/api/files/${s.logo_file_id}?inline=1`, 'Business Logo', 'business-logo.png');
    }
  });

  document.getElementById('set-clear-logo-btn')?.addEventListener('click', async () => {
    try {
      const updated = await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ clear_logo: true }),
      });
      state.brand = updated.settings;
      state.refreshBrandHeader?.();
      showToast('Business logo removed.', 'success');
      await renderSettingsUsers(container, state);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = document.getElementById('set-save-btn');
    if (saveBtn?.disabled) return;
    if (saveBtn) saveBtn.disabled = true;
    try {
      const fd = new FormData(e.target);
      let uploadedLogoId;
      const logoFile = fd.get('logo_file');
      if (logoFile instanceof File && logoFile.size > 0) {
        const upFd = new FormData();
        upFd.append('file', logoFile);
        upFd.append('category', 'uploads');
        upFd.append('entity_type', 'business_settings');
        upFd.append('entity_id', '1');
        upFd.append('description', 'Business Logo');
        const upRes = await apiFetch('/api/files/upload', { method: 'POST', body: upFd });
        uploadedLogoId = upRes.file.id;
      }

      const payload = {
        business_name: fd.get('business_name'),
        brand_name: fd.get('brand_name'),
        tagline: fd.get('tagline'),
        phone: fd.get('phone'),
        email: fd.get('email'),
        gstin: fd.get('gstin'),
        invoice_prefix: fd.get('invoice_prefix'),
        order_prefix: fd.get('order_prefix'),
        sale_prefix: fd.get('sale_prefix'),
        default_tax_percent: Number(fd.get('default_tax_percent') || 0),
        max_upload_mb: Number(fd.get('max_upload_mb') || 15),
        auto_backup_hour: Number(fd.get('auto_backup_hour') || 22),
        address: fd.get('address'),
        invoice_terms: fd.get('invoice_terms'),
        tax_enabled: Boolean(fd.get('tax_enabled')),
        auto_backup_enabled: Boolean(fd.get('auto_backup_enabled')),
      };
      if (uploadedLogoId !== undefined) {
        payload.logo_file_id = uploadedLogoId;
      }
      const updated = await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
      state.brand = updated.settings;
      state.refreshBrandHeader?.();
      showToast('Settings saved successfully.', 'success');
      if (uploadedLogoId !== undefined) {
        await renderSettingsUsers(container, state);
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById('change-pw-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())),
      });
      e.target.reset();
      showToast('Password updated.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('add-prof-btn')?.addEventListener('click', () => {
    openModal('Add Printer Profile', `
      <form id="prof-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Profile Name</label><input type="text" name="name" required /></div>
          <div class="form-field"><label>Model Info</label><input type="text" name="model_info" /></div>
          <div class="form-field"><label>Color Ink / Side (₹)</label><input type="number" step="0.01" name="ink_cost_per_color_side" value="1.50" /></div>
          <div class="form-field"><label>B&amp;W Ink / Side (₹)</label><input type="number" step="0.01" name="ink_cost_per_bw_side" value="0.35" /></div>
          <div class="form-field"><label>Maintenance / Sheet (₹)</label><input type="number" step="0.01" name="maintenance_cost_per_sheet" value="0.25" /></div>
          <div class="form-field"><label>Electricity / Sheet (₹)</label><input type="number" step="0.01" name="electricity_cost_per_sheet" value="0.15" /></div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Save Printer Profile</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#prof-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await apiFetch('/api/printer-profiles', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(ev.target).entries())) });
          closeModal();
          showToast('Printer profile added.', 'success');
          await renderSettingsUsers(container, state);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('add-user-btn')?.addEventListener('click', () => {
    openModal('Create Staff User Account', `
      <form id="user-form" class="section-stack">
        <div class="form-grid">
          <div class="form-field"><label>Full Name</label><input type="text" name="full_name" required /></div>
          <div class="form-field"><label>Email</label><input type="email" name="email" required /></div>
          <div class="form-field"><label>Phone</label><input type="tel" name="phone" /></div>
          <div class="form-field"><label>Role</label><select name="role"><option>Employee</option><option>Manager</option><option>Owner</option></select></div>
          <div class="form-field"><label>Initial Password</label><input type="password" name="password" minlength="8" required /></div>
        </div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Create Account</button></div>
      </form>
    `, (bodyEl) => {
      bodyEl.querySelector('#user-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await apiFetch('/api/auth/users', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(ev.target).entries())) });
          closeModal();
          showToast('Staff account created.', 'success');
          await renderSettingsUsers(container, state);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });

  document.getElementById('users-table-root')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-toggle-user]');
    if (!btn) return;
    try {
      const isActive = btn.dataset.active === '1';
      await apiFetch(`/api/auth/users/${btn.dataset.toggleUser}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !isActive }),
      });
      showToast('User status updated.', 'success');
      await renderSettingsUsers(container, state);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
