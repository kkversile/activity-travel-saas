import { describe,expect,it } from 'vitest';
import * as XLSX from 'xlsx';
import { createCompletedProductSampleWorkbook, createProductTemplateBytes, createRateUpdateTemplateBytes } from './productImportTemplate';
import { createCompletedSampleJson, createSampleImportCsv, createSampleWorkbook, parseProductCsv, parseProductJson, parseProductWorkbook, parseRateUpdateWorkbook, productImportPayloads, PRODUCT_CONTENT_FIELDS, PRODUCT_CONTENT_SHEET, PROTOTYPE_IMPORT_SHEETS, serverImportIssues } from './productImport';
import { normalizeReadableImportHeader } from './productImportStructure';

function parts(bytes:Uint8Array) {const book=XLSX.read(bytes,{type:'array',cellStyles:true}),zip=XLSX.CFB.read(bytes,{type:'buffer'});const file=(suffix:string)=>new DOMParser().parseFromString(new TextDecoder().decode(new Uint8Array(zip.FileIndex[zip.FullPaths.findIndex((path:string)=>path.endsWith(suffix))].content)),'application/xml');return {book,file,sheet:(name:string)=>file(`/xl/worksheets/sheet${book.SheetNames.indexOf(name)+1}.xml`)};}
function cellFontSize(sheet: Document, styles: Document, cell: string) {
  const cellStyle = Number(sheet.querySelector(`c[r="${cell}"]`)?.getAttribute('s'));
  const font = Number(styles.querySelectorAll('cellXfs > xf')[cellStyle]?.getAttribute('fontId'));
  return Number(styles.querySelectorAll('fonts > font')[font]?.querySelector('sz')?.getAttribute('val'));
}
const categories=[{code:'DAY_TOURS_SIGHTSEEING',name:'Day tours',subcategories:[{code:'CITY_TOURS',name:'City tours'}]}];
const workbookSheets = [...PROTOTYPE_IMPORT_SHEETS, PRODUCT_CONTENT_SHEET];
const parse = (book: XLSX.WorkBook) => parseProductWorkbook(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
function setContentCell(book: XLSX.WorkBook, row: number, field: string, value: string) {
  const sheet = book.Sheets[PRODUCT_CONTENT_SHEET];
  const [headers] = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
  const column = headers.map(normalizeReadableImportHeader).indexOf(field);
  const cell = XLSX.utils.encode_cell({ r: row - 1, c: column });
  sheet[cell] = { t: 's', v: value };
  return cell;
}
describe('row-based workbook usability and compatibility',()=>{
  it('separates an empty template from the completed sample and opens instructions first',()=>{
    const blank=parts(createProductTemplateBytes({blank:true,categories})).book,sample=parts(createProductTemplateBytes({categories})).book;
    expect(blank.SheetNames[0]).toBe('Instructions');expect(sample.SheetNames[0]).toBe('Instructions');
    expect(XLSX.utils.sheet_to_json(blank.Sheets.Products)).toHaveLength(200);
    expect([blank.Sheets.Products.A2.v, blank.Sheets.Products.A201.v]).toEqual(['P001', 'P200']);
    expect(blank.Sheets.Products.B2).toBeUndefined();
    for(const name of workbookSheets.filter(name => name !== 'Products')){expect(XLSX.utils.sheet_to_json(blank.Sheets[name])).toHaveLength(0);expect(XLSX.utils.sheet_to_json(sample.Sheets[name]).length).toBeGreaterThan(0);}
    expect(parseProductWorkbook(XLSX.write(blank, { type: 'array', bookType: 'xlsx' })).models).toEqual([]);
    expect(blank.SheetNames.slice(0, 3)).toEqual(['Instructions', 'Products', PRODUCT_CONTENT_SHEET]);
    expect([sample.Sheets.Products.A2.v, sample.Sheets.Products.A3.v]).toEqual(['P001', 'P002']);
    expect([sample.Sheets[PRODUCT_CONTENT_SHEET].A2.v, sample.Sheets[PRODUCT_CONTENT_SHEET].A3.v]).toEqual(['P002', 'P001']);
    expect(sample.Sheets.Instructions.B7.v).toContain('Content & Itinerary lists P002 first.');
    expect(blank.Sheets.Instructions.B2.v).toBe('2.1');
  });
  it('shows readable labels and accepts both them and the older coded headers',()=>{
    const older=createSampleWorkbook(),fresh=createProductTemplateBytes({categories}),book=parts(fresh).book;
    for (const name of PROTOTYPE_IMPORT_SHEETS) {
      const columns = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1 })[0].map(normalizeReadableImportHeader);
      const legacy = XLSX.utils.sheet_to_json<string[]>(older.Sheets[name], { header: 1 })[0];
      expect(columns).toEqual(['product_ref', ...legacy.slice(1).filter(field => name !== 'Products' || !PRODUCT_CONTENT_FIELDS.includes(field))]);
      expect(columns).not.toContain('product_code');
    }
    expect(book.Sheets.Products.A1.v).toBe('Product Reference *');
    expect(book.Sheets.Products.B1.v).toBe('Product Name *');
    expect(book.Sheets[PRODUCT_CONTENT_SHEET].A1.v).toBe('Product Reference *');
    expect(book.Sheets[PRODUCT_CONTENT_SHEET].B1.v).toBe('Short Description *');
    expect(book.Sheets[PRODUCT_CONTENT_SHEET].C1.v).toBe('Full Description *');
    expect(XLSX.utils.sheet_to_json(book.Sheets['Field guide'])).toContainEqual(expect.objectContaining({ Sheet: PRODUCT_CONTENT_SHEET, 'Import field': 'short_description', 'Required at': 'Import' }));
    expect(book.Sheets.Rates.G1.v).toBe('Valid From *');
    expect(book.Sheets.Rates.O1.v).toBe('Supplier Base Amount');
    expect(XLSX.utils.sheet_to_json(book.Sheets['Field guide'])).toContainEqual(expect.objectContaining({ Sheet: 'Rates', 'Excel header': 'Valid From', 'Import field': 'valid_from' }));
    expect(parseProductWorkbook(fresh.buffer as ArrayBuffer).issues).toEqual([]);
    expect(parseProductWorkbook(XLSX.write(older,{type:'array',bookType:'xlsx'})).issues).toEqual([]);
    const previous = createCompletedProductSampleWorkbook(categories);
    expect(parse(previous)).toEqual(parseProductWorkbook(fresh.buffer as ArrayBuffer));
  });
  it('rejects a duplicate when a readable header and its older name are present together', () => {
    const { book } = parts(createProductTemplateBytes({ categories }));
    book.Sheets.Rates.B1 = { t: 's', v: 'product_ref *' };
    const result = parseProductWorkbook(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
    expect(result.models).toEqual([]);
    expect(result.issues).toContainEqual(expect.objectContaining({ sheet: 'Rates', cell: 'B1', message: 'Duplicate column header: product_ref.' }));
  });
  it('ships the same two linked products with STANDARD options in Excel, CSV, and JSON samples', () => {
    const bytes = createProductTemplateBytes({ categories });
    const workbook = createCompletedProductSampleWorkbook(categories);
    const parsed = [
      parseProductWorkbook(bytes.buffer as ArrayBuffer),
      parseProductCsv(createSampleImportCsv(workbook)),
      parseProductJson(JSON.stringify(createCompletedSampleJson(workbook))),
    ];
    const expected = [
      { reference: 'P001', price: 1175, start: '07:30', end: '08:30' },
      { reference: 'P002', price: 1375, start: '11:30', end: '12:30' },
    ];
    for (const result of parsed) {
      expect(result.issues).toEqual([]);
      expect(result.models).toHaveLength(2);
      for (const [index, example] of expected.entries()) {
        const model = result.models[index];
        const link = { product_key: example.reference, option_code: 'STANDARD' };
        expect(model.basic).toMatchObject({ product_ref: example.reference, category: 'DAY_TOURS_SIGHTSEEING', sub_category: 'CITY_TOURS' });
        expect(model.options).toMatchObject([link]);
        expect(model.ticketTypes).toMatchObject([{ ...link, ticket_type: 'Adult' }, { ...link, ticket_type: 'Child' }]);
        expect(model.ratePlans).toMatchObject([link]);
        expect(Number(model.ratePlans[0].adult_price)).toBe(example.price);
        expect(model.availability).toMatchObject([link]);
        expect(JSON.parse(String(model.availability[0].slots_json))).toMatchObject([{ startTime: example.start, endTime: example.end }]);
      }
    }
  });
  it('exports CSV and JSON with the same section order and reversed content rows as Excel', () => {
    const workbook = createCompletedProductSampleWorkbook(categories, { splitContent: true });
    const csv = createSampleImportCsv(workbook);
    const csvFile = XLSX.read(csv, { type: 'string', raw: true });
    const csvRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(csvFile.Sheets[csvFile.SheetNames[0]]);
    const json = JSON.parse(JSON.stringify(createCompletedSampleJson(workbook)));
    const sections = ['Products', PRODUCT_CONTENT_SHEET, 'Options', 'Ticket types', 'Rates', 'Time slots'];
    expect(Object.keys(json)).toEqual(['README', ...sections]);
    expect([...new Set(csvRows.map(row => row.Section))]).toEqual(sections);

    for (const [section, refs] of [['Products', ['P001', 'P002']], [PRODUCT_CONTENT_SHEET, ['P002', 'P001']]] as const) {
      expect(csvRows.filter(row => row.Section === section).map(row => row['Product Reference'])).toEqual(refs);
      expect(json[section].map((row: Record<string, unknown>) => row['Product Reference'])).toEqual(refs);
    }
    expect(json.Products[0]).not.toHaveProperty('Full Description');
    expect(json[PRODUCT_CONTENT_SHEET][0]['Full Description']).toContain('midday');
    expect(csvRows.filter(row => row.Section === 'Products').every(row => !row['Full Description'])).toBe(true);

    const fromExcel = parseProductWorkbook(createProductTemplateBytes({ categories }).buffer as ArrayBuffer);
    expect(fromExcel.issues).toEqual([]);
    expect(parseProductJson(JSON.stringify(json))).toEqual(fromExcel);
    const csvResult = parseProductCsv(csv);
    const previousCsv = createSampleImportCsv(createCompletedProductSampleWorkbook(categories));
    expect(csvResult).toEqual(parseProductCsv(previousCsv));
    expect(csvResult.issues).toEqual([]);
    expect(csvResult.models.map(({ basic, experience, options, ratePlans, availability }) => [
      basic.product_ref, options[0].option_code, Number(ratePlans[0].adult_price), availability[0].start_time,
      experience.full_description, JSON.parse(String(basic.itinerary_stops_json))[0].stopName,
    ])).toEqual(fromExcel.models.map(({ basic, experience, options, ratePlans, availability }) => [
      basic.product_ref, options[0].option_code, Number(ratePlans[0].adult_price), availability[0].start_time,
      experience.full_description, JSON.parse(String(basic.itinerary_stops_json))[0].stopName,
    ]));
  });

  it('reports duplicate links at the content row in either split text format', () => {
    const workbook = createCompletedProductSampleWorkbook(categories, { splitContent: true });
    const csv = createSampleImportCsv(workbook).replace('Content & Itinerary,P001,', 'Content & Itinerary,P002,');
    const json = JSON.parse(JSON.stringify(createCompletedSampleJson(workbook)));
    json[PRODUCT_CONTENT_SHEET][1]['Product Reference'] = 'P002';
    const csvResult = parseProductCsv(csv);
    const jsonResult = parseProductJson(JSON.stringify(json));
    expect(csvResult.models).toEqual([]);
    expect(jsonResult.models).toEqual([]);
    expect(csvResult.issues).toContainEqual(expect.objectContaining({ sheet: 'CSV', cell: 'B5', field: 'product_ref', fatal: true }));
    expect(jsonResult.issues).toContainEqual(expect.objectContaining({ sheet: PRODUCT_CONTENT_SHEET, path: 'Content & Itinerary[1]["Product Reference"]', field: 'product_ref', fatal: true }));
  });

  it('does not let CSV or JSON content rows overwrite the product basics', () => {
    const workbook = createCompletedProductSampleWorkbook(categories, { splitContent: true });
    const csv = createSampleImportCsv(workbook).replace('Content & Itinerary,P002,,', 'Content & Itinerary,P002,Incorrect product name,');
    const json = JSON.parse(JSON.stringify(createCompletedSampleJson(workbook)));
    json[PRODUCT_CONTENT_SHEET][0]['Product Name'] = 'Incorrect product name';
    const issue = expect.objectContaining({ field: 'product_name', message: 'Product Name does not belong in Content & Itinerary.', fatal: true });
    expect(parseProductCsv(csv).issues).toContainEqual(issue);
    expect(parseProductJson(JSON.stringify(json)).issues).toContainEqual(issue);
  });

  it('exports readable JSON section and field names and accepts the prior JSON sample format', () => {
    const workbook = createCompletedProductSampleWorkbook(categories);
    const sample = createCompletedSampleJson(workbook);
    if (!sample.products) throw new Error('Expected the legacy JSON products array.');
    expect(sample.products[0]['Basic Info'][0]).toMatchObject({ 'Product Key': 'P001', 'Product Reference': 'P001' });
    expect(sample.products[0].Options[0]).toHaveProperty('Option Code', 'STANDARD');
    expect(sample.products[0]['Rate Plans'][0]).toMatchObject({ 'Valid From': expect.any(String), 'Adult Price': 1175, 'Minimum Guests': expect.any(Number) });
    expect(sample.products[1].Availability[0]).toHaveProperty('Start Time', '11:30');
    for (const product of sample.products) {
      expect(Object.keys(product).every((key) => !key.includes('_'))).toBe(true);
      expect(Object.values(product).flat().every((row) => Object.keys(row).every((key) => !key.includes('_')))).toBe(true);
    }

    const legacyWorkbook = parseProductWorkbook(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }));
    expect(legacyWorkbook.issues).toEqual([]);
    const legacyJson = JSON.stringify({ products: productImportPayloads(legacyWorkbook.models) });
    const readable = parseProductJson(JSON.stringify(sample));
    expect(readable.issues).toEqual([]);
    expect(readable.models).toHaveLength(2);
    expect(readable).toEqual(parseProductJson(legacyJson));
    expect(parseProductJson(JSON.stringify(sample.products[0])).model).toEqual(readable.models[0]);
  });

  it('reports mixed JSON aliases for the same field or section at the keys in the file', () => {
    const sample = createCompletedSampleJson(createCompletedProductSampleWorkbook(categories));
    if (!sample.products) throw new Error('Expected the legacy JSON products array.');
    const [first, second] = sample.products;
    first['Rate Plans'][0].valid_from = first['Rate Plans'][0]['Valid From'];
    second.Ticket_Types = second['Ticket Types'];
    const result = parseProductJson(JSON.stringify(sample));
    expect(result.models).toEqual([]);
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'valid_from', path: 'products[0]["Rate Plans"][0].valid_from', message: 'Duplicate JSON field: valid_from.' }),
      expect.objectContaining({ path: 'products[1].Ticket_Types', message: 'Duplicate JSON section: Ticket_Types.' }),
    ]));
  });

  it('reports an invalid readable JSON field at its original path', () => {
    const sample = createCompletedSampleJson(createCompletedProductSampleWorkbook(categories));
    if (!sample.products) throw new Error('Expected the legacy JSON products array.');
    sample.products[0]['Rate Plans'][0]['Valid From'] = '2028-02-31';
    const result = parseProductJson(JSON.stringify(sample));
    expect(result.issues).toContainEqual(expect.objectContaining({ field: 'valid_from', path: 'products[0]["Rate Plans"][0]["Valid From"]' }));
  });
  it('provides roomier rows, wider descriptions, top-aligned wrapping, theme headers and frozen identification columns',()=>{
    const {book,file,sheet}=parts(createProductTemplateBytes({colors:{primary:'#0b625e',raised:'#a8d5cb'}}));
    const products=sheet('Products'),styles=file('/xl/styles.xml');
    expect(cellFontSize(products, styles, 'A1')).toBe(14);
    expect(cellFontSize(sheet('Rates'), styles, 'O1')).toBe(14);
    expect(cellFontSize(products, styles, 'A2')).toBe(12);
    expect(products.querySelector('pane')?.getAttribute('xSplit')).toBe('2');expect(products.querySelector('pane')?.getAttribute('ySplit')).toBe('1');
    expect(Number(products.querySelector('row[r="2"]')?.getAttribute('ht'))).toBeGreaterThanOrEqual(72);
    expect(styles.querySelector('alignment[wrapText="1"][vertical="top"]')).not.toBeNull();
    expect(styles.querySelector('fgColor[rgb="FF0b625e"]')).not.toBeNull();expect(styles.querySelector('fgColor[rgb="FFa8d5cb"]')).not.toBeNull();
    expect(book.Sheets.Products['!merges']).toBeUndefined();
    const blank=parts(createProductTemplateBytes({blank:true}));expect(blank.sheet('Products').querySelector('sheetFormatPr')?.getAttribute('defaultRowHeight')).toBe('96');expect(blank.sheet('Products').querySelector('col')?.getAttribute('style')).toBeTruthy();
    const content = sheet(PRODUCT_CONTENT_SHEET), contentData = book.Sheets[PRODUCT_CONTENT_SHEET];
    expect(content.querySelector('pane')?.getAttribute('xSplit')).toBe('1');
    expect(cellFontSize(content, styles, 'A1')).toBe(14);
    expect(Number(content.querySelector('row[r="2"]')?.getAttribute('ht'))).toBeGreaterThanOrEqual(72);
    const columns = XLSX.utils.sheet_to_json<string[]>(contentData, { header: 1 })[0].map(normalizeReadableImportHeader);
    expect(contentData['!cols']?.[columns.indexOf('full_description')].wch).toBeGreaterThan(40);
  });
  it('writes dependent destination, subtype and category dropdowns without truncated inline lists',()=>{
    const {book,sheet}=parts(createProductTemplateBytes({categories})),rules=[...sheet('Products').querySelectorAll('dataValidation[type="list"] formula1')].map(node=>node.textContent||'');
    expect(rules).toContain('VOYA_COUNTRIES');expect(rules.some(rule=>rule.includes('_STATES'))).toBe(true);expect(rules.some(rule=>rule.includes('_CITIES'))).toBe(true);expect(rules.some(rule=>rule.includes('_SUBTYPES'))).toBe(true);expect(rules).toContain('VOYA_CATEGORIES');expect(rules.some(rule=>rule.includes('_TAGS'))).toBe(true);
    expect(book.Workbook?.Names?.some(item=>item.Name==='VOYA_COUNTRIES')).toBe(true);expect(book.Workbook?.Sheets?.find(item=>item.name==='Lists')?.Hidden).toBe(1);
  });
  it('includes administrator-added destinations in generated references',()=>{
    const added={country:'India',state:'Kerala',city:'Athirappilly'},book=parts(createProductTemplateBytes({destinations:[added]})).book;
    expect(XLSX.utils.sheet_to_json(book.Sheets.Destinations)).toContainEqual(added);
  });
  it('keeps header notes hidden so opening Excel does not cover the data',()=>{
    const zip=XLSX.CFB.read(createProductTemplateBytes(),{type:'buffer'}),files=zip.FullPaths.map((name:string,index:number)=>({name,file:zip.FileIndex[index]})).filter((item:{name:string})=>item.name.endsWith('.vml'));
    expect(files.length).toBeGreaterThan(0);
    for(const item of files){const vml=new TextDecoder().decode(new Uint8Array(item.file.content));expect(vml).toContain('visibility:hidden');expect(vml).not.toContain('<x:Visible/>');}
  });
  it('links reordered child rows for two products that share the same option code', () => {
    const blank = parts(createProductTemplateBytes({ blank: true, categories })).book;
    const sample = parts(createProductTemplateBytes({ categories })).book;
    for (const name of workbookSheets) {
      const [, ...rows] = XLSX.utils.sheet_to_json<unknown[]>(sample.Sheets[name], { header: 1, defval: '' });
      XLSX.utils.sheet_add_aoa(blank.Sheets[name], name === 'Products' || name === PRODUCT_CONTENT_SHEET ? rows : rows.reverse(), { origin: 'A2' });
    }

    const parsed = parseProductWorkbook(XLSX.write(blank, { type: 'array', bookType: 'xlsx' }));
    expect(parsed.issues).toEqual([]);
    expect(parsed.models).toHaveLength(2);
    for (const [index, [ref, price, start, period]] of [['P001', 1175, '07:30', 'Morning'], ['P002', 1375, '11:30', 'Midday']].entries()) {
      const model = parsed.models[index];
      expect(model.basic).toMatchObject({ product_ref: ref, product_key: ref, short_description: expect.stringContaining(String(period).toLowerCase()) });
      expect(model.experience.full_description).toContain(String(period).toLowerCase());
      expect(JSON.parse(String(model.basic.itinerary_stops_json))).toMatchObject([{ stopName: `${period} spice garden entrance` }, { stopName: `${period} tea tasting pavilion` }]);
      expect(model.options).toMatchObject([{ option_code: 'STANDARD', product_key: ref }]);
      expect(model.ticketTypes).toMatchObject([{ option_code: 'STANDARD', product_key: ref }, { option_code: 'STANDARD', product_key: ref }]);
      expect(model.ratePlans).toMatchObject([{ option_code: 'STANDARD', adult_price: price }]);
      expect(model.availability).toMatchObject([{ option_code: 'STANDARD', start_time: start }]);
      expect(JSON.parse(String(model.availability[0].slots_json))).toMatchObject([{ startTime: start }]);
    }
  });
  it.each([
    ['', 'Product Reference is required'],
    ['P002', 'Duplicate Product Reference P002'],
    ['P200', 'does not match a filled Products row'],
  ])('reports an invalid Content & Itinerary reference %j on the actual row', (reference, message) => {
    const { book } = parts(createProductTemplateBytes({ categories }));
    setContentCell(book, 3, 'product_ref', reference);
    const result = parse(book);
    expect(result.models).toEqual([]);
    expect(result.issues).toContainEqual(expect.objectContaining({
      sheet: PRODUCT_CONTENT_SHEET, cell: 'A3', row: 3, field: 'product_ref', message: expect.stringContaining(message), fatal: true,
    }));
  });
  it('explains a missing Content & Itinerary row and a missing versioned sheet', () => {
    const { book } = parts(createProductTemplateBytes({ categories }));
    book.Sheets[PRODUCT_CONTENT_SHEET]['!ref'] = 'A1:V2';
    expect(parse(book).issues).toContainEqual(expect.objectContaining({ sheet: 'Products', cell: 'A2', message: expect.stringContaining('P001 is missing'), fatal: true }));
    book.SheetNames = book.SheetNames.filter((sheet) => sheet !== PRODUCT_CONTENT_SHEET);
    delete book.Sheets[PRODUCT_CONTENT_SHEET];
    expect(parse(book).issues).toContainEqual(expect.objectContaining({ sheet: PRODUCT_CONTENT_SHEET, message: `Missing required sheet: ${PRODUCT_CONTENT_SHEET}.` }));
  });
  it('locates client and server content errors on the linked row rather than Products', () => {
    const { book } = parts(createProductTemplateBytes({ categories }));
    const valid = parse(book);
    const serverIssues = serverImportIssues([{ productKey: 'P001', issues: [
      { section: 'Basic_Info', row: 3, field: 'short_description', message: 'Server rejected the summary.' },
      { section: 'Experience', row: 3, field: 'full_description', message: 'Server rejected the description.' },
    ] }], valid.models);
    expect(serverIssues).toMatchObject([{ sheet: PRODUCT_CONTENT_SHEET, cell: 'B3' }, { sheet: PRODUCT_CONTENT_SHEET, cell: 'C3' }]);
    setContentCell(book, 3, 'short_description', '');
    const itineraryCell = setContentCell(book, 3, 'itinerary_stops_json', 'bad JSON');
    expect(parse(book).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ sheet: PRODUCT_CONTENT_SHEET, cell: 'B3', field: 'short_description' }),
      expect.objectContaining({ sheet: PRODUCT_CONTENT_SHEET, cell: itineraryCell, field: 'itinerary_stops_json' }),
    ]));
  });
  it('links the Excel dropdown to Products and rejects a reference on an unused product row', () => {
    const { book, sheet } = parts(createProductTemplateBytes());
    expect(book.Workbook?.Names).toContainEqual(expect.objectContaining({ Name: 'VOYA_PRODUCT_REFS', Ref: "'Products'!$A$2:$A$201" }));
    for (const name of workbookSheets.filter(name => name !== 'Products')) {
      expect(sheet(name).querySelector('dataValidation[type="list"][sqref="A2:A2001"] formula1')?.textContent).toBe('VOYA_PRODUCT_REFS');
    }
    book.Sheets.Rates.A2 = { t: 's', v: 'P200' };
    const parsed = parseProductWorkbook(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
    expect(parsed.models).toEqual([]);
    expect(parsed.issues).toContainEqual(expect.objectContaining({ sheet: 'Rates', cell: 'A2', field: 'product_ref', message: expect.stringContaining('P200') }));
  });
  it('uses readable CSV headers and accepts both generations of underscore headers', () => {
    const csv = createSampleImportCsv(createCompletedProductSampleWorkbook(categories));
    const [header, ...rows] = csv.split('\n');
    const labels = header.split(',');
    expect(labels).toEqual(expect.arrayContaining(['Section', 'Product Reference', 'Product Name', 'Option Code', 'Valid From', 'Adult Price', 'Minimum Guests']));
    expect(header).not.toContain('_');
    const parsed = parseProductCsv(csv);
    expect(parsed.issues).toEqual([]);
    expect(parsed.models).toHaveLength(2);

    const fields = labels.map(normalizeReadableImportHeader);
    const underscoreCsv = [fields.join(','), ...rows].join('\n');
    expect(parseProductCsv(underscoreCsv)).toEqual(parsed);

    const legacyCsv = [fields.map((field) => field === 'product_ref' ? 'product_code' : field).join(','), ...rows].join('\n');
    const legacy = parseProductCsv(legacyCsv);
    expect(legacy.issues).toEqual([]);
    expect(legacy.models).toHaveLength(2);
    expect(legacy.models.map((model) => model.basic.product_key)).toEqual(['P001', 'P002']);
    expect(legacy.models[0].basic).not.toHaveProperty('product_ref');
  });

  it('rejects both CSV headers for the same field even when they use different names', () => {
    const csv = createSampleImportCsv();
    const result = parseProductCsv(csv.replace('Product Name,', 'product_ref,'));
    expect(result.models).toEqual([]);
    expect(result.issues).toContainEqual(expect.objectContaining({ sheet: 'CSV', cell: 'C1', message: 'Duplicate column header: product_ref.' }));
  });
  it('keeps optional category tags optional in import as well as the manual wizard',()=>{
    const book=createSampleWorkbook();book.Sheets.Products.E2={t:'s',v:''};
    expect(parseProductWorkbook(XLSX.write(book,{type:'array',bookType:'xlsx'})).issues).toEqual([]);
    expect(parts(createProductTemplateBytes()).book.Sheets.Products.D2.v).toBe('GUIDED_TOUR');
  });
  it('retains exact physical row numbers for invalid copied values in a marked template',()=>{
    const book=parts(createProductTemplateBytes({categories})).book,columns=XLSX.utils.sheet_to_json<string[]>(book.Sheets.Products,{header:1})[0].map(normalizeReadableImportHeader),column=columns.indexOf('duration_unit');
    book.Sheets.Products[XLSX.utils.encode_cell({r:1,c:column})]={t:'s',v:'weeks'};
    expect(parseProductWorkbook(XLSX.write(book,{type:'array',bookType:'xlsx'})).issues).toContainEqual(expect.objectContaining({sheet:'Products',row:2,field:'duration_unit',cell:`${XLSX.utils.encode_col(column)}2`}));
  });
  it('formats rate-update headers and keeps the older rate headers, INR guidance and amount validation working',()=>{
    const bytes=createRateUpdateTemplateBytes(),{book,sheet,file}=parts(bytes);expect(book.Sheets.Instructions.B14.v).toContain('INR only');
    expect([book.Sheets.Rates.A1.v, book.Sheets.Rates.C1.v, book.Sheets.Rates.E1.v]).toEqual(['Product Code *', 'Valid From *', 'Adult Sell Price (INR)']);
    expect(cellFontSize(sheet('Rates'), file('/xl/styles.xml'), 'C1')).toBe(14);
    const rules=[...sheet('Rates').querySelectorAll('dataValidation[type="custom"]')];expect(rules).toHaveLength(5);expect(rules.every(node=>node.getAttribute('errorStyle')==='stop')).toBe(true);
    XLSX.utils.sheet_add_aoa(book.Sheets.Rates,[['PRD-1','OPT-1','2026-12-01','2027-01-01',0,'','','','']],{origin:'A2'});
    const parsed=parseRateUpdateWorkbook(XLSX.write(book,{type:'array',bookType:'xlsx'}),true);expect(parsed?.issues).toEqual([]);expect(parsed?.rows[0].adultSellInr).toBe('0');
    XLSX.utils.sheet_add_aoa(book.Sheets.Rates, [['product_code *', 'option_code *', 'valid_from *', 'valid_to *', 'adult_sell_inr', 'child_sell_inr', 'senior_sell_inr', 'base_sell_inr', 'mrp_inr']], { origin: 'A1' });
    expect(parseRateUpdateWorkbook(XLSX.write(book, { type: 'array', bookType: 'xlsx' }), true)).toEqual(parsed);
  });
});
