import { describe, it, expect } from 'vitest';
// @ts-expect-error ESM script module without .d.ts
import { computeParitySummary, parseCliArgs, planPurchaseBackfill, planSaleBackfill } from '../../../scripts/migrate-second-hand-financials.mjs';
// @ts-expect-error ESM script module without .d.ts
import { parseRollbackArgs, planPurchaseRollback, planSaleRollback } from '../../../scripts/rollback-second-hand-financials.mjs';

describe('Legacy Second-Hand Financial Migration, Parity & Rollback', () => {
  it('enforces collection-scoped resume flags and rejects ambiguous --resume-after', () => {
    expect(
      parseCliArgs([
        '--mode=backfill',
        '--batch-size=150',
        '--resume-after-purchase=pur_05',
        '--resume-after-sale=sale_03',
      ])
    ).toEqual({
      mode: 'backfill',
      batchSize: 150,
      resumeAfterPurchase: 'pur_05',
      resumeAfterSale: 'sale_03',
      repairPartial: false,
      confirmMaintenance: false,
    });
    expect(() => parseCliArgs(['--resume-after=pur_05'])).toThrow(/Shared --resume-after is disabled/);
    expect(() => parseCliArgs(['--batch-size=500'])).toThrow();
  });

  it('plans idempotent purchase/sale backfill, partial repair, conflicts, and duplicates', () => {
    expect(planPurchaseBackfill({ id: 'pur_1', purchaseAmount: 80000 }, []).status).toBe('NEEDS_BACKFILL');
    expect(
      planPurchaseBackfill({ id: 'pur_2', purchaseAmount: 80000 }, [{ id: 'record', purchaseAmount: 80000 }]).status
    ).toBe('ALREADY_MIGRATED_SKIPPED');
    expect(
      planPurchaseBackfill({ id: 'pur_3', purchaseAmount: 80000 }, [{ id: 'record', purchaseAmount: 75000 }]).status
    ).toBe('CONFLICT_VALUE_MISMATCH');
    expect(
      planPurchaseBackfill({ id: 'pur_4', purchaseAmount: 80000 }, [{ id: 'record' }, { id: 'record_2' }]).status
    ).toBe('CONFLICT_DUPLICATE_FINANCIAL_DOCS');
    expect(
      planPurchaseBackfill({ id: 'pur_5', purchaseAmount: 80000 }, [{ id: 'record' }]).status
    ).toBe('PARTIAL_FINANCIAL_RECORD');
    expect(
      planPurchaseBackfill({ id: 'pur_5', purchaseAmount: 80000 }, [{ id: 'record' }], { repairPartial: true }).status
    ).toBe('REPAIR_PARTIAL');
    expect(planPurchaseBackfill({ id: 'pur_6' }, []).status).toBe('MISSING_FINANCIAL_BOTH');

    expect(
      planSaleBackfill(
        { id: 'sale_1', sellingAmount: 96000, purchaseAmount: 80000, profitAmount: 16000, marginPercent: 20 },
        []
      ).status
    ).toBe('NEEDS_BACKFILL');
  });

  it('uses integer-paise precision and catches zero-total profit mismatches', () => {
    // IEEE-754 floating point test: 0.1 + 0.2 === 0.30000000000000004
    const fpParity = computeParitySummary(
      [{ status: 'ALREADY_MIGRATED_SKIPPED' }, { status: 'ALREADY_MIGRATED_SKIPPED' }],
      [],
      [
        { id: 'p1', parentPurchaseAmount: 100.1, subPurchaseAmount: 100.1 },
        { id: 'p2', parentPurchaseAmount: 200.2, subPurchaseAmount: 200.2 },
      ],
      []
    );
    expect(fpParity.parityPassed).toBe(true);
    expect(fpParity.totals.sourcePurchaseTotal).toBe(300.3);
    expect(fpParity.totals.migratedPurchaseTotal).toBe(300.3);

    // Zero-total edge case: sourceProfitTotal === 0, migratedProfitTotal === 500
    const zeroTotalMismatch = computeParitySummary(
      [],
      [{ status: 'ALREADY_MIGRATED_SKIPPED' }],
      [],
      [
        {
          id: 's1',
          sellingAmount: 10000,
          parentPurchaseAmount: 10000,
          subPurchaseAmount: 10000,
          parentProfitAmount: 0,
          subProfitAmount: 500,
        },
      ]
    );
    expect(zeroTotalMismatch.parityPassed).toBe(false);
    expect(zeroTotalMismatch.totals.saleRecordMismatchCount).toBe(1);
  });

  it('enforces rollback dry-run default and protects against overwriting newer/conflicting parent data', () => {
    expect(parseRollbackArgs([])).toEqual({
      mode: 'dry-run',
      batchSize: 200,
      resumeAfterPurchase: '',
      resumeAfterSale: '',
    });

    expect(planPurchaseRollback({ id: 'pur_clean' }, [{ id: 'record', purchaseAmount: 80000 }]).status).toBe(
      'READY_TO_RESTORE'
    );
    expect(
      planPurchaseRollback({ id: 'pur_same', purchaseAmount: 80000 }, [{ id: 'record', purchaseAmount: 80000 }]).status
    ).toBe('SKIPPED_ALREADY_PRESENT');
    expect(
      planPurchaseRollback({ id: 'pur_newer', purchaseAmount: 82000 }, [{ id: 'record', purchaseAmount: 80000 }]).status
    ).toBe('CONFLICT_PARENT_HAS_DIFFERENT_VALUE');
    expect(planPurchaseRollback({ id: 'pur_nofin' }, []).status).toBe('MISSING_CANONICAL_FINANCIAL');

    expect(
      planSaleRollback(
        { id: 'sale_newer', purchaseAmount: 80000, profitAmount: 18000, marginPercent: 22.5 },
        [{ id: 'record', purchaseAmount: 80000, profitAmount: 16000, marginPercent: 20 }]
      ).status
    ).toBe('CONFLICT_PARENT_HAS_DIFFERENT_VALUE');
  });
});
