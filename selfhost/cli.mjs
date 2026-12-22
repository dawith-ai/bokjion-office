import { readFileSync } from 'node:fs';
import { emitKeypressEvents } from 'node:readline';
import { createAccount, resetPassword } from './auth.mjs';
import { databasePath, openDatabase } from './database.mjs';
import { createRecoveryBackup, restoreRecoveryBackup, verifyRecoveryFile } from './recovery.mjs';

const usage = `Usage:
  node selfhost/cli.mjs create-user EMAIL "DISPLAY NAME"
  node selfhost/cli.mjs reset-password EMAIL
  node selfhost/cli.mjs backup NEW_BACKUP_FILE
  node selfhost/cli.mjs verify-backup BACKUP_FILE
  node selfhost/cli.mjs restore BACKUP_FILE NEW_DATABASE_FILE

Passwords are read from the terminal with echo disabled, or from standard input.
Use WELFARE_DB to select the same database as the server.`;

async function readPassword() {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) return readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  stderr.write('Password: ');
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  try {
    return await new Promise((resolve, reject) => {
      let password = '';
      stdin.on('keypress', function onKey(character, key) {
        if (key.name === 'return' || key.name === 'enter' || (key.ctrl && key.name === 'c')) {
          stdin.removeListener('keypress', onKey);
          if (key.ctrl) reject(new Error('Canceled.'));
          else resolve(password);
        } else if (key.name === 'backspace') {
          password = [...password].slice(0, -1).join('');
        } else if (!key.ctrl && !key.meta && character && !/[\u0000-\u001f\u007f]/.test(character)) {
          password += character;
        }
      });
    });
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    stderr.write('\n');
  }
}

const [command, email, name, ...extra] = process.argv.slice(2);
if (command === '--help' || !command) {
  console.log(usage);
} else {
  let sqlite;
  try {
    if (command === 'backup' && email && name === undefined && !extra.length) {
      const report = await createRecoveryBackup(databasePath(), email);
      console.log('Verified backup: ' + report.path);
    } else if (command === 'verify-backup' && email && name === undefined && !extra.length) {
      const report = verifyRecoveryFile(email);
      console.log('Backup verified; known migrations: ' + report.migrationCount + (report.current ? ' (current).' : ' (older version).'));
    } else if (command === 'restore' && email && name && !extra.length) {
      const report = await restoreRecoveryBackup(email, name);
      console.log('Restored to new path; existing database untouched; sessions revoked: ' + report.path);
    } else {
      if (!email || extra.length || !(command === 'create-user' && name || command === 'reset-password' && name === undefined)) {
        throw new Error(usage);
      }
      const password = await readPassword();
      sqlite = openDatabase();
      if (command === 'create-user') {
        const account = await createAccount(sqlite, email, name, password);
        console.log('Created local account: ' + account.email);
      } else {
        await resetPassword(sqlite, email, password);
        console.log('Password reset and existing sessions revoked.');
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    sqlite?.close();
  }
}
