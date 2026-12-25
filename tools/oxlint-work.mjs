import { isBuiltin } from 'node:module';
import { dirname, resolve } from 'node:path';

const runtimeBoundary = {
  create(context) {
    const file = context.filename.replaceAll('\\', '/');
    const web = /(^|\/)apps\/web\/src\//.test(file);
    const contract = /\/(work-contract|contracts)\.ts$/.test(file);
    const service = file.endsWith('/work-service.ts');
    const host = file.endsWith('/real-executor.ts');
    function check(node) {
      const name = node?.value;
      if (typeof name !== 'string') return;
      const path = resolve(dirname(file), name)
        .replaceAll('\\', '/')
        .replace(/\.[cm]?[jt]sx?$/, '');
      const engine = /^(ai|ai-sdk-provider-codex-cli)(\/|$)/.test(name);
      const reason =
        (contract && !path.endsWith('/server/src/work-contract') && '共享输入和结果类型不得依赖运行环境。') ||
        (web &&
          (engine ||
            isBuiltin(name) ||
            /^@workos\/server(\/|$)/.test(name) ||
            (/\/apps\/server\//.test(path) && !/\/server\/src\/(contracts|work-contract)$/.test(path))) &&
          '页面只通过共享契约和本机 API 访问服务。') ||
        (service &&
          (engine || isBuiltin(name) || /\/(codex-[^/]+|real-executor|mock-executor)$/.test(path)) &&
          '工作服务只处理工作生命周期。执行能力由应用入口传入。') ||
        (!host && /^(node:)?child_process$/.test(name) && '应用进程由受控执行器启动。');
      if (reason) context.report({ node, message: reason });
    }
    return {
      ImportDeclaration(node) {
        if (!service || node.importKind !== 'type') check(node.source);
      },
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      CallExpression(node) {
        if (node.callee.name === 'require') check(node.arguments[0]);
      },
    };
  },
};

const noPermissionFromCopy = {
  create(context) {
    return {
      MemberExpression(node) {
        const source = node.object.property ?? node.object;
        if ((source.name ?? source.value) !== 'blockers') return;
        if (
          ['some', 'every', 'includes', 'find', 'indexOf'].includes(node.property.name ?? node.property.value)
        ) {
          context.report({ node, message: '提示文案只用于展示。按钮是否可用请读取服务端返回的 actions。' });
        }
      },
    };
  },
};

export default {
  meta: { name: 'work' },
  rules: { 'runtime-boundary': runtimeBoundary, 'no-permission-from-copy': noPermissionFromCopy },
};
