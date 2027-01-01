import { FinancialInsightsService } from './financial-insights.service';
import type { PrismaService } from '../../database/prisma.service';
import type { FinanceService } from '../../finance/services/finance.service';
import type { OpenAiService } from './openai.service';

const pnl = (overrides: Record<string, number> = {}) => ({
  revenue: 100000,
  refunds: 2000,
  cogs: 60000,
  grossProfit: 38000,
  operatingExpenses: 30000,
  expenses: 20000,
  salaryExpense: 10000,
  netOperatingProfit: 8000,
  outstandingSupplierPayments: 15000,
  outstandingSalaries: 5000,
  ...overrides,
});

function makeDeps(openAiAvailable = false) {
  const finance = {
    resolveScope: jest.fn().mockResolvedValue({ businessWide: true }),
    getProfitLoss: jest.fn(),
    getExpenseBreakdown: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    getBranchProfitability: jest.fn().mockResolvedValue({ items: [] }),
    getSupplierBalances: jest
      .fn()
      .mockResolvedValue({ items: [], suppliers: [], totalOutstanding: 0 }),
    getSalaryReport: jest
      .fn()
      .mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        pageSize: 1,
        summary: { amountDue: 0, amountPaid: 0, outstanding: 0 },
      }),
  };
  const prisma = {
    business: {
      findUnique: jest.fn().mockResolvedValue({
        name: 'Demo Shop',
        type: 'GROCERY',
        defaultCurrency: 'ETB',
        timezone: 'Africa/Addis_Ababa',
        configuration: { locale: 'en-ET', currency: 'ETB' },
        branches: [{ name: 'Main', city: 'Addis Ababa', region: 'Addis Ababa' }],
      }),
    },
  };
  const openAi = {
    isAvailable: jest.fn().mockReturnValue(openAiAvailable),
    createCompletion: jest.fn(),
    parseJsonResponse: jest.fn(),
  };
  const svc = new FinancialInsightsService(
    prisma as unknown as PrismaService,
    finance as unknown as FinanceService,
    openAi as unknown as OpenAiService,
  );
  return { svc, finance, openAi };
}

describe('FinancialInsightsService', () => {
  it('produces rule-based insights from real figures when OpenAI is unavailable', async () => {
    const { svc, finance } = makeDeps(false);
    finance.getProfitLoss
      .mockResolvedValueOnce(pnl({ netOperatingProfit: -5000 }))
      .mockResolvedValueOnce(pnl());

    const out = await svc.generate('u1', 'biz-1', {});

    expect(out.source).toBe('rules');
    expect(out.currency).toBe('ETB');
    expect(out.context.industry).toBe('GROCERY');
    const loss = out.recommendations.find((r) => r.id === 'loss');
    expect(loss).toBeDefined();
    expect(loss!.basis).toBe('verified');
    expect(loss!.figures.netOperatingProfit).toContain('-5000.00');
    expect(loss!.observation).toContain('-5000.00');
  });

  it('uses the OpenAI narrative when configured and sanitizes the response', async () => {
    const { svc, finance, openAi } = makeDeps(true);
    finance.getProfitLoss.mockResolvedValue(pnl());
    openAi.createCompletion.mockResolvedValue('{"summary":"ok","recommendations":[]}');
    openAi.parseJsonResponse.mockReturnValue({
      summary: 'Steady performance.',
      recommendations: [
        {
          title: 'Watch rent',
          observation: 'Rent is 40% of revenue.',
          figures: { rent: '40000 ETB' },
          period: 'last 30 days',
          whyItMatters: 'Large fixed cost.',
          suggestedAction: 'Renegotiate lease.',
          basis: 'verified',
        },
        { title: '', observation: 'missing fields' }, // dropped by sanitizer
      ],
    });

    const out = await svc.generate('u1', 'biz-1', { branchId: 'b1' });

    expect(out.source).toBe('openai');
    expect(out.summary).toBe('Steady performance.');
    expect(out.recommendations).toHaveLength(1);
    expect(out.recommendations[0]!.basis).toBe('verified');
    expect(openAi.createCompletion).toHaveBeenCalledWith(
      expect.stringContaining('retail'),
      expect.any(String),
      true,
    );
  });

  it('falls back to rules when the OpenAI response is invalid', async () => {
    const { svc, finance, openAi } = makeDeps(true);
    finance.getProfitLoss.mockResolvedValue(pnl());
    openAi.createCompletion.mockResolvedValue('not json');
    openAi.parseJsonResponse.mockReturnValue(null);

    const out = await svc.generate('u1', 'biz-1', {});
    expect(out.source).toBe('rules');
    expect(out.recommendations.length).toBeGreaterThanOrEqual(0);
  });
});
