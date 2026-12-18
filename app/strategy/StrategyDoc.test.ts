import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { headingId, mermaidSteps } from './StrategyDoc';
import { STP_SECTION, stpAnchor } from '@/app/lib/stp';

const md = fs.readFileSync(path.join(process.cwd(), 'docs', 'STP_Trading_System_V1.0.md'), 'utf-8');

describe('strategy page helpers', () => {
  it('turns numbered headings into ids', () => {
    expect(headingId('4.3 回调深度（Pullback）')).toBe('s4-3');
    expect(headingId('5. Setup A：强势股两日回调')).toBe('s5');
    expect(headingId('EMA 的含义')).toBeUndefined();
  });

  it('reads the flowchart steps in order', () => {
    expect(mermaidSteps('flowchart TD\n A[市场] --> B[个股]\n B --> C[回调]')).toEqual(['市场', '个股', '回调']);
  });

  it('every rule link points to a heading that exists in the document', () => {
    const ids = new Set(
      md.split('\n').flatMap((l) => {
        const m = l.match(/^#{2,3} (.*)$/);
        const id = m ? headingId(m[1]) : undefined;
        return id ? [id] : [];
      }),
    );
    for (const s of new Set(Object.values(STP_SECTION))) expect(ids, `section ${s}`).toContain(stpAnchor(s));
    expect(ids).toContain('s13');
    expect(ids).toContain('s12');
  });
});
