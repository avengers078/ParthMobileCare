import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decryptBackupEnvelope, runBackup, runRestore } from '../scripts/backup-second-hand-data.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(path.join(__dirname, '../functions/package.json'));

const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldPath, Timestamp, GeoPoint } = require('firebase-admin/firestore');

if (getApps().length === 0) {
  initializeApp({ projectId: 'demo-pmc-backup-test' });
}

const db = getFirestore();

async function clearCol(name) {
  const snap = await db.collection(name).get();
  for (const d of snap.docs) {
    for (const sub of ['financial_sensitive', 'kyc_sensitive']) {
      const subSnap = await d.ref.collection(sub).get();
      for (const sd of subSnap.docs) await sd.ref.delete();
    }
    await d.ref.delete();
  }
}

async function main() {
  await clearCol('second_hand_purchases');
  await clearCol('second_hand_sales');

  const ts = new Timestamp(1797400000, 123456000);
  await db.collection('second_hand_purchases').doc('pur_bk_1').set({
    id: 'pur_bk_1',
    brand: 'Vivo',
    model: 'X300',
    nested: { tags: ['in_stock', 'verified'] },
    createdAtTs: ts,
    status: 'in_stock',
  });
  await db.collection('second_hand_purchases').doc('pur_bk_1').collection('financial_sensitive').doc('record').set({
    id: 'record',
    purchaseId: 'pur_bk_1',
    purchaseAmount: 80000,
  });
  await db.collection('second_hand_purchases').doc('pur_bk_1').collection('kyc_sensitive').doc('record').set({
    id: 'record',
    purchaseId: 'pur_bk_1',
    customerName: 'Seller A',
    aadhaarNumber: '123456789012',
  });

  await db.collection('second_hand_sales').doc('sale_bk_1').set({
    id: 'sale_bk_1',
    purchaseRecordId: 'pur_bk_1',
    sellingAmount: 96000,
    createdAtTs: ts,
  });
  await db.collection('second_hand_sales').doc('sale_bk_1').collection('financial_sensitive').doc('record').set({
    id: 'record',
    saleId: 'sale_bk_1',
    purchaseAmount: 80000,
    profitAmount: 16000,
    marginPercent: 20,
  });
  await db.collection('second_hand_sales').doc('sale_bk_1').collection('kyc_sensitive').doc('record').set({
    id: 'record',
    saleId: 'sale_bk_1',
    buyerName: 'Buyer B',
    aadhaarNumber: '999988887777',
  });

  const tmpFile = path.join(os.tmpdir(), `pmc_bk_test_${Date.now()}.backup.json`);
  const encryptionKey = 'test-pmc-backup-key-32-chars-min';
  const backup = await runBackup(db, { FieldPath, outPath: tmpFile, encryptionKey });
  assert.deepEqual(backup.counts, {
    second_hand_purchases: 1,
    second_hand_sales: 1,
    purchase_financial_sensitive: 1,
    purchase_kyc_sensitive: 1,
    sale_financial_sensitive: 1,
    sale_kyc_sensitive: 1,
  });

  // Update sale_bk_1 to simulate newer production data, and delete sale_bk_1/financial_sensitive/record to test missing restore
  await db.collection('second_hand_sales').doc('sale_bk_1').update({ sellingAmount: 99000 });
  await db.collection('second_hand_sales').doc('sale_bk_1').collection('financial_sensitive').doc('record').delete();

  const envelope = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
  assert.equal(envelope.format, 'pmc-encrypted-backup-v1');
  assert.equal(envelope.algorithm, 'aes-256-gcm');
  assert.equal(typeof envelope.plaintextSha256, 'string');

  assert.throws(
    () => decryptBackupEnvelope(envelope, 'wrong-key-must-fail-123456'),
    /Backup authentication failed/
  );
  assert.throws(
    () => decryptBackupEnvelope({ ...envelope, authTag: Buffer.alloc(16, 0).toString('base64') }, encryptionKey),
    /Backup authentication failed/
  );
  assert.throws(
    () => decryptBackupEnvelope({ ...envelope, plaintextSha256: '00'.repeat(32) }, encryptionKey),
    /Backup integrity checksum mismatch/
  );
  assert.throws(
    () => decryptBackupEnvelope({ schemaVersion: 1 }, encryptionKey),
    /Unsupported or unencrypted backup format/
  );

  const parsed = decryptBackupEnvelope(envelope, encryptionKey);
  const dryRes = await runRestore(db, parsed, { Timestamp, GeoPoint, execute: false });
  assert.equal(dryRes.wouldCreateCount, 1);
  assert.equal(dryRes.skippedExistingCount, 5);
  assert.equal(dryRes.restoredCount, 0);

  const execRes = await runRestore(db, parsed, { Timestamp, GeoPoint, execute: true });
  assert.equal(execRes.restoredCount, 1);
  assert.equal(execRes.skippedExistingCount, 5);

  // Newer sellingAmount (99000) was NOT overwritten; deleted financial_sensitive was restored; Timestamp preserved
  const liveSale = (await db.collection('second_hand_sales').doc('sale_bk_1').get()).data();
  assert.equal(liveSale.sellingAmount, 99000);
  assert.equal(liveSale.createdAtTs.seconds, 1797400000);
  assert.equal(liveSale.createdAtTs.nanoseconds, 123456000);
  const restoredFin = (await db.collection('second_hand_sales').doc('sale_bk_1').collection('financial_sensitive').doc('record').get()).data();
  assert.equal(restoredFin.profitAmount, 16000);

  fs.unlinkSync(tmpFile);
  console.log('BACKUP & NON-OVERWRITING RESTORE EMULATOR TESTS PASSED');
}

main().catch((err) => {
  console.error('Backup/Restore test failed:', err);
  process.exitCode = 1;
});
