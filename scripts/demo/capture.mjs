// Runs the built CLI on examples/ and writes website/demo-data.json.
// All terminal output in the demo comes from these runs and from files in examples/.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand, writeDemoData } from './capture-helpers.mjs';

const fromRepo = (file) => fileURLToPath(new URL(`../../${file}`, import.meta.url));

async function pullsafe(cwd, args, expectedCode) {
  const result = await runCommand(process.execPath, [fromRepo('dist/cli.js'), ...args], { cwd });
  if (result.code !== expectedCode) {
    throw new Error(`Expected exit code ${expectedCode} in ${cwd}, got ${result.code}\n${result.output}`);
  }
  return result;
}

const command = (text) => ({ type: 'command', text });
const output = (text) => ({ type: 'output', text });
const pause = (ms) => ({ type: 'pause', ms });

const jumpText = await readFile(fromRepo('examples/jump/compose.yaml'), 'utf8');
const database = jumpText.slice(jumpText.indexOf('  db:'), jumpText.indexOf('\n\n  orders:'));

// The first scene uses the db service of examples/jump on its own, so that the report fits the screen.
const scratch = await mkdtemp(path.join(os.tmpdir(), 'pullsafe-demo-'));
try {
  const only = `services:\n${database}\n\nvolumes:\n  pgdata:\n`;
  await writeFile(path.join(scratch, 'compose.yaml'), only);
  const { services } = JSON.parse(await readFile(fromRepo('examples/jump/.pullsafe.json'), 'utf8'));
  const record = { version: 1, services: { db: services.db } };
  await writeFile(path.join(scratch, '.pullsafe.json'), JSON.stringify(record));
  const jump = await pullsafe(scratch, [], 1);
  const mongo = await pullsafe(fromRepo('examples/jump'), ['--json'], 1);
  const floating = await pullsafe(fromRepo('examples/floating'), ['--from', 'db=17.6', '--from', 'shop=8.0.40', '--json'], 1);
  const clean = await pullsafe(fromRepo('examples/clean'), [], 0);

  // What jq -c prints for the two filters shown, taken from the real reports.
  const stops = JSON.parse(mongo.stdout)
    .findings.map(({ service, kind, via }) => `${JSON.stringify({ service, kind, via })}\n`)
    .join('');
  const versions = JSON.parse(floating.stdout)
    .services.map(({ image, from, to }) => `${JSON.stringify({ image, from, to })}\n`)
    .join('');

  // The card has room for the findings, not for the steps, sources and totals.
  const card = jump.output
    .split('\n')
    .filter((line) => !line.startsWith('  - ') && !line.includes('https://'))
    .slice(0, -3)
    .join('\n');

  await writeDemoData(fromRepo('website/demo-data.json'), {
    product: 'pullsafe',
    tagline: 'Know before docker compose pull breaks a database.',
    install: 'npx pullsafe',
    url: 'https://pullsafe-cli.pages.dev',
    accent: '#a3e635',
    og: { command: 'npx pullsafe', text: card },
    scenes: [
      {
        title: 'Stop the pull',
        caption: 'PostgreSQL 17 is running. The compose file now says 18 and still mounts the old path.',
        hold: 9500,
        steps: [command('npx pullsafe && docker compose pull'), output(jump.output)],
      },
      {
        title: 'See what a moving tag means today',
        caption: 'latest and mysql:8 are looked up in the registry. No image is downloaded.',
        hold: 6500,
        steps: [
          command('npx pullsafe --from db=17.6 --from shop=8.0.40 --json > report.json'),
          command("jq -c '.services[] | {image, from, to}' report.json"),
          output(versions),
        ],
      },
      {
        title: 'Get the stops in between',
        caption: 'MongoDB 6.0 cannot go straight to 8.0. The report lists the version to stop at.',
        hold: 5000,
        steps: [
          command("npx pullsafe --json | jq -c '.findings[] | {service, kind, via}'"),
          output(stops),
        ],
      },
      {
        title: 'Nothing to stop',
        caption: 'When every database stays in its series, the exit code is 0 and the pull goes on.',
        hold: 4500,
        steps: [command('npx pullsafe'), output(clean.output), pause(700), command('echo "exit code $?"'), output(`exit code ${clean.code}\n`)],
      },
    ],
  });
} finally {
  await rm(scratch, { recursive: true, force: true });
}
