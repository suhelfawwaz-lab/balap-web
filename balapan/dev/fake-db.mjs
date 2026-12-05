// In-memory stand-in for the platform database client. Local tests only.
export class LocalError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

export function createMemoryDb() {
  const tables = { race_rooms: [], race_players: [] };
  const uniques = { race_rooms: [['id'], ['code']], race_players: [['id']] };

  function from(table) {
    if (!(table in tables)) throw new LocalError('invalid_table', 400);
    const filters = [];
    const ordering = [];
    let mode = 'read';
    let values = null;
    let conflicts = null;
    let limit = 1000;

    const query = {
      select() { return query; },
      eq(key, value) { filters.push([key, value]); return query; },
      order(key, options = {}) { ordering.push([key, options.ascending !== false]); return query; },
      limit(value) { limit = value; return query; },
      insert(value) { mode = 'insert'; values = value; return query; },
      insertIfAbsent(value, options) {
        mode = 'insert';
        values = value;
        conflicts = String(options.onConflict).split(',');
        return query;
      },
      update(value) { mode = 'update'; values = value; return query; },
      then(fulfilled, rejected) {
        return Promise.resolve().then(() => {
          if (mode === 'insert') {
            const clash = uniques[table].some(cols => tables[table].some(row => cols.every(c => row[c] === values[c])));
            const softClash = conflicts && tables[table].some(row => conflicts.every(c => row[c] === values[c]));
            if (clash || softClash) return { data: null, error: { code: '23505', status: 409 } };
            const row = { ...values };
            tables[table].push(row);
            return { data: [{ ...row }], error: null };
          }
          let match = tables[table].filter(row => filters.every(([k, v]) => row[k] === v));
          if (mode === 'update') {
            for (const row of match) Object.assign(row, values);
            match = match.map(row => ({ ...row }));
          } else {
            match = match.map(row => ({ ...row }));
          }
          for (const [key, asc] of [...ordering].reverse()) {
            match = [...match].sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * (asc ? 1 : -1));
          }
          return { data: match.slice(0, limit), error: null };
        }).then(fulfilled, rejected);
      },
    };
    return query;
  }

  return { from, tables, reset() { tables.race_rooms.length = 0; tables.race_players.length = 0; } };
}
