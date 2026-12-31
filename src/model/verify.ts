import { groupDisplayNames, summarizeGroups } from './groups.js';
import { canonical, isObject, rawRules, rulesOf, without, type JsonObject, type JsonValue } from './json.js';
import { summarizeProfiles } from './profiles.js';
import { ruleRef, summarizeRule, tolerantKey, type RuleSummary } from './rules.js';

/**
 * Parts of the configuration that Little Snitch writes on its own account:
 * counters, caches of programs and developers it has seen, the network
 * extensions it knows, and its own version markers. A difference in them does
 * not fail a comparison, because Little Snitch rewrites them by itself. It is
 * reported instead (`rewrittenByLittleSnitch`), so that it does not pass unseen.
 * Everything else must match exactly.
 *
 * "developerTeamNames" and "knownNEs" are on the list because a real restore
 * on Little Snitch 6.5 came back with both rewritten, although the restored
 * file had them unchanged (2026-11-23). What they hold was not recorded, and
 * whether "knownNEs" has any effect on filtering is not known.
 */
export const LITTLE_SNITCH_OWNED_SECTIONS = [
  'blocklistStatistics',
  'statisticsModelCreationDate',
  'lastSeenExecutableByCodeIdentifier',
  'developerTeamNames',
  'knownNEs',
  'bundleVersion',
  'factoryRuleSetVersion',
] as const;

/**
 * Preference keys that hold no policy and that Little Snitch rewrites while it
 * runs: the process id of an open window, the time and outcome of its last
 * address database check, the map position of the Network Monitor. The first
 * four were chosen from their names on a real Mac, not from watching them
 * change. The setup window's process id is new in 6.6. The map position was
 * seen to change: a restore wrote it back under a key that starts with a small
 * letter, so both spellings are listed.
 * Names are compared exactly, letter case included.
 * A difference in them alone is not a difference in the firewall.
 */
export const VOLATILE_PREFERENCE_KEYS = [
  'pidOfLSCShowingWelcomeWindow',
  'pidOfLSCShowingEndpointSecuritySetup',
  'ipAddressDatabaseLastUpdateCheck',
  'ipAddressDatabaseLastUpdateCheckFailed',
  'GeoViewMyLocationLatitude',
  'GeoViewMyLocationLongitude',
  'geoViewMyLocationLatitude',
  'geoViewMyLocationLongitude',
] as const;

/**
 * Global preference keys of Little Snitch 6 that version 7 does not write back
 * when it restores a configuration. On one Mac that was upgraded from 6.6 to
 * 7.0, "monitorMaxConnectionsInModel" survived the upgrade and was gone after
 * the first restore (2026-12-31). No file of 7.0 names the key, which suggests
 * that 7.0 does not use it any more. From its name it limits what the Network
 * Monitor holds.
 */
export const PREFERENCES_LEFT_OUT_BY_7 = ['monitorMaxConnectionsInModel'] as const;

/**
 * The global preference keys that a restore by this version of Little Snitch
 * may lose. Only 7.0 was seen to do it. Later versions are taken to do the same,
 * since a Mac can be upgraded from 6 straight to one of them. For version 6,
 * and for a version that cannot be read, there are none.
 */
export function preferencesLeftOutBy(version: string): readonly string[] {
  return Number.parseInt(version, 10) >= 7 ? PREFERENCES_LEFT_OUT_BY_7 : [];
}

export interface CompareOptions {
  /**
   * Rules of the expected configuration that were just written. For these, the
   * dates and a few known respellings may differ (see `tolerantKey`); every
   * other field, known or not, must come back as sent.
   */
  readonly written?: readonly JsonObject[];
  /** References of rules that were meant to disappear. Used to say "not removed" instead of "unexpected". */
  readonly removedRefs?: readonly string[];
  /**
   * Global preference keys whose loss does not count (see `preferencesLeftOutBy`).
   * Only for the check after a restore. Another value, a key that turns up and
   * the loss of any other key count as always.
   */
  readonly mayBeLeftOut?: readonly string[];
}

export interface Comparison {
  /** True only when the two configurations hold the same firewall: the same rules and the same everything else. */
  readonly ok: boolean;
  /** Rules that should be there and are not. */
  readonly missing: readonly RuleSummary[];
  /** Rules that are there and should not be: nobody asked for them. */
  readonly unexpected: readonly RuleSummary[];
  /** Rules that were written and did not come back as sent. */
  readonly notApplied: readonly RuleSummary[];
  /** Rules that should have been removed and are still there. */
  readonly notRemoved: readonly RuleSummary[];
  /** Top-level parts other than the rule list that differ, by name: preferences, groups, profiles and so on. */
  readonly changedSections: readonly string[];
  /** The preference keys that differ, by name and without their values, such as "globalDefaults.networkFilterEnabled". */
  readonly changedPreferenceKeys: readonly string[];
  /** The group and profile differences in words, where they can be described. */
  readonly otherChanges: readonly string[];
  /** The keys of `mayBeLeftOut` that are gone, such as "globalDefaults.someKey". They do not count for `ok`, and the person must be told. */
  readonly leftOut: readonly string[];
  /**
   * The sections of LITTLE_SNITCH_OWNED_SECTIONS that differ, and what is in
   * `leftOut`. They do not count for `ok`. They are named so that the person can
   * see what was not compared.
   */
  readonly rewrittenByLittleSnitch: readonly string[];
}

function describeGroupsAndProfiles(expected: JsonObject, actual: JsonObject): readonly string[] {
  const changes: string[] = [];
  const actualGroups = new Map(summarizeGroups(actual).map((group) => [group.id, group]));
  const expectedGroups = new Map(summarizeGroups(expected).map((group) => [group.id, group]));
  for (const [id, group] of expectedGroups) {
    const now = actualGroups.get(id);
    const label = group.name ?? group.kind ?? id;
    if (now === undefined) {
      changes.push(`The rule group "${label}" is gone.`);
    } else if (now.active !== group.active) {
      changes.push(`The rule group "${label}" is ${now.active === true ? 'on' : 'off'} and should be ${group.active === true ? 'on' : 'off'}.`);
    }
  }
  for (const [id, group] of actualGroups) {
    if (!expectedGroups.has(id)) {
      changes.push(`A rule group "${group.name ?? group.kind ?? id}" appeared.`);
    }
  }
  const expectedProfiles = new Set(summarizeProfiles(expected).map((profile) => profile.id));
  const actualProfiles = new Set(summarizeProfiles(actual).map((profile) => profile.id));
  for (const profile of summarizeProfiles(expected)) {
    if (!actualProfiles.has(profile.id)) {
      changes.push(`The profile "${profile.name ?? profile.id}" is gone.`);
    }
  }
  for (const profile of summarizeProfiles(actual)) {
    if (!expectedProfiles.has(profile.id)) {
      changes.push(`A profile "${profile.name ?? profile.id}" appeared.`);
    }
  }
  return changes;
}

const dropVolatile = (preferences: JsonValue | undefined): JsonValue | undefined =>
  isObject(preferences) ? without(preferences, VOLATILE_PREFERENCE_KEYS) : preferences;

/** The configuration with the volatile preference keys taken out of the global and the per-user preferences. */
function withoutVolatilePreferences(model: JsonObject): JsonObject {
  const users = model['users'];
  return {
    ...model,
    ...(model['globalDefaults'] === undefined ? {} : { globalDefaults: dropVolatile(model['globalDefaults']) ?? null }),
    ...(Array.isArray(users) ? { users: users.map((user) => (isObject(user) ? { ...user, defaults: dropVolatile(user['defaults']) ?? null } : user)) } : {}),
  };
}

/** Those of `keys` that the expected global preferences hold and the actual ones do not. */
function lostPreferences(expected: JsonObject, actual: JsonObject, keys: readonly string[]): readonly string[] {
  const before = expected['globalDefaults'];
  const after = actual['globalDefaults'];
  return isObject(before) && isObject(after) ? keys.filter((key) => key in before && !(key in after)) : [];
}

function withoutGlobalPreferences(model: JsonObject, keys: readonly string[]): JsonObject {
  const preferences = model['globalDefaults'];
  return isObject(preferences) && keys.length > 0 ? { ...model, globalDefaults: without(preferences, keys) } : model;
}

function differingKeys(label: string, expected: JsonValue | undefined, actual: JsonValue | undefined): readonly string[] {
  if (!isObject(expected) || !isObject(actual)) {
    return canonical(expected) === canonical(actual) ? [] : [label];
  }
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
    .sort()
    .filter((key) => canonical(expected[key]) !== canonical(actual[key]))
    .map((key) => `${label}.${key}`);
}

/** Names the preference keys that differ. Values are left out: they are the person's settings. */
function changedPreferenceKeys(expected: JsonObject, actual: JsonObject): readonly string[] {
  const userDefaults = (model: JsonObject): Map<string, JsonValue | undefined> => {
    const users = model['users'];
    return new Map((Array.isArray(users) ? users : []).filter(isObject).map((user) => [canonical(user['uid']), user['defaults']]));
  };
  const expectedUsers = userDefaults(expected);
  const actualUsers = userDefaults(actual);
  return [
    ...differingKeys('globalDefaults', expected['globalDefaults'], actual['globalDefaults']),
    ...[...new Set([...expectedUsers.keys(), ...actualUsers.keys()])].sort().flatMap((uid) => differingKeys(`users[uid ${uid}].defaults`, expectedUsers.get(uid), actualUsers.get(uid))),
  ];
}

function changedSections(expected: JsonObject, actual: JsonObject): readonly string[] {
  const ignored: readonly string[] = ['rules', ...LITTLE_SNITCH_OWNED_SECTIONS];
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter((key) => !ignored.includes(key)).sort();
  return keys.filter((key) => canonical(expected[key]) !== canonical(actual[key]));
}

/** Entries of the rule list that are not rule objects. This server cannot read them, so they must simply be the same, one for one. */
function opaqueRuleEntries(model: JsonObject): string {
  return JSON.stringify(rawRules(model).filter((entry) => !isObject(entry)).map((entry) => canonical(entry)).sort());
}

export const OPAQUE_RULE_ENTRIES = 'rules (entries that are not rule objects)';

/**
 * Compares the configuration Little Snitch reports with the one that was
 * intended. The comparison is strict: a rule nobody asked for, a field of a
 * written rule that came back different, and any change to preferences, rule
 * groups or profiles all count as a difference. Four things do not count:
 * the fields Little Snitch updates as traffic flows (a rule's last use and use
 * count), the sections listed in LITTLE_SNITCH_OWNED_SECTIONS, the preference
 * keys listed in VOLATILE_PREFERENCE_KEYS, and the loss of a key that the caller
 * names in `mayBeLeftOut`. So this is not a comparison of every byte, and the
 * documentation must not call it one.
 */
export function compareModels(expectedModel: JsonObject, actualModel: JsonObject, options: CompareOptions = {}): Comparison {
  const lost = lostPreferences(expectedModel, actualModel, options.mayBeLeftOut ?? []);
  const leftOut = lost.map((key) => `globalDefaults.${key}`);
  const expected = withoutGlobalPreferences(withoutVolatilePreferences(expectedModel), lost);
  const actual = withoutVolatilePreferences(actualModel);
  const written = new Set(options.written ?? []);
  const removed = new Set(options.removedRefs ?? []);
  const expectedNames = groupDisplayNames(expected);
  const actualNames = groupDisplayNames(actual);

  // Rules that must be there exactly as they are, grouped by reference.
  const waiting = new Map<string, JsonObject[]>();
  for (const rule of rulesOf(expected)) {
    if (!written.has(rule)) {
      const ref = ruleRef(rule);
      waiting.set(ref, [...(waiting.get(ref) ?? []), rule]);
    }
  }
  let extras: JsonObject[] = [];
  for (const rule of rulesOf(actual)) {
    const ref = ruleRef(rule);
    const queue = waiting.get(ref);
    if (queue !== undefined && queue.length > 0) {
      waiting.set(ref, queue.slice(1));
    } else {
      extras.push(rule);
    }
  }
  const missing = [...waiting.values()].flat();

  const notApplied: JsonObject[] = [];
  for (const rule of written) {
    const key = tolerantKey(rule);
    const index = extras.findIndex((candidate) => tolerantKey(candidate) === key);
    if (index === -1) {
      notApplied.push(rule);
    } else {
      extras = extras.filter((_, position) => position !== index);
    }
  }
  const notRemoved = extras.filter((rule) => removed.has(ruleRef(rule)));
  const unexpected = extras.filter((rule) => !removed.has(ruleRef(rule)));
  const sections = [
    ...changedSections(expected, actual),
    ...(opaqueRuleEntries(expected) === opaqueRuleEntries(actual) ? [] : [OPAQUE_RULE_ENTRIES]),
  ];

  return {
    ok: missing.length === 0 && unexpected.length === 0 && notApplied.length === 0 && notRemoved.length === 0 && sections.length === 0,
    missing: missing.map((rule) => summarizeRule(rule, expectedNames)),
    unexpected: unexpected.map((rule) => summarizeRule(rule, actualNames)),
    notApplied: notApplied.map((rule) => summarizeRule(rule, expectedNames)),
    notRemoved: notRemoved.map((rule) => summarizeRule(rule, actualNames)),
    changedSections: sections,
    changedPreferenceKeys: changedPreferenceKeys(expected, actual),
    otherChanges: describeGroupsAndProfiles(expected, actual),
    leftOut,
    rewrittenByLittleSnitch: [...LITTLE_SNITCH_OWNED_SECTIONS.filter((key) => canonical(expected[key]) !== canonical(actual[key])), ...leftOut],
  };
}

/** A short account of a failed comparison, for error details. Lists are cut to 20 entries. */
export function comparisonDetails(comparison: Comparison): Record<string, unknown> {
  const cut = <T>(list: readonly T[]): readonly T[] => list.slice(0, 20);
  return {
    missing: cut(comparison.missing),
    unexpected: cut(comparison.unexpected),
    notApplied: cut(comparison.notApplied),
    notRemoved: cut(comparison.notRemoved),
    changedSections: comparison.changedSections,
    changedPreferenceKeys: comparison.changedPreferenceKeys,
    otherChanges: comparison.otherChanges,
  };
}

/** What a comparison did not count, for error details. Nothing when there is none. */
export function rewrittenDetails(comparison: Comparison): Record<string, unknown> {
  return comparison.rewrittenByLittleSnitch.length === 0 ? {} : { rewrittenByLittleSnitch: comparison.rewrittenByLittleSnitch };
}

/** One sentence saying how two configurations differ. */
export function describeComparison(comparison: Comparison): string {
  const parts = [
    ...(comparison.missing.length > 0 ? [`${comparison.missing.length} rule(s) missing`] : []),
    ...(comparison.unexpected.length > 0 ? [`${comparison.unexpected.length} rule(s) nobody asked for`] : []),
    ...(comparison.notApplied.length > 0 ? [`${comparison.notApplied.length} written rule(s) not as sent`] : []),
    ...(comparison.notRemoved.length > 0 ? [`${comparison.notRemoved.length} rule(s) not removed`] : []),
    ...(comparison.changedSections.length > 0 ? [`these parts differ: ${comparison.changedSections.join(', ')}`] : []),
    ...(comparison.changedPreferenceKeys.length > 0 ? [`preference keys that differ: ${comparison.changedPreferenceKeys.slice(0, 12).join(', ')}`] : []),
  ];
  return parts.length === 0 ? 'no difference' : parts.join('; ');
}
