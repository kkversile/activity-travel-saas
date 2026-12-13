import * as XLSX from 'xlsx';
import { importChoices, importNumberRules, MAX_MONEY_AMOUNT, MONEY_AMOUNT_GUIDANCE } from '../../../../activity-saas-backend/src/common/product-import-contract';
import { DEFAULT_PRODUCT_DESTINATIONS, FIELD_GUIDANCE, PRODUCT_ENTRY_VERSION, PRODUCT_IMPORT_REQUIRED_FIELDS, PRODUCT_SUBTYPES, REQUIRED_FOR_REVIEW, type ProductDestination } from '../../../../activity-saas-backend/src/common/product-entry-contract';
import { createRateUpdateWorkbook, createSampleWorkbook, MAX_IMPORT_PRODUCTS, PRODUCT_CONTENT_FIELDS, PRODUCT_CONTENT_REQUIRED_FIELDS, PRODUCT_CONTENT_SHEET, PRODUCT_CONTENT_TEMPLATE_VERSION, productReference, PROTOTYPE_IMPORT_SHEETS } from './productImport';
import { importHeaderLabel, normalizeReadableImportHeader, normalizeImportHeader } from './productImportStructure';

const sections: Record<string,string> = { Products:'Basic_Info', [PRODUCT_CONTENT_SHEET]:'Basic_Info', Options:'Options', 'Ticket types':'Ticket_Types', Rates:'Rate_Plans', 'Time slots':'Availability' };
const xml = (value:string) => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const contrastTextFor=(hex:string)=>{const rgb=[1,3,5].map(index=>parseInt(hex.slice(index,index+2),16)/255).map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4);return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722>0.179?'#111111':'#ffffff';};
export type TemplateCategory = { code:string; name:string; subcategories:Array<{code:string;name:string}> };
export type ProductTemplateOptions = { blank?:boolean; destinations?:ProductDestination[]; categories?:TemplateCategory[]; colors?:{primary:string;raised:string} };
const required = Object.fromEntries(Object.entries(sections).map(([sheet, section]) => [
  sheet, sheet === PRODUCT_CONTENT_SHEET ? PRODUCT_CONTENT_REQUIRED_FIELDS :
    (PRODUCT_IMPORT_REQUIRED_FIELDS[section] || [])
      .map(field => field === 'product_key' ? 'product_ref' : field)
      .filter(field => sheet !== 'Products' || !PRODUCT_CONTENT_FIELDS.includes(field)),
]));
const reviewFields = (sheet: string) => REQUIRED_FOR_REVIEW[sheet === PRODUCT_CONTENT_SHEET ? 'Products' : sheet] || [];
const marked = (sheet: string, field: string) => (required[sheet] || []).includes(field) || reviewFields(sheet).includes(field);
const rowHeight = (sheet: string) => ['Products', PRODUCT_CONTENT_SHEET].includes(sheet) ? 96 : 48;
function moneyValidation(letter:string) {
  const cell=`${letter}2`,limit=`1${'0'.repeat(MAX_MONEY_AMOUNT.split('.')[0].length)}`;
  const formula=`IFERROR(AND(ISNUMBER(${cell}),${cell}>=0,${cell}<${limit},ROUND(${cell},4)=${cell}),FALSE)`;
  return `<dataValidation type="custom" errorStyle="stop" allowBlank="1" showErrorMessage="1" errorTitle="Invalid amount" error="${xml(MONEY_AMOUNT_GUIDANCE)}" sqref="${letter}2:${letter}2001"><formula1>${xml(formula)}</formula1></dataValidation>`;
}
function listRule(column:number,formula:string,prompt='Choose a value from the list.') {
  return `<dataValidation type="list" errorStyle="stop" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="Choose an allowed value" error="${xml(prompt)}" promptTitle="Allowed values" prompt="${xml(prompt.slice(0,250))}" sqref="${XLSX.utils.encode_col(column)}2:${XLSX.utils.encode_col(column)}2001"><formula1>${xml(formula)}</formula1></dataValidation>`;
}

/** Preserve the application's SheetJS dependency and add standard OOXML features CE omits. */
function validatedBytes(workbook:XLSX.WorkBook,rules:(name:string,columns:string[])=>string[],colors={primary:'#8a4a20',raised:'#e1cbad'}):Uint8Array {
  const archive=XLSX.CFB.read(new Uint8Array(XLSX.write(workbook,{bookType:'xlsx',type:'array'})),{type:'buffer'});
  const find=(suffix:string)=>{const file=archive.FileIndex[archive.FullPaths.findIndex((path:string)=>path.endsWith(suffix))];if(!file)throw new Error(`Workbook part missing: ${suffix}`);return file;};
  const read=(file:any)=>new TextDecoder().decode(new Uint8Array(file.content));
  const write=(file:any,contents:string)=>{file.content=new TextEncoder().encode(contents);file.size=file.content.length;};
  let styleXml=read(find('/xl/styles.xml'));
  function append(tag:string,items:string[]) {let index=0;styleXml=styleXml.replace(new RegExp(`<${tag} count="(\\d+)"[^>]*>([\\s\\S]*?)</${tag}>`),(_match,total,body)=>{index=Number(total);return `<${tag} count="${index+items.length}">${body}${items.join('')}</${tag}>`;});return index;}
  const color=(value:string,fallback:string)=>/^#[0-9a-f]{6}$/i.test(value)?value.slice(1):fallback;
  const fonts=append('fonts',[colors.primary,colors.raised].map(value=>`<font><b/><sz val="14"/><color rgb="FF${color(contrastTextFor(value),'FFFFFF')}"/><name val="Calibri"/></font>`));
  const fills=append('fills',[colors.primary,colors.raised].map(value=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${color(value,'E1CBAD')}"/><bgColor indexed="64"/></patternFill></fill>`));
  const style=(font:number,fill:number)=>`<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyAlignment="1" applyFont="1" applyFill="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>`;
  const styles=append('cellXfs',[style(0,0),style(fonts,fills),style(fonts+1,fills+1)]);
  write(find('/xl/styles.xml'),styleXml);
  workbook.SheetNames.forEach((name,index)=>{
    const headers=XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[name],{header:1})[0]||[];
    const columns=headers.map(normalizeReadableImportHeader);
    const file=find(`/xl/worksheets/sheet${index+1}.xml`);let contents=read(file);
    if(sections[name]||name==='Rates') {
      contents=contents.replace(/<sheetViews>[\s\S]*?<\/sheetViews>/,`<sheetViews><sheetView workbookViewId="0"><pane xSplit="${name==='Products'?2:1}" ySplit="1" topLeftCell="${name==='Products'?'C2':'B2'}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>`);
      contents=contents.replace(/<c\b([^>]*?)>/g,(_match,attributes)=>{const ref=/\br="([A-Z]+)(\d+)"/.exec(attributes),column=ref?XLSX.utils.decode_col(ref[1]):-1;const selected=ref?.[2]==='1'?styles+(headers[column]?.endsWith(' *')?1:2):styles;return `<c${attributes.replace(/\s+s="\d+"/,'')} s="${selected}">`;});
      // Column defaults cover newly typed/copied rows, including the genuinely blank template.
      contents=contents.replace(/<col\b([^>]*?)\/>/g,(_match,attributes)=>`<col${attributes.replace(/\s+style="\d+"/,'')} style="${styles}"/>`);
      const rowFormat=`<sheetFormatPr defaultRowHeight="${rowHeight(name)}" customHeight="1"/>`;
      contents=/<sheetFormatPr\b/.test(contents)?contents.replace(/<sheetFormatPr\b[^>]*\/>/,rowFormat):contents.replace(/<cols>|<sheetData>/,match=>rowFormat+match);
    } else {
      // Wrap the instruction and reference sheets too.
      contents=contents.replace(/<c\b([^>]*?)>/g,(_match,attributes)=>`<c${attributes.replace(/\s+s="\d+"/,'')} s="${styles}">`);
    }
    const validations=rules(name,columns);
    if(validations.length)contents=contents.replace(/<(?:ignoredErrors|drawing|legacyDrawing|pageMargins|pageSetup|headerFooter)\b|<\/worksheet>/,match=>`<dataValidations count="${validations.length}">${validations.join('')}</dataValidations>${match}`);
    write(file,contents);
  });
  return new Uint8Array(XLSX.CFB.write(archive,{fileType:'zip',type:'array',compression:true}));
}
function formatSheets(workbook:XLSX.WorkBook,blank:boolean,rateUpdate=false) {
  for(const name of workbook.SheetNames) {
    if(!sections[name]&&name!=='Rates')continue;
    const sheet=workbook.Sheets[name],columns=(XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1})[0]||[]).map(normalizeImportHeader);
    if(blank){for(const key of Object.keys(sheet))if(/^[A-Z]+\d+$/.test(key)&&XLSX.utils.decode_cell(key).r>0)delete sheet[key];sheet['!ref']=`A1:${XLSX.utils.encode_col(columns.length-1)}1`;}
    if (name === 'Products') {
      XLSX.utils.sheet_add_aoa(sheet, Array.from({ length: MAX_IMPORT_PRODUCTS }, (_, index) => [productReference(index)]), { origin: 'A2' });
    }
    sheet['!cols'] = columns.map((field) => {
      const width = /description|instructions|terms|information|included|itinerary|policy|highlights/.test(field) ? 55 : /name|point|address|product_code|product_ref|option_code/.test(field) ? 30 : 24;
      return { wch: Math.max(width, Math.ceil(importHeaderLabel(field).length * 1.2) + 3) };
    });
    sheet['!rows']=Array.from({length:Math.max(12,XLSX.utils.decode_range(sheet['!ref']||'A1').e.r+1)},(_,index)=>({hpt:index===0?52:rowHeight(name)}));
    for (const [index, field] of columns.entries()) {
      const address = XLSX.utils.encode_cell({ r: 0, c: index });
      const isRequired = marked(name, field) || (rateUpdate && index < 4);
      const label = importHeaderLabel(field);
      const guidance = FIELD_GUIDANCE[field] || (isRequired ? 'Required for import or before submission. See Field guide for the stage.' : 'Optional unless required by your selected product settings.');
      sheet[address] = { t: 's', v: isRequired ? `${label} *` : label, c: [{ a: 'Voya', t: guidance }] };
      sheet[address].c!.hidden = true;
    }
  }
}
function addGuidance(workbook:XLSX.WorkBook,rateUpdate:boolean,blank:boolean) {
  const instructions=[['VOYA — '+(rateUpdate?'update existing rates':'create product drafts')],['Template version',rateUpdate ? PRODUCT_ENTRY_VERSION : PRODUCT_CONTENT_TEMPLATE_VERSION],['Format',rateUpdate ? 'Enter one rate update per row and keep cells unmerged. See Field guide.' : 'Enter one product per row and keep cells unmerged. Add one Content & Itinerary row for each filled Products row. See Field guide for the Excel labels and older field names.'],['Required fields','* marks fields required for import or review. Field guide explains the stage. Incomplete content can be completed in the saved draft.'],['Which file?','Initial product creation includes options, rates and availability in ONE workbook. The separate rate-update file is only for later changes to existing rates.'],['Product references',rateUpdate?'Use existing generated product and option codes from Your products.':'Keep the prefilled Product Reference on Products and select it on related sheets. Rates, ticket types and time slots also use the Option Code for that product. Voya generates the official product code when it saves the draft.'],['Blank versus sample',blank?'No sample products are included. Start entering your own data on row 2.':'Content & Itinerary lists P002 first. Match rows by Product Reference. Both products use STANDARD with different adult rates and time slots. Replace the examples before importing.'],['Destinations','Choose Country → State / region → City. After changing a parent, reselect its dependent values. See Destinations for combinations; ask admin to add missing places. Upload checks stale or pasted values.'],['Duration','For review choose MINUTES, HOURS or DAYS with a positive Duration Value, or FLEXIBLE without a number. Draft saving remains available.'],['Dropdowns','Dropdowns cover rows 2–2001. Pasted cells and CSV/JSON are checked again by the API.'],['Dates and times','Use YYYY-MM-DD and HH:mm. Valid To is exclusive. Schedule Effective To is inclusive.'],['Lists','Use | between list items. The optional sub-category dropdown selects one tag from the selected category.'],['Money',MONEY_AMOUNT_GUIDANCE],['Rate currency','Bulk rate updates support INR only. For USD or other currencies use the advanced pricing editor. Blank retains a price; 0 sets it free. No currency conversion is performed.'],['Schedules','Repeat schedule settings, or leave later settings blank to inherit. Different settings need a different Schedule Code.'],['Limits','200 products and 2,000 total data rows. Instructions, Field guide and lookup sheets do not count as data.'],['Next step','Upload → inspect errors and preview → validate → save drafts → complete missing content and submit for review. No automatic publishing.']];
  const sheet=XLSX.utils.aoa_to_sheet(instructions);sheet['!cols']=[{wch:25},{wch:105}];sheet['!rows']=instructions.map(()=>({hpt:44}));XLSX.utils.book_append_sheet(workbook,sheet,'Instructions');workbook.SheetNames=['Instructions',...workbook.SheetNames.filter(name=>name!=='Instructions')];
  const guide=[['Sheet','Excel header','Import field','Required at','Explanation']];
  for(const name of workbook.SheetNames.filter(name=>sections[name]||name==='Rates'))for(const [index,field]of ((XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name],{header:1})[0]||[]).map(normalizeReadableImportHeader)).entries())guide.push([name,importHeaderLabel(field),field,(required[name]||[]).includes(field)||(rateUpdate&&index<4)?'Import':reviewFields(name).includes(field)?'Review':field==='duration_value'?'Review with Minutes, Hours or Days':'Optional / conditional',FIELD_GUIDANCE[field]||'Use the corresponding wizard section. Keep identifiers as text, including leading zeros.']);
  const help=XLSX.utils.aoa_to_sheet(guide);help['!cols']=[{wch:18},{wch:34},{wch:30},{wch:25},{wch:100}];XLSX.utils.book_append_sheet(workbook,help,'Field guide');
}
export function createRateUpdateTemplateBytes(options:Pick<ProductTemplateOptions,'colors'>={}):Uint8Array {
  const workbook=createRateUpdateWorkbook();formatSheets(workbook,true,true);addGuidance(workbook,true,true);
  return validatedBytes(workbook,(name,columns)=>name==='Rates'?['adult_sell_inr','child_sell_inr','senior_sell_inr','base_sell_inr','mrp_inr'].map(field=>moneyValidation(XLSX.utils.encode_col(columns.indexOf(field)))):[],options.colors);
}

export function createCompletedProductSampleWorkbook(categories: TemplateCategory[] = [], { splitContent = false } = {}) {
  const workbook = createSampleWorkbook(true);
  const category = categories.find(row => row.code === 'DAY_TOURS_SIGHTSEEING') || categories[0];
  const examples = [
    { name: 'Morning', adultPrice: 1175, pickup: '07:00–07:30', start: '07:30', end: '08:30' },
    { name: 'Midday', adultPrice: 1375, pickup: '11:00–11:30', start: '11:30', end: '12:30' },
  ];

  for (const name of PROTOTYPE_IMPORT_SHEETS) {
    const sheet = workbook.Sheets[name];
    const [columns] = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
    const baseRows = XLSX.utils.sheet_to_json<Record<string, string | number | boolean>>(sheet, { defval: '' });
    const rowsToCopy = name === 'Ticket types' ? baseRows : baseRows.slice(0, 1);
    const rows = examples.flatMap((example, index) => {
      const period = example.name.toLowerCase();
      const overrides: Record<string, string | number | boolean> = {
        product_ref: productReference(index),
        product_name: `Munnar ${example.name} Spice Garden Walk`,
        short_description: `A guided ${period} walk through Munnar’s spice gardens with a local host.`,
        full_description: `Spend an hour with a local host in Munnar’s spice gardens. The ${period} walk includes plantation stories, valley views and a tasting of locally grown spices and tea.`,
        highlights: 'Spice garden walk|Plantation stories|Valley viewpoints|Local spice and tea tasting',
        itinerary_stops_json: JSON.stringify([
          { stopName: `${example.name} spice garden entrance`, stopType: 'MEETING_POINT', stayDurationMinutes: 15, travelTimeToNextMinutes: 10 },
          { stopName: `${example.name} tea tasting pavilion`, stopType: 'guided', stayDurationMinutes: 25, ticketPolicy: 'Included' },
        ]),
        labels: 'munnar|spice-garden|guided-tour|family-friendly',
        duration_value: 1,
        option_code: 'STANDARD',
        option_name: 'Standard Guided Walk',
        duration_minutes: 60,
        pickup_timings: example.pickup,
        rate_plan_code: 'RP-STANDARD',
        adult_price: example.adultPrice,
        senior_price: '',
        schedule_code: 'SCH-STANDARD',
        schedule_name: `${example.name} guided walk`,
        slot_code: example.start,
        start_time: example.start,
        end_time: example.end,
      };

      if (name === 'Options') overrides.description = `A shared ${period} walk with a local guide and a spice and tea tasting.`;
      if (category) {
        overrides.category = category.code;
        overrides.sub_category = category.subcategories[0]?.code || '';
      }

      return rowsToCopy.map((row) => columns.map((field) => overrides[field] ?? row[field]));
    });
    workbook.Sheets[name] = XLSX.utils.aoa_to_sheet([columns, ...rows]);
  }
  if (splitContent) splitWorkbookContent(workbook);
  return workbook;
}

function splitWorkbookContent(workbook: XLSX.WorkBook) {
  const [headers, ...rows] = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Products, { header: 1, defval: '' });
  const columns = headers.map(normalizeImportHeader);
  const basics = columns.filter((field) => !PRODUCT_CONTENT_FIELDS.includes(field));
  const content = ['product_ref', ...PRODUCT_CONTENT_FIELDS];
  const project = (fields: string[], data: unknown[][]) => {
    const indexes = fields.map((field) => columns.indexOf(field));
    return XLSX.utils.aoa_to_sheet([fields, ...data.map((row) => indexes.map((index) => row[index]))]);
  };
  workbook.Sheets.Products = project(basics, rows);
  XLSX.utils.book_append_sheet(workbook, project(content, [...rows].reverse()), PRODUCT_CONTENT_SHEET);
  workbook.SheetNames.splice(1, 0, workbook.SheetNames.pop()!);
}

export function createProductTemplateBytes(options:ProductTemplateOptions={}):Uint8Array {
  const workbook = options.blank ? createSampleWorkbook(true) : createCompletedProductSampleWorkbook(options.categories, { splitContent: true });
  if (options.blank) splitWorkbookContent(workbook);
  const destinations=options.destinations||DEFAULT_PRODUCT_DESTINATIONS,lists=XLSX.utils.aoa_to_sheet([[]]);let listColumn=0;
  workbook.Workbook={...workbook.Workbook,Names:[]};
  workbook.Workbook.Names!.push({ Name: 'VOYA_PRODUCT_REFS', Ref: `'Products'!$A$2:$A$${MAX_IMPORT_PRODUCTS + 1}` });
  const named=(name:string,values:readonly string[])=>{const col=XLSX.utils.encode_col(listColumn++);XLSX.utils.sheet_add_aoa(lists,[[name],...(values.length?values:['']).map(value=>[value])],{origin:`${col}1`});workbook.Workbook!.Names!.push({Name:name,Ref:`'Lists'!$${col}$2:$${col}$${Math.max(values.length,1)+1}`});};
  named('VOYA_EMPTY',['']);const countries=[...new Set(destinations.map(row=>row.country))].sort();named('VOYA_COUNTRIES',countries);
  countries.forEach((country,c)=>{const states=[...new Set(destinations.filter(row=>row.country===country).map(row=>row.state))].sort();named(`VOYA_C_${c}_STATES`,states);states.forEach((state,s)=>named(`VOYA_C_${c}_S_${s}_CITIES`,destinations.filter(row=>row.country===country&&row.state===state).map(row=>row.city).sort()));});
  const types=Object.keys(PRODUCT_SUBTYPES);named('VOYA_TYPES',types);types.forEach((type,index)=>named(`VOYA_TYPE_${index}_SUBTYPES`,PRODUCT_SUBTYPES[type]));
  const categories=options.categories||[];named('VOYA_CATEGORIES',categories.map(row=>row.code));categories.forEach((row,index)=>named(`VOYA_CATEGORY_${index}_TAGS`,row.subcategories.map(tag=>tag.code)));
  const destinationSheet=XLSX.utils.json_to_sheet(destinations);destinationSheet['!cols']=[{wch:28},{wch:28},{wch:28}];XLSX.utils.book_append_sheet(workbook,destinationSheet,'Destinations');
  const categorySheet=XLSX.utils.json_to_sheet(categories.flatMap(row=>row.subcategories.length?row.subcategories.map(tag=>({category:row.code,category_name:row.name,sub_category:tag.code,sub_category_name:tag.name})):[{category:row.code,category_name:row.name,sub_category:'',sub_category_name:''}]));categorySheet['!cols']=[{wch:32},{wch:32},{wch:32},{wch:32}];XLSX.utils.book_append_sheet(workbook,categorySheet,'Categories');XLSX.utils.book_append_sheet(workbook,lists,'Lists');
  formatSheets(workbook,Boolean(options.blank));addGuidance(workbook,false,Boolean(options.blank));workbook.Workbook.Sheets=workbook.SheetNames.map(name=>({name,Hidden:name==='Lists'?1:0}));
  return validatedBytes(workbook,(name,columns)=>{
    const validations=Object.entries(importChoices[sections[name]]||{}).flatMap(([field,choices])=>{const column=columns.indexOf(field);return column<0?[]:[listRule(column,`"${choices.join(',')}"`,`Choose ${choices.join(', ')}.`)];});
    const referenceColumn = columns.indexOf('product_ref');
    if (name !== 'Products' && referenceColumn >= 0) {
      validations.push(listRule(referenceColumn, 'VOYA_PRODUCT_REFS', 'Choose the reference of a completed row in Products.'));
    }
    if(name==='Products') {
      const column=(field:string)=>XLSX.utils.encode_col(columns.indexOf(field)),country=`MATCH($${column('country')}2,VOYA_COUNTRIES,0)-1`,states=`INDIRECT("VOYA_C_"&(${country})&"_STATES")`;
      validations.push(listRule(columns.indexOf('country'),'VOYA_COUNTRIES'),listRule(columns.indexOf('state'),`INDIRECT(IFERROR("VOYA_C_"&(${country})&"_STATES","VOYA_EMPTY"))`),listRule(columns.indexOf('city'),`INDIRECT(IFERROR("VOYA_C_"&(${country})&"_S_"&(MATCH($${column('state')}2,${states},0)-1)&"_CITIES","VOYA_EMPTY"))`),listRule(columns.indexOf('sub_type'),`INDIRECT(IFERROR("VOYA_TYPE_"&(MATCH($${column('type')}2,VOYA_TYPES,0)-1)&"_SUBTYPES","VOYA_EMPTY"))`));
      if(categories.length)validations.push(listRule(columns.indexOf('category'),'VOYA_CATEGORIES'),listRule(columns.indexOf('sub_category'),`INDIRECT(IFERROR("VOYA_CATEGORY_"&(MATCH($${column('category')}2,VOYA_CATEGORIES,0)-1)&"_TAGS","VOYA_EMPTY"))`));
    }
    for(const [field,rule]of Object.entries(importNumberRules[sections[name]]||{})) {const index=columns.indexOf(field);if(index<0)continue;const letter=XLSX.utils.encode_col(index);if(rule.money){validations.push(moneyValidation(letter));continue;}const operator=rule.max!==undefined?'between':rule.exclusiveMin?'greaterThan':'greaterThanOrEqual',message=`Enter a ${rule.integer?'whole number':'number'} ${rule.exclusiveMin?'greater than':'at least'} ${rule.min}${rule.max===undefined?'':` and at most ${rule.max}`}.`;validations.push(`<dataValidation type="${rule.integer?'whole':'decimal'}" operator="${operator}" errorStyle="stop" allowBlank="1" showErrorMessage="1" errorTitle="Invalid number" error="${xml(message)}" sqref="${letter}2:${letter}2001"><formula1>${rule.min}</formula1>${rule.max===undefined?'':`<formula2>${rule.max}</formula2>`}</dataValidation>`);}
    return validations;
  },options.colors);
}
