import { Workbook } from 'exceljs';
import {
  ImportFileError,
  MAX_FILE_BYTES,
  MAX_ROWS,
  parseCsv,
  parseImportFile,
} from './import-parser';

const csv = (s: string) => Buffer.from(s, 'utf8');

describe('parseCsv', () => {
  it('parses simple rows', () => {
    expect(parseCsv('a,b\n1,2\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('handles quoted fields, escaped quotes and embedded newlines', () => {
    const grid = parseCsv('name,desc\n"Rice, 5kg","line1\nline2"\n"say ""hi""",x');
    expect(grid[1]).toEqual(['Rice, 5kg', 'line1\nline2']);
    expect(grid[2]![0]).toBe('say "hi"');
  });

  it('sniffs semicolon and tab delimiters', () => {
    expect(parseCsv('a;b\n1;2')[1]).toEqual(['1', '2']);
    expect(parseCsv('a\tb\n1\t2')[1]).toEqual(['1', '2']);
  });
});

describe('parseImportFile — CSV', () => {
  it('parses a basic CSV with header + rows', async () => {
    const t = await parseImportFile(
      'products.csv',
      csv('Product Name,SKU,Selling Price\nRice,SKU-1,150\n'),
    );
    expect(t.format).toBe('csv');
    expect(t.columns).toEqual(['Product Name', 'SKU', 'Selling Price']);
    expect(t.rows).toEqual([['Rice', 'SKU-1', '150']]);
  });

  it('decodes UTF-16LE with BOM', async () => {
    const text = 'Name,SKU\nስንት,SKU-1\n';
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const t = await parseImportFile('p.csv', buf);
    expect(t.rows[0]![0]).toBe('ስንት');
  });

  it('strips UTF-8 BOM', async () => {
    const t = await parseImportFile('p.csv', csv('﻿Name,SKU\nA,S1\n'));
    expect(t.columns[0]).toBe('Name');
  });

  it('ignores completely empty rows and pads short rows', async () => {
    const t = await parseImportFile('p.csv', csv('A,B,C\n1,2\n\n3,4,5\n'));
    expect(t.rows).toEqual([
      ['1', '2', ''],
      ['3', '4', '5'],
    ]);
  });

  it('rejects empty files and missing headers', async () => {
    await expect(parseImportFile('p.csv', csv(''))).rejects.toBeInstanceOf(ImportFileError);
    await expect(parseImportFile('p.csv', csv('\n\n'))).rejects.toBeInstanceOf(ImportFileError);
    await expect(parseImportFile('p.csv', csv('   \n   \n'))).rejects.toBeInstanceOf(
      ImportFileError,
    );
  });

  it('treats an all-empty first row as empty and uses the next row as header', async () => {
    const t = await parseImportFile('p.csv', csv(',,\nName,SKU\nA,S1\n'));
    expect(t.columns).toEqual(['Name', 'SKU']);
    expect(t.rows).toEqual([['A', 'S1']]);
  });

  it('rejects binary content renamed as .csv', async () => {
    const buf = Buffer.concat([csv('Name,SKU\n'), Buffer.alloc(64, 0)]);
    await expect(parseImportFile('p.csv', buf)).rejects.toThrow('text CSV');
  });

  it('detects and skips a sparse title row above the real header', async () => {
    const t = await parseImportFile(
      'p.csv',
      csv('Product List 2024\nName,SKU,Price\nRice,R-1,150\n'),
    );
    expect(t.columns).toEqual(['Name', 'SKU', 'Price']);
    expect(t.rows).toEqual([['Rice', 'R-1', '150']]);
  });

  it('keeps a genuine two-column file on row 1 as header', async () => {
    const t = await parseImportFile('p.csv', csv('Name,SKU\nA,S1\nB,S2\n'));
    expect(t.columns).toEqual(['Name', 'SKU']);
    expect(t.rows).toHaveLength(2);
  });

  it('parses semicolon-delimited CSV end to end', async () => {
    const t = await parseImportFile('p.csv', csv('Name;SKU;Price\nRice;R-1;150\n'));
    expect(t.columns).toEqual(['Name', 'SKU', 'Price']);
    expect(t.rows).toEqual([['Rice', 'R-1', '150']]);
  });

  it('treats quotes inside unquoted fields as literal text', async () => {
    const t = await parseImportFile('p.csv', csv('A,B\n12" board,2\nx,y\n'));
    expect(t.rows[0]).toEqual(['12" board', '2']);
  });

  it('rejects unterminated quoted fields as corrupt', async () => {
    await expect(
      parseImportFile('p.csv', csv('A,B\n"unclosed,2\nmore,rows\n')),
    ).rejects.toMatchObject({ code: 'CORRUPT_FILE' });
  });

  it('rejects a header-only file with no data rows', async () => {
    await expect(parseImportFile('p.csv', csv('A,B,C\n'))).rejects.toMatchObject({
      code: 'EMPTY_FILE',
    });
  });

  it('preserves duplicate headers for the mapping stage to resolve', async () => {
    const t = await parseImportFile('p.csv', csv('Name,Name,SKU\nA,x,S1\n'));
    expect(t.columns).toEqual(['Name', 'Name', 'SKU']);
  });

  it('decodes UTF-16BE with BOM', async () => {
    const text = 'Name,SKU\nAbc,S1\n';
    const le = Buffer.from(text, 'utf16le');
    const swapped = Buffer.alloc(le.length);
    for (let i = 0; i < le.length; i += 2) {
      swapped[i] = le[i + 1]!;
      swapped[i + 1] = le[i]!;
    }
    const buf = Buffer.concat([Buffer.from([0xfe, 0xff]), swapped]);
    const t = await parseImportFile('p.csv', buf);
    expect(t.columns).toEqual(['Name', 'SKU']);
    expect(t.rows[0]).toEqual(['Abc', 'S1']);
  });
});

describe('parseImportFile — format guards', () => {
  it('rejects .xls and .xlsm by extension', async () => {
    await expect(parseImportFile('old.xls', csv('a,b'))).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
    });
    await expect(parseImportFile('m.xlsm', csv('a,b'))).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
    });
  });

  it('rejects OLE2 magic even with .csv extension', async () => {
    const ole = Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      csv('junk'),
    ]);
    await expect(parseImportFile('sneaky.csv', ole)).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
    });
  });

  it('rejects unknown extensions', async () => {
    await expect(parseImportFile('data.txt', csv('a,b'))).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
    });
  });

  it('rejects oversized buffers', async () => {
    const big = Buffer.alloc(MAX_FILE_BYTES + 1, 0x61);
    await expect(parseImportFile('big.csv', big)).rejects.toMatchObject({ code: 'TOO_LARGE' });
  });

  it('rejects too many rows', async () => {
    const lines = ['A', ...Array.from({ length: MAX_ROWS + 1 }, (_, i) => `r${i}`)];
    await expect(parseImportFile('p.csv', csv(lines.join('\n')))).rejects.toMatchObject({
      code: 'TOO_MANY_ROWS',
    });
  });
});

describe('parseImportFile — XLSX', () => {
  async function xlsxBuffer(build: (wb: Workbook) => void): Promise<Buffer> {
    const wb = new Workbook();
    build(wb);
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf as ArrayBuffer);
  }

  it('parses a real xlsx workbook', async () => {
    const buf = await xlsxBuffer((wb) => {
      const ws = wb.addWorksheet('Products');
      ws.addRow(['Name', 'SKU', 'Price']);
      ws.addRow(['Rice', 'R-1', 150]);
      ws.addRow(['Oil', 'O-1', 300]);
    });
    const t = await parseImportFile('p.xlsx', buf);
    expect(t.format).toBe('xlsx');
    expect(t.sheetName).toBe('Products');
    expect(t.columns).toEqual(['Name', 'SKU', 'Price']);
    expect(t.rows).toEqual([
      ['Rice', 'R-1', '150'],
      ['Oil', 'O-1', '300'],
    ]);
  });

  it('lists all worksheets and honors sheet selection', async () => {
    const buf = await xlsxBuffer((wb) => {
      const a = wb.addWorksheet('First');
      a.addRow(['H1']);
      a.addRow(['x']);
      const b = wb.addWorksheet('Second');
      b.addRow(['H2']);
      b.addRow(['y']);
    });
    const all = await parseImportFile('p.xlsx', buf);
    expect(all.sheets.map((s) => s.name)).toEqual(['First', 'Second']);
    expect(all.sheetName).toBe('First');
    const second = await parseImportFile('p.xlsx', buf, 'Second');
    expect(second.sheetName).toBe('Second');
    expect(second.columns).toEqual(['H2']);
  });

  it('reads formula cached results without executing formulas', async () => {
    const buf = await xlsxBuffer((wb) => {
      const ws = wb.addWorksheet('S');
      ws.addRow(['Name', 'Total']);
      ws.addRow(['Rice', { formula: '1+1', result: 2 } as never]);
    });
    const t = await parseImportFile('p.xlsx', buf);
    expect(t.rows[0]![1]).toBe('2');
  });

  it('rejects corrupted xlsx content', async () => {
    const fake = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), csv('not a zip')]);
    await expect(parseImportFile('p.xlsx', fake)).rejects.toMatchObject({
      code: 'CORRUPT_FILE',
    });
  });

  it('rejects .xlsx without zip magic', async () => {
    await expect(parseImportFile('p.xlsx', csv('a,b\n1,2'))).rejects.toMatchObject({
      code: 'CORRUPT_FILE',
    });
  });

  it('skips a sparse title row above the worksheet header', async () => {
    const buf = await xlsxBuffer((wb) => {
      const ws = wb.addWorksheet('Products');
      ws.addRow(['Acme Product Export']);
      ws.addRow(['Name', 'SKU', 'Price']);
      ws.addRow(['Rice', 'R-1', 150]);
    });
    const t = await parseImportFile('p.xlsx', buf);
    expect(t.columns).toEqual(['Name', 'SKU', 'Price']);
    expect(t.rows).toEqual([['Rice', 'R-1', '150']]);
  });

  it('reads error cells as empty rather than failing', async () => {
    const buf = await xlsxBuffer((wb) => {
      const ws = wb.addWorksheet('S');
      ws.addRow(['Name', 'Calc']);
      ws.addRow(['Rice', { formula: '1/0', result: { error: '#DIV/0!' } } as never]);
    });
    const t = await parseImportFile('p.xlsx', buf);
    expect(t.rows[0]![1]).toBe('');
  });
});
