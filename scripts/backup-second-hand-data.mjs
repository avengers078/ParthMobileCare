/**
 * Parth Mobile Care — Spark-Compatible Second-Hand Backup & Non-Overwriting Restore Utility
 *
 * Covers:
 *   - second_hand_purchases (and subcollections: financial_sensitive, kyc_sensitive)
 *   - second_hand_sales (and subcollections: financial_sensitive, kyc_sensitive)
 *
 * Modes:
 *   --mode=backup           Read-only export to local 0600 JSON file (default)
 *   --mode=restore-dry-run  Simulates restore from --in=<file> without writing
 *   --mode=restore-execute  Restores ONLY missing documents via batch.create() (never overwrites existing docs)
 *
 * Security:
 *   - Uses GOOGLE_APPLICATION_CREDENTIALS / ADC (never prints or logs credentials).
 *   - Encrypts backups at rest with AES-256-GCM (scrypt key derivation) + SHA-256 integrity checksum
 *     using PMC_BACKUP_ENCRYPTION_KEY (never printed, logged, or committed).
 *   - Backup files contain sensitive KYC data and MUST remain in Git-ignored `backups/` (0700/0600).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(path.join(__dirname, '../functions/package.json'));

export function serializeFirestoreValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object') {
    if (typeof val.toDate === 'function' && typeof val.seconds === 'number' && typeof val.nanoseconds === 'number') {
      return { __pmcType: 'Timestamp', seconds: val.seconds, nanoseconds: val.nanoseconds };
    }
    if (val instanceof Date) {
      return { __pmcType: 'Date', iso: val.toISOString() };
    }
    if (typeof val.latitude === 'number' && typeof val.longitude === 'number' && Object.keys(val).length <= 3) {
      return { __pmcType: 'GeoPoint', latitude: val.latitude, longitude: val.longitude };
    }
    if (Array.isArray(val)) {
      return val.map((item) => serializeFirestoreValue(item));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = serializeFirestoreValue(v);
      }
    }
    return out;
  }
  return val;
}

export function deserializeFirestoreValue(val, { Timestamp, GeoPoint }) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object') {
    if (val.__pmcType === 'Timestamp' && typeof val.seconds === 'number') {
      return new Timestamp(val.seconds, Number(val.nanoseconds || 0));
    }
    if (val.__pmcType === 'Date' && typeof val.iso === 'string') {
      return new Date(val.iso);
    }
    if (val.__pmcType === 'GeoPoint' && typeof val.latitude === 'number') {
      return new GeoPoint(val.latitude, val.longitude);
    }
    if (Array.isArray(val)) {
      return val.map((item) => deserializeFirestoreValue(item, { Timestamp, GeoPoint }));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = deserializeFirestoreValue(v, { Timestamp, GeoPoint });
    }
    return out;
  }
  return val;
}

export function encryptBackupPayload(payload, passphrase) {
  if (!passphrase || typeof passphrase !== 'string' || passphrase.length < 16) {
    throw new Error('PMC_BACKUP_ENCRYPTION_KEY must be set (minimum 16 characters) for encrypted backups.');
  }
  const plaintext = JSON.stringify(payload);
  const plaintextSha256 = crypto.createHash('sha256').update(plaintext, 'utf8').digest('hex');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]).toString('base64');
  const authTag = cipher.getAuthTag().toString('base64');

  return {
    format: 'pmc-encrypted-backup-v1',
    schemaVersion: payload.schemaVersion || 1,
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
    exportedAt: payload.exportedAt,
    counts: payload.counts,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag,
    plaintextSha256,
    ciphertext,
  };
}

export function decryptBackupEnvelope(envelope, passphrase) {
  if (!envelope || envelope.format !== 'pmc-encrypted-backup-v1' || envelope.algorithm !== 'aes-256-gcm') {
    throw new Error('Unsupported or unencrypted backup format. Refusing to restore.');
  }
  if (!passphrase || typeof passphrase !== 'string' || passphrase.length < 16) {
    throw new Error('PMC_BACKUP_ENCRYPTION_KEY must be set (minimum 16 characters) to decrypt backup.');
  }
  const salt = Buffer.from(envelope.salt || '', 'base64');
  const iv = Buffer.from(envelope.iv || '', 'base64');
  const authTag = Buffer.from(envelope.authTag || '', 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext || '', 'base64');

  const key = crypto.scryptSync(passphrase, salt, 32);

  let plaintext;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Backup authentication failed: invalid PMC_BACKUP_ENCRYPTION_KEY or tampered ciphertext.');
  }

  const actualSha256 = crypto.createHash('sha256').update(plaintext, 'utf8').digest('hex');
  if (actualSha256 !== envelope.plaintextSha256) {
    throw new Error('Backup integrity checksum mismatch. Refusing to restore.');
  }

  return JSON.parse(plaintext);
}

export async function runBackup(db, { FieldPath, outPath, pageSize = 200, encryptionKey }) {
  const exportCollection = async (collectionName) => {
    const records = [];
    let lastId = null;

    while (true) {
      let q = db.collection(collectionName).orderBy(FieldPath.documentId()).limit(pageSize);
      if (lastId) q = q.startAfter(lastId);
      const snap = await q.get();
      if (snap.empty) break;

      for (const docSnap of snap.docs) {
        const [finSnap, kycSnap] = await Promise.all([
          docSnap.ref.collection('financial_sensitive').get(),
          docSnap.ref.collection('kyc_sensitive').get(),
        ]);

        records.push({
          id: docSnap.id,
          data: serializeFirestoreValue(docSnap.data()),
          financial_sensitive: finSnap.docs.map((d) => ({
            id: d.id,
            data: serializeFirestoreValue(d.data()),
          })),
          kyc_sensitive: kycSnap.docs.map((d) => ({
            id: d.id,
            data: serializeFirestoreValue(d.data()),
          })),
        });
      }

      lastId = snap.docs[snap.docs.length - 1].id;
      if (snap.docs.length < pageSize) break;
    }

    return records;
  };

  const [purchases, sales] = await Promise.all([
    exportCollection('second_hand_purchases'),
    exportCollection('second_hand_sales'),
  ]);

  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    counts: {
      second_hand_purchases: purchases.length,
      second_hand_sales: sales.length,
      purchase_financial_sensitive: purchases.reduce((n, p) => n + p.financial_sensitive.length, 0),
      purchase_kyc_sensitive: purchases.reduce((n, p) => n + p.kyc_sensitive.length, 0),
      sale_financial_sensitive: sales.reduce((n, s) => n + s.financial_sensitive.length, 0),
      sale_kyc_sensitive: sales.reduce((n, s) => n + s.kyc_sensitive.length, 0),
    },
    second_hand_purchases: purchases,
    second_hand_sales: sales,
  };

  if (outPath) {
    const encryptedEnvelope = encryptBackupPayload(payload, encryptionKey);
    const dir = path.dirname(outPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(outPath, JSON.stringify(encryptedEnvelope, null, 2), { mode: 0o600 });
  }

  return payload;
}

export async function runRestore(db, backupPayload, { Timestamp, GeoPoint, execute = false, batchSize = 200 }) {
  const targets = [];

  const collectTargets = (colName, items) => {
    for (const item of items || []) {
      targets.push({
        ref: db.collection(colName).doc(item.id),
        path: `${colName}/${item.id}`,
        data: deserializeFirestoreValue(item.data, { Timestamp, GeoPoint }),
      });
      for (const fin of item.financial_sensitive || []) {
        targets.push({
          ref: db.collection(colName).doc(item.id).collection('financial_sensitive').doc(fin.id),
          path: `${colName}/${item.id}/financial_sensitive/${fin.id}`,
          data: deserializeFirestoreValue(fin.data, { Timestamp, GeoPoint }),
        });
      }
      for (const kyc of item.kyc_sensitive || []) {
        targets.push({
          ref: db.collection(colName).doc(item.id).collection('kyc_sensitive').doc(kyc.id),
          path: `${colName}/${item.id}/kyc_sensitive/${kyc.id}`,
          data: deserializeFirestoreValue(kyc.data, { Timestamp, GeoPoint }),
        });
      }
    }
  };

  collectTargets('second_hand_purchases', backupPayload.second_hand_purchases);
  collectTargets('second_hand_sales', backupPayload.second_hand_sales);

  let wouldCreateCount = 0;
  let skippedExistingCount = 0;
  let restoredCount = 0;
  const createQueue = [];

  for (const t of targets) {
    const snap = await t.ref.get();
    if (snap.exists) {
      skippedExistingCount++;
    } else {
      wouldCreateCount++;
      createQueue.push(t);
    }
  }

  if (execute && createQueue.length > 0) {
    for (let i = 0; i < createQueue.length; i += batchSize) {
      const chunk = createQueue.slice(i, i + batchSize);
      const batch = db.batch();
      for (const t of chunk) {
        // batch.create() guarantees existing docs are NEVER overwritten even under concurrent writes
        batch.create(t.ref, t.data);
      }
      await batch.commit();
      restoredCount += chunk.length;
    }
  }

  return {
    totalInBackup: targets.length,
    wouldCreateCount,
    skippedExistingCount,
    restoredCount,
    execute,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  let mode = 'backup';
  let outPath = path.join(__dirname, `../backups/second-hand-backup-${Date.now()}.backup.enc.json`);
  let inPath = '';
  const encryptionKey = process.env.PMC_BACKUP_ENCRYPTION_KEY || '';

  for (const arg of argv) {
    if (arg.startsWith('--mode=')) mode = arg.slice('--mode='.length).trim();
    else if (arg.startsWith('--out=')) outPath = path.resolve(arg.slice('--out='.length).trim());
    else if (arg.startsWith('--in=')) inPath = path.resolve(arg.slice('--in='.length).trim());
  }

  const { initializeApp, applicationDefault, getApps } = require('firebase-admin/app');
  const { getFirestore, FieldPath, Timestamp, GeoPoint } = require('firebase-admin/firestore');

  if (getApps().length === 0) {
    initializeApp({ credential: applicationDefault() });
  }
  const db = getFirestore();

  if (mode === 'backup') {
    const res = await runBackup(db, { FieldPath, outPath, encryptionKey });
    console.log('[Backup] Exported counts:', JSON.stringify(res.counts));
    console.log('[Backup] Encrypted (AES-256-GCM) and saved (0600) to:', path.relative(process.cwd(), outPath));
    return;
  }

  if (mode === 'restore-dry-run' || mode === 'restore-execute') {
    if (!inPath || !fs.existsSync(inPath)) {
      throw new Error('Provide an existing --in=<path-to-backup.enc.json> file for restore.');
    }
    const envelope = JSON.parse(fs.readFileSync(inPath, 'utf8'));
    const payload = decryptBackupEnvelope(envelope, encryptionKey);
    const res = await runRestore(db, payload, {
      Timestamp,
      GeoPoint,
      execute: mode === 'restore-execute',
    });
    console.log('[Restore]', JSON.stringify(res));
    return;
  }

  throw new Error(`Invalid --mode="${mode}". Expected backup | restore-dry-run | restore-execute.`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main().catch((err) => {
    console.error('[BackupUtility] Fatal error:', err?.message || err);
    process.exitCode = 1;
  });
}
