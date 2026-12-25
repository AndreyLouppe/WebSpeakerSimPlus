// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Unit tests of `docs/parity/features/F12-report.md`: the document, and AC5 without a browser. */

import { describe, expect, it } from 'vitest';
import { renderReportHtml } from './report-html.js';
import type { ReportModel } from './report-model.js';

const HOSTILE = '"><script>alert(1)</script><img src=x onerror=alert(2)> & \'';

const model: ReportModel = {
  title: HOSTILE,
  activeTexts: [HOSTILE],
  legend: [HOSTILE],
  sections: [
    { id: 'pictures', title: 'Views', tables: [] },
    {
      id: 'sources',
      title: 'Point sources',
      tables: [{ title: HOSTILE, note: HOSTILE, columns: [HOSTILE], rows: [[HOSTILE], ['-1.0']] }],
    },
    { id: 'sub-arrays', title: 'Subwoofer arrays', tables: [] },
  ],
};

const html = renderReportHtml(model, [{ title: HOSTILE, dataUrl: 'data:image/png;base64,AAAA' }]);

describe('renderReportHtml', () => {
  it('writes every text as text (AC5)', () => {
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img src=x');
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt; &amp; &#39;');
  });

  it('refers to no other file and forbids it', () => {
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`,
    );
    expect(html).not.toMatch(/(src|href)="(?!data:)/);
    expect(html).not.toContain('url(');
  });

  it('has one section per id, the pictures in theirs, numbers marked', () => {
    expect([...html.matchAll(/<section data-section="([^"]+)">/g)].map((m) => m[1])).toEqual([
      'pictures',
      'sources',
      'sub-arrays',
    ]);
    expect(html.indexOf('<figure>')).toBeLessThan(html.indexOf('data-section="sources"'));
    expect(html).toContain('<td class="n">-1.0</td>');
    expect(html).toContain('<p>None.</p>');
  });

  it('repeats title and note of a table on each page, and breaks only words too long', () => {
    const rows = Array.from({ length: 20 }, () => ['Front Fill R', 'Mittelhochtonlautsprecher']);
    const table = { title: 'Array', note: 'Its note.', columns: ['A', 'B'], rows };
    const long = renderReportHtml(
      {
        title: 'T',
        activeTexts: [],
        legend: [],
        sections: [{ id: 'sources', title: 'S', tables: [table] }],
      },
      [],
    );
    expect(long).toMatch(/<thead><tr><th class="title" colspan="2">Array<span>Its note\.<\/span>/);
    expect(long).toContain('<td>Front Fill R</td><td class="long">Mittelhoch');
    expect(long).not.toContain('class="legend"');
  });
});
