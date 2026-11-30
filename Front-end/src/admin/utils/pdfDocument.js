import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';

export function createTablePdf(filename, rows, fontBase64) {
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const doc = new jsPDF({ orientation: columns > 5 ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  doc.addFileToVFS('NotoSans.ttf', fontBase64);
  doc.addFont('NotoSans.ttf', 'NotoSans', 'normal');
  doc.setFont('NotoSans');
  const title = filename.replace(/\.[^.]+$/, '').replaceAll(/[-_]/g, ' ');
  doc.setProperties({ title, author: 'EduControl Pro' });
  doc.setFontSize(16);
  doc.text('EduControl Pro', 14, 18);
  doc.setFontSize(11);
  doc.text(doc.splitTextToSize(title, doc.internal.pageSize.getWidth() - 28), 14, 26);
  const titleHeight = doc.splitTextToSize(title, doc.internal.pageSize.getWidth() - 28).length * 5;
  const normalize = (row) => Array.from({ length: columns }, (_, index) => String(row[index] ?? ''));
  autoTable(doc, {
    head: rows.length ? [normalize(rows[0])] : [],
    body: rows.slice(1).map(normalize),
    startY: 30 + titleHeight,
    margin: { top: 14, right: 14, bottom: 18, left: 14 },
    styles: { font: 'NotoSans', fontStyle: 'normal', fontSize: columns > 9 ? 7 : 9, cellPadding: 2, overflow: 'linebreak' },
    headStyles: { fillColor: [35, 55, 95], fontStyle: 'normal' },
    alternateRowStyles: { fillColor: [244, 247, 251] },
    rowPageBreak: 'avoid',
    showHead: 'everyPage',
  });
  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page += 1) {
    doc.setPage(page);
    doc.setFont('NotoSans');
    doc.setFontSize(8);
    doc.setTextColor(90);
    doc.text(`${page} / ${total}`, doc.internal.pageSize.getWidth() - 14, doc.internal.pageSize.getHeight() - 8, { align: 'right' });
  }
  return doc;
}
