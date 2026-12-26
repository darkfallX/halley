import { parseAst } from 'vitest/node'
import { change, EDGE, EQUAL, type Found, kindOf, LOGIC, SUM } from './plant.ts'

type Node = { type: string; start: number; end: number; [key: string]: any }
const TYPES = /^TS(?!AsExpression|NonNullExpression|SatisfiesExpression|ParameterProperty|InstantiationExpression)/
const NOT_CODE = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments'])
const isText = (n: Node): boolean => n.type === 'TemplateLiteral' || (n.type === 'Literal' && typeof n.value === 'string')
const joinsText = (n: Node): boolean => isText(n) || (n.type === 'BinaryExpression' && (joinsText(n.left) || joinsText(n.right)))
/** Nobody can notice one millisecond more, and the order inside `Math.max` changes nothing. */
const TOO_LONG_TO_COUNT = 1_000
const ORDER_IS_FREE = /^Math\.(min|max)$/

/** Every place in a TypeScript file where one small mistake can be planted. */
export function findInTypeScript(code: string): Found[] {
  const found: Found[] = []
  const text = (n: Node) => code.slice(n.start, n.end)
  const value = (kind: string, n: Node, to: string, says = change(text(n), to)) =>
    found.push({ kind, at: n.start, change: says, edits: [{ start: n.start, end: n.end, to }] })
  const statement = (kind: string, n: Node) =>
    found.push({ kind, at: n.start, change: change(text(n), 'nothing'), edits: [{ start: n.start, end: n.end, to: null }] })

  function operator(n: Node) {
    const to = EDGE[n.operator] ?? EQUAL[n.operator] ?? LOGIC[n.operator] ?? (joinsText(n) ? undefined : SUM[n.operator])
    if (!to) return
    // Comments may stand between the two sides, so look for the operator outside them.
    const between = code.slice(n.left.end, n.right.start).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, c => ' '.repeat(c.length))
    const at = n.left.end + between.indexOf(n.operator)
    const [left, right] = [code.slice(n.start, at), code.slice(at + n.operator.length, n.end)]
    value(kindOf(n.operator), n, LOGIC[n.operator] ? `(${left}) ${to} (${right})` : left + to + right, change(text(n), to))
  }

  function visit(n: Node, parent: Node | null, key: string, optional: boolean) {
    if (TYPES.test(n.type) || n.type === 'ImportDeclaration') return
    if (n.type === 'BinaryExpression' || n.type === 'LogicalExpression') operator(n)
    if (n.type === 'IfStatement') value('check dropped', n.test, 'false')
    if (n.type === 'ConditionalExpression') value('other answer', n.test, `!(${text(n.test)})`)
    if (n.type === 'UnaryExpression' && n.operator === '!' && parent?.operator !== '!' && n.argument.operator !== '!')
      value('not', n, `!!(${text(n.argument)})`)
    if (n.type === 'ThrowStatement') statement('error not raised', n)
    if (n.type === 'ExpressionStatement') {
      const does = n.expression.type === 'AwaitExpression' ? n.expression.argument : n.expression
      const called = does.type === 'CallExpression' && does.callee.type !== 'Super'
      if (called || does.type === 'AssignmentExpression' || does.operator === 'void') statement('line dropped', n)
    }
    const isName = (key === 'key' && parent?.type === 'Property') || (key === 'property' && parent?.type === 'MemberExpression')
    if (n.type === 'Literal' && !isName) {
      if (typeof n.value === 'boolean') value('true or false', n, String(!n.value))
      if (typeof n.value === 'bigint') value('one more', n, `(${text(n)} + 1n)`)
      if (typeof n.value === 'number' && n.value < TOO_LONG_TO_COUNT) value('one more', n, `(${text(n)} + 1)`)
    }
    if (n.type === 'CallExpression' && !optional && !ORDER_IS_FREE.test(text(n.callee))) {
      const [a, b] = n.arguments as Node[]
      const plain = (x?: Node): x is Node => !!x && ['Identifier', 'MemberExpression', 'CallExpression'].includes(x.type)
      if (plain(a) && plain(b) && text(a) !== text(b)) {
        const swapped = code.slice(n.start, a.start) + text(b) + code.slice(a.end, b.start) + text(a) + code.slice(b.end, n.end)
        value('swapped', n, swapped, change(text(n), 'the first two swapped'))
      }
    }
    for (const [name, child] of Object.entries(n))
      if (!NOT_CODE.has(name))
        for (const c of Array.isArray(child) ? child : [child])
          if (typeof c?.type === 'string') visit(c, n, name, optional || n.type === 'ChainExpression')
  }
  visit(parseAst(code, { lang: 'ts' }) as unknown as Node, null, '', false)
  return found
}
