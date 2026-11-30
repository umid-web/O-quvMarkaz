import fontData from './fonts/NotoSans-Regular.ttf?inline';
import { createTablePdf } from './pdfDocument';
import { logActivity } from '../activity/activityStore';

export const downloadPdf = (filename, rows) => {
  const pdfFilename = filename.replace(/\.[^.]+$/, '') + '.pdf';
  const doc = createTablePdf(pdfFilename, rows, fontData.slice(fontData.indexOf(',') + 1));
  doc.save(pdfFilename);
  logActivity({
    module: 'system', action: 'export', title: `Eksport: ${pdfFilename}`,
    entityName: pdfFilename, meta: { Qatorlar: Math.max(0, rows.length - 1) },
  });
};
