import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

// Use a stable id tie-breaker in every query. Skip only the previously emitted cursor.
export async function* reportPages<T extends { id: string }>(
  query: (page: { take: number; cursor?: { id: string }; skip?: number }) => Promise<T[]>, take = 500
) {
  let id: string | undefined;
  for (;;) {
    const rows = await query(id ? { take, cursor: { id }, skip: 1 } : { take });
    yield* rows;
    if (rows.length < take) break;
    const next = rows[rows.length - 1].id;
    if (!next || next === id) throw new Error('Report cursor did not advance');
    id = next;
  }
}

export async function reportPdf(report: { name: string; createdAt: string; rows: string[][] }) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  // Preserve unsupported code points explicitly, even with the built-in PDF font.
  const printable = (value: string) => Array.from(value.replace(/₹/g, 'INR ').replace(/\s/g, ' '), ch =>
    supported.has(ch.codePointAt(0)!) ? ch : '[U+' + ch.codePointAt(0)!.toString(16).toUpperCase() + ']').join('');
  const ink = rgb(.08,.16,.21), teal = rgb(.02,.35,.32);
  const size = 8;
  const columns = report.rows[0]?.length || 1;
  const width = 786 / columns;
  function lines(value: string, header: boolean) {
    const font = header ? bold : regular;
    const out: string[] = [];
    let text = '';
    for (const word of printable(value).split(' ')) {
      const next = text ? text + ' ' + word : word;
      if (font.widthOfTextAtSize(next, size) <= width - 8) { text = next; continue; }
      if (text) out.push(text);
      text = '';
      for (const ch of word) {
        if (font.widthOfTextAtSize(text + ch, size) > width - 8) { out.push(text); text = ''; }
        text += ch;
      }
    }
    return [...out, text];
  }
  let page = doc.addPage([842,595]), y = 0;
  function draw(row: string[], header = false) {
    const cells = row.map(value => lines(String(value ?? ''), header));
    const height = Math.max(...cells.map(c => c.length));
    if (!header && y - height * 11 < 25 && height < 40) startPage();
    for (let i = 0; i < height; i++) {
      if (y < 30) startPage();
      cells.forEach((cell, col) => {
        if (cell[i]) page.drawText(cell[i], { x: 31 + width * col, y, size, font: header ? bold : regular, color: header ? teal : ink });
      });
      y -= 11;
    }
    page.drawLine({ start: { x:28,y:y+5 }, end: { x:814,y:y+5 }, thickness:.5, color:rgb(.8,.87,.86) });
    y -= 8;
  }
  function startPage() {
    if (y !== 0) page = doc.addPage([842,595]);
    page.drawText(printable(report.name), { x:28, y:558, size:16, font:bold, color:teal });
    page.drawText('Voya Partner Hub  /  ' + report.createdAt.slice(0,10) + '  /  ' + (report.rows.length - 1) + ' rows  /  Page ' + doc.getPageCount(),
      { x:520, y:558, size:9, font:regular, color:ink });
    y = 527;
    if (report.rows.length) draw(report.rows[0], true);
  }
  startPage();
  for (const row of report.rows.slice(1)) draw(row);
  return Buffer.from(await doc.save());
}
