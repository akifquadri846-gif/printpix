import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import * as crmCatalogCtrl from '../controllers/crmCatalogController.ts';
import * as financeCtrl from '../controllers/financeController.ts';
import * as opsCtrl from '../controllers/operationsController.ts';
import * as repCtrl from '../controllers/reportsBackupController.ts';
import { testDatabaseConnection } from '../database/mysql.ts';
import { requireAuth, requireDbReady, requireRole } from '../middleware/auth.ts';
import { HttpError } from '../validators/common.ts';
import authRoutes from './authRoutes.ts';
import fileRoutes from './fileRoutes.ts';
import settingsRoutes from './settingsRoutes.ts';

const backupZipUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 150 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (path.extname(file.originalname || '').toLowerCase() !== '.zip') {
      return cb(new HttpError(400, 'Backup restore archive must be a .zip file.'));
    }
    cb(null, true);
  },
});

const router = Router();

// Health check
router.get('/health', async (_req, res) => {
  const db = await testDatabaseConnection();
  res.json({ ok: true, db });
});

// Auth & User Management
router.use('/auth', authRoutes);

// Files & Settings
router.use('/files', fileRoutes);
router.use('/settings', settingsRoutes);

// Protected business routes
router.use(requireDbReady, requireAuth);

// Customers & Followups
router.get('/customers', crmCatalogCtrl.listCustomers);
router.get('/customers/:id', crmCatalogCtrl.getCustomer);
router.post('/customers', crmCatalogCtrl.createCustomer);
router.put('/customers/:id', crmCatalogCtrl.updateCustomer);

router.get('/followups', crmCatalogCtrl.listFollowups);
router.post('/followups', crmCatalogCtrl.createFollowup);
router.put('/followups/:id', crmCatalogCtrl.updateFollowup);

// Departments, Products & Printer Profiles
router.get('/departments', crmCatalogCtrl.listDepartments);
router.post('/departments', requireRole('Owner', 'Manager'), crmCatalogCtrl.createDepartment);
router.put('/departments/:id', requireRole('Owner', 'Manager'), crmCatalogCtrl.updateDepartment);

router.get('/products', crmCatalogCtrl.listProducts);
router.post('/products', requireRole('Owner', 'Manager'), crmCatalogCtrl.createProduct);
router.put('/products/:id', requireRole('Owner', 'Manager'), crmCatalogCtrl.updateProduct);

router.get('/printer-profiles', crmCatalogCtrl.listPrinterProfiles);
router.post('/printer-profiles', requireRole('Owner', 'Manager'), crmCatalogCtrl.createPrinterProfile);
router.put('/printer-profiles/:id', requireRole('Owner', 'Manager'), crmCatalogCtrl.updatePrinterProfile);

// Printing Cost Calculator
router.post('/calculator/calculate', crmCatalogCtrl.calculateCost);

// Quick Sales (POS)
router.get('/sales', opsCtrl.listSales);
router.get('/sales/:id', opsCtrl.getSale);
router.post('/sales', opsCtrl.createSale);
router.put('/sales/:id', opsCtrl.updateSale);

// Orders
router.get('/orders', opsCtrl.listOrders);
router.get('/orders/:id', opsCtrl.getOrder);
router.post('/orders', opsCtrl.createOrder);
router.put('/orders/:id', opsCtrl.updateOrder);
router.post('/orders/:id/usage', opsCtrl.recordOrderUsage);

// Payments & Customer Ledger
router.get('/payments/ledger', opsCtrl.listLedger);
router.post('/payments', opsCtrl.recordPayment);

// PDF Invoices (A4) & Thermal Receipts (80mm)
router.get('/invoices/:type/:id/pdf', opsCtrl.downloadA4Invoice);
router.get('/receipts/:type/:id/pdf', opsCtrl.downloadThermalReceipt);

// Inventory
router.get('/inventory', financeCtrl.listInventory);
router.post('/inventory', requireRole('Owner', 'Manager'), financeCtrl.createInventoryItem);
router.put('/inventory/:id', requireRole('Owner', 'Manager'), financeCtrl.updateInventoryItem);
router.post('/inventory/:id/movement', financeCtrl.recordInventoryMovement);
router.get('/inventory/transactions', financeCtrl.listInventoryTransactions);

// Suppliers & Purchases
router.get('/suppliers', financeCtrl.listSuppliers);
router.post('/suppliers', requireRole('Owner', 'Manager'), financeCtrl.createSupplier);
router.put('/suppliers/:id', requireRole('Owner', 'Manager'), financeCtrl.updateSupplier);
router.post('/suppliers/:id/pay', requireRole('Owner', 'Manager'), financeCtrl.paySupplier);

router.get('/purchases', financeCtrl.listPurchases);
router.post('/purchases', requireRole('Owner', 'Manager'), financeCtrl.createPurchase);

// Expenses
router.get('/expense-categories', financeCtrl.listExpenseCategories);
router.post('/expense-categories', requireRole('Owner', 'Manager'), financeCtrl.createExpenseCategory);
router.get('/expenses', financeCtrl.listExpenses);
router.post('/expenses', financeCtrl.createExpense);
router.delete('/expenses/:id', requireRole('Owner', 'Manager'), financeCtrl.deleteExpense);

// Cashbook
router.get('/cashbook', financeCtrl.getCashbook);
router.post('/cashbook', financeCtrl.createCashbookEntry);

// Quality & Reprints
router.get('/quality-logs', financeCtrl.listQualityLogs);
router.post('/quality-logs', financeCtrl.createQualityLog);

// Reports & Dashboard
router.get('/reports/dashboard', repCtrl.getDashboard);
router.get('/reports/daily', repCtrl.getDailyReport);
router.get('/reports/monthly', repCtrl.getMonthlyReport);
router.get('/reports/export', repCtrl.exportReport);

// Backups & Restore (Owner-only)
router.get('/backups', requireRole('Owner'), repCtrl.listBackups);
router.post('/backups', requireRole('Owner'), repCtrl.createBackup);
router.post('/backups/restore', requireRole('Owner'), backupZipUpload.single('backup'), repCtrl.restoreBackup);

export default router;
