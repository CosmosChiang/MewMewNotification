#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const requiredCommands = {
  quality: ['npm run lint', 'npm run locale:check', 'npm run workflow:check', 'npm run test:ci', 'npm run audit:high', 'npm run openspec:check'],
  integration: ['npm run test:integration'],
  package: ['npm run version:check', 'npm run webstore:check', 'npm run package', 'npm run package:validate', 'npm run test:smoke'],
  release: ['npm run version:check']
};

function validateWorkflow(workflow) {
  if (!workflow?.name || !workflow.on || !workflow.jobs) throw new Error('Workflow requires name, triggers, and jobs');
  for (const [name, commands] of Object.entries(requiredCommands)) {
    const job = workflow.jobs[name];
    if (!job?.steps?.length) throw new Error(`Missing workflow job or steps: ${name}`);
    const setupNode = job.steps.find(step => step.uses?.startsWith('actions/setup-node@'));
    if (setupNode?.with?.['node-version-file'] !== '.nvmrc' || setupNode.with['node-version'] !== undefined) {
      throw new Error(`${name} must read its Node version from .nvmrc`);
    }
    const gateIndices = commands.map(command => {
      const index = job.steps.findIndex(step => !step.if && !step['continue-on-error'] &&
        typeof step.run === 'string' && step.run.split(/\r?\n/).some(line => {
          const text = line.trim();
          return text === command || text.startsWith(`${command} `);
        }));
      if (index === -1) throw new Error(`Missing CI gate in ${name}: ${command}`);
      return index;
    });
    if (name === 'package' && gateIndices.some((index, at) => at > 0 && index <= gateIndices[at - 1])) {
      throw new Error('Package CI gates must run in order from version check through smoke test');
    }
  }

  for (const job of Object.values(workflow.jobs)) {
    const references = [job.uses, ...(job.steps || []).map(step => step.uses)].filter(Boolean);
    for (const reference of references) {
      if (!reference.startsWith('./') && !/@[a-f0-9]{40}$/.test(reference)) {
        throw new Error(`Mutable GitHub Actions reference: ${reference}`);
      }
    }
  }
  if (workflow.permissions?.contents !== 'read') throw new Error('Top-level permissions must remain contents: read');
  if (workflow.jobs.release.permissions?.contents !== 'write') throw new Error('Release contents: write must be job-scoped');
}

if (require.main === module) {
  const workflowPath = path.join(__dirname, '.github', 'workflows', 'ci.yml');
  const workflow = yaml.load(fs.readFileSync(workflowPath, 'utf8'), { schema: yaml.JSON_SCHEMA });
  validateWorkflow(workflow);
  const nodeMajor = fs.readFileSync(path.join(__dirname, '.nvmrc'), 'utf8').trim();
  const nodeRange = `${nodeMajor}.x`;
  const { engines } = require('./package.json');
  const lockEngines = require('./package-lock.json').packages[''].engines;
  if (!/^\d+$/.test(nodeMajor) || engines?.node !== nodeRange || lockEngines?.node !== nodeRange) {
    throw new Error('Node versions in .nvmrc, package.json, and package-lock.json must agree');
  }
  process.stdout.write(`Workflow policy OK: ${Object.keys(workflow.jobs).join(', ')}; Node ${nodeRange}\n`);
}

module.exports = { validateWorkflow };
