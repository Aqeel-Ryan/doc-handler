import writeXlsx from 'write-excel-file/node';
import { packRows, type FilingPack } from '@marsa/kernel';

/** The filing pack as an Excel workbook: one sheet, the same rows as the CSV, with a first line saying the mapping has not been reviewed. */
export async function packXlsx(p: FilingPack): Promise<Buffer> {
  const rows = packRows(p);
  const sheet = [
    [{ value: `${p.system.name} filing pack ${p.reference}`, fontWeight: 'bold' as const }],
    [{ value: p.reviewNote }],
    [],
    ...rows.map((r, i) => r.map((c) => ({ value: c, ...(i === 0 ? { fontWeight: 'bold' as const } : {}) }))),
  ];
  return (await writeXlsx(sheet as never, { buffer: true })) as Buffer;
}
