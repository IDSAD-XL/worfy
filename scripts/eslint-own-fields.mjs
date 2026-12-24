// An ESLint rule: the renderer draws no native select, checkbox or radio (worfy-polish ticket 363, ADR-0106).
//
// worfy has its own: Select (src/renderer/theme/Select.tsx), Checkbox (theme/kit/Checkbox.tsx) and RadioGroup with
// RadioOption (theme/kit/RadioGroup.tsx). A native one looks foreign on both themes and takes no token of tokens.css.
// The rule reads the markup: `<select>`, `<input type="checkbox">` and `<input type="radio">`, the type also in braces,
// in a template, in a branch of a condition, on a side of `??`, or with `as const`, and the same through createElement. A type kept in a variable or spread
// from an object is not seen.

const OWN = {
  select: 'nativeSelect',
  checkbox: 'nativeCheckbox',
  radio: 'nativeRadio',
}

// Every string a value may be, as far as it is written in place.
const stringsOf = (node) => {
  switch (node?.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [node.value] : []
    case 'TemplateLiteral':
      return node.expressions.length === 0 ? [node.quasis[0].value.cooked] : []
    case 'ConditionalExpression':
      return [...stringsOf(node.consequent), ...stringsOf(node.alternate)]
    case 'LogicalExpression':
      return [...stringsOf(node.left), ...stringsOf(node.right)]
    case 'JSXExpressionContainer':
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
      return stringsOf(node.expression)
    default:
      return []
  }
}

export const ownFields = {
  meta: {
    type: 'problem',
    docs: { description: 'The renderer draws its own Select, Checkbox and RadioGroup, never the native ones' },
    schema: [],
    messages: {
      nativeSelect: 'No native <select> in the renderer (ADR-0106): take Select of src/renderer/theme/Select.tsx.',
      nativeCheckbox: 'No native checkbox in the renderer (ADR-0106): take Checkbox of src/renderer/theme/kit/Checkbox.tsx.',
      nativeRadio: 'No native radio in the renderer (ADR-0106): take RadioGroup with RadioOption of src/renderer/theme/kit/RadioGroup.tsx.',
    },
  },
  create(context) {
    const check = (node, tag, type) => {
      if (tag === 'select') context.report({ node, messageId: OWN.select })
      if (tag !== 'input') return
      for (const kind of new Set(stringsOf(type))) {
        if (kind === 'checkbox' || kind === 'radio') context.report({ node, messageId: OWN[kind] })
      }
    }
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier') return
        const type = node.attributes.find((each) => each.type === 'JSXAttribute' && each.name.name === 'type')
        check(node, node.name.name, type?.value)
      },
      // React's createElement(tag, props), and document.createElement(tag), whose type is set later.
      CallExpression(node) {
        const { callee } = node
        const name = callee.type === 'MemberExpression' ? callee.property.name : callee.name
        if (name !== 'createElement') return
        const [tag, props] = node.arguments
        const type = props?.type === 'ObjectExpression' ? props.properties.find((each) => each.type === 'Property' && each.key.name === 'type') : undefined
        for (const each of stringsOf(tag)) check(node, each, type?.value)
      },
    }
  },
}
