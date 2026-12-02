import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { downloadBackup } from './cloud-backup-download.js';

async function runDocker(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.resume();
    child.on('error', () => reject(new Error('Docker could not start')));
    child.on('close', (code) =>
      code === 0
        ? resolve(output.trim())
        : reject(new Error(`Recovery container command failed (${code})`)),
    );
  });
}
class RecoveryError extends Error {}

export async function verifyCloudBackup(
  { manifestKey, env = process.env },
  { download = downloadBackup, docker = runDocker } = {},
) {
  let temp;
  let result;
  let stage = 'preparing the private recovery directory';
  const failures = [];
  const name = `fleet-restore-check-${randomBytes(8).toString('hex')}`;
  let started = false;
  try {
    temp = await fs.mkdtemp(path.join(os.tmpdir(), 'fleet-restore-check-'));
    await fs.chmod(temp, 0o700);
    stage = 'downloading and verifying the snapshot';
    const recoveryPath = path.join(temp, 'recovered');
    const manifest = await download({ manifestKey, destination: recoveryPath, env });
    stage = 'starting the isolated recovery container';
    // No host ports and no network: recovery cannot reach the live app, DB or email service.
    await docker([
      'run',
      '--detach',
      '--rm',
      '--name',
      name,
      '--network',
      'none',
      '-e',
      'POSTGRES_HOST_AUTH_METHOD=trust',
      'postgres:17',
    ]);
    started = true;
    stage = 'waiting for the recovery database';
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        // The image's temporary initialization server accepts Unix sockets only.
        await docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
        ready = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    if (!ready) throw new Error('Recovery database did not become ready');
    stage = 'preparing the empty recovery database';
    await docker([
      'exec',
      name,
      'psql',
      '-U',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      'CREATE ROLE fleet_app NOLOGIN; CREATE ROLE fleet_backup NOLOGIN;',
    ]);
    await docker(['exec', name, 'createdb', '-U', 'postgres', 'fleet_recovery']);
    stage = 'restoring the database dump';
    await docker(['cp', path.join(recoveryPath, 'database.dump'), `${name}:/tmp/database.dump`]);
    await docker([
      'exec',
      name,
      'pg_restore',
      '-U',
      'postgres',
      '--dbname=fleet_recovery',
      '--no-owner',
      '--no-acl',
      '--exit-on-error',
      '/tmp/database.dump',
    ]);
    const query = (sql) =>
      docker([
        'exec',
        name,
        'psql',
        '-U',
        'postgres',
        '-d',
        'fleet_recovery',
        '-At',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        sql,
      ]);
    stage = 'checking restored table counts';
    for (const [table, expected] of Object.entries(manifest.tables)) {
      if (!/^[a-z_]+$/.test(table)) throw new Error('Unexpected recovery table');
      const actual = Number(await query(`SELECT count(*) FROM fleet.${table}`));
      if (actual !== expected) throw new Error(`Restored ${table} count mismatch`);
    }
    stage = 'checking the restored profile key fingerprint';
    if (
      (await query('SELECT key_check FROM fleet.privacy_meta WHERE id=1')) !==
      manifest.profileKeyFingerprint
    )
      throw new Error('Profile key fingerprint mismatch');
    result = {
      snapshot: manifest.id,
      restoredTables: Object.keys(manifest.tables).length,
      verifiedEvidenceFiles: manifest.files.length,
      isolatedRestore: true,
    };
  } catch {
    failures.push(stage);
  } finally {
    // Either cleanup can fail independently. Always attempt to remove decrypted files.
    const [container, files] = await Promise.allSettled([
      started && docker(['rm', '--force', name]),
      temp && fs.rm(temp, { recursive: true, force: true }),
    ]);
    if (container.status === 'rejected') failures.push('removing the recovery container');
    if (files.status === 'rejected') failures.push('removing decrypted recovery files');
  }
  if (failures.length) {
    throw new RecoveryError(`Cloud recovery verification failed while ${failures.join(' and ')}.`);
  }
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      await fs.appendFile(
        env.GITHUB_STEP_SUMMARY,
        `\n### Cloud recovery verified\n\nDownloaded and decrypted the saved snapshot, verified every evidence SHA-256 checksum, restored PostgreSQL in a network-isolated container, and matched all ${result.restoredTables} table counts. The disposable recovery database was removed.\n`,
      );
    } catch {
      throw new RecoveryError('Cloud recovery verified, but writing the workflow summary failed.');
    }
  }
  console.log(JSON.stringify(result));
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = JSON.parse(await fs.readFile(process.env.BACKUP_RESULT_FILE, 'utf8'));
    await verifyCloudBackup({ manifestKey: result.manifestKey });
  } catch (error) {
    // Raw storage and database errors can contain private object names and connection details.
    console.error(
      error instanceof RecoveryError ? error.message : 'Could not read the backup result file.',
    );
    process.exitCode = 1;
  }
}
