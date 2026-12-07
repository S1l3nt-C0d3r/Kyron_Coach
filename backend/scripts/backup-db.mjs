import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const source = path.join(dataDir, 'kyron-coach.sqlite');
if (!fs.existsSync(source)) {
  console.error(`Kyron database not found at ${source}`);
  process.exit(1);
}
const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(dataDir, 'backups'));
fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const destination = path.join(backupDir, `kyron-coach-${stamp}.sqlite`);
const db = new Database(source, { readonly: true, fileMustExist: true });
try {
  await db.backup(destination);
  const competitionsFile = path.join(dataDir, 'competitions.json');
  if (fs.existsSync(competitionsFile)) {
    const competitionsBackup = path.join(backupDir, `competitions-${stamp}.json`);
    fs.copyFileSync(competitionsFile, competitionsBackup);
    console.log(`Competition catalogue backup created: ${competitionsBackup}`);
  }
  console.log(`SQLite backup created: ${destination}`);
} finally {
  db.close();
}
