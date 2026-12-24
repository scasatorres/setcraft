// A module under apps/api/src/modules is reached only through its index.
import path from 'node:path'

const MODULE = /\/apps\/api\/src\/modules\/([^/]+)(?:\/(.*))?$/

export default {
  meta: {
    type: 'problem',
    messages: { internal: 'Import the "{{module}}" module through its public index.' },
    schema: [],
  },
  create(context) {
    const file = context.filename.split(path.sep).join('/')
    const own = MODULE.exec(file)?.[1]

    function check(node) {
      const source = node?.value
      if (typeof source !== 'string' || !source.startsWith('.')) return
      const target = path.posix.join(path.posix.dirname(file), source)
      const [, module, inner] = MODULE.exec(target) ?? []
      if (!module || module === own) return
      if (inner && !/^index(\.[jt]s)?$/.test(inner)) {
        context.report({ node, messageId: 'internal', data: { module } })
      }
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
    }
  },
}
