import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesOf } from '../../src/model/json.js';
import { ruleRef } from '../../src/model/rules.js';
import { sampleModel, sampleModelText, SLACK, upgradedModelText } from '../fixtures/model.js';
import { startHarness, type Harness, type HarnessOptions } from '../helpers/harness.js';

/**
 * A Mac that was upgraded from Little Snitch 6 to 7 can hold a setting that 7.0
 * does not write back when it restores a configuration. These tests say when
 * that loss is accepted, when it is not, and what the person is told.
 */
const KEY = 'monitorMaxConnectionsInModel';
const NAME = `globalDefaults.${KEY}`;
const ORIGINAL_REFS = rulesOf(sampleModel()).map(ruleRef);
const NEW_RULE = { action: 'deny', process: SLACK, remote_domains: ['Tracker.Example'], notes: 'ads' };
const EXCEPT = `is as it was before, except for ${NAME}, which this version of Little Snitch does not keep`;

let harness: Harness | undefined;
const start = async (options: HarnessOptions = {}): Promise<Harness> => {
  harness = await startHarness({ allow: 'all', modelText: upgradedModelText(), ...options });
  return harness;
};
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const refs = (h: Harness): string[] => rulesOf(h.model()).map(ruleRef);
const commands = (h: Harness): string[] => h.calls().map((call) => call[0] ?? '');
const restores = (h: Harness): number => commands(h).filter((command) => command === 'restore-model').length;
const auditLog = (h: Harness): Array<Record<string, string>> =>
  readFileSync(path.join(h.dataDir, 'changes.log'), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, string>);
/** Replaces the fake firewall's configuration, the way the person would by changing a setting in Little Snitch. */
const setModel = (h: Harness, text: string): void => writeFileSync(path.join(path.dirname(h.dataDir), 'state', 'model.json'), text);

describe('a rule change on Little Snitch 7 after an upgrade', () => {
  it('is applied although a setting from version 6 is gone afterwards, and says so', async () => {
    const h = await start({ version: '7.0' });
    const added = await h.call('add_rule', NEW_RULE);
    expect(added.data).toMatchObject({ applied: true });
    expect(h.modelText()).not.toContain(KEY);
    expect(added.data.rewrittenByLittleSnitch).toEqual(['developerTeamNames', 'knownNEs', NAME]);
    expect(added.data.warnings).toEqual([expect.stringContaining(`Little Snitch did not keep ${NAME}`)]);
    expect(auditLog(h)).toMatchObject([{ outcome: 'applied', detail: `not kept: ${NAME}` }]);

    const removed = await h.call('remove_rule', { ref: added.data.rule.ref });
    expect(removed.data).toMatchObject({ applied: true });
    expect(removed.data.rewrittenByLittleSnitch).not.toContain(NAME);
    expect(removed.data.warnings).toBeUndefined();
    expect(auditLog(h)[1]?.['detail']).toBeUndefined();
    expect(refs(h)).toEqual(ORIGINAL_REFS);
  });

  it('is undone when a rule got lost, and the answer names the setting the undo could not bring back', async () => {
    const h = await start({ version: '7.0', restoreBehaviors: ['drop-first-rule'] });
    const { data, isError } = await h.call('add_rule', NEW_RULE);
    expect(isError).toBe(true);
    expect(h.modelText()).not.toContain(KEY);
    expect(data.error.message).toContain(`The earlier configuration was put back and checked: every rule, rule group, profile and preference ${EXCEPT}.`);
    expect(data.error.details).toMatchObject({ rolledBack: true, configurationAsBefore: true });
    expect(data.error.details.rewrittenByLittleSnitch).toContain(NAME);
    expect(data.error.details.missing).toHaveLength(1);
    expect(auditLog(h)).toMatchObject([{ outcome: 'rolled-back', detail: `not kept: ${NAME}` }]);
    expect(refs(h)).toEqual(ORIGINAL_REFS);
  });

  it('names the setting when the rule was not taken, and does not start an undo that could not bring it back', async () => {
    const h = await start({ version: '7.0', restoreBehaviors: ['drop-new-rule'] });
    const { data } = await h.call('add_rule', NEW_RULE);
    expect(data.error.message).toContain(`every rule, rule group, profile and preference ${EXCEPT.replace('as it was', 'the same as')}. Nothing needs to be undone.`);
    expect(data.error.details).toMatchObject({ rolledBack: false, configurationAsBefore: true });
    expect(data.error.details.rewrittenByLittleSnitch).toContain(NAME);
    expect(restores(h)).toBe(1);
  });

  it('names the setting when the first read-back failed and nothing else had changed', async () => {
    const h = await start({ version: '7.0', restoreBehaviors: ['drop-new-rule'], failExportsAfterRestore: 1 });
    const { data } = await h.call('add_rule', NEW_RULE);
    expect(data.error.message).toContain(`every rule, rule group, profile and preference ${EXCEPT}, so nothing needs to be undone.`);
    expect(data.error.details.rewrittenByLittleSnitch).toContain(NAME);
    expect(restores(h)).toBe(1);
  });

  it('names the setting when even the undo came back different', async () => {
    const h = await start({ version: '7.0', restoreBehaviors: ['drop-first-rule', 'add-stray-rule'] });
    const { data } = await h.call('add_rule', NEW_RULE);
    expect(data.error.details).toMatchObject({ rolledBack: false, configurationAsBefore: false });
    expect(data.error.details.afterUndo.unexpected).toHaveLength(1);
    expect(data.error.details.afterUndo.rewrittenByLittleSnitch).toContain(NAME);
  });
});

describe('the same loss where it is not known to be harmless', () => {
  it('is undone on Little Snitch 6', async () => {
    const h = await start({ version: '6.5', restoreBehaviors: ['drop-outdated-setting'] });
    const { data, isError } = await h.call('add_rule', NEW_RULE);
    expect(isError).toBe(true);
    expect(data.error.details).toMatchObject({ rolledBack: true, configurationAsBefore: true, changedPreferenceKeys: [NAME] });
    expect(data.error.message).toContain('every rule, rule group, profile and preference is as it was before.');
    expect(h.modelText()).toContain(`"${KEY}":5000`);
  });

  it('is undone when the version cannot be read', async () => {
    const h = await start({ version: 'unreadable', restoreBehaviors: ['drop-outdated-setting'] });
    const { data } = await h.call('add_rule', NEW_RULE);
    expect(data.error.details).toMatchObject({ rolledBack: true, changedPreferenceKeys: [NAME] });
    expect(h.modelText()).toContain(`"${KEY}":5000`);
  });

  it.each([
    ['set_active_profile', { profile: 'Home' }],
    ['set_rule_group_enabled', { group: 'iCloud Services', enabled: true }],
  ])('is undone after %s, on version 6 and on version 7', async (tool, args) => {
    for (const version of ['6.5', '7.0'] as const) {
      const h = await start({ version, switchSideEffects: ['drop-outdated-setting'] });
      const { data, isError } = await h.call(tool, args);
      expect(isError).toBe(true);
      expect(data.error.details).toMatchObject({ rolledBack: true, changedPreferenceKeys: [NAME] });
      // The undo is a restore: version 6 brings the setting back, and version 7 leaves it out, which the answer then says.
      expect(h.modelText().includes(KEY)).toBe(version === '6.5');
      expect(data.error.message.includes(EXCEPT)).toBe(version === '7.0');
      await h.close();
    }
    harness = undefined;
  });
});

describe('restore_backup with a backup that holds the setting', () => {
  /** A backup with the setting, and a firewall that has since lost it. */
  const withBackup = async (options: HarnessOptions): Promise<{ h: Harness; name: string }> => {
    const h = await start(options);
    const { data } = await h.call('create_backup');
    const [name] = readdirSync(path.join(h.dataDir, 'backups'));
    expect(JSON.stringify(data)).toContain(name);
    setModel(h, sampleModelText());
    return { h, name: name ?? '' };
  };

  it('shows the setting as a change before anything is approved', async () => {
    for (const version of ['6.5', '7.0'] as const) {
      const { h, name } = await withBackup({ version });
      const { data } = await h.call('restore_backup', { name, dry_run: true });
      expect(data.effect).toMatchObject({ rulesRemoved: 0, rulesAdded: 0, otherPartsChanged: ['globalDefaults'] });
      await h.close();
    }
    harness = undefined;
  });

  it('does not call a restore applied that Little Snitch 6 ignored', async () => {
    const { h, name } = await withBackup({ version: '6.5', restoreBehaviors: ['ignore'] });
    const { data, isError } = await h.call('restore_backup', { name });
    expect(isError).toBe(true);
    expect(data.error.details).toMatchObject({ rolledBack: false, configurationAsBefore: true, changedPreferenceKeys: [NAME] });
    expect(auditLog(h)).toMatchObject([{ outcome: 'failed' }]);
  });

  it('brings the setting back on version 6, and says that version 7 did not keep it', async () => {
    const six = await withBackup({ version: '6.5' });
    expect((await six.h.call('restore_backup', { name: six.name })).data).toMatchObject({ applied: true });
    expect(six.h.modelText()).toContain(`"${KEY}":5000`);
    await six.h.close();

    const seven = await withBackup({ version: '7.0' });
    const { data } = await seven.h.call('restore_backup', { name: seven.name });
    expect(data).toMatchObject({ applied: true, effect: { otherPartsChanged: ['globalDefaults'] } });
    expect(data.warnings).toEqual([expect.stringContaining(`Little Snitch did not keep ${NAME}`)]);
  });
});

describe('the simulator that plays version 7.0', () => {
  it.each([
    ['missing', (text: string) => text.replace(/"globalDefaults": \{[^}]*\},/, '')],
    ['null', (text: string) => text.replace(/"globalDefaults": \{[^}]*\}/, '"globalDefaults": null')],
    ['a list', (text: string) => text.replace(/"globalDefaults": \{[^}]*\}/, '"globalDefaults": [1]')],
  ])('leaves the global settings alone when they are %s', async (_shape, change) => {
    const modelText = change(sampleModelText());
    expect(modelText).not.toBe(sampleModelText());
    const h = await start({ version: '7.0', modelText });
    const before = h.model()['globalDefaults'];
    expect((await h.call('add_rule', NEW_RULE)).data).toMatchObject({ applied: true });
    expect(h.model()['globalDefaults']).toEqual(before);
  });
});
