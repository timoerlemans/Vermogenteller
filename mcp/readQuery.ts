// Runs one query of the sql tool on a local D1 file, in a process of its own: node:sqlite cannot interrupt a running
// query, so the MCP server stops this process instead once the query takes too long. Reads the SQL from stdin and
// writes the rows, or the error, as JSON to stdout.
import { DatabaseSync } from 'node:sqlite';

let text = '';
for await (const chunk of process.stdin) {
  text += chunk;
}
try {
  const db = new DatabaseSync(process.argv[2], { readOnly: true });
  process.stdout.write(JSON.stringify({ rows: db.prepare(text).all() }));
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
}
