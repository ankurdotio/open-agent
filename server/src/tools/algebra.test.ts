import { describe, expect, it } from 'vitest';
import algebra from './algebra.js';

describe('algebra tool', () => {
  it('simplifies and differentiates expressions', async () => {
    expect(await algebra.invoke({ operation: 'simplify', expression: 'x + x + 3', variable: 'x' })).toContain('2 * x + 3');
    expect(await algebra.invoke({ operation: 'derivative', expression: 'x^2 + 3*x', variable: 'x' })).toContain('2 * x + 3');
  });

  it('returns real and complex roots, including repeated roots', async () => {
    expect(await algebra.invoke({ operation: 'roots', expression: 'x^2 - 5*x + 6 = 0', variable: 'x' })).toContain('2.000000');
    expect(await algebra.invoke({ operation: 'roots', expression: 'x^2 + 1', variable: 'x' })).toContain('0.000000 + 1.000000i');
    expect(await algebra.invoke({ operation: 'roots', expression: 'x^2 - 2*x + 1', variable: 'x' })).toContain('1.000000');
    expect(await algebra.invoke({ operation: 'roots', expression: 'x^3 - 6*x^2 + 11*x - 6', variable: 'x' })).toContain('3.000000');
  });

  it('rejects invalid and unsafe expressions', async () => {
    for (const expression of ['x^4', 'x=2', 'f(x)', 'x[0]', '"x"', 'import("fs")', 'x + process.env.X', '"2" * x', 'x^2 = 4', '0' ]) {
      await expect(algebra.invoke({ operation: 'roots', expression, variable: 'x' })).rejects.toThrow();
    }
  });
});
