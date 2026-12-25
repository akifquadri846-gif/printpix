import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getDashboardAndReportData } from '../services/reportService.ts';
import { round2 } from '../utils/helpers.ts';

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function generateFinancialCsv(params: {
  preset?: string;
  startDate?: string;
  endDate?: string;
}): Promise<{ content: string; filename: string }> {
  const data = await getDashboardAndReportData(params);
  const k = data.kpis;
  const rows: string[][] = [
    ['PRINTPIX STUDIOS - Financial Report'],
    ['Period', `${data.range.startDate} to ${data.range.endDate}`],
    [],
    ['Metric', 'Amount / Count', 'Classification'],
    ['Total Sales (POS + Non-Cancelled Orders)', k.total_sales.toFixed(2), 'Estimated / Operational'],
    ['Finalized Revenue (POS + Delivered Orders)', k.finalized_revenue.toFixed(2), 'Finalized Accounting'],
    ['Actual Collections (Cash + UPI + Bank + Other)', k.actual_collections.toFixed(2), 'Cash Basis'],
    ['Cash Received', k.cash_received.toFixed(2), 'Cash Basis'],
    ['UPI Received', k.upi_received.toFixed(2), 'Cash Basis'],
    ['Bank Received', k.bank_received.toFixed(2), 'Cash Basis'],
    ['Variable Costs (COGS + Variable Expenses + Reprints)', k.variable_costs_total.toFixed(2), 'Operational'],
    ['Gross Contribution (Revenue - Variable Costs)', k.gross_contribution.toFixed(2), 'Estimated'],
    ['Fixed Operating Expenses', k.fixed_expenses.toFixed(2), 'Fixed Cost'],
    ['Estimated Operating Result', k.estimated_operating_result.toFixed(2), 'Estimated'],
    ['Finalized Gross Contribution', k.finalized_gross_contribution.toFixed(2), 'Finalized Accounting'],
    ['Finalized Operating Result', k.finalized_operating_result.toFixed(2), 'Finalized Accounting'],
    ['Pending Customer Payments', k.pending_customer_payments.toFixed(2), 'Receivables'],
    ['Current Inventory Asset Value', k.inventory_value.toFixed(2), 'Asset'],
    [],
    ['Department Revenue', 'Revenue (INR)', ''],
    ...data.charts.departmentRevenue.map((d) => [String(d.department_name), round2(d.revenue).toFixed(2), '']),
    [],
    ['Expense Category', 'Nature', 'Amount (INR)'],
    ...data.charts.expensesByCategory.map((e) => [String(e.category_name), String(e.cost_nature), round2(e.total).toFixed(2)]),
  ];

  const content = rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const filename = `PRINTPIX_Report_${data.range.startDate}_to_${data.range.endDate}.csv`;
  return { content, filename };
}

export async function generateFinancialExcel(params: {
  preset?: string;
  startDate?: string;
  endDate?: string;
}): Promise<{ buffer: Buffer; filename: string }> {
  const data = await getDashboardAndReportData(params);
  const k = data.kpis;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'PRINTPIX STUDIOS';
  wb.created = new Date();

  const summary = wb.addWorksheet('Financial Summary');
  summary.columns = [
    { header: 'Metric', key: 'metric', width: 46 },
    { header: 'Value (INR / Count)', key: 'value', width: 22 },
    { header: 'Basis', key: 'basis', width: 24 },
  ];

  summary.addRows([
    { metric: `Reporting Period: ${data.range.startDate} to ${data.range.endDate}`, value: '', basis: '' },
    { metric: 'Total Sales (POS + All Active Orders)', value: k.total_sales, basis: 'Estimated / Operational' },
    { metric: 'Finalized Revenue (POS + Delivered Orders)', value: k.finalized_revenue, basis: 'Finalized Accounting' },
    { metric: 'Actual Collections Received', value: k.actual_collections, basis: 'Cash Basis' },
    { metric: 'Cash Received', value: k.cash_received, basis: 'Cash Basis' },
    { metric: 'UPI Received', value: k.upi_received, basis: 'Cash Basis' },
    { metric: 'Bank Received', value: k.bank_received, basis: 'Cash Basis' },
    { metric: 'Variable Costs Total', value: k.variable_costs_total, basis: 'Variable Costs' },
    { metric: 'Gross Contribution (Estimated)', value: k.gross_contribution, basis: 'Estimated' },
    { metric: 'Fixed Operating Expenses', value: k.fixed_expenses, basis: 'Fixed Costs' },
    { metric: 'Estimated Operating Result', value: k.estimated_operating_result, basis: 'Estimated' },
    { metric: 'Finalized Gross Contribution', value: k.finalized_gross_contribution, basis: 'Finalized Accounting' },
    { metric: 'Finalized Operating Result', value: k.finalized_operating_result, basis: 'Finalized Accounting' },
    { metric: 'Pending Customer Receivables', value: k.pending_customer_payments, basis: 'Balance Sheet' },
    { metric: 'Inventory Asset Value', value: k.inventory_value, basis: 'Balance Sheet' },
  ]);

  summary.getRow(1).font = { bold: true };

  const deptSheet = wb.addWorksheet('Department Revenue');
  deptSheet.columns = [
    { header: 'Department', key: 'department_name', width: 30 },
    { header: 'Revenue (INR)', key: 'revenue', width: 20 },
  ];
  deptSheet.addRows(data.charts.departmentRevenue.map((d) => ({ department_name: d.department_name, revenue: round2(d.revenue) })));
  deptSheet.getRow(1).font = { bold: true };

  const expSheet = wb.addWorksheet('Expenses');
  expSheet.columns = [
    { header: 'Category', key: 'category_name', width: 30 },
    { header: 'Nature', key: 'cost_nature', width: 16 },
    { header: 'Amount (INR)', key: 'total', width: 20 },
  ];
  expSheet.addRows(data.charts.expensesByCategory.map((e) => ({
    category_name: e.category_name,
    cost_nature: e.cost_nature,
    total: round2(e.total),
  })));
  expSheet.getRow(1).font = { bold: true };

  const arrayBuffer = await wb.xlsx.writeBuffer();
  const filename = `PRINTPIX_Report_${data.range.startDate}_to_${data.range.endDate}.xlsx`;
  return { buffer: Buffer.from(arrayBuffer), filename };
}

export async function generateFinancialPdf(params: {
  preset?: string;
  startDate?: string;
  endDate?: string;
}): Promise<{ buffer: Buffer; filename: string }> {
  const data = await getDashboardAndReportData(params);
  const k = data.kpis;

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(42, 42, 511, 64).fill('#0F213E');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text('PRINTPIX STUDIOS — FINANCIAL REPORT', 56, 56);
    doc.font('Helvetica').fontSize(10).fillColor('#CBD5E1').text(`Period: ${data.range.startDate} to ${data.range.endDate}`, 56, 78);

    let y = 126;
    const drawRow = (label: string, value: string, tag: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor('#0F172A');
      doc.text(label, 46, y, { width: 270 });
      doc.text(tag, 320, y, { width: 110 });
      doc.text(value, 435, y, { width: 112, align: 'right' });
      y += 18;
      doc.moveTo(42, y - 3).lineTo(553, y - 3).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
    };

    const rs = (n: number) => `Rs. ${round2(n).toFixed(2)}`;
    drawRow('Total Sales (POS + Active Orders)', rs(k.total_sales), 'Operational', true);
    drawRow('Finalized Revenue (POS + Delivered Orders)', rs(k.finalized_revenue), 'Finalized', true);
    drawRow('Actual Collections (Cash + UPI + Bank)', rs(k.actual_collections), 'Cash Basis');
    drawRow('  Cash / UPI / Bank', `${rs(k.cash_received)} / ${rs(k.upi_received)} / ${rs(k.bank_received)}`, 'Breakdown');
    drawRow('Variable Costs (COGS + Variable Exp)', rs(k.variable_costs_total), 'Variable');
    drawRow('Gross Contribution (Estimated)', rs(k.gross_contribution), 'Estimated', true);
    drawRow('Fixed Operating Expenses', rs(k.fixed_expenses), 'Fixed');
    drawRow('Estimated Operating Result', rs(k.estimated_operating_result), 'Estimated', true);
    drawRow('Finalized Operating Result', rs(k.finalized_operating_result), 'Finalized', true);
    drawRow('Pending Customer Receivables', rs(k.pending_customer_payments), 'Receivable');
    drawRow('Current Inventory Value', rs(k.inventory_value), 'Asset');

    y += 16;
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F213E').text('Department-Wise Revenue', 42, y);
    y += 18;
    for (const d of data.charts.departmentRevenue) {
      drawRow(String(d.department_name), rs(Number(d.revenue)), 'Department');
    }

    doc.end();
  });

  const filename = `PRINTPIX_Report_${data.range.startDate}_to_${data.range.endDate}.pdf`;
  return { buffer, filename };
}
