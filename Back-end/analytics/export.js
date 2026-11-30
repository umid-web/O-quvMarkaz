import { readFileSync } from 'node:fs';
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { can } from '../permissions.js';
import { fail } from '../http.js';
import { buildAnalytics } from './service.js';

const unavailable = 'Ma’lumot mavjud emas';
const money = new Intl.NumberFormat('uz-UZ', { maximumFractionDigits: 2 });
let font;
export const formats = {
  pdf: 'application/pdf',
  excel: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function displayValue(value, format) {
  if (value === null || value === undefined || value === '') return unavailable;
  if (format === 'money') return `${money.format(value)} UZS`;
  if (format === 'percent') return `${value}%`;
  return String(value);
}

const dashboard = (data) => ({
  id: 'Dashboard', title: 'Umumiy ko‘rsatkichlar', columns: ['Ko‘rsatkich', 'Natija'],
  rows: data.metrics.map(([label, value]) => [label, value]),
  formats: { byRow: data.metrics.map(([, , format]) => format) }, sums: [],
});
const formatOf = (table, row, column) => column === 1 && table.formats.byRow ? table.formats.byRow[row] : table.formats[column];
const tablesFor = (data) => [...(data.metrics.length ? [dashboard(data)] : []), ...data.tables];
const moneyFormat = (value) => Number.isInteger(value) ? '#,##0" UZS"' : '#,##0.00" UZS"';

function addChart(doc, data, y) {
  const candidates = ['Monthly', 'AttendanceTrend', 'KPI', 'CourseIncome', 'Groups', 'Teachers'];
  const counts = data.metrics.filter(([, value, format]) => Number.isFinite(value) && !format).map(([label, value]) => [label, value]);
  const table = candidates.map((id) => data.tables.find((item) => item.id === id))
    .find((item) => item?.rows.some((row) => row.some((value) => typeof value === 'number')))
    ?? (counts.length ? { title: 'Asosiy ko‘rsatkichlar', columns: ['Ko‘rsatkich', 'Soni'], rows: counts, formats: {} } : null);
  if (!table) return y;
  const firstNumeric = table.columns.findIndex((_, index) => index > 0 && table.rows.some((row) => Number.isFinite(row[index])));
  const rows = table.rows.filter((row) => Number.isFinite(row[firstNumeric])).slice(-6);
  const scale = Math.max(1, ...rows.map((row) => Math.abs(row[firstNumeric])));
  doc.setFontSize(10);
  doc.text(`${table.title} · ${table.columns[firstNumeric]}`, 14, y);
  rows.forEach((row, i) => {
    const top = y + 5 + i * 6;
    const label = String(row[0]).slice(0, 24);
    doc.setFontSize(8);
    doc.text(label, 14, top + 3);
    doc.setFillColor(42, 110, 123);
    doc.rect(62, top, Math.abs(row[firstNumeric]) / scale * 95, 3, 'F');
    doc.text(displayValue(row[firstNumeric], table.formats[firstNumeric]), 162, top + 3);
  });
  return y + 9 + rows.length * 6;
}

export function createAnalyticsPdf(data) {
  font ??= readFileSync(new URL('../../Front-end/src/admin/utils/fonts/NotoSans-Regular.ttf', import.meta.url)).toString('base64');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS('NotoSans.ttf', font);
  doc.addFont('NotoSans.ttf', 'Noto', 'normal');
  doc.setFont('Noto');
  doc.setProperties({ title: data.title, author: 'EduControl Pro' });
  doc.setFillColor(24, 49, 71);
  doc.rect(0, 0, 297, 37, 'F');
  doc.setTextColor(255);
  doc.setFontSize(12);
  doc.text('EduControl Pro', 14, 12);
  doc.setFontSize(18);
  doc.text(data.title, 14, 22);
  doc.setFontSize(9);
  doc.text(data.subtitle ?? `Davr ${data.from} — ${data.to}     ·     Tuzilgan sana ${data.created}`, 14, 31);
  doc.setTextColor(24, 49, 71);
  let y = addChart(doc, data, 46);
  for (const section of tablesFor(data)) {
    if (y > 175) { doc.addPage(); y = 16; }
    doc.setFontSize(11);
    doc.text(section.title, 14, y);
    autoTable(doc, {
      head: [section.columns],
      body: section.rows.length ? section.rows.map((row, i) => row.map((value, j) => displayValue(value, formatOf(section, i, j)))) : [[unavailable]],
      startY: y + 4, margin: { top: 13, left: 14, right: 14, bottom: 18 },
      styles: { font: 'Noto', fontStyle: 'normal', fontSize: 8, overflow: 'linebreak' },
      headStyles: { fillColor: [34, 76, 95], fontStyle: 'normal' },
      alternateRowStyles: { fillColor: [239, 246, 247] },
      rowPageBreak: 'avoid',
    });
    y = doc.lastAutoTable.finalY + 10;
  }
  for (const note of data.notes) {
    doc.setFontSize(8);
    const lines = doc.splitTextToSize(note, 265);
    if (y + lines.length * 4 > 188) { doc.addPage(); y = 16; }
    doc.text(lines, 14, y);
    y += lines.length * 4 + 2;
  }
  for (let page = 1; page <= doc.getNumberOfPages(); page += 1) {
    doc.setPage(page);
    doc.setFont('Noto');
    doc.setFontSize(8);
    doc.setTextColor(65, 87, 105);
    doc.text('EduControl Pro · Hisobot', 14, 200);
    doc.text(`${page} / ${doc.getNumberOfPages()}`, 283, 200, { align: 'right' });
  }
  return Buffer.from(doc.output('arraybuffer'));
}

export async function createAnalyticsExcel(data) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'EduControl Pro';
  const notes = { id: 'Notes', title: 'Izohlar', columns: ['Izoh'], rows: data.notes.map((note) => [note]), formats: {}, sums: [] };
  for (const section of [...tablesFor(data), notes]) {
    const sheet = workbook.addWorksheet(section.id, { views: [{ state: 'frozen', ySplit: 4 }] });
    sheet.addRow([`EduControl Pro · ${data.title}`]);
    sheet.addRow([`Davr ${data.from} — ${data.to} · Tuzilgan sana ${data.created}`]);
    sheet.addRow([section.title]);
    sheet.addRow(section.columns);
    if (section.columns.length > 1) for (const row of [1, 2, 3]) sheet.mergeCells(row, 1, row, section.columns.length);
    sheet.getRow(1).font = { bold: true, size: 14, color: { argb: 'FF183147' } };
    sheet.getRow(4).height = 30;
    sheet.getRow(4).eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF224C5F' } };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    sheet.columns.forEach((column, j) => {
      column.width = section.id === 'Notes' ? 100
        : section.id === 'Dashboard' ? [48, 25][j] : Math.max(18, Math.min(38, (section.columns[j]?.length || 10) + 7));
    });
    for (const [i, values] of section.rows.entries()) {
      const row = sheet.addRow(values.map((value, j) => {
        if (value === null || value === undefined) return unavailable;
        const format = formatOf(section, i, j);
        if (format === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00Z`);
        if (format === 'percent' && typeof value === 'number') return value / 100;
        return value;
      }));
      row.eachCell((cell, col) => {
        cell.alignment = { vertical: 'top', wrapText: true };
        cell.border = { bottom: { style: 'hair', color: { argb: 'FFD2E3EA' } } };
        const format = formatOf(section, i, col - 1);
        if (format === 'date') cell.numFmt = 'yyyy-mm-dd';
        if (format === 'percent') cell.numFmt = '0.0%';
        if (format === 'money') cell.numFmt = moneyFormat(values[col - 1]);
      });
      if (section.id === 'Notes') row.height = Math.max(17, 17 * Math.ceil(String(values[0]).length / 90));
    }
    if (section.rows.length) {
      const end = 4 + section.rows.length;
      sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: end, column: section.columns.length } };
      if (section.sums.length) {
        const totals = sheet.addRow(['Jami']);
        totals.font = { bold: true };
        for (const column of section.sums) {
          const letter = sheet.getColumn(column + 1).letter;
          const cell = totals.getCell(column + 1);
          const result = section.rows.reduce((sum, row) => sum + (Number(row[column]) || 0), 0);
          cell.value = { formula: `SUM(${letter}5:${letter}${end})`, result };
          if (section.formats[column] === 'money') cell.numFmt = moneyFormat(result);
        }
      }
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

let jobs = 0;
export async function prepareExport(current, type, format, input) {
  if (!Object.hasOwn(formats, format)) throw fail(400, 'invalid_format', 'PDF yoki Excel formatini tanlang.');
  const permitted = () => {
    const account = current();
    if (!account?.active || !can(account, 'reports', 'export')) throw fail(403, 'forbidden', 'Hisobotni eksport qilish huquqi yo‘q.');
    return account;
  };
  if (jobs >= 2) throw fail(503, 'export_busy', 'Eksport band. Birozdan so‘ng qayta urining.');
  jobs += 1;
  try {
    const account = permitted();
    const now = new Date();
    const data = buildAnalytics(account, type, input, now);
    if (data.tables.reduce((sum, section) => sum + section.rows.length, 0) > 2000) {
      throw fail(413, 'export_limit', 'Hisobot 2 000 qatordan oshdi. Davr yoki filtrlarni toraytiring.');
    }
    const snapshot = (report) => JSON.stringify([report.metrics, report.tables, report.notes]);
    const before = snapshot(data);
    const buffer = format === 'pdf' ? createAnalyticsPdf(data) : await createAnalyticsExcel(data);
    const fresh = permitted();
    if (fresh.id !== account.id || before !== snapshot(buildAnalytics(fresh, type, input, now))) {
      throw fail(409, 'export_changed', 'Hisobot ma’lumotlari o‘zgardi. Eksportni takrorlang.');
    }
    if (buffer.length > 15 * 1024 * 1024) throw fail(413, 'export_limit', 'Fayl juda katta. Davr yoki filtrlarni toraytiring.');
    return { buffer, mime: formats[format], filename: `educontrol-${type}-${data.from}-${data.to}.${format === 'excel' ? 'xlsx' : 'pdf'}` };
  } finally {
    jobs -= 1;
  }
}
