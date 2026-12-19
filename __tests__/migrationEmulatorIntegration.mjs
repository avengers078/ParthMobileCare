import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMigration, parseCliArgs } from '../scripts/migrate-second-hand-financials.mjs';
import { runRollback } from '../scripts/rollback-second-hand-financials.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(path.join(__dirname, '../functions/package.json'));
const rootRequire = createRequire(path.join(__dirname, '../package.json'));

const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldPath, FieldValue } = require('firebase-admin/firestore');
const { initializeTestEnvironment, assertFails, assertSucceeds } = rootRequire('@firebase/rules-unit-testing');
const { collection, collectionGroup, doc, getDoc, getDocs, query, runTransaction, setDoc, updateDoc, where } = rootRequire('firebase/firestore');

if (getApps().length === 0) {
  initializeApp({ projectId: 'demo-pmc-migration-test' });
}

const db = getFirestore();

async function clearCollection(name) {
  const snap = await db.collection(name).get();
  for (const docSnap of snap.docs) {
    const finSnap = await docSnap.ref.collection('financial_sensitive').get();
    for (const f of finSnap.docs) {
      await f.ref.delete();
    }
    await docSnap.ref.delete();
  }
}

async function runMigrationAndRollbackTests() {
  await clearCollection('second_hand_purchases');
  await clearCollection('second_hand_sales');

  // Seed 3 purchases and 3 sales (batchSize: 2 tests multi-page pagination)
  await db.collection('second_hand_purchases').doc('pur_01').set({
    id: 'pur_01',
    brand: 'Vivo',
    model: 'X300',
    purchaseAmount: 80000,
    purchasedByStaffId: 'staff_1',
    purchasedByStaffName: 'Chetan',
  });
  await db.collection('second_hand_purchases').doc('pur_02').set({
    id: 'pur_02',
    brand: 'Apple',
    model: 'iPhone 15',
    purchaseAmount: 55000,
    purchasedByStaffId: 'staff_1',
    purchasedByStaffName: 'Chetan',
  });
  await db.collection('second_hand_purchases').doc('pur_03').set({
    id: 'pur_03',
    brand: 'OnePlus',
    model: '12',
    purchaseAmount: 42000.55,
    purchasedByStaffId: 'staff_1',
    purchasedByStaffName: 'Chetan',
  });
  await db.collection('second_hand_sales').doc('inv_01').set({
    id: 'inv_01',
    brand: 'Vivo',
    model: 'X300',
    sellingAmount: 96000,
    purchaseAmount: 80000,
    profitAmount: 16000,
    marginPercent: 20,
    soldByStaffId: 'staff_1',
    soldByStaffName: 'Chetan',
  });
  await db.collection('second_hand_sales').doc('sale_02').set({
    id: 'sale_02',
    brand: 'Apple',
    model: 'iPhone 15',
    sellingAmount: 65000,
    purchaseAmount: 55000,
    profitAmount: 10000,
    marginPercent: 18.2,
    soldByStaffId: 'staff_1',
    soldByStaffName: 'Chetan',
  });
  await db.collection('second_hand_sales').doc('sale_03').set({
    id: 'sale_03',
    brand: 'OnePlus',
    model: '12',
    sellingAmount: 42000.55,
    purchaseAmount: 42000.55,
    profitAmount: 0,
    marginPercent: 0,
    soldByStaffId: 'staff_1',
    soldByStaffName: 'Chetan',
  });

  // 1. Dry-run performs 0 writes
  const dryRes = await runMigration(
    db,
    {
      mode: 'dry-run',
      batchSize: 2,
      resumeAfterPurchase: '',
      resumeAfterSale: '',
      repairPartial: false,
      confirmMaintenance: false,
    },
    { FieldPath, FieldValue }
  );
  assert.equal(dryRes.backfilledCount, 0);
  assert.equal(dryRes.purchasePlans.length, 3);
  assert.equal(dryRes.salePlans.length, 3);

  // 2. Purchase resume ID 'pur_01' skips pur_01 ONLY and NEVER skips inv_01 in sales
  const resumedRes = await runMigration(
    db,
    {
      mode: 'backfill',
      batchSize: 2,
      resumeAfterPurchase: 'pur_01',
      resumeAfterSale: '',
      repairPartial: false,
      confirmMaintenance: false,
    },
    { FieldPath, FieldValue }
  );
  assert.equal(resumedRes.purchasePlans.map((p) => p.docId).join(','), 'pur_02,pur_03');
  assert.equal(resumedRes.salePlans.map((s) => s.docId).join(','), 'inv_01,sale_02,sale_03');
  assert.equal(resumedRes.backfilledCount, 5);

  // 3. Cleanup MUST abort if --confirm-maintenance is missing
  const noMaintCleanup = await runMigration(
    db,
    {
      mode: 'cleanup',
      batchSize: 2,
      resumeAfterPurchase: '',
      resumeAfterSale: '',
      repairPartial: false,
      confirmMaintenance: false,
    },
    { FieldPath, FieldValue }
  );
  assert.equal(noMaintCleanup.cleanupAborted, true);
  assert.match(noMaintCleanup.cleanupAbortReason, /--confirm-maintenance/);

  // 4. Cleanup MUST abort when pur_01 is still unmigrated (parityPassed === false)
  const abortedCleanup = await runMigration(
    db,
    {
      mode: 'cleanup',
      batchSize: 2,
      resumeAfterPurchase: '',
      resumeAfterSale: '',
      repairPartial: false,
      confirmMaintenance: true,
    },
    { FieldPath, FieldValue }
  );
  assert.equal(abortedCleanup.cleanupAborted, true);
  assert.equal(abortedCleanup.cleanedCount, 0);

  // 5. Complete remaining backfill for pur_01 (idempotent over already migrated docs)
  const fullBackfill = await runMigration(
    db,
    {
      mode: 'backfill',
      batchSize: 2,
      resumeAfterPurchase: '',
      resumeAfterSale: '',
      repairPartial: false,
      confirmMaintenance: false,
    },
    { FieldPath, FieldValue }
  );
  assert.equal(fullBackfill.backfilledCount, 1);
  assert.equal(fullBackfill.parity.parityPassed, true);

  // 6. Cleanup succeeds once parityPassed === true and maintenance confirmed; financial_sensitive untouched
  const cleanRes = await runMigration(
    db,
    {
      mode: 'cleanup',
      batchSize: 2,
      resumeAfterPurchase: '',
      resumeAfterSale: '',
      repairPartial: false,
      confirmMaintenance: true,
    },
    { FieldPath, FieldValue }
  );
  assert.equal(cleanRes.cleanupAborted, false);
  assert.equal(cleanRes.cleanedCount, 6);
  assert.equal(cleanRes.skippedConcurrentCount, 0);

  const cleanedSaleFin = (await db.collection('second_hand_sales').doc('inv_01').collection('financial_sensitive').doc('record').get()).data();
  assert.equal(cleanedSaleFin?.profitAmount, 16000);

  // 7. Rollback dry-run writes 0 docs, execute restores missing values, repeated execute skips all, conflict is protected
  const rbDry = await runRollback(
    db,
    { mode: 'dry-run', batchSize: 2, resumeAfterPurchase: '', resumeAfterSale: '' },
    { FieldPath }
  );
  assert.equal(rbDry.restoredCount, 0);

  const rbExec = await runRollback(
    db,
    { mode: 'execute', batchSize: 2, resumeAfterPurchase: '', resumeAfterSale: '' },
    { FieldPath }
  );
  assert.equal(rbExec.restoredCount, 6);

  const rbRepeat = await runRollback(
    db,
    { mode: 'execute', batchSize: 2, resumeAfterPurchase: '', resumeAfterSale: '' },
    { FieldPath }
  );
  assert.equal(rbRepeat.restoredCount, 0);

  // Simulate newer legitimate parent value on pur_01 -> rollback must NOT overwrite it
  await db.collection('second_hand_purchases').doc('pur_01').update({ purchaseAmount: 82500 });
  const rbConflict = await runRollback(
    db,
    { mode: 'execute', batchSize: 2, resumeAfterPurchase: '', resumeAfterSale: '' },
    { FieldPath }
  );
  assert.equal(
    rbConflict.purchasePlans.find((p) => p.docId === 'pur_01')?.status,
    'CONFLICT_PARENT_HAS_DIFFERENT_VALUE'
  );
  assert.equal((await db.collection('second_hand_purchases').doc('pur_01').get()).data()?.purchaseAmount, 82500);

  assert.throws(() => parseCliArgs(['--resume-after=pur_01']));
  console.log('MIGRATION & ROLLBACK EMULATOR INTEGRATION TESTS PASSED (7/7)');
}

async function runPostMigrationFinalRulesTests() {
  const finalRules = fs.readFileSync(path.join(__dirname, '../firestore.post-migration.rules'), 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-pmc-post-migration-rules',
    firestore: { rules: finalRules },
  });

  try {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'users/admin_1'), { id: 'admin_1', role: 'admin', isActive: true, email: 'admin@parthmobile.com' });
      await setDoc(doc(adminDb, 'users/staff_ramesh'), { id: 'staff_ramesh', role: 'staff', isActive: true, email: 'ramesh@parthmobile.com' });
      await setDoc(doc(adminDb, 'users/manager_1'), { id: 'manager_1', role: 'manager', isActive: true, email: 'manager@parthmobile.com' });

      await setDoc(doc(adminDb, 'second_hand_purchases/pur_clean_1'), {
        id: 'pur_clean_1',
        brand: 'Vivo',
        model: 'X300',
        imei: '861234567890123',
        condition: 'Good',
        purchaseDate: '2026-12-16',
        purchaseTime: '10:00:00',
        purchasedByStaffId: 'staff_ramesh',
        purchasedByStaffName: 'Ramesh',
        status: 'in_stock',
      });
      await setDoc(doc(adminDb, 'second_hand_purchases/pur_clean_1/financial_sensitive/record'), {
        id: 'record',
        purchaseId: 'pur_clean_1',
        purchaseAmount: 80000,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh',
      });

      await setDoc(doc(adminDb, 'second_hand_sales/sale_clean_1'), {
        id: 'sale_clean_1',
        buyerName: 'Rohan',
        phone: '9876543210',
        address: 'Surat',
        brand: 'Vivo',
        model: 'X300',
        imei: '861234567890123',
        sellingAmount: 96000,
        invoiceNumber: 'INV-300',
        digitalSignatureUri: 'sig',
        saleDate: '2026-12-16',
        saleTime: '14:00:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh',
        paymentMethod: 'UPI',
      });
      await setDoc(doc(adminDb, 'second_hand_sales/sale_clean_1/financial_sensitive/record'), {
        id: 'record',
        saleId: 'sale_clean_1',
        purchaseAmount: 80000,
        profitAmount: 16000,
        marginPercent: 20,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh',
      });
    });

    const rameshDb = testEnv.authenticatedContext('staff_ramesh', { email: 'ramesh@parthmobile.com' }).firestore();
    const managerDb = testEnv.authenticatedContext('manager_1', { email: 'manager@parthmobile.com' }).firestore();
    const adminDb = testEnv.authenticatedContext('admin_1', { email: 'admin@parthmobile.com' }).firestore();

    // Actual Staff queries succeed under final post-migration rules
    const inStockSnap = await assertSucceeds(
      getDocs(query(collection(rameshDb, 'second_hand_purchases'), where('status', '==', 'in_stock')))
    );
    assert.equal(inStockSnap.docs.length, 1);
    assert.equal('purchaseAmount' in inStockSnap.docs[0].data(), false);

    const mySalesSnap = await assertSucceeds(
      getDocs(query(collection(rameshDb, 'second_hand_sales'), where('soldByStaffId', '==', 'staff_ramesh')))
    );
    assert.equal(mySalesSnap.docs.length, 1);
    assert.equal(mySalesSnap.docs[0].data().sellingAmount, 96000);
    assert.equal('profitAmount' in mySalesSnap.docs[0].data(), false);

    // Manager can read in_stock inventory but is STILL denied financial_sensitive
    await assertSucceeds(getDocs(query(collection(managerDb, 'second_hand_purchases'), where('status', '==', 'in_stock'))));
    await assertFails(getDoc(doc(managerDb, 'second_hand_purchases/pur_clean_1/financial_sensitive/record')));
    await assertFails(getDocs(collectionGroup(managerDb, 'financial_sensitive')));
    await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_clean_1/financial_sensitive/record')));
    await assertFails(getDocs(collectionGroup(rameshDb, 'financial_sensitive')));

    // Admin retains full financial access
    await assertSucceeds(getDocs(collectionGroup(adminDb, 'financial_sensitive')));

    // Staff write compatibility under final rules:
    // 1. Staff can create clean purchase parent + kyc_sensitive + financial_sensitive
    await assertSucceeds(
      setDoc(doc(rameshDb, 'second_hand_purchases/pur_staff_new'), {
        id: 'pur_staff_new',
        brand: 'Samsung',
        model: 'S24',
        imei: '869999999999999',
        condition: 'Good',
        purchaseDate: '2026-12-16',
        purchaseTime: '15:00:00',
        purchasedByStaffId: 'staff_ramesh',
        purchasedByStaffName: 'Ramesh',
        status: 'in_stock',
        hasSensitiveKyc: true,
      })
    );
    await assertSucceeds(
      setDoc(doc(rameshDb, 'second_hand_purchases/pur_staff_new/financial_sensitive/record'), {
        id: 'record',
        purchaseId: 'pur_staff_new',
        purchaseAmount: 48000,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh',
      })
    );

    // 2. Staff can create clean sale parent + financial_sensitive
    await assertSucceeds(
      setDoc(doc(rameshDb, 'second_hand_sales/sale_staff_new'), {
        id: 'sale_staff_new',
        purchaseRecordId: 'pur_staff_new',
        buyerName: 'Kiran',
        phone: '9876543211',
        address: 'Surat',
        brand: 'Samsung',
        model: 'S24',
        imei: '869999999999999',
        sellingAmount: 58000,
        invoiceNumber: 'PMC-INV-999',
        digitalSignatureUri: 'sig',
        saleDate: '2026-12-16',
        saleTime: '16:00:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh',
        paymentMethod: 'UPI',
      })
    );
    await assertSucceeds(
      setDoc(doc(rameshDb, 'second_hand_sales/sale_staff_new/financial_sensitive/record'), {
        id: 'record',
        saleId: 'sale_staff_new',
        purchaseAmount: 48000,
        profitAmount: 10000,
        marginPercent: 20.8,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh',
      })
    );

    // 3. Atomic Staff sale transaction: sale + purchase (in_stock -> sold) + financial_sensitive + kyc_sensitive
    await assertSucceeds(
      runTransaction(rameshDb, async (tx) => {
        const purRef = doc(rameshDb, 'second_hand_purchases/pur_staff_new');
        const purSnap = await tx.get(purRef);
        assert.equal(purSnap.data().status, 'in_stock');
        tx.set(doc(rameshDb, 'second_hand_sales/sale_staff_tx'), {
          id: 'sale_staff_tx',
          purchaseRecordId: 'pur_staff_new',
          buyerName: 'Kiran Tx',
          phone: '9876543211',
          address: 'Surat',
          brand: 'Samsung',
          model: 'S24',
          imei: '869999999999999',
          sellingAmount: 58000,
          invoiceNumber: 'PMC-INV-1001',
          digitalSignatureUri: 'sig',
          saleDate: '2026-12-16',
          saleTime: '16:05:00',
          soldByStaffId: 'staff_ramesh',
          soldByStaffName: 'Ramesh',
          paymentMethod: 'UPI',
        });
        tx.update(purRef, { status: 'sold', soldSaleId: 'sale_staff_tx' });
        tx.set(doc(rameshDb, 'second_hand_sales/sale_staff_tx/financial_sensitive/record'), {
          id: 'record',
          saleId: 'sale_staff_tx',
          purchaseAmount: 48000,
          profitAmount: 10000,
          marginPercent: 20.8,
          recordedByStaffId: 'staff_ramesh',
          recordedByStaffName: 'Ramesh',
        });
      })
    );
    const soldPurSnap = await getDoc(doc(adminDb, 'second_hand_purchases/pur_staff_new'));
    assert.equal(soldPurSnap.data().status, 'sold');
    assert.equal(soldPurSnap.data().soldSaleId, 'sale_staff_tx');

    // 4. Duplicate sale attempt on already-sold device is DENIED by Firestore Rules
    await assertFails(
      runTransaction(rameshDb, async (tx) => {
        tx.set(doc(rameshDb, 'second_hand_sales/sale_staff_dup'), {
          id: 'sale_staff_dup',
          purchaseRecordId: 'pur_staff_new',
          buyerName: 'Dup Buyer',
          phone: '9876543212',
          address: 'Surat',
          brand: 'Samsung',
          model: 'S24',
          imei: '869999999999999',
          sellingAmount: 59000,
          invoiceNumber: 'PMC-INV-1002',
          digitalSignatureUri: 'sig',
          saleDate: '2026-12-16',
          saleTime: '16:10:00',
          soldByStaffId: 'staff_ramesh',
          soldByStaffName: 'Ramesh',
          paymentMethod: 'UPI',
        });
        tx.update(doc(rameshDb, 'second_hand_purchases/pur_staff_new'), {
          status: 'sold',
          soldSaleId: 'sale_staff_dup',
        });
      })
    );
    assert.equal((await getDoc(doc(adminDb, 'second_hand_sales/sale_staff_dup'))).exists(), false);

    // 5. Concurrent sale race: two simultaneous transactions on pur_clean_1 -> only 1 succeeds
    const concurrentSaleTx = (saleId) =>
      runTransaction(rameshDb, async (tx) => {
        const purRef = doc(rameshDb, 'second_hand_purchases/pur_clean_1');
        const purSnap = await tx.get(purRef);
        if (purSnap.data().status !== 'in_stock') {
          throw new Error('Already sold');
        }
        tx.set(doc(rameshDb, `second_hand_sales/${saleId}`), {
          id: saleId,
          purchaseRecordId: 'pur_clean_1',
          buyerName: `Buyer ${saleId}`,
          phone: '9876543213',
          address: 'Surat',
          brand: 'Vivo',
          model: 'X300',
          imei: '861234567890123',
          sellingAmount: 96000,
          invoiceNumber: `PMC-INV-${saleId}`,
          digitalSignatureUri: 'sig',
          saleDate: '2026-12-16',
          saleTime: '16:15:00',
          soldByStaffId: 'staff_ramesh',
          soldByStaffName: 'Ramesh',
          paymentMethod: 'UPI',
        });
        tx.update(purRef, { status: 'sold', soldSaleId: saleId });
      });

    const raceResults = await Promise.allSettled([
      concurrentSaleTx('sale_race_1'),
      concurrentSaleTx('sale_race_2'),
    ]);
    const fulfilledCount = raceResults.filter((r) => r.status === 'fulfilled').length;
    assert.equal(fulfilledCount, 1);

    // 6. Staff CANNOT update purchase without a linked sale or modify unrelated/financial purchase fields
    await assertFails(
      updateDoc(doc(rameshDb, 'second_hand_purchases/pur_staff_new'), { brand: 'Apple' })
    );
    await assertFails(
      updateDoc(doc(rameshDb, 'second_hand_purchases/pur_staff_new'), { purchaseAmount: 1000 })
    );

    // 4. Staff CANNOT insert confidential fields into parent documents
    await assertFails(
      setDoc(doc(rameshDb, 'second_hand_purchases/pur_staff_bad'), {
        id: 'pur_staff_bad',
        brand: 'Samsung',
        model: 'S24',
        imei: '869999999999998',
        condition: 'Good',
        purchaseAmount: 48000,
        purchaseDate: '2026-12-16',
        purchaseTime: '15:00:00',
        purchasedByStaffId: 'staff_ramesh',
        purchasedByStaffName: 'Ramesh',
        status: 'in_stock',
      })
    );

    // 5. Staff CANNOT read back or update their own financial_sensitive/record
    await assertFails(getDoc(doc(rameshDb, 'second_hand_purchases/pur_staff_new/financial_sensitive/record')));
    await assertFails(
      updateDoc(doc(rameshDb, 'second_hand_purchases/pur_staff_new/financial_sensitive/record'), {
        purchaseAmount: 1000,
      })
    );

    console.log('POST-MIGRATION FINAL RULES STAFF QUERY, WRITE & PRIVACY TESTS PASSED');
  } finally {
    await testEnv.cleanup();
  }
}

async function main() {
  await runMigrationAndRollbackTests();
  await runPostMigrationFinalRulesTests();
}

main().catch((err) => {
  console.error('Emulator integration test failed:', err);
  process.exitCode = 1;
});
