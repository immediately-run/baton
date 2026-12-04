import { resolve } from 'node:path';
import ts from 'typescript';

const projects = ['tsconfig.json', 'tsconfig.node.json', 'tsconfig.local.json', 'tsconfig.dashboard.json', 'tsconfig.test-node.json', 'tsconfig.test.json'];
export const diagnosticHost = {
  getCanonicalFileName: (path) => path,
  getCurrentDirectory: ts.sys.getCurrentDirectory,
  getNewLine: () => ts.sys.newLine,
};

export function readProjects(root) {
  return new Map(projects.map((project) => {
    const config = ts.getParsedCommandLineOfConfigFile(resolve(root, project), {}, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw new Error(ts.formatDiagnostics([diagnostic], diagnosticHost));
      },
    });
    if (config.errors.length) throw new Error(ts.formatDiagnostics(config.errors, diagnosticHost));
    return [project, config];
  }));
}
