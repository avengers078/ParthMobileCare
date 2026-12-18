/**
 * Parth Mobile Care — Legacy Second-Hand Financial Data Migration, Parity & Cleanup Utility
 *
 * Modes:
 *   --mode=dry-run   (default) Inspects legacy parent fields vs financial_sensitive/record without writing
 *   --mode=backfill  Idempotently copies legacy purchaseAmount/profitAmount/marginPercent to financial_sensitive/record
 *   --mode=verify    Runs strict integer-paise parity checks (counts, missing, partial, duplicates, totals, margins)
 *   --mode=cleanup   Verifies 100% parity first, then removes legacy parent fields using FieldValue.delete()
 *
 * Options:
 *   --batch-size=200                    Number of documents per batch (1..400, default 200)
 *   --resume-after-purchase=<docId>     Resume second_hand_purchases pagination after <docId>
 *   --resume-after-sale=<docId>         Resume second_hand_sales pagination after <docId>
 *   --repair-partial                    Allow filling missing fields in partially populated financial_sensitive/record docs
 *
 * Security:
 *   - Uses Firebase Admin SDK via GOOGLE_APPLICATION_CREDENTIALS or ADC (never embeds/logs secrets).
 *   - Logs ONLY document IDs, counts, totals, and statuses (no Aadhaar, phone, customer names, or PII).
 *   - Never deletes parent fields during dry-run, backfill, or verify.
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(path.join(__dirname, '../functions/package.json'));

export function toPaise(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPaise(paise) {
  return Math.round(paise) / 100;
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {
    mode: 'dry-run',
    batchSize: 200,
    resumeAfterPurchase: '',
    resumeAfterSale: '',
    repairPartial: false,
    confirmMaintenance: false,
  };

  for (const raw of argv) {
    if (raw.startsWith('--mode=')) {
      const m = raw.slice('--mode='.length).trim();
      if (['dry-run', 'backfill', 'verify', 'cleanup'].includes(m)) {
        args.mode = m;
      } else {
        throw new Error(`Invalid --mode="${m}". Expected dry-run | backfill | verify | cleanup.`);
      }
    } else if (raw.startsWith('--batch-size=')) {
      const n = Number(raw.slice('--batch-size='.length));
      if (!Number.isInteger(n) || n < 1 || n > 400) {
        throw new Error('Invalid --batch-size. Must be an integer between 1 and 400.');
      }
      args.batchSize = n;
    } else if (raw.startsWith('--resume-after-purchase=')) {
      args.resumeAfterPurchase = raw.slice('--resume-after-purchase='.length).trim();
    } else if (raw.startsWith('--resume-after-sale=')) {
      args.resumeAfterSale = raw.slice('--resume-after-sale='.length).trim();
    } else if (raw.startsWith('--resume-after=')) {
      throw new Error(
        'Shared --resume-after is disabled. Use --resume-after-purchase=<id> and/or --resume-after-sale=<id>.'
      );
    } else if (raw === '--repair-partial') {
      args.repairPartial = true;
    } else if (raw === '--confirm-maintenance') {
      args.confirmMaintenance = true;
    }
  }
  return args;
}

export function planPurchaseBackfill(parentDoc, financialDocs, options = {}) {
  const hasLegacy = typeof parentDoc.purchaseAmount === 'number' && Number.isFinite(parentDoc.purchaseAmount);
  if (financialDocs.length > 1) {
    return { status: 'CONFLICT_DUPLICATE_FINANCIAL_DOCS', docId: parentDoc.id };
  }

  const existing = financialDocs[0] || null;
  if (existing) {
    const existingHasAmount =
      typeof existing.purchaseAmount === 'number' && Number.isFinite(existing.purchaseAmount);
    if (!existingHasAmount) {
      if (hasLegacy && options.repairPartial) {
        return {
          status: 'REPAIR_PARTIAL',
          docId: parentDoc.id,
          payload: {
            id: 'record',
            purchaseId: parentDoc.id,
            purchaseAmount: parentDoc.purchaseAmount,
            recordedByStaffId: existing.recordedByStaffId || parentDoc.purchasedByStaffId || 'legacy_migration',
            recordedByStaffName: existing.recordedByStaffName || parentDoc.purchasedByStaffName || 'Legacy Migration',
            _migratedAt: new Date().toISOString(),
          },
        };
      }
      return { status: 'PARTIAL_FINANCIAL_RECORD', docId: parentDoc.id };
    }
    if (hasLegacy && toPaise(existing.purchaseAmount) !== toPaise(parentDoc.purchaseAmount)) {
      return { status: 'CONFLICT_VALUE_MISMATCH', docId: parentDoc.id };
    }
    return { status: 'ALREADY_MIGRATED_SKIPPED', docId: parentDoc.id };
  }

  if (!hasLegacy) {
    return { status: 'MISSING_FINANCIAL_BOTH', docId: parentDoc.id };
  }

  return {
    status: 'NEEDS_BACKFILL',
    docId: parentDoc.id,
    payload: {
      id: 'record',
      purchaseId: parentDoc.id,
      purchaseAmount: parentDoc.purchaseAmount,
      recordedByStaffId: parentDoc.purchasedByStaffId || 'legacy_migration',
      recordedByStaffName: parentDoc.purchasedByStaffName || 'Legacy Migration',
      createdAt: parentDoc.createdAt || new Date().toISOString(),
      _migratedAt: new Date().toISOString(),
      _migrationSource: 'legacy_parent_backfill',
    },
  };
}

export function planSaleBackfill(parentDoc, financialDocs, options = {}) {
  const hasLegacyPurchase = typeof parentDoc.purchaseAmount === 'number' && Number.isFinite(parentDoc.purchaseAmount);
  const hasLegacyProfit = typeof parentDoc.profitAmount === 'number' && Number.isFinite(parentDoc.profitAmount);
  const hasLegacyMargin = typeof parentDoc.marginPercent === 'number' && Number.isFinite(parentDoc.marginPercent);
  const hasAnyLegacy = hasLegacyPurchase || hasLegacyProfit || hasLegacyMargin;

  if (financialDocs.length > 1) {
    return { status: 'CONFLICT_DUPLICATE_FINANCIAL_DOCS', docId: parentDoc.id };
  }

  const computedPurchase = hasLegacyPurchase ? parentDoc.purchaseAmount : 0;
  const computedProfit = hasLegacyProfit
    ? parentDoc.profitAmount
    : fromPaise(toPaise(parentDoc.sellingAmount || 0) - toPaise(computedPurchase));
  const computedMargin = hasLegacyMargin
    ? parentDoc.marginPercent
    : computedPurchase > 0
    ? Math.round((computedProfit / computedPurchase) * 1000) / 10
    : 0;

  const existing = financialDocs[0] || null;
  if (existing) {
    const complete =
      typeof existing.purchaseAmount === 'number' &&
      Number.isFinite(existing.purchaseAmount) &&
      typeof existing.profitAmount === 'number' &&
      Number.isFinite(existing.profitAmount) &&
      typeof existing.marginPercent === 'number' &&
      Number.isFinite(existing.marginPercent);

    if (!complete) {
      if (hasAnyLegacy && options.repairPartial) {
        return {
          status: 'REPAIR_PARTIAL',
          docId: parentDoc.id,
          payload: {
            id: 'record',
            saleId: parentDoc.id,
            purchaseAmount: typeof existing.purchaseAmount === 'number' ? existing.purchaseAmount : computedPurchase,
            profitAmount: typeof existing.profitAmount === 'number' ? existing.profitAmount : computedProfit,
            marginPercent: typeof existing.marginPercent === 'number' ? existing.marginPercent : computedMargin,
            recordedByStaffId: existing.recordedByStaffId || parentDoc.soldByStaffId || 'legacy_migration',
            recordedByStaffName: existing.recordedByStaffName || parentDoc.soldByStaffName || 'Legacy Migration',
            _migratedAt: new Date().toISOString(),
          },
        };
      }
      return { status: 'PARTIAL_FINANCIAL_RECORD', docId: parentDoc.id };
    }

    if (
      (hasLegacyPurchase && toPaise(existing.purchaseAmount) !== toPaise(parentDoc.purchaseAmount)) ||
      (hasLegacyProfit && toPaise(existing.profitAmount) !== toPaise(parentDoc.profitAmount)) ||
      (hasLegacyMargin && Math.round(existing.marginPercent * 100) !== Math.round(parentDoc.marginPercent * 100))
    ) {
      return { status: 'CONFLICT_VALUE_MISMATCH', docId: parentDoc.id };
    }

    return { status: 'ALREADY_MIGRATED_SKIPPED', docId: parentDoc.id };
  }

  if (!hasAnyLegacy) {
    return { status: 'MISSING_FINANCIAL_BOTH', docId: parentDoc.id };
  }

  return {
    status: 'NEEDS_BACKFILL',
    docId: parentDoc.id,
    payload: {
      id: 'record',
      saleId: parentDoc.id,
      purchaseAmount: computedPurchase,
      profitAmount: computedProfit,
      marginPercent: computedMargin,
      recordedByStaffId: parentDoc.soldByStaffId || 'legacy_migration',
      recordedByStaffName: parentDoc.soldByStaffName || 'Legacy Migration',
      createdAt: parentDoc.createdAt || new Date().toISOString(),
      _migratedAt: new Date().toISOString(),
      _migrationSource: 'legacy_parent_backfill',
    },
  };
}

export function computeParitySummary(purchasePlans, salePlans, purchaseRecords, saleRecords) {
  const summarize = (plans) => ({
    total: plans.length,
    alreadyMigrated: plans.filter((p) => p.status === 'ALREADY_MIGRATED_SKIPPED').length,
    needsBackfill: plans.filter((p) => p.status === 'NEEDS_BACKFILL').length,
    repairPartial: plans.filter((p) => p.status === 'REPAIR_PARTIAL').length,
    partial: plans.filter((p) => p.status === 'PARTIAL_FINANCIAL_RECORD').length,
    missingBoth: plans.filter((p) => p.status === 'MISSING_FINANCIAL_BOTH').length,
    conflictDuplicate: plans.filter((p) => p.status === 'CONFLICT_DUPLICATE_FINANCIAL_DOCS').length,
    conflictMismatch: plans.filter((p) => p.status === 'CONFLICT_VALUE_MISMATCH').length,
  });

  const pSummary = summarize(purchasePlans);
  const sSummary = summarize(salePlans);

  let sourcePurchasePaise = 0;
  let migratedPurchasePaise = 0;
  let purchaseRecordMismatchCount = 0;

  for (const r of purchaseRecords) {
    const hasParent = typeof r.parentPurchaseAmount === 'number' && Number.isFinite(r.parentPurchaseAmount);
    const hasSub = typeof r.subPurchaseAmount === 'number' && Number.isFinite(r.subPurchaseAmount);
    if (hasParent) {
      const pPaise = toPaise(r.parentPurchaseAmount);
      const sPaise = hasSub ? toPaise(r.subPurchaseAmount) : 0;
      sourcePurchasePaise += pPaise;
      migratedPurchasePaise += sPaise;
      if (!hasSub || pPaise !== sPaise) purchaseRecordMismatchCount++;
    } else if (hasSub) {
      const sPaise = toPaise(r.subPurchaseAmount);
      sourcePurchasePaise += sPaise;
      migratedPurchasePaise += sPaise;
    }
  }

  let sourceSellingPaise = 0;
  let sourceSaleCostPaise = 0;
  let migratedSaleCostPaise = 0;
  let sourceProfitPaise = 0;
  let migratedProfitPaise = 0;
  let saleRecordMismatchCount = 0;

  for (const r of saleRecords) {
    sourceSellingPaise += toPaise(r.sellingAmount || 0);
    const hasParentCost = typeof r.parentPurchaseAmount === 'number' && Number.isFinite(r.parentPurchaseAmount);
    const hasSubCost = typeof r.subPurchaseAmount === 'number' && Number.isFinite(r.subPurchaseAmount);
    const hasParentProfit = typeof r.parentProfitAmount === 'number' && Number.isFinite(r.parentProfitAmount);
    const hasSubProfit = typeof r.subProfitAmount === 'number' && Number.isFinite(r.subProfitAmount);

    if (hasParentCost) {
      const pCost = toPaise(r.parentPurchaseAmount);
      const sCost = hasSubCost ? toPaise(r.subPurchaseAmount) : 0;
      sourceSaleCostPaise += pCost;
      migratedSaleCostPaise += sCost;
      if (!hasSubCost || pCost !== sCost) saleRecordMismatchCount++;
    } else if (hasSubCost) {
      const sCost = toPaise(r.subPurchaseAmount);
      sourceSaleCostPaise += sCost;
      migratedSaleCostPaise += sCost;
    }

    if (hasParentProfit) {
      const pProf = toPaise(r.parentProfitAmount);
      const sProf = hasSubProfit ? toPaise(r.subProfitAmount) : 0;
      sourceProfitPaise += pProf;
      migratedProfitPaise += sProf;
      if (!hasSubProfit || pProf !== sProf) saleRecordMismatchCount++;
    } else if (hasSubProfit) {
      const sProf = toPaise(r.subProfitAmount);
      sourceProfitPaise += sProf;
      migratedProfitPaise += sProf;
    }
  }

  const hasErrors =
    pSummary.needsBackfill > 0 ||
    pSummary.partial > 0 ||
    pSummary.missingBoth > 0 ||
    pSummary.conflictDuplicate > 0 ||
    pSummary.conflictMismatch > 0 ||
    sSummary.needsBackfill > 0 ||
    sSummary.partial > 0 ||
    sSummary.missingBoth > 0 ||
    sSummary.conflictDuplicate > 0 ||
    sSummary.conflictMismatch > 0 ||
    purchaseRecordMismatchCount > 0 ||
    saleRecordMismatchCount > 0 ||
    migratedPurchasePaise !== sourcePurchasePaise ||
    migratedSaleCostPaise !== sourceSaleCostPaise ||
    migratedProfitPaise !== sourceProfitPaise;

  return {
    purchases: pSummary,
    sales: sSummary,
    totals: {
      sourcePurchaseTotal: fromPaise(sourcePurchasePaise),
      migratedPurchaseTotal: fromPaise(migratedPurchasePaise),
      sourceSellingTotal: fromPaise(sourceSellingPaise),
      sourceSaleCostTotal: fromPaise(sourceSaleCostPaise),
      migratedSaleCostTotal: fromPaise(migratedSaleCostPaise),
      sourceProfitTotal: fromPaise(sourceProfitPaise),
      migratedProfitTotal: fromPaise(migratedProfitPaise),
      purchaseRecordMismatchCount,
      saleRecordMismatchCount,
    },
    parityPassed: !hasErrors,
  };
}

export async function runMigration(db, args, { FieldPath, FieldValue }) {
  const scanCollection = async (collectionName, planner, resumeAfterId = '') => {
    const plans = [];
    const records = [];
    let lastId = resumeAfterId || null;

    while (true) {
      let q = db.collection(collectionName).orderBy(FieldPath.documentId()).limit(args.batchSize);
      if (lastId) q = q.startAfter(lastId);
      const snap = await q.get();
      if (snap.empty) break;

      for (const docSnap of snap.docs) {
        const parent = { ...docSnap.data(), id: docSnap.id };
        const finSnap = await docSnap.ref.collection('financial_sensitive').get();
        const finDocs = finSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
        const plan = planner(parent, finDocs, { repairPartial: args.repairPartial });
        plans.push({ ...plan, ref: docSnap.ref, parent });

        const primaryFin = finDocs.find((d) => d.id === 'record') || finDocs[0] || {};
        records.push({
          id: docSnap.id,
          sellingAmount: parent.sellingAmount,
          parentPurchaseAmount: parent.purchaseAmount,
          subPurchaseAmount: primaryFin.purchaseAmount,
          parentProfitAmount: parent.profitAmount,
          subProfitAmount: primaryFin.profitAmount,
        });
      }

      lastId = snap.docs[snap.docs.length - 1].id;
      if (snap.docs.length < args.batchSize) break;
    }
    return { plans, records };
  };

  const purchaseScan = await scanCollection('second_hand_purchases', planPurchaseBackfill, args.resumeAfterPurchase);
  const saleScan = await scanCollection('second_hand_sales', planSaleBackfill, args.resumeAfterSale);

  let backfilledCount = 0;
  if (args.mode === 'dry-run' || args.mode === 'backfill') {
    const writeTargets = [
      ...purchaseScan.plans.filter((p) => p.status === 'NEEDS_BACKFILL' || p.status === 'REPAIR_PARTIAL'),
      ...saleScan.plans.filter((p) => p.status === 'NEEDS_BACKFILL' || p.status === 'REPAIR_PARTIAL'),
    ];

    if (args.mode === 'backfill' && writeTargets.length > 0) {
      for (let i = 0; i < writeTargets.length; i += args.batchSize) {
        const chunk = writeTargets.slice(i, i + args.batchSize);
        const batch = db.batch();
        for (const item of chunk) {
          batch.set(item.ref.collection('financial_sensitive').doc('record'), item.payload, { merge: true });
        }
        await batch.commit();
        backfilledCount += chunk.length;
      }
    }
  }

  const postPurchaseScan =
    args.mode === 'backfill' && backfilledCount > 0
      ? await scanCollection('second_hand_purchases', planPurchaseBackfill, args.resumeAfterPurchase)
      : purchaseScan;
  const postSaleScan =
    args.mode === 'backfill' && backfilledCount > 0
      ? await scanCollection('second_hand_sales', planSaleBackfill, args.resumeAfterSale)
      : saleScan;

  const parity = computeParitySummary(
    postPurchaseScan.plans,
    postSaleScan.plans,
    postPurchaseScan.records,
    postSaleScan.records
  );

  let cleanedCount = 0;
  let skippedConcurrentCount = 0;
  let cleanupAborted = false;
  let cleanupAbortReason = '';
  if (args.mode === 'cleanup') {
    if (!args.confirmMaintenance) {
      cleanupAborted = true;
      cleanupAbortReason = 'Maintenance mode confirmation (--confirm-maintenance) is required for cleanup.';
    } else if (!parity.parityPassed) {
      cleanupAborted = true;
      cleanupAbortReason = 'Parity checks failed. Resolve mismatches or missing records before cleanup.';
    } else {
      const legacyPurchases = purchaseScan.plans.filter(
        (p) =>
          p.status === 'ALREADY_MIGRATED_SKIPPED' &&
          ('purchaseAmount' in p.parent || 'profitAmount' in p.parent || 'marginPercent' in p.parent)
      );
      const legacySales = saleScan.plans.filter(
        (p) =>
          p.status === 'ALREADY_MIGRATED_SKIPPED' &&
          ('purchaseAmount' in p.parent || 'profitAmount' in p.parent || 'marginPercent' in p.parent)
      );

      const cleanupTargets = [
        ...legacyPurchases.map((p) => ({
          collectionName: 'second_hand_purchases',
          planner: planPurchaseBackfill,
          ref: p.ref,
          docId: p.docId,
          expectedParent: p.parent,
          fields: {
            purchaseAmount: FieldValue.delete(),
            profitAmount: FieldValue.delete(),
            marginPercent: FieldValue.delete(),
          },
        })),
        ...legacySales.map((s) => ({
          collectionName: 'second_hand_sales',
          planner: planSaleBackfill,
          ref: s.ref,
          docId: s.docId,
          expectedParent: s.parent,
          fields: {
            purchaseAmount: FieldValue.delete(),
            profitAmount: FieldValue.delete(),
            marginPercent: FieldValue.delete(),
          },
        })),
      ];

      for (let i = 0; i < cleanupTargets.length; i += args.batchSize) {
        const chunk = cleanupTargets.slice(i, i + args.batchSize);
        const batch = db.batch();
        let batchWriteCount = 0;

        for (const t of chunk) {
          // Per-document revalidation right before cleanup write to detect concurrent changes
          const [freshParentSnap, freshFinSnap] = await Promise.all([
            t.ref.get(),
            t.ref.collection('financial_sensitive').get(),
          ]);
          if (!freshParentSnap.exists) {
            skippedConcurrentCount++;
            continue;
          }
          const freshParent = { ...freshParentSnap.data(), id: freshParentSnap.id };
          const freshFinDocs = freshFinSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
          const freshPlan = t.planner(freshParent, freshFinDocs, { repairPartial: false });

          const parentChanged =
            toPaise(freshParent.purchaseAmount) !== toPaise(t.expectedParent.purchaseAmount) ||
            toPaise(freshParent.profitAmount) !== toPaise(t.expectedParent.profitAmount);

          if (freshPlan.status !== 'ALREADY_MIGRATED_SKIPPED' || parentChanged) {
            console.warn(
              `[Cleanup] Skipping [${t.collectionName}/${t.docId}] due to concurrent modification or unverified state (${freshPlan.status}).`
            );
            skippedConcurrentCount++;
            continue;
          }

          batch.update(t.ref, t.fields);
          batchWriteCount++;
        }

        if (batchWriteCount > 0) {
          try {
            await batch.commit();
            cleanedCount += batchWriteCount;
          } catch (err) {
            const ids = chunk.map((c) => `${c.collectionName}/${c.docId}`).join(', ');
            throw new Error(`Cleanup batch commit failed for [${ids}]: ${err?.message || err}`);
          }
        }
      }
    }
  }

  return {
    purchasePlans: postPurchaseScan.plans,
    salePlans: postSaleScan.plans,
    parity,
    backfilledCount,
    cleanedCount,
    skippedConcurrentCount,
    cleanupAborted,
    cleanupAbortReason,
  };
}

async function main() {
  const args = parseCliArgs();
  const { initializeApp, applicationDefault, getApps } = require('firebase-admin/app');
  const { getFirestore, FieldPath, FieldValue } = require('firebase-admin/firestore');

  if (getApps().length === 0) {
    initializeApp({ credential: applicationDefault() });
  }
  const db = getFirestore();

  console.log(
    `[Migration] Mode=${args.mode} batchSize=${args.batchSize} resumePurchase=${args.resumeAfterPurchase || 'START'} resumeSale=${args.resumeAfterSale || 'START'}`
  );

  const result = await runMigration(db, args, { FieldPath, FieldValue });

  for (const item of [...result.purchasePlans, ...result.salePlans]) {
    console.log(`[${item.ref.parent.id}/${item.docId}] ${item.status}`);
  }
  console.log('[Parity Summary]', JSON.stringify(result.parity, null, 2));

  if (args.mode === 'verify' && !result.parity.parityPassed) {
    console.error('[Verify] Parity checks FAILED. Cleanup must NOT proceed.');
    process.exitCode = 1;
  }
  if (args.mode === 'cleanup' && result.cleanupAborted) {
    console.error('[Cleanup] Aborted: Parity checks FAILED. Resolve mismatches/missing records first.');
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main().catch((err) => {
    console.error('[Migration] Fatal error:', err?.message || err);
    process.exitCode = 1;
  });
}
