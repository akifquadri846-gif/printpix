import { RowDataPacket } from 'mysql2/promise';
import { query } from '../database/mysql.ts';
import { getIstDateString, round2 } from '../utils/helpers.ts';

export type DatePreset = 'today' | 'yesterday' | 'last7days' | 'this_month' | 'previous_month' | 'custom';

export function resolveDateRange(preset: string, customStart?: string, customEnd?: string): {
  startDate: string;
  endDate: string;
  preset: DatePreset;
} {
  const todayStr = getIstDateString();
  const [y, m, d] = todayStr.split('-').map(Number);
  const utcToday = new Date(Date.UTC(y, m - 1, d));

  const fmt = (dt: Date) => dt.toISOString().slice(0, 10);

  switch (preset) {
    case 'yesterday': {
      const yest = new Date(utcToday);
      yest.setUTCDate(yest.getUTCDate() - 1);
      const s = fmt(yest);
      return { startDate: s, endDate: s, preset: 'yesterday' };
    }
    case 'last7days': {
      const start = new Date(utcToday);
      start.setUTCDate(start.getUTCDate() - 6);
      return { startDate: fmt(start), endDate: todayStr, preset: 'last7days' };
    }
    case 'this_month': {
      const start = `${todayStr.slice(0, 7)}-01`;
      return { startDate: start, endDate: todayStr, preset: 'this_month' };
    }
    case 'previous_month': {
      const firstThisMonth = new Date(Date.UTC(y, m - 1, 1));
      const lastPrevMonth = new Date(firstThisMonth);
      lastPrevMonth.setUTCDate(0);
      const firstPrevMonth = new Date(Date.UTC(lastPrevMonth.getUTCFullYear(), lastPrevMonth.getUTCMonth(), 1));
      return { startDate: fmt(firstPrevMonth), endDate: fmt(lastPrevMonth), preset: 'previous_month' };
    }
    case 'custom': {
      const s = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? customStart : todayStr;
      const e = customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : s;
      return { startDate: s <= e ? s : e, endDate: s <= e ? e : s, preset: 'custom' };
    }
    default:
      return { startDate: todayStr, endDate: todayStr, preset: 'today' };
  }
}

export async function getDashboardAndReportData(params: {
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const range = resolveDateRange(params.preset || 'today', params.startDate, params.endDate);
  const { startDate, endDate } = range;

  // 1. Sales & Orders Revenue in period
  const [posAgg] = await query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(total_amount), 0) AS pos_revenue,
            COALESCE(SUM(total_variable_cost), 0) AS pos_var_cost
     FROM sales
     WHERE DATE(sale_date) >= ? AND DATE(sale_date) <= ?`,
    [startDate, endDate]
  );

  const [orderRevAgg] = await query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(total_quotation), 0) AS order_revenue,
            COALESCE(SUM(estimated_variable_cost), 0) AS order_var_cost,
            COALESCE(SUM(CASE WHEN status = 'Delivered' THEN total_quotation ELSE 0 END), 0) AS delivered_revenue,
            COALESCE(SUM(CASE WHEN status = 'Delivered' THEN estimated_variable_cost ELSE 0 END), 0) AS delivered_var_cost
     FROM orders
     WHERE status <> 'Cancelled' AND order_date >= ? AND order_date <= ?`,
    [startDate, endDate]
  );

  // 2. Actual Collections by payment mode
  const [payAgg] = await query<RowDataPacket[]>(
    `SELECT
       COALESCE(SUM(amount), 0) AS actual_collections,
       COALESCE(SUM(CASE WHEN payment_mode = 'Cash' THEN amount ELSE 0 END), 0) AS cash_received,
       COALESCE(SUM(CASE WHEN payment_mode = 'UPI' THEN amount ELSE 0 END), 0) AS upi_received,
       COALESCE(SUM(CASE WHEN payment_mode = 'Bank' THEN amount ELSE 0 END), 0) AS bank_received,
       COALESCE(SUM(CASE WHEN payment_mode = 'Other' THEN amount ELSE 0 END), 0) AS other_received
     FROM payments
     WHERE DATE(payment_date) >= ? AND DATE(payment_date) <= ?`,
    [startDate, endDate]
  );

  // 3. Expenses split Fixed vs Variable
  const [expAgg] = await query<RowDataPacket[]>(
    `SELECT
       COALESCE(SUM(amount), 0) AS total_expenses,
       COALESCE(SUM(CASE WHEN cost_nature = 'Variable' THEN amount ELSE 0 END), 0) AS variable_expenses,
       COALESCE(SUM(CASE WHEN cost_nature = 'Fixed' THEN amount ELSE 0 END), 0) AS fixed_expenses
     FROM expenses
     WHERE expense_date >= ? AND expense_date <= ?`,
    [startDate, endDate]
  );

  // 4. Quality / Reprint additional cost
  const [qualAgg] = await query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(additional_cost), 0) AS reprint_cost
     FROM quality_logs
     WHERE log_date >= ? AND log_date <= ?`,
    [startDate, endDate]
  );

  const totalSales = round2(Number(posAgg?.pos_revenue || 0) + Number(orderRevAgg?.order_revenue || 0));
  const finalizedRevenue = round2(Number(posAgg?.pos_revenue || 0) + Number(orderRevAgg?.delivered_revenue || 0));

  const variableCostsEstimated = round2(
    Number(posAgg?.pos_var_cost || 0) +
      Number(orderRevAgg?.order_var_cost || 0) +
      Number(expAgg?.variable_expenses || 0) +
      Number(qualAgg?.reprint_cost || 0)
  );
  const variableCostsFinalized = round2(
    Number(posAgg?.pos_var_cost || 0) +
      Number(orderRevAgg?.delivered_var_cost || 0) +
      Number(expAgg?.variable_expenses || 0) +
      Number(qualAgg?.reprint_cost || 0)
  );

  const fixedExpenses = round2(Number(expAgg?.fixed_expenses || 0));
  const grossContribution = round2(totalSales - variableCostsEstimated);
  const estimatedOperatingResult = round2(grossContribution - fixedExpenses);

  const finalizedGrossContribution = round2(finalizedRevenue - variableCostsFinalized);
  const finalizedOperatingResult = round2(finalizedGrossContribution - fixedExpenses);

  // 5. Pending customer payments (current global outstanding)
  const [pendingPayAgg] = await query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(pending_balance), 0) AS pending_customer_payments FROM customers`
  );

  // 6. Order counts (period & active status)
  const [orderCountAgg] = await query<RowDataPacket[]>(
    `SELECT
       COUNT(*) AS total_orders,
       SUM(CASE WHEN status = 'Delivered' THEN 1 ELSE 0 END) AS completed_orders,
       SUM(CASE WHEN status NOT IN ('Delivered', 'Cancelled') THEN 1 ELSE 0 END) AS pending_orders
     FROM orders
     WHERE order_date >= ? AND order_date <= ?`,
    [startDate, endDate]
  );

  // 7. Customer metrics
  const [custAgg] = await query<RowDataPacket[]>(
    `SELECT
       (SELECT COUNT(*) FROM customers WHERE registration_date >= ? AND registration_date <= ?) AS new_customers,
       (SELECT COUNT(*) FROM customers WHERE total_orders >= 2) AS repeat_customers,
       (SELECT COUNT(*) FROM customers) AS total_customers`,
    [startDate, endDate]
  );

  // 8. Inventory alerts & valuation
  const lowStockItems = await query<RowDataPacket[]>(
    `SELECT id, item_code, name, category, unit, closing_stock, reorder_level
     FROM inventory_items
     WHERE closing_stock <= reorder_level
     ORDER BY (closing_stock / GREATEST(reorder_level, 1)) ASC
     LIMIT 20`
  );
  const [invValAgg] = await query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(closing_stock * unit_cost), 0) AS inventory_value FROM inventory_items`
  );

  // 9. Chart 1: Daily sales (last 14 days ending on endDate, zero-filled)
  const rawDailySales = await query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(dt, '%Y-%m-%d') AS dt,
       COALESCE(SUM(pos_amt), 0) + COALESCE(SUM(ord_amt), 0) AS total_sales,
       COALESCE(SUM(pay_amt), 0) AS collections
     FROM (
       SELECT DATE(sale_date) AS dt, SUM(total_amount) AS pos_amt, 0 AS ord_amt, 0 AS pay_amt
       FROM sales WHERE DATE(sale_date) BETWEEN DATE_SUB(?, INTERVAL 13 DAY) AND ? GROUP BY DATE(sale_date)
       UNION ALL
       SELECT order_date AS dt, 0 AS pos_amt, SUM(total_quotation) AS ord_amt, 0 AS pay_amt
       FROM orders WHERE status <> 'Cancelled' AND order_date BETWEEN DATE_SUB(?, INTERVAL 13 DAY) AND ? GROUP BY order_date
       UNION ALL
       SELECT DATE(payment_date) AS dt, 0 AS pos_amt, 0 AS ord_amt, SUM(amount) AS pay_amt
       FROM payments WHERE DATE(payment_date) BETWEEN DATE_SUB(?, INTERVAL 13 DAY) AND ? GROUP BY DATE(payment_date)
     ) d
     GROUP BY DATE_FORMAT(dt, '%Y-%m-%d')
     ORDER BY dt ASC`,
    [endDate, endDate, endDate, endDate, endDate, endDate]
  );

  const dailyMap = new Map<string, { total_sales: number; collections: number }>();
  for (const r of rawDailySales) {
    dailyMap.set(String(r.dt).slice(0, 10), {
      total_sales: round2(r.total_sales),
      collections: round2(r.collections),
    });
  }
  const [endY, endM, endD] = endDate.split('-').map(Number);
  const dailySales: { dt: string; total_sales: number; collections: number }[] = [];
  for (let offset = 13; offset >= 0; offset--) {
    const dtObj = new Date(Date.UTC(endY, endM - 1, endD - offset));
    const dtKey = dtObj.toISOString().slice(0, 10);
    const hit = dailyMap.get(dtKey);
    dailySales.push({
      dt: dtKey,
      total_sales: hit?.total_sales ?? 0,
      collections: hit?.collections ?? 0,
    });
  }

  // 10. Chart 2 & 3: Monthly Sales & Monthly Profit (last 6 months)
  const monthlySeries = await query<RowDataPacket[]>(
    `SELECT ym,
       COALESCE(SUM(rev), 0) AS revenue,
       COALESCE(SUM(cost), 0) AS costs,
       COALESCE(SUM(rev), 0) - COALESCE(SUM(cost), 0) AS profit
     FROM (
       SELECT DATE_FORMAT(sale_date, '%Y-%m') AS ym, SUM(total_amount) AS rev, SUM(total_variable_cost) AS cost
       FROM sales WHERE sale_date >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH) GROUP BY DATE_FORMAT(sale_date, '%Y-%m')
       UNION ALL
       SELECT DATE_FORMAT(order_date, '%Y-%m') AS ym, SUM(total_quotation) AS rev, SUM(estimated_variable_cost) AS cost
       FROM orders WHERE status <> 'Cancelled' AND order_date >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH) GROUP BY DATE_FORMAT(order_date, '%Y-%m')
       UNION ALL
       SELECT DATE_FORMAT(expense_date, '%Y-%m') AS ym, 0 AS rev, SUM(amount) AS cost
       FROM expenses WHERE expense_date >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH) GROUP BY DATE_FORMAT(expense_date, '%Y-%m')
     ) m
     GROUP BY ym
     ORDER BY ym ASC`
  );

  // 11. Chart 4: Expenses by Category (in selected period)
  const expensesByCategory = await query<RowDataPacket[]>(
    `SELECT ec.name AS category_name, ec.cost_nature, COALESCE(SUM(e.amount), 0) AS total
     FROM expenses e
     JOIN expense_categories ec ON ec.id = e.category_id
     WHERE e.expense_date >= ? AND e.expense_date <= ?
     GROUP BY ec.id, ec.name, ec.cost_nature
     ORDER BY total DESC`,
    [startDate, endDate]
  );

  // 12. Chart 5: Department-wise Revenue (in selected period)
  const departmentRevenue = await query<RowDataPacket[]>(
    `SELECT d.name AS department_name,
       COALESCE(SUM(src.rev), 0) AS revenue
     FROM departments d
     LEFT JOIN (
       SELECT si.department_id, si.line_total AS rev
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE DATE(s.sale_date) >= ? AND DATE(s.sale_date) <= ?
       UNION ALL
       SELECT o.department_id, o.total_quotation AS rev
       FROM orders o
       WHERE o.status <> 'Cancelled' AND o.order_date >= ? AND o.order_date <= ?
     ) src ON src.department_id = d.id
     GROUP BY d.id, d.name
     ORDER BY d.sort_order ASC`,
    [startDate, endDate, startDate, endDate]
  );

  // 13. Chart 6: Payment Methods Breakdown (in selected period)
  const paymentMethods = [
    { mode: 'Cash', amount: round2(payAgg?.cash_received || 0) },
    { mode: 'UPI', amount: round2(payAgg?.upi_received || 0) },
    { mode: 'Bank', amount: round2(payAgg?.bank_received || 0) },
    { mode: 'Other', amount: round2(payAgg?.other_received || 0) },
  ];

  // 14. Chart 7: Customer Growth (last 6 months)
  const customerGrowth = await query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(registration_date, '%Y-%m') AS ym, COUNT(*) AS new_customers
     FROM customers
     WHERE registration_date >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
     GROUP BY DATE_FORMAT(registration_date, '%Y-%m')
     ORDER BY ym ASC`
  );

  return {
    range,
    kpis: {
      total_sales: totalSales,
      actual_collections: round2(payAgg?.actual_collections || 0),
      cash_received: round2(payAgg?.cash_received || 0),
      upi_received: round2(payAgg?.upi_received || 0),
      bank_received: round2(payAgg?.bank_received || 0),
      other_received: round2(payAgg?.other_received || 0),
      total_expenses: round2(expAgg?.total_expenses || 0),
      variable_expenses: round2(expAgg?.variable_expenses || 0),
      fixed_expenses: fixedExpenses,
      variable_costs_total: variableCostsEstimated,
      gross_contribution: grossContribution,
      estimated_operating_result: estimatedOperatingResult,
      finalized_revenue: finalizedRevenue,
      finalized_gross_contribution: finalizedGrossContribution,
      finalized_operating_result: finalizedOperatingResult,
      pending_customer_payments: round2(pendingPayAgg?.pending_customer_payments || 0),
      inventory_value: round2(invValAgg?.inventory_value || 0),
      total_orders: Number(orderCountAgg?.total_orders || 0),
      completed_orders: Number(orderCountAgg?.completed_orders || 0),
      pending_orders: Number(orderCountAgg?.pending_orders || 0),
      new_customers: Number(custAgg?.new_customers || 0),
      repeat_customers: Number(custAgg?.repeat_customers || 0),
      total_customers: Number(custAgg?.total_customers || 0),
      inventory_alert_count: lowStockItems.length,
    },
    lowStockItems,
    charts: {
      dailySales,
      monthlySeries,
      expensesByCategory,
      departmentRevenue,
      paymentMethods,
      customerGrowth,
    },
  };
}
