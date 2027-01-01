import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installFake } from '../helpers/harness.js';

const ENTRY = fileURLToPath(new URL('../../dist/index.js', import.meta.url));
const BROWSER = '/Applications/Example Browser.app/Contents/MacOS/Example Browser';
const DOCKER = '/Applications/Docker.app/Contents/MacOS/com.docker.backend';

/**
 * 60,000 rows, about 12 MB. Every 100th row, 600 in all, is Docker's: one
 * connection and 10 bytes in, in turn to registry.example and hub.example.
 */
function longHistory(): string {
  const rows = Array.from({ length: 60_000 }, (_, index) => {
    const minute = String(Math.floor(index / 1000)).padStart(2, '0');
    const [host, count, bytes, app] =
      index % 100 === 0 ? [index % 200 === 0 ? 'registry.example' : 'hub.example', 1, 10, DOCKER] : [`host-${index % 4000}.service.example`, 2, 500, BROWSER];
    return `2026-11-22 15:${minute}:00,out,501,203.0.113.10,${host},6,443,${count},0,${bytes},0,${app}/Contents/Helpers/Example Helper,${app}`;
  });
  return ['date,direction,uid,ipAddress,remoteHostname,protocol,port,connectCount,denyCount,byteCountIn,byteCountOut,connectingExecutable,parentAppExecutable', ...rows, ''].join('\n');
}

/**
 * 0.2.4 held every row in memory. For 31 days on a real Mac that took about
 * 5.5 GB, more than Node allows, so the process died and the client saw only
 * "Connection closed". Here the limit is 96 MB, and the history is shorter.
 */
describe('a long traffic history', () => {
  let dir: string;
  let client: Client;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'lsmcp-long-'));
    const fake = installFake(dir);
    writeFileSync(path.join(fake.stateDir, 'traffic.csv'), longHistory());
    client = new Client({ name: 'e2e', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['--max-old-space-size=96', ENTRY, '--cli-path', fake.cliPath, '--elevation', 'none', '--data-dir', path.join(dir, 'data')],
        env: { HOME: dir, PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
        stderr: 'ignore',
      }),
    );
  }, 60_000);

  afterAll(async () => {
    await client?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is summarized without running out of memory', async () => {
    const result = await client.callTool({ name: 'get_traffic', arguments: { app: 'docker', last_minutes: 44_640, sort_by: 'connections' } });
    const report = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? '');
    expect(report.totals).toEqual({ rows: 600, connections: 600, denied: 0, bytesIn: 6000, bytesOut: 0 });
    expect(report.entries).toEqual([
      { app: DOCKER, host: 'registry.example', connections: 300, denied: 0, bytesIn: 3000, bytesOut: 0, firstSeen: '2026-11-22 15:00:00', lastSeen: '2026-11-22 15:59:00', ports: ['443'] },
      { app: DOCKER, host: 'hub.example', connections: 300, denied: 0, bytesIn: 3000, bytesOut: 0, firstSeen: '2026-11-22 15:00:00', lastSeen: '2026-11-22 15:59:00', ports: ['443'] },
    ]);
  });
});
