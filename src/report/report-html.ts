// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The report as one HTML document that needs nothing else. No DOM. A project may come from someone
 * else: every text is escaped, and the content security policy lets nothing run or load.
 */

import type { ReportModel, ReportSection, ReportTable } from './report-model.js';

/** A picture of the section `pictures`. */
export interface ReportPicture {
  readonly title: string;
  readonly dataUrl: string; // data:image/png;base64,…
}

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

/** 17 columns must fit 980 CSS px, the width of a landscape Letter page inside its margins. */
const STYLE = `
@page { size: landscape; margin: 10mm; }
* { box-sizing: border-box; }
html { background: #fff; color: #000; }
body { margin: 0 auto; padding: 12px; max-width: 1040px; font: 11px/1.3 system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; }
@media print { body { max-width: none; padding: 0; } }
h1 { font-size: 17px; margin: 0 0 8px; overflow-wrap: anywhere; }
h2 { font-size: 13px; margin: 14px 0 4px; border-bottom: 2px solid #000; break-after: avoid; }
h3, caption { font-size: 11.5px; font-weight: 700; text-align: left; margin: 8px 0 2px; break-after: avoid; overflow-wrap: anywhere; }
p { margin: 2px 0 4px; overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #777; padding: 2px 3px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #e8e8e8; font-size: 10px; overflow-wrap: normal; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
td.n { text-align: right; white-space: nowrap; }
table.items { width: auto; min-width: 45%; }
figure { margin: 0 0 10px; break-inside: avoid; text-align: center; }
figcaption { font-weight: 700; text-align: left; margin-bottom: 2px; }
img { max-width: 100%; max-height: 170mm; height: auto; }
`;

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

/** A complete HTML document. The pictures go into the section `pictures`. */
export function renderReportHtml(model: ReportModel, pictures: readonly ReportPicture[]): string {
  const title = escapeHtml(model.title);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    `<h1>${title}</h1>`,
    ...model.sections.map((section) => renderSection(section, pictures)),
    '</body>',
    '</html>',
  ].join('\n');
}

function renderSection(section: ReportSection, pictures: readonly ReportPicture[]): string {
  const content =
    section.id === 'pictures'
      ? pictures.map(renderPicture)
      : section.tables.map((table) => renderTable(table));
  return [
    `<section data-section="${section.id}">`,
    `<h2>${escapeHtml(section.title)}</h2>`,
    ...(content.length > 0 ? content : ['<p>None.</p>']),
    '</section>',
  ].join('\n');
}

function renderPicture({ title, dataUrl }: ReportPicture): string {
  const name = escapeHtml(title);
  return `<figure><figcaption>${name}</figcaption><img src="${escapeHtml(dataUrl)}" alt="${name}"></figure>`;
}

function renderTable({ title, note, columns, rows }: ReportTable): string {
  const heading = title === null ? '' : `<h3>${escapeHtml(title)}</h3>`;
  const remark = note === null ? '' : `<p>${escapeHtml(note)}</p>`;
  if (rows.length === 0) return `${heading}<p>None.</p>`;
  const head = columns.map((c) => `<th scope="col">${escapeHtml(c)}</th>`).join('');
  const body = rows.map((row) => `<tr>${row.map(renderCell).join('')}</tr>`).join('\n');
  const kind = columns[0] === 'Item' ? ' class="items"' : '';
  return `${heading}${remark}<table${kind}><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table>`;
}

/** Numbers are set to the right and never broken. */
function renderCell(text: string): string {
  const isNumber = /^(-?\d+(\.\d+)?|—)$/.test(text);
  return `<td${isNumber ? ' class="n"' : ''}>${escapeHtml(text)}</td>`;
}
