import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { verifyCloudBackup } from '../scripts/cloud-backup-verify.js';

test('restore probes the final database and removes decrypted files even if container cleanup fails', async () => {
  let recoveryDirectory;
  let readiness;
  let cleanupAttempted = false;
  await assert.rejects(
    verifyCloudBackup(
      { manifestKey: 'fixture', env: {} },
      {
        async download({ destination }) {
          recoveryDirectory = path.dirname(destination);
          await fs.mkdir(destination);
          await fs.writeFile(path.join(destination, 'database.dump'), 'synthetic backup');
          return {};
        },
        async docker(args) {
          if (args[2] === 'pg_isready') readiness = args.slice(3);
          if (args[0] === 'rm') {
            cleanupAttempted = true;
            throw new Error('private diagnostic text');
          }
          if (args[2] === 'pg_restore') throw new Error('private database text');
          return '';
        },
      },
    ),
    {
      message:
        'Cloud recovery verification failed while restoring the database dump and removing the recovery container.',
    },
  );
  assert.deepEqual(readiness, ['-h', '127.0.0.1', '-U', 'postgres']);
  assert.equal(cleanupAttempted, true);
  await assert.rejects(fs.stat(recoveryDirectory), { code: 'ENOENT' });
});
