import { spreadsheetCsv } from '../../activity-saas-backend/src/common/csv';

export function downloadCsv(filename: string, rows: readonly (readonly unknown[])[]) {
  const blob = new Blob([spreadsheetCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
