const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { validateWorkflow } = require('../validate-workflow');

function readWorkflow() {
  const source = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/ci.yml'), 'utf8');
  return yaml.load(source, { schema: yaml.JSON_SCHEMA });
}

test('checks the SHA of an inline uses step', () => {
  const workflow = readWorkflow();
  workflow.jobs.package.steps[0].uses = 'actions/checkout@v6';
  expect(() => validateWorkflow(workflow)).toThrow('Mutable GitHub Actions reference');
});

test('requires the audit as an active step in the quality job', () => {
  const workflow = readWorkflow();
  const audit = workflow.jobs.quality.steps.find(step => step.run === 'npm run audit:high');
  audit.run = '# npm run audit:high';
  workflow.jobs.package.steps.push({ run: 'npm run audit:high' });
  expect(() => validateWorkflow(workflow)).toThrow('Missing CI gate in quality: npm run audit:high');
});

test('rejects a Node version that overrides the shared version file', () => {
  const workflow = readWorkflow();
  const setupNode = workflow.jobs.release.steps.find(step => step.uses?.startsWith('actions/setup-node@'));
  setupNode.with['node-version'] = '24.x';
  expect(() => validateWorkflow(workflow)).toThrow('release must read its Node version from .nvmrc');
});
