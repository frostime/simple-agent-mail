import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type SqliteDatabase = Database.Database;

export function openDatabase(filename: string, migrationsDirectory: string): SqliteDatabase {
  if (filename !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }

  const database = new Database(filename);
  database.pragma("foreign_keys = ON");
  database.pragma("journal_mode = WAL");
  database.pragma("busy_timeout = 5000");
  applyMigrations(database, migrationsDirectory);
  return database;
}

function applyMigrations(database: SqliteDatabase, migrationsDirectory: string): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  const applied = database
    .prepare("SELECT version FROM schema_migrations")
    .all()
    .map((row) => (row as { version: string }).version);
  const appliedVersions = new Set(applied);

  const migrationFiles = fs
    .readdirSync(migrationsDirectory)
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort();

  const apply = database.transaction((version: string, sql: string) => {
    database.exec(sql);
    database
      .prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)")
      .run(version, new Date().toISOString());
  });

  for (const migrationFile of migrationFiles) {
    if (!appliedVersions.has(migrationFile)) {
      apply(migrationFile, fs.readFileSync(path.join(migrationsDirectory, migrationFile), "utf8"));
    }
  }
}
