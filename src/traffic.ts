import { LittleSnitchError } from './errors.js';

const COMMA = 44;
const LINE_FEED = 10;
const CARRIAGE_RETURN = 13;

/** One line of `littlesnitch log-traffic`: traffic of one process to one remote during one interval. */
export interface TrafficRow {
  readonly date: string;
  readonly direction: string;
  readonly uid: string;
  readonly ipAddress: string;
  readonly remoteHostname: string;
  readonly protocol: string;
  readonly port: string;
  readonly connectCount: number;
  readonly denyCount: number;
  readonly byteCountIn: number;
  readonly byteCountOut: number;
  readonly connectingExecutable: string;
  readonly parentAppExecutable: string;
}

/** The index of the next comma or line break at or after `from`, or the length of the text. */
function fieldEnd(text: string, from: number): number {
  let index = from;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === COMMA || code === LINE_FEED || code === CARRIAGE_RETURN) {
      break;
    }
    index += 1;
  }
  return index;
}

/** Reads the quoted part of a field. `from` is the index after the opening quote, `end` the one after the closing quote. */
function readQuoted(text: string, from: number): { readonly value: string; readonly end: number } {
  let value = '';
  let start = from;
  for (;;) {
    const quote = text.indexOf('"', start);
    if (quote === -1) {
      return { value: value + text.slice(start), end: text.length };
    }
    value += text.slice(start, quote);
    if (text[quote + 1] !== '"') {
      return { value, end: quote + 1 };
    }
    value += '"';
    start = quote + 2;
  }
}

/**
 * Splits CSV text into records, one at a time. Handles quoted fields, doubled
 * quotes, and line breaks inside quotes.
 *
 * A month of traffic can be a million records, so nothing here keeps them: the
 * caller takes what it needs from a record and lets it go.
 */
export function* parseCsv(text: string): Generator<readonly string[], void, undefined> {
  let record: string[] = [];
  let index = 0;
  while (index < text.length) {
    const quoted = text[index] === '"' ? readQuoted(text, index + 1) : undefined;
    const rest = quoted?.end ?? index;
    const end = fieldEnd(text, rest);
    const field = quoted === undefined ? text.slice(rest, end) : quoted.value + text.slice(rest, end);
    const present = quoted !== undefined || end > rest;
    if (text[end] === ',') {
      record.push(field);
      index = end + 1;
      continue;
    }
    if (present || record.length > 0) {
      record.push(field);
      yield record;
      record = [];
    }
    index = text[end] === '\r' && text[end + 1] === '\n' ? end + 2 : end + 1;
  }
  if (record.length > 0) {
    // The text ended right after a comma: the last field is empty.
    yield [...record, ''];
  }
}

const count = (value: string | undefined): number => {
  const number = Number(value ?? '');
  return Number.isFinite(number) ? number : 0;
};

/**
 * Reads the traffic log by its header names, so a change in column order does
 * not break it. The header is checked at once, and the rows follow one at a time.
 */
export function parseTraffic(text: string): Iterable<TrafficRow> {
  const records = parseCsv(text);
  const first = records.next();
  if (first.done === true) {
    return [];
  }
  const header = first.value;
  const column = new Map(header.map((name, index) => [name.trim(), index]));
  if (!column.has('date') || !column.has('connectCount')) {
    throw new LittleSnitchError('unexpected-output', `The traffic log does not start with the expected header. It starts with: ${header.join(',').slice(0, 200)}`);
  }
  return trafficRows(records, column);
}

function* trafficRows(records: Iterable<readonly string[]>, column: ReadonlyMap<string, number>): Generator<TrafficRow, void, undefined> {
  const get = (record: readonly string[], name: string): string => {
    const index = column.get(name);
    return index === undefined ? '' : (record[index] ?? '');
  };
  for (const record of records) {
    yield {
      date: get(record, 'date'),
      direction: get(record, 'direction'),
      uid: get(record, 'uid'),
      ipAddress: get(record, 'ipAddress'),
      remoteHostname: get(record, 'remoteHostname'),
      protocol: get(record, 'protocol'),
      port: get(record, 'port'),
      connectCount: count(get(record, 'connectCount')),
      denyCount: count(get(record, 'denyCount')),
      byteCountIn: count(get(record, 'byteCountIn')),
      byteCountOut: count(get(record, 'byteCountOut')),
      connectingExecutable: get(record, 'connectingExecutable'),
      parentAppExecutable: get(record, 'parentAppExecutable'),
    };
  }
}

export type TrafficGroupBy = 'app' | 'host' | 'app_and_host' | 'none';
export type TrafficSortBy = 'bytes' | 'connections' | 'denied';

export interface TrafficQuery {
  readonly app?: string;
  readonly host?: string;
  readonly direction?: 'in' | 'out';
  readonly deniedOnly?: boolean;
  readonly groupBy: TrafficGroupBy;
  readonly sortBy: TrafficSortBy;
  readonly limit: number;
}

export interface TrafficEntry {
  readonly app?: string;
  readonly host?: string;
  readonly connections: number;
  readonly denied: number;
  readonly bytesIn: number;
  readonly bytesOut: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly ports?: readonly string[];
}

export interface TrafficReport {
  readonly totals: { readonly rows: number; readonly connections: number; readonly denied: number; readonly bytesIn: number; readonly bytesOut: number };
  readonly entries: readonly (TrafficEntry | TrafficRow)[];
  /** How many entries matched before the limit was applied. */
  readonly matched: number;
}

/** The app a row belongs to: the responsible app when Little Snitch found one, else the connecting program. */
export const appOf = (row: TrafficRow): string => (row.parentAppExecutable !== '' ? row.parentAppExecutable : row.connectingExecutable);
export const hostOf = (row: TrafficRow): string => (row.remoteHostname !== '' ? row.remoteHostname : row.ipAddress);

const includes = (text: string, part: string): boolean => text.toLowerCase().includes(part.toLowerCase());

function keep(row: TrafficRow, query: TrafficQuery): boolean {
  if (query.app !== undefined && !includes(row.connectingExecutable, query.app) && !includes(row.parentAppExecutable, query.app)) {
    return false;
  }
  if (query.host !== undefined && !includes(row.remoteHostname, query.host) && !includes(row.ipAddress, query.host)) {
    return false;
  }
  if (query.direction !== undefined && row.direction !== query.direction) {
    return false;
  }
  return query.deniedOnly !== true || row.denyCount > 0;
}

const metric = (sortBy: TrafficSortBy): ((entry: Sums) => number) =>
  sortBy === 'connections' ? (entry) => entry.connections : sortBy === 'denied' ? (entry) => entry.denied : (entry) => entry.bytesIn + entry.bytesOut;

interface Sums {
  connections: number;
  denied: number;
  bytesIn: number;
  bytesOut: number;
}

interface Group extends Sums {
  readonly app: string;
  readonly host: string;
  firstSeen: string;
  lastSeen: string;
  readonly ports: Set<string>;
}

function addRow(sums: Sums, row: TrafficRow): void {
  sums.connections += row.connectCount;
  sums.denied += row.denyCount;
  sums.bytesIn += row.byteCountIn;
  sums.bytesOut += row.byteCountOut;
}

/**
 * Sums the rows up in one pass and keeps only the sums. The groups are changed
 * in place, on purpose: a copy for every row made an app with many ports take
 * minutes.
 */
export function summarizeTraffic(rows: Iterable<TrafficRow>, query: TrafficQuery): TrafficReport {
  const sums: Sums = { connections: 0, denied: 0, bytesIn: 0, bytesOut: 0 };
  const groups = new Map<string, Group>();
  let recent: TrafficRow[] = [];
  let matched = 0;
  for (const row of rows) {
    if (!keep(row, query)) {
      continue;
    }
    matched += 1;
    addRow(sums, row);
    if (query.groupBy === 'none') {
      recent.push(row);
      if (recent.length >= 2 * query.limit) {
        recent = recent.slice(-query.limit);
      }
      continue;
    }
    const app = query.groupBy === 'host' ? '' : appOf(row);
    const host = query.groupBy === 'app' ? '' : hostOf(row);
    const key = `${app}\u0000${host}`;
    const group = groups.get(key) ?? { app, host, connections: 0, denied: 0, bytesIn: 0, bytesOut: 0, firstSeen: row.date, lastSeen: row.date, ports: new Set<string>() };
    groups.set(key, group);
    addRow(group, row);
    group.firstSeen = row.date < group.firstSeen ? row.date : group.firstSeen;
    group.lastSeen = row.date > group.lastSeen ? row.date : group.lastSeen;
    if (row.port !== '') {
      group.ports.add(row.port);
    }
  }
  const totals = { rows: matched, ...sums };
  if (query.groupBy === 'none') {
    return { totals, entries: recent.slice(-query.limit), matched };
  }

  const score = metric(query.sortBy);
  const entries = [...groups.values()]
    .sort((a, b) => score(b) - score(a))
    .slice(0, query.limit)
    .map(({ app, host, ports, ...entry }) => ({
      ...(query.groupBy === 'host' ? {} : { app }),
      ...(query.groupBy === 'app' ? {} : { host }),
      ...entry,
      ports: [...ports].sort((a, b) => Number(a) - Number(b)).slice(0, 20),
    }));
  return { totals, entries, matched: groups.size };
}

/** Formats a moment the way `log-traffic` expects it: local time, "YYYY-MM-DD HH:MM:SS". */
export function formatTrafficDate(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
