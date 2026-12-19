/**
 * Parth Mobile Care — Safe Legacy Financial Rollback Utility
 *
 * Restores canonical financial values from `financial_sensitive/record` back to
 * parent documents ONLY when explicitly executed, with mandatory dry-run default
 * and strict overwrite protection.
 *
 * Modes:
 *   --mode=dry-run   (default) Reports which parent docs would be restored vs skipped
 *   --mode=execute   Restores missing parent financial fields from verified financial_sensitive/record
 *
 * Options:
 *   --batch-size=200
 *   --resume-after-purchase=<docId>
 *   --resume-after-sale=<docId>
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toPaise } from './migrate-second-hand-financials.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(path.join(__dirname, '../functions/package.json'));

export function parseRollbackArgs(argv = process.argv.slice(2)) {
  const args = {
    mode: 'dry-run',
    batchSize: 200,
    resumeAfterPurchase: '',
    resumeAfterSale: '',
  };

  for (const raw of argv) {
    if (raw.startsWith('--mode=')) {
      const m = raw.slice('--mode='.length).trim();
      if (['dry-run', 'execute'].includes(m)) {
        args.mode = m;
      } else {
        throw new Error(`Invalid --mode="${m}". Expected dry-run | execute.`);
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
    }
  }
  return args;
}

export function planPurchaseRollback(parentDoc, financialDocs) {
  if (financialDocs.length > 1) {
    return { status: 'CONFLICT_DUPLICATE_FINANCIAL_DOCS', docId: parentDoc.id };
  }
  const fin = financialDocs[0] || null;
  if (!fin) {
    return { status: 'MISSING_CANONICAL_FINANCIAL', docId: parentDoc.id };
  }
  if (typeof fin.purchaseAmount !== 'number' || !Number.isFinite(fin.purchaseAmount)) {
    return { status: 'PARTIAL_CANONICAL_FINANCIAL', docId: parentDoc.id };
  }
  const hasParentAmount = typeof parentDoc.purchaseAmount === 'number' && Number.isFinite(parentDoc.purchaseAmount);
  if (hasParentAmount) {
    if (toPaise(parentDoc.purchaseAmount) !== toPaise(fin.purchaseAmount)) {
      return { status: 'CONFLICT_PARENT_HAS_DIFFERENT_VALUE', docId: parentDoc.id };
    }
    return { status: 'SKIPPED_ALREADY_PRESENT', docId: parentDoc.id };
  }
  return {
    status: 'READY_TO_RESTORE',
    docId: parentDoc.id,
    fields: { purchaseAmount: fin.purchaseAmount },
  };
}

export function planSaleRollback(parentDoc, financialDocs) {
  if (financialDocs.length > 1) {
    return { status: 'CONFLICT_DUPLICATE_FINANCIAL_DOCS', docId: parentDoc.id };
  }
  const fin = financialDocs[0] || null;
  if (!fin) {
    return { status: 'MISSING_CANONICAL_FINANCIAL', docId: parentDoc.id };
  }
  if (
    typeof fin.purchaseAmount !== 'number' ||
    !Number.isFinite(fin.purchaseAmount) ||
    typeof fin.profitAmount !== 'number' ||
    !Number.isFinite(fin.profitAmount) ||
    typeof fin.marginPercent !== 'number' ||
    !Number.isFinite(fin.marginPercent)
  ) {
    return { status: 'PARTIAL_CANONICAL_FINANCIAL', docId: parentDoc.id };
  }

  const hasParentCost = typeof parentDoc.purchaseAmount === 'number' && Number.isFinite(parentDoc.purchaseAmount);
  const hasParentProfit = typeof parentDoc.profitAmount === 'number' && Number.isFinite(parentDoc.profitAmount);
  const hasParentMargin = typeof parentDoc.marginPercent === 'number' && Number.isFinite(parentDoc.marginPercent);

  if (hasParentCost || hasParentProfit || hasParentMargin) {
    if (
      (hasParentCost && toPaise(parentDoc.purchaseAmount) !== toPaise(fin.purchaseAmount)) ||
      (hasParentProfit && toPaise(parentDoc.profitAmount) !== toPaise(fin.profitAmount)) ||
      (hasParentMargin && Math.round(parentDoc.marginPercent * 100) !== Math.round(fin.marginPercent * 100))
    ) {
      return { status: 'CONFLICT_PARENT_HAS_DIFFERENT_VALUE', docId: parentDoc.id };
    }
    return { status: 'SKIPPED_ALREADY_PRESENT', docId: parentDoc.id };
  }

  return {
    status: 'READY_TO_RESTORE',
    docId: parentDoc.id,
    fields: {
      purchaseAmount: fin.purchaseAmount,
      profitAmount: fin.profitAmount,
      marginPercent: fin.marginPercent,
    },
  };
}

export async function runRollback(db, args, { FieldPath }) {
  const scan = async (collectionName, planner, resumeAfterId = '') => {
    const plans = [];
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
        const plan = planner(parent, finDocs);
        plans.push({ ...plan, ref: docSnap.ref });
      }
      lastId = snap.docs[snap.docs.length - 1].id;
      if (snap.docs.length < args.batchSize) break;
    }
    return plans;
  };

  const purchasePlans = await scan('second_hand_purchases', planPurchaseRollback, args.resumeAfterPurchase);
  const salePlans = await scan('second_hand_sales', planSaleRollback, args.resumeAfterSale);

  let restoredCount = 0;
  const failedBatches = [];
  if (args.mode === 'execute') {
    const targets = [...purchasePlans, ...salePlans].filter((p) => p.status === 'READY_TO_RESTORE');
    for (let i = 0; i < targets.length; i += args.batchSize) {
      const chunk = targets.slice(i, i + args.batchSize);
      const batch = db.batch();
      for (const t of chunk) {
        batch.update(t.ref, t.fields);
      }
      try {
        await batch.commit();
        restoredCount += chunk.length;
      } catch (err) {
        failedBatches.push({
          docIds: chunk.map((c) => `${c.ref.parent.id}/${c.docId}`),
          error: err?.message || String(err),
        });
      }
    }
  }

  return { purchasePlans, salePlans, restoredCount, failedBatches };
}

async function main() {
  const args = parseRollbackArgs();
  const { initializeApp, applicationDefault, getApps } = require('firebase-admin/app');
  const { getFirestore, FieldPath } = require('firebase-admin/firestore');

  if (getApps().length === 0) {
    initializeApp({ credential: applicationDefault() });
  }
  const db = getFirestore();

  const res = await runRollback(db, args, { FieldPath });
  for (const item of [...res.purchasePlans, ...res.salePlans]) {
    console.log(`[Rollback ${item.ref.parent.id}/${item.docId}] ${item.status}`);
  }
  console.log(`[Rollback] Mode=${args.mode} restored=${res.restoredCount}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main().catch((err) => {
    console.error('[Rollback] Fatal error:', err?.message || err);
    process.exitCode = 1;
  });
}
