import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { FinanceService } from '../../finance/services/finance.service';
import { OpenAiService } from './openai.service';

export type InsightBasis = 'verified' | 'estimate' | 'forecast';

/**
 * One advisory recommendation. `basis` tells the user how reliable the
 * conclusion is: 'verified' = computed directly from records, 'estimate' =
 * rule-based inference, 'forecast' = projection into the future.
 */
export interface FinancialInsightRecommendation {
  id: string;
  title: string;
  /** What the data shows — 1-2 sentences. */
  observation: string;
  /** The actual figures supporting the observation. */
  figures: Record<string, string | number>;
  /** The period the figures cover, e.g. "Last 30 days". */
  period: string;
  whyItMatters: string;
  suggestedAction: string;
  basis: InsightBasis;
}

export interface FinancialInsightsResult {
  generatedAt: string;
  /** 'openai' when the model produced the analysis, 'rules' for the
   *  deterministic fallback built from the same authorized figures. */
  source: 'openai' | 'rules';
  period: { from: string; to: string; previousFrom: string; previousTo: string };
  currency: string;
  context: { industry: string; locale: string; location: string };
  summary: string;
  recommendations: FinancialInsightRecommendation[];
}

interface ProfitAndLossFigures {
  revenue: number;
  refunds: number;
  cogs: number;
  grossProfit: number;
  operatingExpenses: number;
  expenses: number;
  salaryExpense: number;
  netOperatingProfit: number;
  outstandingSupplierPayments: number;
  outstandingSalaries: number;
}

interface Facts {
  business: {
    name: string;
    industry: string;
    currency: string;
    timezone: string;
    locale: string;
    location: string;
    branchCount: number;
  };
  period: { from: string; to: string; previousFrom: string; previousTo: string };
  profitAndLoss: ProfitAndLossFigures;
  previousProfitAndLoss: Pick<
    ProfitAndLossFigures,
    'revenue' | 'grossProfit' | 'netOperatingProfit'
  > | null;
  expensesByCategory: { category: string; total: number; count: number }[];
  branches: {
    branchId: string;
    branchName: string;
    revenue: number;
    cogs: number;
    grossProfit: number;
    operatingExpenses: number;
    netProfit: number;
  }[];
  supplierOutstanding: {
    totalOutstanding: number;
    suppliers: { name: string; outstanding: number }[];
  };
  salaryOutstanding: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RECOMMENDATIONS = 6;

const SYSTEM_PROMPT = [
  'You are a practical financial analyst for a small retail business.',
  'Use ONLY the figures supplied in the user message — never invent numbers,',
  'market facts or local conditions. If context is missing, say so.',
  'Respond with strict JSON only, no markdown, in this shape:',
  '{"summary": string, "recommendations": [{"title": string, "observation": string,',
  '"figures": {"label": numberOrString}, "period": string, "whyItMatters": string,',
  '"suggestedAction": string, "basis": "verified"|"estimate"|"forecast"}]}',
  'Rules:',
  '- At most 6 recommendations, most important first.',
  '- Every recommendation must cite the actual figures behind it.',
  '- basis "verified" for facts computed from records, "estimate" for',
  '  rule-based interpretation, "forecast" only for forward-looking claims.',
  '- You are advisory only: never claim to have changed prices, stock,',
  '  payments or any record.',
  '- Keep language simple for a non-accountant business owner.',
  '- Consider the business industry, location and currency context when it',
  '  is relevant, but do not present assumptions as verified local facts.',
].join(' ');

function parseDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function pctChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return ((current - previous) / previous) * 100;
}

/**
 * Financial intelligence over the SAME aggregates the P&L report uses.
 * When OpenAI is configured it writes the narrative; otherwise a
 * deterministic rule engine produces equivalent advisory output from the
 * real figures — nothing is fabricated either way.
 */
@Injectable()
export class FinancialInsightsService {
  private readonly logger = new Logger(FinancialInsightsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
    private readonly openAi: OpenAiService,
  ) {}

  async generate(
    userId: string,
    businessId: string,
    opts: { branchId?: string | null; from?: string | null; to?: string | null },
  ): Promise<FinancialInsightsResult> {
    // Default period: last 30 days, compared against the 30 days before.
    const to = parseDate(opts.to) ?? new Date();
    const from = parseDate(opts.from) ?? new Date(to.getTime() - 30 * DAY_MS);
    const span = Math.max(DAY_MS, to.getTime() - from.getTime());
    const prevTo = new Date(from.getTime());
    const prevFrom = new Date(from.getTime() - span);

    const [current, previous, business] = await Promise.all([
      this.finance.resolveScope(userId, businessId, {
        branchId: opts.branchId,
        from: from.toISOString(),
        to: to.toISOString(),
      }),
      this.finance.resolveScope(userId, businessId, {
        branchId: opts.branchId,
        from: prevFrom.toISOString(),
        to: prevTo.toISOString(),
      }),
      this.prisma.business.findUnique({
        where: { id: businessId },
        select: {
          name: true,
          type: true,
          defaultCurrency: true,
          timezone: true,
          configuration: { select: { locale: true, currency: true } },
          branches: {
            where: { isActive: true },
            select: { name: true, city: true, region: true },
          },
        },
      }),
    ]);

    const [pnl, prevPnl, expenseBreakdown, branchPerf, supplierBalances, salary] =
      await Promise.all([
        this.finance.getProfitLoss(current),
        this.finance.getProfitLoss(previous),
        this.finance.getExpenseBreakdown(current),
        this.finance.getBranchProfitability(current),
        this.finance.getSupplierBalances(current),
        current.businessWide
          ? this.finance.getSalaryReport(current, 1, 1).catch(() => null)
          : Promise.resolve(null),
      ]);

    const location = [
      ...new Set(
        (business?.branches ?? [])
          .map((b) => [b.city, b.region].filter(Boolean).join(', '))
          .filter(Boolean),
      ),
    ].join('; ');

    const facts: Facts = {
      business: {
        name: business?.name ?? businessId,
        industry: business?.type ?? 'retail',
        currency: business?.configuration?.currency ?? business?.defaultCurrency ?? 'ETB',
        timezone: business?.timezone ?? 'Africa/Addis_Ababa',
        locale: business?.configuration?.locale ?? 'en-ET',
        location: location || 'not recorded',
        branchCount: business?.branches.length ?? 0,
      },
      period: {
        from: isoDay(from),
        to: isoDay(to),
        previousFrom: isoDay(prevFrom),
        previousTo: isoDay(prevTo),
      },
      profitAndLoss: {
        revenue: pnl.revenue,
        refunds: pnl.refunds,
        cogs: pnl.cogs,
        grossProfit: pnl.grossProfit,
        operatingExpenses: pnl.operatingExpenses,
        expenses: pnl.expenses,
        salaryExpense: pnl.salaryExpense,
        netOperatingProfit: pnl.netOperatingProfit,
        outstandingSupplierPayments: pnl.outstandingSupplierPayments,
        outstandingSalaries: pnl.outstandingSalaries,
      },
      previousProfitAndLoss: prevPnl
        ? {
            revenue: prevPnl.revenue,
            grossProfit: prevPnl.grossProfit,
            netOperatingProfit: prevPnl.netOperatingProfit,
          }
        : null,
      expensesByCategory: expenseBreakdown.items,
      branches: branchPerf.items,
      supplierOutstanding: {
        totalOutstanding: supplierBalances.totalOutstanding,
        suppliers: supplierBalances.suppliers.slice(0, 5).map((s) => ({
          name: s.supplierName,
          outstanding: s.outstanding,
        })),
      },
      salaryOutstanding: salary ? salary.summary.outstanding : null,
    };

    const ai = await this.openAiAnalysis(facts);
    if (ai) {
      return {
        generatedAt: new Date().toISOString(),
        source: 'openai',
        period: facts.period,
        currency: facts.business.currency,
        context: {
          industry: facts.business.industry,
          locale: facts.business.locale,
          location: facts.business.location,
        },
        summary: ai.summary,
        recommendations: ai.recommendations,
      };
    }

    const rules = this.ruleBasedInsights(facts);
    return {
      generatedAt: new Date().toISOString(),
      source: 'rules',
      period: facts.period,
      currency: facts.business.currency,
      context: {
        industry: facts.business.industry,
        locale: facts.business.locale,
        location: facts.business.location,
      },
      summary: rules.summary,
      recommendations: rules.recommendations,
    };
  }

  /** Ask OpenAI for the narrative; null → caller falls back to rules. */
  private async openAiAnalysis(
    facts: Facts,
  ): Promise<{ summary: string; recommendations: FinancialInsightRecommendation[] } | null> {
    if (!this.openAi.isAvailable()) return null;
    try {
      const raw = await this.openAi.createCompletion(SYSTEM_PROMPT, JSON.stringify(facts), true);
      const parsed = this.openAi.parseJsonResponse<unknown>(raw);
      const result = this.sanitizeAiResponse(parsed);
      if (!result) {
        this.logger.warn('OpenAI financial-insights response failed validation');
        return null;
      }
      return result;
    } catch (error) {
      this.logger.warn(`OpenAI financial-insights request failed: ${(error as Error).message}`);
      return null;
    }
  }

  private sanitizeAiResponse(
    parsed: unknown,
  ): { summary: string; recommendations: FinancialInsightRecommendation[] } | null {
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as { summary?: unknown; recommendations?: unknown };
    const summary = typeof obj.summary === 'string' ? obj.summary.slice(0, 2000) : '';
    if (!Array.isArray(obj.recommendations)) return null;
    const recommendations: FinancialInsightRecommendation[] = [];
    for (const [i, r] of obj.recommendations.slice(0, MAX_RECOMMENDATIONS).entries()) {
      if (!r || typeof r !== 'object') continue;
      const rec = r as Record<string, unknown>;
      const str = (v: unknown, max = 1200) => (typeof v === 'string' ? v.slice(0, max) : '');
      const title = str(rec.title, 200);
      const observation = str(rec.observation);
      const whyItMatters = str(rec.whyItMatters);
      const suggestedAction = str(rec.suggestedAction);
      if (!title || !observation || !whyItMatters || !suggestedAction) continue;
      const figures: Record<string, string | number> = {};
      if (rec.figures && typeof rec.figures === 'object' && !Array.isArray(rec.figures)) {
        for (const [k, v] of Object.entries(rec.figures as Record<string, unknown>).slice(0, 12)) {
          if (typeof v === 'number' || typeof v === 'string') figures[k.slice(0, 60)] = v;
        }
      }
      const basis: InsightBasis =
        rec.basis === 'verified' || rec.basis === 'forecast' ? rec.basis : 'estimate';
      recommendations.push({
        id: `ai-${i}`,
        title,
        observation,
        figures,
        period: str(rec.period, 120) || 'selected period',
        whyItMatters,
        suggestedAction,
        basis,
      });
    }
    return { summary, recommendations };
  }

  /**
   * Deterministic fallback — same real figures, rule-based interpretation.
   * Used when OpenAI is not configured; never invents data.
   */
  private ruleBasedInsights(facts: Facts): {
    summary: string;
    recommendations: FinancialInsightRecommendation[];
  } {
    const p = facts.profitAndLoss;
    const prev = facts.previousProfitAndLoss;
    const periodLabel = `${facts.period.from} → ${facts.period.to}`;
    const recs: FinancialInsightRecommendation[] = [];
    const money = (n: number) => `${n.toFixed(2)} ${facts.business.currency}`;

    const push = (
      id: string,
      title: string,
      observation: string,
      figures: Record<string, string | number>,
      whyItMatters: string,
      suggestedAction: string,
      basis: InsightBasis,
    ) => {
      if (recs.length < MAX_RECOMMENDATIONS) {
        recs.push({
          id,
          title,
          observation,
          figures,
          period: periodLabel,
          whyItMatters,
          suggestedAction,
          basis,
        });
      }
    };

    // Profitability
    if (p.revenue > 0) {
      const netMargin = (p.netOperatingProfit / p.revenue) * 100;
      if (p.netOperatingProfit < 0) {
        push(
          'loss',
          'Operating at a loss',
          `Net operating profit is ${money(p.netOperatingProfit)} on ${money(p.revenue)} revenue.`,
          {
            revenue: money(p.revenue),
            grossProfit: money(p.grossProfit),
            operatingExpenses: money(p.operatingExpenses),
            netOperatingProfit: money(p.netOperatingProfit),
          },
          'Sustained losses drain cash and leave no buffer for supplier or salary payments.',
          'Review the largest expense categories and low-margin sales; raise prices or cut discretionary spend before adding new costs.',
          'verified',
        );
      } else if (netMargin < 10) {
        push(
          'thin-margin',
          'Thin net margin',
          `Net operating profit is only ${netMargin.toFixed(1)}% of revenue (${money(p.netOperatingProfit)}).`,
          {
            revenue: money(p.revenue),
            netOperatingProfit: money(p.netOperatingProfit),
            netMarginPct: Number(netMargin.toFixed(1)),
          },
          'Small cost increases or discounting can quickly turn a thin margin into a loss.',
          'Check whether recent discounts or supplier cost changes eroded margin; renegotiate key costs or adjust pricing.',
          'estimate',
        );
      }
    }

    // Revenue trend vs previous period
    if (prev) {
      const change = pctChange(p.revenue, prev.revenue);
      if (change !== null && Math.abs(change) >= 20) {
        push(
          change < 0 ? 'revenue-down' : 'revenue-up',
          change < 0 ? 'Revenue declining' : 'Revenue growing',
          `Revenue moved ${change.toFixed(0)}% versus the previous period (${money(p.revenue)} vs ${money(prev.revenue)}).`,
          {
            currentRevenue: money(p.revenue),
            previousRevenue: money(prev.revenue),
            changePct: Number(change.toFixed(1)),
          },
          change < 0
            ? 'A sustained drop signals weakening demand or stockouts worth investigating.'
            : 'Growth is positive — check whether stock and staffing can keep up.',
          change < 0
            ? 'Compare branch-level revenue to find where the drop is concentrated, then check stock availability and foot traffic.'
            : 'Verify best-selling branches are fully stocked and consider promoting them further.',
          'estimate',
        );
      }
    }

    // Expense concentration
    const topExpense = [...facts.expensesByCategory].sort((a, b) => b.total - a.total)[0];
    if (topExpense && p.revenue > 0 && topExpense.total / p.revenue > 0.25) {
      push(
        'expense-spike',
        'One expense category dominates',
        `"${topExpense.category}" accounts for ${money(topExpense.total)} — over a quarter of revenue.`,
        {
          category: topExpense.category,
          total: money(topExpense.total),
          revenue: money(p.revenue),
          sharePct: Number(((topExpense.total / p.revenue) * 100).toFixed(1)),
        },
        'A single cost category this large leaves little room for error if it rises further.',
        'Confirm the expense is necessary and recurring; look for a cheaper supplier, plan, or payment timing.',
        'verified',
      );
    }

    // Refund rate
    if (p.revenue > 0 && p.refunds / p.revenue > 0.05) {
      push(
        'refund-rate',
        'High refund rate',
        `Refunds total ${money(p.refunds)}, ${((p.refunds / p.revenue) * 100).toFixed(1)}% of revenue.`,
        {
          refunds: money(p.refunds),
          revenue: money(p.revenue),
          refundPct: Number(((p.refunds / p.revenue) * 100).toFixed(1)),
        },
        'Frequent refunds usually point to stock, pricing or service issues that also hurt repeat sales.',
        'Review the most-returned products and the reasons recorded on returns.',
        'verified',
      );
    }

    // Supplier payables
    if (facts.supplierOutstanding.totalOutstanding > 0) {
      const top = facts.supplierOutstanding.suppliers[0];
      push(
        'supplier-payables',
        'Supplier balances outstanding',
        `You owe suppliers ${money(facts.supplierOutstanding.totalOutstanding)}${top ? `, led by ${top.name} at ${money(top.outstanding)}` : ''}.`,
        {
          totalOutstanding: money(facts.supplierOutstanding.totalOutstanding),
          ...(top ? { topSupplier: top.name, topAmount: money(top.outstanding) } : {}),
        },
        'Unpaid supplier balances can delay restocking and may incur penalties or lost terms.',
        'Prioritize payments for suppliers of fast-moving stock and agree schedules for the rest.',
        'verified',
      );
    }

    // Salary arrears
    if (facts.salaryOutstanding !== null && facts.salaryOutstanding > 0) {
      push(
        'salary-arrears',
        'Unpaid salary obligations',
        `Outstanding salary balance is ${money(facts.salaryOutstanding)}.`,
        { outstandingSalaries: money(facts.salaryOutstanding) },
        'Unpaid salaries affect staff retention and can indicate cash-flow pressure.',
        'Plan salary payments against expected collections; speak with affected employees early if payment will be delayed.',
        'verified',
      );
    }

    // Branch spread
    if (facts.branches.length >= 2) {
      const sorted = [...facts.branches].sort((a, b) => b.netProfit - a.netProfit);
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      if (best && worst && worst.netProfit < 0 && best.netProfit > 0) {
        push(
          'branch-underperformer',
          'One branch is losing money',
          `${worst.branchName} shows a net loss of ${money(worst.netProfit)} while ${best.branchName} earns ${money(best.netProfit)}.`,
          {
            weakestBranch: worst.branchName,
            weakestNetProfit: money(worst.netProfit),
            strongestBranch: best.branchName,
            strongestNetProfit: money(best.netProfit),
          },
          'A consistently losing branch drains the whole business even when others perform well.',
          'Review the weak branch\u2019s expenses and pricing; compare its best sellers with the strong branch.',
          'estimate',
        );
      }
    }

    const summary =
      recs.length === 0
        ? `No major financial warnings for ${periodLabel}. Revenue ${money(p.revenue)}, net operating profit ${money(p.netOperatingProfit)}.`
        : `${recs.length} observation${recs.length === 1 ? '' : 's'} worth reviewing for ${periodLabel}.`;

    return { summary, recommendations: recs };
  }
}
