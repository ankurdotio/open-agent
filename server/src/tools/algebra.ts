import {
  derivative,
  parse,
  polynomialRoot,
  simplify,
  type MathNode,
} from 'mathjs';

import { tool } from 'langchain';
import { z } from 'zod';

const ALLOWED_FUNCTIONS = new Map<string, number>([
  ['sin', 1],
  ['cos', 1],
  ['tan', 1],
  ['log', 1],
  ['exp', 1],
  ['sqrt', 1],
]);

const ALLOWED_OPERATORS = new Set([
  '+',
  '-',
  '*',
  '/',
  '^',
]);

const MAX_EXPRESSION_LENGTH = 200;
const MAX_AST_DEPTH = 30;
const MAX_AST_NODES = 100;
const MAX_EXPONENT = 100;
const MAX_POLYNOMIAL_DEGREE = 3;

type ASTNode = {
  type: string;
  value?: unknown;
  name?: string;
  op?: string;
  fn?: MathNode;
  args?: MathNode[];
  content?: MathNode;
};

type ComplexRoot = {
  re: number;
  im: number;
};

type Operation = 'simplify' | 'derivative' | 'roots';

type AlgebraResult =
  | {
      operation: 'simplify' | 'derivative';
      result: string;
    }
  | {
      operation: 'roots';
      status: 'finite' | 'none' | 'infinite';
      roots: ComplexRoot[];
    };

function getNode(node: MathNode): ASTNode {
  return node as unknown as ASTNode;
}

/**
 * Extract a numeric literal, including unary signs.
 */
function getNumericLiteral(
  node: MathNode,
): number | null {
  const current = getNode(node);

  if (current.type === 'ParenthesisNode') {
    return getNumericLiteral(current.content!);
  }

  if (current.type === 'ConstantNode') {
    const value = current.value;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  if (
    current.type === 'OperatorNode' &&
    current.args?.length === 1 &&
    (current.op === '+' || current.op === '-')
  ) {
    const value = getNumericLiteral(
      current.args[0],
    );

    if (value === null) return null;

    return current.op === '-' ? -value : value;
  }

  return null;
}

/**
 * Validate the parsed mathematical expression.
 */
function validateExpression(
  root: MathNode,
  variable: string,
): void {
  let nodeCount = 0;

  function visit(
    node: MathNode,
    depth: number,
  ): void {
    const current = getNode(node);

    nodeCount++;

    if (nodeCount > MAX_AST_NODES) {
      throw new Error(
        'Expression contains too many nodes',
      );
    }

    if (depth > MAX_AST_DEPTH) {
      throw new Error(
        'Expression is nested too deeply',
      );
    }

    switch (current.type) {
      case 'ConstantNode': {
        const value = current.value;

        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(
            'Only finite numeric constants are allowed',
          );
        }

        return;
      }

      case 'SymbolNode': {
        if (current.name !== variable) {
          throw new Error(
            `Unknown symbol: ${String(current.name)}`,
          );
        }

        return;
      }

      case 'ParenthesisNode': {
        visit(current.content!, depth + 1);
        return;
      }

      case 'FunctionNode': {
        const fn = getNode(current.fn!);
        const args = current.args ?? [];

        if (
          fn.type !== 'SymbolNode' ||
          !ALLOWED_FUNCTIONS.has(
            String(fn.name),
          )
        ) {
          throw new Error(
            'Only documented functions are allowed',
          );
        }

        const expectedArguments =
          ALLOWED_FUNCTIONS.get(
            String(fn.name),
          );

        if (args.length !== expectedArguments) {
          throw new Error(
            `${fn.name} expects ` +
            `${expectedArguments} argument(s)`,
          );
        }

        for (const arg of args) {
          visit(arg, depth + 1);
        }

        return;
      }

      case 'OperatorNode': {
        const operator = String(current.op);
        const args = current.args ?? [];

        if (!ALLOWED_OPERATORS.has(operator)) {
          throw new Error(
            `Operator is not allowed: ${operator}`,
          );
        }

        if (
          args.length !== 1 &&
          args.length !== 2
        ) {
          throw new Error(
            'Invalid operator arguments',
          );
        }

        if (
          args.length === 1 &&
          operator !== '+' &&
          operator !== '-'
        ) {
          throw new Error(
            `Unary operator is not allowed: ${operator}`,
          );
        }

        if (operator === '^') {
          const exponent = getNumericLiteral(
            args[1],
          );

          if (
            exponent === null ||
            !Number.isInteger(exponent) ||
            Math.abs(exponent) > MAX_EXPONENT
          ) {
            throw new Error(
              `Exponent must be an integer between ` +
              `-${MAX_EXPONENT} and ${MAX_EXPONENT}`,
            );
          }
        }

        for (const arg of args) {
          visit(arg, depth + 1);
        }

        return;
      }

      default:
        throw new Error(
          `Expression node is not allowed: ${current.type}`,
        );
    }
  }

  visit(root, 0);
}

/**
 * Parse an expression or normalize a polynomial equation.
 *
 * Root finding accepts an optional trailing = 0 only.
 */
function parseExpression(
  expression: string,
  variable: string,
  allowEquation = false,
): MathNode {
  const input = expression.trim();

  if (!input) {
    throw new Error(
      'Expression cannot be empty',
    );
  }

  if (input.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(
      'Expression is too long',
    );
  }

  if (!input.includes('=')) {
    const node = parse(input);

    validateExpression(node, variable);

    return node;
  }

  if (!allowEquation) {
    throw new Error(
      'Equations are only supported for root finding',
    );
  }

  const parts = input.split('=');

  if (parts.length !== 2) {
    throw new Error('Invalid equation');
  }

  const [left, right] = parts.map(
    (part) => part.trim(),
  );

  if (!left || !right) {
    throw new Error(
      'Both sides of the equation are required',
    );
  }

  if (right !== '0') {
    throw new Error('Polynomial equations must end with = 0');
  }
  const node = parse(left);
  validateExpression(node, variable);
  return node;
}

/**
 * Polynomial representation in ascending degree order.
 *
 * [c0, c1, c2, c3]
 *
 * represents:
 *
 * c0 + c1*x + c2*x^2 + c3*x^3
 */
function trimPolynomial(
  coefficients: number[],
): number[] {
  const result = [...coefficients];

  while (
    result.length > 1 &&
    result[result.length - 1] === 0
  ) {
    result.pop();
  }

  if (
    result.some(
      (value) => !Number.isFinite(value),
    )
  ) {
    throw new Error(
      'Polynomial coefficients must be finite',
    );
  }

  return result;
}

function addPolynomials(
  left: number[],
  right: number[],
): number[] {
  const length = Math.max(
    left.length,
    right.length,
  );

  const result = Array.from(
    { length },
    (_, index) =>
      (left[index] ?? 0) +
      (right[index] ?? 0),
  );

  return trimPolynomial(result);
}

function subtractPolynomials(
  left: number[],
  right: number[],
): number[] {
  const length = Math.max(
    left.length,
    right.length,
  );

  const result = Array.from(
    { length },
    (_, index) =>
      (left[index] ?? 0) -
      (right[index] ?? 0),
  );

  return trimPolynomial(result);
}

function multiplyPolynomials(
  left: number[],
  right: number[],
): number[] {
  const degree =
    left.length + right.length - 2;

  if (degree > MAX_POLYNOMIAL_DEGREE) {
    throw new Error(
      `Polynomial degree cannot exceed ` +
      `${MAX_POLYNOMIAL_DEGREE}`,
    );
  }

  const result = new Array<number>(
    left.length + right.length - 1,
  ).fill(0);

  for (let i = 0; i < left.length; i++) {
    for (
      let j = 0;
      j < right.length;
      j++
    ) {
      result[i + j] +=
        left[i] * right[j];
    }
  }

  return trimPolynomial(result);
}

function dividePolynomialByConstant(
  polynomial: number[],
  divisor: number,
): number[] {
  if (divisor === 0) {
    throw new Error(
      'Division by zero is not allowed',
    );
  }

  return trimPolynomial(
    polynomial.map(
      (coefficient) => coefficient / divisor,
    ),
  );
}

function powerPolynomial(
  polynomial: number[],
  exponent: number,
): number[] {
  if (
    !Number.isInteger(exponent) ||
    exponent < 0
  ) {
    throw new Error(
      'Polynomial exponents must be non-negative integers',
    );
  }

  if (exponent === 0) {
    return [1];
  }

  const degree = polynomial.length - 1;

  if (
    degree * exponent >
    MAX_POLYNOMIAL_DEGREE
  ) {
    throw new Error(
      `Polynomial degree cannot exceed ` +
      `${MAX_POLYNOMIAL_DEGREE}`,
    );
  }

  let result = [1];

  for (let i = 0; i < exponent; i++) {
    result = multiplyPolynomials(
      result,
      polynomial,
    );
  }

  return result;
}

/**
 * Extract polynomial coefficients recursively.
 *
 * No numerical sampling is used.
 */
function extractPolynomialCoefficients(
  node: MathNode,
  variable: string,
): number[] {
  const current = getNode(node);

  switch (current.type) {
    case 'ConstantNode':
      return [Number(current.value)];

    case 'SymbolNode': {
      if (current.name !== variable) {
        throw new Error(
          `Unknown polynomial variable: ${current.name}`,
        );
      }

      return [0, 1];
    }

    case 'ParenthesisNode':
      return extractPolynomialCoefficients(
        current.content!,
        variable,
      );

    case 'OperatorNode': {
      const operator = current.op!;
      const args = current.args!;

      // Unary plus and minus.
      if (args.length === 1) {
        const polynomial =
          extractPolynomialCoefficients(
            args[0],
            variable,
          );

        if (operator === '+') {
          return polynomial;
        }

        if (operator === '-') {
          return polynomial.map(
            (coefficient) => -coefficient,
          );
        }

        throw new Error(
          'Unsupported unary operator',
        );
      }

      const left =
        extractPolynomialCoefficients(
          args[0],
          variable,
        );

      // Handle exponentiation separately.
      if (operator === '^') {
        const exponentPolynomial =
          extractPolynomialCoefficients(
            args[1],
            variable,
          );

        if (
          exponentPolynomial.length !== 1
        ) {
          throw new Error(
            'Polynomial exponent must be constant',
          );
        }

        return powerPolynomial(
          left,
          exponentPolynomial[0],
        );
      }

      const right =
        extractPolynomialCoefficients(
          args[1],
          variable,
        );

      switch (operator) {
        case '+':
          return addPolynomials(
            left,
            right,
          );

        case '-':
          return subtractPolynomials(
            left,
            right,
          );

        case '*':
          return multiplyPolynomials(
            left,
            right,
          );

        case '/': {
          if (right.length !== 1) {
            throw new Error(
              'Division by a variable is not polynomial',
            );
          }

          return dividePolynomialByConstant(
            left,
            right[0],
          );
        }

        default:
          throw new Error(
            `Unsupported polynomial operator: ${operator}`,
          );
      }
    }

    case 'FunctionNode':
      throw new Error(
        'Functions are not supported in polynomial roots',
      );

    default:
      throw new Error(
        `Not a supported polynomial node: ${current.type}`,
      );
  }
}

/**
 * Convert real and complex mathjs roots into
 * a consistent serializable structure.
 */
function normalizeRoot(
  value: number | ComplexRoot,
): ComplexRoot {
  const re =
    typeof value === 'number'
      ? value
      : value.re;

  const im =
    typeof value === 'number'
      ? 0
      : value.im;

  if (
    !Number.isFinite(re) ||
    !Number.isFinite(im)
  ) {
    throw new Error(
      'Root calculation produced invalid values',
    );
  }

  return {
    re: Object.is(re, -0) ? 0 : re,
    im: Object.is(im, -0) ? 0 : im,
  };
}

/**
 * Solve polynomial roots up to degree three.
 */
function solvePolynomialRoots(
  node: MathNode,
  variable: string,
): AlgebraResult {
  const coefficients = trimPolynomial(
    extractPolynomialCoefficients(
      node,
      variable,
    ),
  );

  const degree = coefficients.length - 1;

  // Constant expressions are not polynomials of degree 1 to 3.
  if (degree === 0) {
    throw new Error(
      'Polynomial degree must be between 1 and 3',
    );
  }

  let result: ReturnType<
    typeof polynomialRoot
  >;

  switch (degree) {
    case 1:
      result = polynomialRoot(
        coefficients[0],
        coefficients[1],
      );
      break;

    case 2:
      result = polynomialRoot(
        coefficients[0],
        coefficients[1],
        coefficients[2],
      );
      break;

    case 3:
      result = polynomialRoot(
        coefficients[0],
        coefficients[1],
        coefficients[2],
        coefficients[3],
      );
      break;

    default:
      throw new Error(
        'Polynomial degree must be between 1 and 3',
      );
  }

  const roots = result
    .map(normalizeRoot)
    .sort(
      (a, b) =>
        a.re - b.re || a.im - b.im,
    );

  return {
    operation: 'roots',
    status: 'finite',
    roots,
  };
}

/**
 * Main algebra operation dispatcher.
 */
function executeAlgebra(
  operation: Operation,
  expression: string,
  variable: string,
): AlgebraResult {
  const node = parseExpression(
    expression,
    variable,
    operation === 'roots',
  );

  switch (operation) {
    case 'simplify':
      return {
        operation,
        result: simplify(node).toString(),
      };

    case 'derivative':
      return {
        operation,
        result: simplify(
          derivative(node, variable),
        ).toString(),
      };

    case 'roots':
      return solvePolynomialRoots(
        node,
        variable,
      );
  }
}

/**
 * LangChain tool export.
 */
export default tool(
  ({ operation, expression, variable }) => {
    try {
      const result = executeAlgebra(operation, expression, variable);
      if (result.operation !== 'roots') return result.result;
      const fixed = (value: number) => Math.abs(value) < 0.0000005 ? '0.000000' : value.toFixed(6);
      const roots = result.roots.map(({ re, im }) =>
        Math.abs(im) < 0.0000005
          ? fixed(re)
          : `${fixed(re)} ${im < 0 ? '-' : '+'} ${fixed(Math.abs(im))}i`,
      );
      return `Roots: ${roots.join(', ')}`;
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unknown algebra error';

      throw new Error(
        `Unable to perform ${operation}: ${message}`,
      );
    }
  },
  {
    name: 'algebra',

    description:
      'Simplifies mathematical expressions, computes ' +
      'symbolic derivatives, and finds real or complex ' +
      'roots of polynomials up to degree three. ' +
      'Use it when a student asks a symbolic algebra question. ' +
      'Supported functions: sin, cos, tan, log, exp, sqrt.',

    schema: z.object({
      operation: z.enum([
        'simplify',
        'derivative',
        'roots',
      ]).describe(
        'Algebra operation to perform, for example derivative',
      ),

      expression: z
        .string()
        .min(1)
        .max(MAX_EXPRESSION_LENGTH)
        .describe(
          'Mathematical expression or polynomial equation, for example x^2 - 5*x + 6 = 0',
        ),

      variable: z
        .string()
        .regex(/^[A-Za-z]$/)
        .default('x')
        .describe(
          'Single-letter variable, for example x',
        ),
    }),
  },
);
