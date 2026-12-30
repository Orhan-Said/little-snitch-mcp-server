import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

interface LaunchArgument {
  readonly type: 'positional' | 'named';
  readonly name?: string;
  readonly value?: string;
  readonly default?: string;
}

interface RegistryEntry {
  readonly $schema: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly repository: { readonly url: string; readonly source: string };
  readonly version: string;
  readonly packages: readonly { readonly packageArguments: readonly LaunchArgument[] }[];
}

/** The arguments a client puts after the package name. VS Code builds them this way. */
function launchArguments(entry: RegistryEntry, allow?: string): readonly string[] {
  return entry.packages
    .flatMap((item) => item.packageArguments)
    .flatMap((argument) =>
      argument.type === 'named'
        ? [argument.name ?? '', argument.value ?? allow ?? argument.default ?? '']
        : [argument.value ?? ''],
    );
}

function readJson<T>(relative: string): T {
  return JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8')) as T;
}

const pkg = readJson<{ readonly name: string; readonly version: string; readonly mcpName?: string }>('package.json');

describe('the MCP Registry entry', () => {
  const entry = readJson<RegistryEntry>('server.json');

  // The registry compares both names letter by letter, and grants only io.github.<GitHub login>/,
  // with the capitals of the login.
  it('has the name that the npm package claims, under the GitHub login that owns it', () => {
    expect(entry.name).toBe('io.github.Orhan-Said/little-snitch-mcp-server');
    expect(pkg.mcpName).toBe('io.github.Orhan-Said/little-snitch-mcp-server');
  });

  it('follows the schema version the registry accepts and names the repository', () => {
    expect(entry.$schema).toBe('https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
    expect(entry.repository).toEqual({ url: 'https://github.com/Orhan-Said/little-snitch-mcp-server', source: 'github' });
  });

  // Compared whole, so that an argument or variable added later cannot go unnoticed.
  // The settings are launch arguments and not environment variables: the server ranks a flag
  // above a variable, and some clients drop an empty variable or replace a fixed one.
  it('starts this version of the npm package over stdio, with these arguments and no variables', () => {
    const description = expect.any(String) as string;
    expect(pkg.name).toBe('little-snitch-mcp-server');
    expect(entry.version).toBe(pkg.version);
    expect(entry.packages).toEqual([
      {
        registryType: 'npm',
        identifier: 'little-snitch-mcp-server',
        version: pkg.version,
        runtimeHint: 'npx',
        transport: { type: 'stdio' },
        packageArguments: [
          { type: 'positional', value: '--elevation=auto', description, isRequired: true },
          { type: 'positional', value: '--unattended-writes=false', description, isRequired: true },
          { type: 'named', name: '--allow', default: 'none', description, isRequired: true },
        ],
      },
    ]);
  });

  it('says it is unofficial, within the length the registry accepts', () => {
    expect(entry.title).toContain('unofficial');
    expect(entry.title.length).toBeLessThanOrEqual(100);
    expect(entry.description.length).toBeGreaterThan(20);
    expect(entry.description.length).toBeLessThanOrEqual(100);
  });

  describe('in a shell that asks for every change without approval', () => {
    const inherited = {
      LITTLE_SNITCH_MCP_ALLOW: 'all',
      LITTLE_SNITCH_MCP_ELEVATION: 'none',
      LITTLE_SNITCH_MCP_UNATTENDED_WRITES: 'true',
    };
    const settings = (argv: readonly string[]) => {
      const { allow, elevation, unattendedWrites } = loadConfig(inherited, argv, '/Users/someone');
      return { allow: [...allow], elevation, unattendedWrites };
    };

    it('starts read-only with the approval on, also when the person clears the field', () => {
      const readOnly = { allow: [], elevation: 'auto', unattendedWrites: false };
      expect(settings(launchArguments(entry))).toEqual(readOnly);
      expect(settings(launchArguments(entry, ''))).toEqual(readOnly);
      // Some clients join a flag and its value.
      expect(settings(['--elevation=auto', '--unattended-writes=false', '--allow=none'])).toEqual(readOnly);
    });

    it('allows only what the person enters, with the approval still on', () => {
      expect(settings(launchArguments(entry, 'rules'))).toEqual({
        allow: ['rules'],
        elevation: 'auto',
        unattendedWrites: false,
      });
    });

    it('does not start when a client passes --allow without its value', () => {
      expect(() => settings(launchArguments(entry).slice(0, -1))).toThrow('Option "--allow" needs a value.');
    });
  });
});
