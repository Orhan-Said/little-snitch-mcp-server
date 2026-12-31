import { describe, expect, it } from 'vitest';
import { addRule, buildRule, findRule, isCatchAll, removeRule, updateRule, validateNewRule, type NewRuleSpec } from '../../src/model/edit.js';
import { parseModelText, rulesOf, serializeModel, toPlain, type JsonObject } from '../../src/model/json.js';
import { ruleRef } from '../../src/model/rules.js';
import { compareModels, describeComparison, preferencesLeftOutBy } from '../../src/model/verify.js';
import { CURL, SAFARI, sampleModel } from '../fixtures/model.js';

const NOW = new Date('2026-11-22T16:00:00Z');
const SPEC: NewRuleSpec = { action: 'deny', process: CURL, remoteDomains: ['Tracker.Example'] };

function ref(model: JsonObject, index: number): string {
  const rule = rulesOf(model)[index];
  if (rule === undefined) {
    throw new Error(`no rule ${index}`);
  }
  return ruleRef(rule);
}

/** What Little Snitch would print after reading a configuration: a fresh parse of the same text. */
function reexport(model: JsonObject): JsonObject {
  return parseModelText(serializeModel(model));
}

describe('validateNewRule', () => {
  const reject = (spec: NewRuleSpec, message: RegExp): void => {
    expect(() => validateNewRule(spec)).toThrow(message);
  };

  it('accepts ordinary rules', () => {
    expect(() => validateNewRule(SPEC)).not.toThrow();
    expect(() => validateNewRule({ action: 'allow', process: 'any', remoteAddresses: ['10.0.0.0/8', '192.168.1.1-192.168.1.9', 'fe80::1'] })).not.toThrow();
    expect(() => validateNewRule({ action: 'allow', process: SAFARI, remote: 'local-net', ports: '8000-8100', protocol: 'tcp' })).not.toThrow();
  });

  it('refuses a rule for any process and any remote, allow or deny', () => {
    reject({ action: 'allow', process: 'any', remote: 'any' }, /switch the firewall off/);
    reject({ action: 'deny', process: 'any', remote: 'any' }, /cut the Mac off/);
  });

  it('refuses a rule for any process whose addresses cover all or nearly all IPv4 or IPv6 addresses, which is any remote by another name', () => {
    for (const addresses of [
      ['0.0.0.0/0'],
      ['::/0'],
      ['0.0.0.0/0', '::/0'],
      ['0.0.0.0/1', '128.0.0.0/1'],
      ['0.0.0.0-255.255.255.255'],
      ['10.0.0.0/8', '::/0'],
      ['0.0.0.0-255.255.255.254'],
      ['::ffff:0:0/96'],
    ]) {
      reject({ action: 'allow', process: 'any', remoteAddresses: addresses }, /covers all or nearly all (IPv4|IPv6) addresses counts as any remote.*switch the firewall off/);
      reject({ action: 'deny', process: 'any', via: CURL, remoteAddresses: addresses }, /cut the Mac off/);
    }
  });

  it('accepts every address for one process, and part of the addresses for any process', () => {
    expect(() => validateNewRule({ action: 'allow', process: CURL, remoteAddresses: ['0.0.0.0/0', '::/0'] })).not.toThrow();
    expect(() => validateNewRule({ action: 'deny', process: 'any', remoteAddresses: ['0.0.0.0/1', '8000::/1'] })).not.toThrow();
  });

  it('refuses an IPv6 address or a range it cannot read exactly', () => {
    for (const address of [':::', '1:2', '1::2::3', '10.0.0.9-10.0.0.1', '1.2.3.4-::1']) {
      reject({ action: 'deny', process: CURL, remoteAddresses: [address] }, /not an IP address/);
    }
  });

  it('refuses a process that is not an executable path', () => {
    reject({ ...SPEC, process: 'Safari' }, /absolute path/);
    reject({ ...SPEC, process: '/Applications/Safari.app' }, /executable inside the app/);
    reject({ ...SPEC, via: 'ping' }, /"via" process must be an absolute path/);
  });

  it('refuses no remote, two remotes, and malformed remotes', () => {
    reject({ action: 'deny', process: CURL }, /exactly one of/);
    reject({ ...SPEC, remote: 'any' }, /exactly one of/);
    reject({ action: 'deny', process: CURL, remoteDomains: ['https://example.com/path'] }, /not a host or domain name/);
    reject({ action: 'deny', process: CURL, remoteDomains: ['*.example.com'] }, /not a host or domain name/);
    reject({ action: 'deny', process: CURL, remoteHosts: [] }, /between 1 and 200/);
    reject({ action: 'deny', process: CURL, remoteAddresses: ['999.1.1.1'] }, /not an IP address/);
    reject({ action: 'deny', process: CURL, remoteAddresses: ['10.0.0.0/64'] }, /not an IP address/);
  });

  it('refuses bad ports and notes', () => {
    reject({ ...SPEC, ports: '70000' }, /Ports must be/);
    reject({ ...SPEC, ports: '443-80' }, /Ports must be/);
    reject({ ...SPEC, ports: '80,443' }, /Ports must be/);
    reject({ ...SPEC, notes: 'x'.repeat(501) }, /at most 500/);
  });
});

describe('buildRule', () => {
  it('builds the short form Little Snitch itself writes, with dates as text when the other rules use text', () => {
    const rule = buildRule(SPEC, { uid: 501, now: NOW, model: sampleModel() });
    expect(toPlain(rule)).toEqual({
      action: 'deny',
      creationDate: '2026-11-22T16:00:00Z',
      modificationDate: '2026-11-22T16:00:00Z',
      origin: 'frontend',
      uid: 501,
      process: CURL,
      'remote-domains': 'tracker.example',
    });
  });

  it('writes dates as seconds from 2001 when the other rules do', () => {
    const rule = buildRule(SPEC, { uid: 501, now: NOW, model: sampleModel({ dates: 'cocoa' }) });
    expect(toPlain(rule['creationDate'])).toBe(817056000);
  });

  it('leaves dates out when no rule shows which form to use', () => {
    const rule = buildRule(SPEC, { uid: 501, now: NOW, model: parseModelText('{"rules":[]}') });
    expect(Object.keys(rule)).toEqual(['action', 'origin', 'uid', 'process', 'remote-domains']);
  });

  it('writes only the options that differ from the defaults', () => {
    const rule = buildRule(
      { action: 'allow', process: SAFARI, via: CURL, remoteHosts: ['a.example', 'b.example'], direction: 'incoming', ports: '443', protocol: 'tcp', priority: 'high', notes: 'for work' },
      { uid: 502, now: NOW, model: parseModelText('{"rules":[]}') },
    );
    expect(toPlain(rule)).toEqual({
      action: 'allow', origin: 'frontend', uid: 502, process: SAFARI, via: CURL, 'remote-hosts': ['a.example', 'b.example'],
      direction: 'incoming', ports: '443', protocol: 'tcp', priority: 'high', notes: 'for work',
    });
    const plain = buildRule({ action: 'allow', process: SAFARI, remote: 'local-net', direction: 'outgoing', ports: 'any', priority: 'regular', notes: '' }, { uid: 502, now: NOW, model: parseModelText('{"rules":[]}') });
    expect(Object.keys(plain)).toEqual(['action', 'origin', 'uid', 'process', 'remote']);
  });

  it('refuses an invalid request', () => {
    expect(() => buildRule({ action: 'allow', process: 'any', remote: 'any' }, { uid: 501, now: NOW, model: sampleModel() })).toThrow(/firewall off/);
  });
});

describe('addRule, removeRule and updateRule', () => {
  it('adds a rule at the end and leaves the original configuration untouched', () => {
    const model = sampleModel();
    const next = addRule(model, buildRule(SPEC, { uid: 501, now: NOW, model }));
    expect(rulesOf(next)).toHaveLength(5);
    expect(rulesOf(model)).toHaveLength(4);
    expect(Object.keys(next)).toEqual(Object.keys(model));
  });

  it('removes exactly the rule with the given reference', () => {
    const model = sampleModel();
    const { model: next, removed } = removeRule(model, ref(model, 0));
    expect(removed['process']).toBe(SAFARI);
    expect(rulesOf(next).map(ruleRef)).toEqual([ref(model, 1), ref(model, 2), ref(model, 3)]);
  });

  it('refuses to remove or change a protected factory rule', () => {
    const model = sampleModel();
    expect(() => removeRule(model, ref(model, 2))).toThrow(/protected or factory rule/);
    expect(() => updateRule(model, ref(model, 2), { action: 'deny' }, NOW)).toThrow(/protected or factory rule/);
  });

  it('reports an unknown reference and a reference shared by identical rules', () => {
    expect(() => findRule(sampleModel(), 'r000000000000')).toThrow(/No rule has the reference r000000000000/);
    const twins = parseModelText('{"rules":[{"action":"allow","process":"any","remote":"bonjour"},{"action":"allow","process":"any","remote":"bonjour"}]}');
    expect(() => findRule(twins, ref(twins, 0))).toThrow(/2 identical rules/);
  });

  it('changes only the requested fields and the modification date', () => {
    const model = sampleModel();
    const { after, before, model: next } = updateRule(model, ref(model, 0), { action: 'deny', notes: 'blocked for now' }, NOW);
    expect(before['action']).toBe('allow');
    expect(toPlain(after)).toEqual({ ...(toPlain(before) as object), action: 'deny', notes: 'blocked for now', modificationDate: '2026-11-22T16:00:00Z' });
    expect(rulesOf(next)[1]).toBe(rulesOf(model)[1]);
  });

  it('removes a note or a high priority by leaving the field out', () => {
    const model = sampleModel();
    const cleared = updateRule(model, ref(model, 1), { notes: '' }, NOW).after;
    expect('notes' in cleared).toBe(false);
    const regular = updateRule(model, ref(model, 3), { priority: 'regular' }, NOW).after;
    expect('priority' in regular).toBe(false);
    expect(toPlain(regular['futureFlag'])).toBe('18446744073709551615');
  });

  it('refuses a change that changes nothing', () => {
    const model = sampleModel();
    expect(() => updateRule(model, ref(model, 0), { action: 'allow' }, NOW)).toThrow(/Nothing to change/);
  });

  it('does not turn or raise a rule for any process and any remote, the rule it also refuses to create', () => {
    const catchAll = (extra: string): JsonObject =>
      parseModelText(serializeModel(sampleModel()).replace('"rules":[', `"rules":[{"action":"deny","origin":"frontend","uid":501,${extra}"remote":"any"},`));
    for (const model of [catchAll('"process":"any",'), catchAll('"requiresTrustedSignatureForAnyProcess":true,')]) {
      const target = ref(model, 0);
      expect(isCatchAll(rulesOf(model)[0] ?? {})).toBe(true);
      expect(() => updateRule(model, target, { action: 'allow' }, NOW)).toThrow(/any process and any remote would switch the firewall off.*does not change the action or the priority/);
      expect(() => updateRule(model, target, { priority: 'high' }, NOW)).toThrow(/does not change the action or the priority/);
      // A note changes nothing about what the rule does.
      expect(updateRule(model, target, { notes: 'kept on purpose' }, NOW).after['notes']).toBe('kept on purpose');
    }
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '0.0.0.0/0' })).toBe(true);
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': ['::/1', '8000::/1'] })).toBe(true);
    expect(isCatchAll({ action: 'deny', requiresTrustedSignatureForAnyProcess: true, 'remote-addresses': ['0.0.0.0/0', '::/0'] })).toBe(true);
    // A list Little Snitch might keep as one text, separated by commas or spaces, with ranges written "a - b".
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '0.0.0.0/1, 128.0.0.0/1' })).toBe(true);
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '0.0.0.0/1 128.0.0.0/1' })).toBe(true);
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '0.0.0.0 - 255.255.255.255' })).toBe(true);
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': ['0.0.0.0 - 127.255.255.255', '128.0.0.0 / 1'] })).toBe(true);
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '::ffff:0:0/96' })).toBe(true);
    // An address the server cannot read: it cannot tell what the rule covers, so it treats it as a catch-all.
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '10.0.0.0/8 10.0.0.0/99' })).toBe(true);
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '10.0.0.0/8' })).toBe(false);
    expect(isCatchAll({ action: 'deny', process: 'any', 'remote-addresses': '10.0.0.0/8 192.168.0.0 - 192.168.255.255' })).toBe(false);
    expect(isCatchAll({ action: 'deny', process: '/usr/bin/curl', 'remote-addresses': '0.0.0.0/0' })).toBe(false);
    expect(isCatchAll({ action: 'allow', process: 'any', remote: 'local-net' })).toBe(false);
    expect(isCatchAll({ action: 'allow', process: '/usr/bin/curl', remote: 'any' })).toBe(false);
    expect(isCatchAll({ action: 'allow', remote: 'any' })).toBe(false);
  });
});

describe('compareModels', () => {
  const add = (before: JsonObject, spec: NewRuleSpec = SPEC) => {
    const rule = buildRule(spec, { uid: 501, now: NOW, model: before });
    return { rule, next: addRule(before, rule) };
  };

  it('accepts a written rule that came back exactly as sent', () => {
    const before = sampleModel();
    const { rule, next } = add(before);
    expect(compareModels(next, reexport(next), { written: [rule] })).toEqual({
      ok: true, missing: [], unexpected: [], notApplied: [], notRemoved: [], changedSections: [], changedPreferenceKeys: [], otherChanges: [], leftOut: [], rewrittenByLittleSnitch: [],
    });
  });

  it('accepts the known respellings of a written rule, its own dates, and traffic that happened meanwhile', () => {
    const before = sampleModel();
    const { rule, next } = add(before, { ...SPEC, protocol: 'tcp' });
    const respelled = { ...rule, protocol: '6', direction: 'outgoing', priority: 'regular', ports: 'any', 'remote-domains': ['tracker.example'], modificationDate: '2026-11-22T16:00:07Z' };
    const after = parseModelText(serializeModel(addRule(before, respelled)).replace('"useCount":42', '"useCount":57'));
    expect(compareModels(next, after, { written: [rule] }).ok).toBe(true);
  });

  it('does not accept a written rule that came back for another user, group or note, disabled, or with a field nobody sent', () => {
    const before = sampleModel();
    const { rule, next } = add(before);
    const variants: JsonObject[] = [
      { ...rule, uid: parseModelText('{"n":0}')['n'] ?? null },
      { ...rule, group: 'aaaaac' },
      { ...rule, notes: 'not what was asked' },
      { ...rule, disabled: true },
      { ...rule, profile: 'p1' },
      { ...rule, action: 'allow' },
      Object.fromEntries(Object.entries(rule).filter(([key]) => key !== 'uid')),
    ];
    for (const variant of variants) {
      const result = compareModels(next, reexport(addRule(before, variant)), { written: [rule] });
      expect(result.ok).toBe(false);
      expect(result.notApplied).toHaveLength(1);
      expect(result.unexpected).toHaveLength(1);
    }
  });

  it('does not accept a rule nobody asked for, whatever else is right', () => {
    const before = sampleModel();
    const { rule, next } = add(before);
    const stray = { action: 'allow', process: 'any', remote: 'any' };
    const result = compareModels(next, reexport(addRule(next, stray)), { written: [rule] });
    expect(result.ok).toBe(false);
    expect(result.unexpected.map((entry) => entry.remote)).toEqual([{ kind: 'any' }]);
    expect(describeComparison(result)).toBe('1 rule(s) nobody asked for');
  });

  it('does not accept a change to a preference, a rule group or a profile', () => {
    const before = sampleModel();
    const { rule, next } = add(before);
    const text = serializeModel(next);
    const preference = compareModels(next, parseModelText(text.replace('"allowCommandLineAccess":true', '"allowCommandLineAccess":false')), { written: [rule] });
    expect(preference).toMatchObject({ ok: false, changedSections: ['globalDefaults'], changedPreferenceKeys: ['globalDefaults.allowCommandLineAccess'], missing: [], unexpected: [] });
    const group = compareModels(next, parseModelText(text.replace('"type":"builtinICloudServices","isActive":false', '"type":"builtinICloudServices","isActive":true')), { written: [rule] });
    expect(group).toMatchObject({ ok: false, changedSections: ['groups'], otherChanges: ['The rule group "iCloud Services" is on and should be off.'] });
    const profile = compareModels(next, parseModelText(text.replace('"p1":{"name":"Home"},', '')), { written: [rule] });
    expect(profile).toMatchObject({ ok: false, changedSections: ['profiles'], otherChanges: ['The profile "Home" is gone.'] });
    const user = compareModels(next, parseModelText(text.replace('"activeProfile":"p2"', '"activeProfile":"p1"')), { written: [rule] });
    expect(user.changedSections).toEqual(['users']);
    expect(user.changedPreferenceKeys).toEqual(['users[uid 501].defaults.activeProfile']);
    const added = compareModels(next, parseModelText(text.replace('"networkTriggers":[]', '"networkTriggers":[],"somethingNew":{"on":true}')), { written: [rule] });
    expect(added.changedSections).toEqual(['somethingNew']);
  });

  it('ignores the preference keys Little Snitch rewrites while it runs, and no others', () => {
    const before = sampleModel();
    const text = serializeModel(before);
    const volatile = parseModelText(
      text
        .replace('"pidOfLSCShowingWelcomeWindow":0', '"pidOfLSCShowingWelcomeWindow":4711,"GeoViewMyLocationLatitude":40.4')
        .replace('"ipAddressDatabaseLastUpdateCheck":816000000', '"ipAddressDatabaseLastUpdateCheck":816086400,"ipAddressDatabaseLastUpdateCheckFailed":false'),
    );
    expect(compareModels(before, volatile)).toMatchObject({ ok: true, changedSections: [], changedPreferenceKeys: [] });
    const policy = compareModels(before, parseModelText(text.replace('"networkFilterEnabled":true', '"networkFilterEnabled":false')));
    expect(policy).toMatchObject({ ok: false, changedSections: ['globalDefaults'], changedPreferenceKeys: ['globalDefaults.networkFilterEnabled'] });
    expect(describeComparison(policy)).toBe('these parts differ: globalDefaults; preference keys that differ: globalDefaults.networkFilterEnabled');
    const perUser = compareModels(before, parseModelText(text.replace('"markNewRulesAsUnapproved":false', '"markNewRulesAsUnapproved":true')));
    expect(perUser.changedPreferenceKeys).toEqual(['users[uid 501].defaults.markNewRulesAsUnapproved']);
  });

  it('ignores the process id of the setup window that Little Snitch 6.6 added', () => {
    const text = serializeModel(sampleModel());
    const withKey = (key: string, pid: number) => parseModelText(text.replace('"pidOfLSCShowingWelcomeWindow":0', `"pidOfLSCShowingWelcomeWindow":0,"${key}":${pid}`));
    const setupWindow = 'pidOfLSCShowingEndpointSecuritySetup';
    const same = { ok: true, changedSections: [], changedPreferenceKeys: [] };
    expect(compareModels(withKey(setupWindow, 0), withKey(setupWindow, 4711))).toMatchObject(same);
    expect(compareModels(sampleModel(), withKey(setupWindow, 4711))).toMatchObject(same);
    // A key of the same kind that nobody has seen is still a difference.
    expect(compareModels(sampleModel(), withKey('pidOfLSCShowingSomethingElse', 4711))).toMatchObject({
      ok: false,
      changedPreferenceKeys: ['users[uid 501].defaults.pidOfLSCShowingSomethingElse'],
    });
  });

  it('compares a setting about the address database that was only seen in the preference listing of Little Snitch 7', () => {
    const text = serializeModel(sampleModel());
    const withKey = (key: string, value: string) =>
      parseModelText(text.replace('"ipAddressDatabaseLastUpdateCheck":816000000', `"ipAddressDatabaseLastUpdateCheck":816000000,"${key}":${value}`));
    for (const key of ['ipAddressDatabaseLastUpdateCheckResult', 'ipAddressDatabaseUpdateDisabled']) {
      expect(compareModels(sampleModel(), withKey(key, 'true'))).toMatchObject({ ok: false, changedPreferenceKeys: [`globalDefaults.${key}`] });
    }
  });

  describe('a setting that a newer Little Snitch does not keep', () => {
    const KEY = 'monitorMaxConnectionsInModel';
    const NAME = `globalDefaults.${KEY}`;
    const AFTER_7 = { mayBeLeftOut: preferencesLeftOutBy('7.0') };
    const text = serializeModel(sampleModel());
    const withLimit = (value: number): JsonObject => parseModelText(text.replace('"activeSilentMode":0', `"activeSilentMode":0,"${KEY}":${value}`));

    it('is a difference like any other unless the caller says it may be left out', () => {
      const lost = { ok: false, changedSections: ['globalDefaults'], changedPreferenceKeys: [NAME], leftOut: [], rewrittenByLittleSnitch: [] };
      expect(compareModels(withLimit(5000), sampleModel())).toMatchObject(lost);
      expect(compareModels(sampleModel(), withLimit(5000))).toMatchObject(lost);
    });

    it('may be left out from version 7 on, and by no version that is older or not known', () => {
      expect(['7.0', '7.1.2', '10.0'].map(preferencesLeftOutBy)).toEqual([[KEY], [KEY], [KEY]]);
      expect(['6.5', '6.6', '5.7.6', '', 'unreadable'].map(preferencesLeftOutBy)).toEqual([[], [], [], [], []]);
    });

    it('is accepted when it is gone and may be, and is named', () => {
      expect(compareModels(withLimit(5000), sampleModel(), AFTER_7)).toMatchObject({
        ok: true,
        changedSections: [],
        changedPreferenceKeys: [],
        leftOut: [NAME],
        rewrittenByLittleSnitch: [NAME],
      });
      expect(compareModels(withLimit(5000), withLimit(5000), AFTER_7)).toMatchObject({ ok: true, leftOut: [], rewrittenByLittleSnitch: [] });
    });

    it('still counts when it came back with another value or turned up', () => {
      expect(compareModels(withLimit(5000), withLimit(1), AFTER_7)).toMatchObject({ ok: false, changedPreferenceKeys: [NAME], leftOut: [] });
      expect(compareModels(sampleModel(), withLimit(5000), AFTER_7)).toMatchObject({ ok: false, changedPreferenceKeys: [NAME], leftOut: [] });
    });

    it('does not cover another setting that is gone, the same name in a user\'s settings, or a missing part', () => {
      const without = parseModelText(text.replace('"networkFilterEnabled":true,', ''));
      expect(compareModels(withLimit(5000), without, AFTER_7)).toMatchObject({ ok: false, changedPreferenceKeys: ['globalDefaults.networkFilterEnabled'], leftOut: [NAME] });

      const perUser = parseModelText(text.replace('"markNewRulesAsUnapproved":false', `"markNewRulesAsUnapproved":false,"${KEY}":5000`));
      expect(compareModels(perUser, sampleModel(), AFTER_7)).toMatchObject({ ok: false, changedPreferenceKeys: [`users[uid 501].defaults.${KEY}`], leftOut: [] });

      const { globalDefaults: _gone, ...noPreferences } = sampleModel();
      for (const after of [noPreferences, { ...noPreferences, globalDefaults: null }]) {
        expect(compareModels(withLimit(5000), after, AFTER_7)).toMatchObject({ ok: false, changedSections: ['globalDefaults'], leftOut: [] });
      }
    });
  });

  it('ignores only the parts Little Snitch keeps for itself', () => {
    const before = sampleModel();
    const after = parseModelText(
      serializeModel(before)
        .replace('"bundleVersion":6500', '"bundleVersion":6501')
        .replace('"factoryRuleSetVersion":12', '"factoryRuleSetVersion":13')
        .replace('"blocklistStatistics":{}', '"blocklistStatistics":{"hits":9}')
        .replace('"statisticsModelCreationDate":780000000', '"statisticsModelCreationDate":780000099')
        .replace('"lastSeenExecutableByCodeIdentifier":{', '"lastSeenExecutableByCodeIdentifier":{"a":"b",')
        .replace('"developerTeamNames":{}', '"developerTeamNames":{"MLZF7K7B5R":"Objective Development"}')
        .replace('"knownNEs":[]', '"knownNEs":["com.example.vpn"]'),
    );
    // They do not fail the comparison, and they do not pass unseen either: each one that differs is named.
    expect(compareModels(before, after)).toMatchObject({
      ok: true,
      changedSections: [],
      rewrittenByLittleSnitch: ['blocklistStatistics', 'statisticsModelCreationDate', 'lastSeenExecutableByCodeIdentifier', 'developerTeamNames', 'knownNEs', 'bundleVersion', 'factoryRuleSetVersion'],
    });
    expect(compareModels(before, parseModelText(serializeModel(before).replace('"knownNEs":[]', '"knownNEs":["com.example.vpn"]'))).rewrittenByLittleSnitch).toEqual(['knownNEs']);
    // The table of code signing requirements decides which program a rule applies to. It is not among them.
    const tampered = parseModelText(serializeModel(before).replace('"codeRequirements":{}', '"codeRequirements":{"/x":"anchor apple"}'));
    expect(compareModels(before, tampered)).toMatchObject({ ok: false, changedSections: ['codeRequirements'] });
  });

  it('accepts what a real restore did to the preferences, and nothing more', () => {
    const before = sampleModel();
    const text = serializeModel(before);
    // Seen on Little Snitch 6.5: the map position came back under keys that start with a small letter.
    const renamed = parseModelText(text.replace('"GeoViewMyLocationLatitude":40.4,"GeoViewMyLocationLongitude":49.8', '"geoViewMyLocationLatitude":40.4,"geoViewMyLocationLongitude":49.8'));
    expect(compareModels(before, renamed).ok).toBe(true);
    // Only the spellings that were seen are accepted: another key that differs from a listed one by letter case is a difference.
    const lookalike = parseModelText(text.replace('"pidOfLSCShowingWelcomeWindow":0', '"pidOfLSCShowingWelcomeWindow":0,"PIDOfLSCShowingWelcomeWindow":1'));
    expect(compareModels(before, lookalike)).toMatchObject({ ok: false, changedPreferenceKeys: ['users[uid 501].defaults.PIDOfLSCShowingWelcomeWindow'] });
    // Also seen: a restore run as plain root added a record for the root user. That is a difference.
    const withRoot = parseModelText(text.replace('"users":[', '"users":[{"uid":0,"shortName":"root","fullName":"System Administrator","defaults":{}},'));
    expect(compareModels(before, withRoot)).toMatchObject({ ok: false, changedSections: ['users'], changedPreferenceKeys: ['users[uid 0].defaults'] });
  });

  it('reports a rule that was lost, and one that was not removed', () => {
    const before = sampleModel();
    const target = ref(before, 0);
    const { model: next } = removeRule(before, target);
    expect(compareModels(next, reexport(next), { removedRefs: [target] }).ok).toBe(true);
    const unchanged = compareModels(next, reexport(before), { removedRefs: [target] });
    expect(unchanged.ok).toBe(false);
    expect(unchanged.notRemoved.map((entry) => entry.process)).toEqual([SAFARI]);
    expect(unchanged.unexpected).toEqual([]);
    const lost = compareModels(before, reexport(next));
    expect(lost.missing.map((entry) => entry.process)).toEqual([SAFARI]);
    expect(describeComparison(lost)).toBe('1 rule(s) missing');
  });

  it('accepts an update and reports an updated rule that vanished or kept its old form', () => {
    const before = sampleModel();
    const target = ref(before, 0);
    const { model: next, after: updated } = updateRule(before, target, { action: 'deny' }, NOW);
    expect(compareModels(next, reexport(next), { written: [updated], removedRefs: [target] }).ok).toBe(true);
    const vanished = compareModels(next, reexport(removeRule(before, target).model), { written: [updated], removedRefs: [target] });
    expect(vanished).toMatchObject({ ok: false, unexpected: [], notRemoved: [] });
    expect(vanished.notApplied).toHaveLength(1);
    const kept = compareModels(next, reexport(before), { written: [updated], removedRefs: [target] });
    expect(kept.notApplied).toHaveLength(1);
    expect(kept.notRemoved).toHaveLength(1);
  });

  it('notices a rule-list entry that is not a rule object when it disappears or appears', () => {
    const withOpaque = parseModelText('{"rules":[{"action":"allow","process":"any","remote":"bonjour"},"opaque-entry",42]}');
    const without = parseModelText('{"rules":[{"action":"allow","process":"any","remote":"bonjour"}]}');
    expect(compareModels(withOpaque, reexport(withOpaque)).ok).toBe(true);
    expect(compareModels(withOpaque, without)).toMatchObject({ ok: false, changedSections: ['rules (entries that are not rule objects)'] });
    expect(compareModels(without, withOpaque).ok).toBe(false);
    expect(compareModels(withOpaque, parseModelText('{"rules":[{"action":"allow","process":"any","remote":"bonjour"},"opaque-entry",43]}')).ok).toBe(false);
  });

  it('counts identical rules, so a lost twin is noticed', () => {
    const twins = parseModelText('{"rules":[{"action":"allow","process":"any","remote":"bonjour"},{"action":"allow","process":"any","remote":"bonjour"}]}');
    const one = parseModelText('{"rules":[{"action":"allow","process":"any","remote":"bonjour"}]}');
    expect(compareModels(twins, one).missing).toHaveLength(1);
    expect(compareModels(one, twins).unexpected).toHaveLength(1);
    expect(compareModels(twins, reexport(twins)).ok).toBe(true);
  });
});
