import { describe, expect, it } from "vitest";
import {
  annotateTradesWithRealized,
  applyPositionBasis,
  buildCashBalances,
  buildCashFlowLedger,
  buildHoldingStart,
  buildPortfolio,
  buildPositions,
} from "../portfolio";
import type { Account, CashFlow, DividendPayment, FxRate, PositionBasis, Quote, Symbol, Transaction } from "../types";

const account: Account = { id: "acc1", name: "위탁", kind: "위탁", currency: "KRW" };
const symbol: Symbol = { id: "QLD", name: "QLD", kind: "etf", currency: "USD", market: "US" };

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: overrides.id ?? "tx",
    at: "2024-01-01T00:00:00+09:00",
    accountId: "acc1",
    symbolId: "QLD",
    side: "buy",
    shares: 1,
    price: 100,
    ...overrides,
  };
}

describe("buildPositions", () => {
  it("이동평균법으로 평단을 계산한다", () => {
    const [position] = buildPositions([
      tx({ id: "1", shares: 10, price: 100 }),
      tx({ id: "2", shares: 10, price: 200 }),
    ]);
    expect(position.shares).toBe(20);
    expect(position.averagePrice).toBe(150);
    expect(position.costBasis).toBe(3000);
  });

  it("보유수량보다 많이 매도하면 보유분까지만 처리한다", () => {
    const [position] = buildPositions([
      tx({ id: "1", side: "buy", shares: 5, price: 100 }),
      tx({ id: "2", side: "sell", shares: 999, price: 120 }),
    ]);
    expect(position.shares).toBe(0);
    expect(position.costBasis).toBe(0);
    // 실현손익은 실제 보유했던 5주분만 인정된다: (120-100)*5 = 100
    expect(position.realized).toBe(100);
  });

  it("전량 매도 후 재매수하면 새 평단으로 다시 시작한다", () => {
    // 시간 순서가 있는 세 거래다 — 같은 시각이면 재생 순서 규칙(orderForReplay)이 따로 정한다.
    const [position] = buildPositions([
      tx({ id: "1", at: "2024-01-01T00:00:00+09:00", side: "buy", shares: 10, price: 100 }),
      tx({ id: "2", at: "2024-01-02T00:00:00+09:00", side: "sell", shares: 10, price: 150 }),
      tx({ id: "3", at: "2024-01-03T00:00:00+09:00", side: "buy", shares: 5, price: 300 }),
    ]);
    expect(position.shares).toBe(5);
    expect(position.averagePrice).toBe(300);
    expect(position.realized).toBe(500); // (150-100)*10
  });

  it("수수료는 매수 시 원가에 더하고 매도 시 실현손익에서 뺀다", () => {
    const [position] = buildPositions([
      tx({ id: "1", side: "buy", shares: 10, price: 100, fee: 10 }),
      tx({ id: "2", side: "sell", shares: 10, price: 100, fee: 5 }),
    ]);
    // 매수원가 1010, 매도대금 1000, 원가차감 1010, 수수료 5 => 실현손익 -15
    expect(position.realized).toBe(-15);
  });

  it("액면분할은 원가와 실현손익을 바꾸지 않고 수량과 평단만 조정한다", () => {
    const [position] = buildPositions([
      tx({ id: "1", shares: 10, price: 100 }),
      tx({ id: "2", action: "split", splitRatio: 2, shares: 20, price: 0 }),
    ]);
    expect(position.shares).toBe(20);
    expect(position.costBasis).toBe(1000);
    expect(position.averagePrice).toBe(50);
    expect(position.realized).toBe(0);
  });

  it("주식 이체출고는 보유원가만 줄이고 실현손익을 만들지 않는다", () => {
    const [position] = buildPositions([
      tx({ id: "1", shares: 10, price: 100 }),
      tx({ id: "2", action: "transfer", side: "sell", shares: 4, price: 150 }),
    ]);
    expect(position.shares).toBe(6);
    expect(position.costBasis).toBe(600);
    expect(position.realized).toBe(0);
  });

  it("현재잔고 기준값이 불완전한 과거 원장의 수량과 원가를 대체한다", () => {
    const basis: PositionBasis[] = [
      { at: "2024-02-01", accountId: "acc1", symbolId: "QLD", shares: 7, averagePrice: 80, costBasis: 560, estimatedExitFeeRate: 0.002 },
    ];
    const positions = applyPositionBasis(buildPositions([tx({ id: "1", shares: 5, price: 100 })]), basis);
    expect(positions[0]).toMatchObject({ shares: 7, averagePrice: 80, costBasis: 560, estimatedExitFeeRate: 0.002 });
  });
});

describe("buildCashBalances", () => {
  const fxRateAt = () => 1300;

  it("입금은 늘리고 매수는 줄인다", () => {
    const cashflows: CashFlow[] = [
      { id: "cf1", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 1_000_000, currency: "KRW" },
    ];
    const balances = buildCashBalances([account], [symbol], [], cashflows, [], fxRateAt);
    expect(balances).toEqual([{ accountId: "acc1", currency: "KRW", amount: 1_000_000 }]);
  });

  it("예수금이 음수가 될 수 있다 (입금 없이 매수한 경우)", () => {
    const transactions: Transaction[] = [tx({ id: "1", shares: 1, price: 100 })];
    const balances = buildCashBalances([account], [symbol], transactions, [], [], fxRateAt);
    const usd = balances.find((b) => b.currency === "USD");
    expect(usd?.amount).toBeLessThan(0);
    expect(usd?.amount).toBeCloseTo(-100);
  });

  it("배당은 예수금을 늘린다", () => {
    const dividends: DividendPayment[] = [
      { id: "d1", at: "2024-01-01", accountId: "acc1", symbolId: "QLD", amount: 50, currency: "USD" },
    ];
    const balances = buildCashBalances([account], [symbol], [], [], dividends, fxRateAt);
    expect(balances).toEqual([{ accountId: "acc1", currency: "USD", amount: 50 }]);
  });

  it("액면분할과 주식 이체는 예수금을 움직이지 않는다", () => {
    const balances = buildCashBalances(
      [account],
      [symbol],
      [
        tx({ id: "1", action: "split", splitRatio: 2, shares: 20, price: 50 }),
        tx({ id: "2", action: "transfer", shares: 2, price: 100 }),
      ],
      [],
      [],
      fxRateAt,
    );
    expect(balances).toEqual([]);
  });

  it("계좌 통화와 다른 통화의 입금은 그 시점 환율로 환산된다", () => {
    const usdAccount: Account = { id: "acc2", name: "달러계좌", kind: "위탁", currency: "USD" };
    const cashflows: CashFlow[] = [
      { id: "cf1", at: "2024-01-01", accountId: "acc2", type: "deposit", amount: 130_000, currency: "KRW" },
    ];
    const balances = buildCashBalances([usdAccount], [symbol], [], cashflows, [], () => 1300);
    expect(balances).toEqual([{ accountId: "acc2", currency: "USD", amount: 100 }]);
  });
});

describe("buildPortfolio", () => {
  const fx: FxRate = { pair: "USD/KRW", rate: 1300, prevRate: 1290, asOf: "2024-01-02" };
  const fxRateAt = () => 1300;

  it("통화 혼합: KRW 계좌에서 USD 종목을 매수해도 원화 총액에 정상 환산된다", () => {
    const cashflows: CashFlow[] = [
      { id: "cf1", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 200_000, currency: "KRW" },
    ];
    // KRW 계좌인데 USD 종목을 매수 -> USD 예수금이 음수로 생김. 이건 데이터 오류 상황을 가정한 것이 아니라
    // 계좌 통화와 무관하게 심볼 통화 기준으로 예수금이 나뉜다는 걸 보여주는 케이스.
    const transactions: Transaction[] = [tx({ id: "1", shares: 1, price: 100 })];
    const quotes: Quote[] = [{ symbolId: "QLD", price: 110, prevClose: 105, currency: "USD", asOf: "2024-01-02" }];

    const view = buildPortfolio({
      accounts: [account],
      symbols: [symbol],
      transactions,
      cashflows,
      dividends: [],
      quotes,
      fx,
      fxRateAt,
    });

    const holding = view.holdings.find((h) => h.symbolId === "QLD");
    expect(holding).toBeTruthy();
    expect(holding!.valueKrw).toBeCloseTo(1 * 110 * 1300);
    expect(view.totals.symbolCount).toBeGreaterThan(0);
  });

  it("비중 합계는 100에 가깝다", () => {
    const symbol2: Symbol = { id: "TQQQ", name: "TQQQ", kind: "etf", currency: "USD", market: "US" };
    const cashflows: CashFlow[] = [
      { id: "cf1", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 10_000_000, currency: "KRW" },
    ];
    const transactions: Transaction[] = [
      tx({ id: "1", symbolId: "QLD", shares: 10, price: 100 }),
      tx({ id: "2", symbolId: "TQQQ", shares: 5, price: 50 }),
    ];
    const quotes: Quote[] = [
      { symbolId: "QLD", price: 100, prevClose: 100, currency: "USD", asOf: "2024-01-02" },
      { symbolId: "TQQQ", price: 50, prevClose: 50, currency: "USD", asOf: "2024-01-02" },
    ];

    const view = buildPortfolio({
      accounts: [account],
      symbols: [symbol, symbol2],
      transactions,
      cashflows,
      dividends: [],
      quotes,
      fx,
      fxRateAt,
    });

    const totalWeight = view.holdings.reduce((sum, h) => sum + h.weight, 0);
    expect(totalWeight).toBeCloseTo(100, 5);
  });

  it("평가손익에 현재잔고 원가와 예상 매도수수료를 반영한다", () => {
    const positionBasis: PositionBasis[] = [
      { at: "2024-01-02", accountId: "acc1", symbolId: "QLD", shares: 10, averagePrice: 80, costBasis: 800, estimatedExitFeeRate: 0.01 },
    ];
    const view = buildPortfolio({
      accounts: [account],
      symbols: [symbol],
      transactions: [],
      cashflows: [],
      dividends: [],
      positionBasis,
      quotes: [{ symbolId: "QLD", price: 100, prevClose: 100, currency: "USD", asOf: "2024-01-02" }],
      fx,
      fxRateAt,
    });
    expect(view.totals.gainKrw).toBe((1000 - 800 - 10) * 1300);
    expect(view.totals.estimatedExitFeeKrw).toBe(10 * 1300);
  });

  it("원금은 외부 입출금만 포함하고 환전·수익·보정은 제외한다", () => {
    const cashflows: CashFlow[] = [
      { id: "external", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 1_000_000, currency: "KRW", kind: "external" },
      { id: "exchange", at: "2024-01-01", accountId: "acc1", type: "withdraw", amount: 100_000, currency: "KRW", kind: "exchange" },
      { id: "adjustment", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 50_000, currency: "KRW", kind: "adjustment" },
    ];
    const view = buildPortfolio({ accounts: [account], symbols: [], transactions: [], cashflows, dividends: [], quotes: [], fx, fxRateAt });
    expect(view.totals.principalKrw).toBe(1_000_000);
  });

  it("실제 현금 입출금으로 확정한 원금은 불완전한 거래원장 합계보다 우선한다", () => {
    const cashflows: CashFlow[] = [
      { id: "external", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 1_000_000, currency: "KRW", kind: "external" },
    ];
    const view = buildPortfolio({
      accounts: [account],
      symbols: [],
      transactions: [],
      cashflows,
      dividends: [],
      quotes: [],
      fx,
      fxRateAt,
      principalKrw: 750_000,
    });
    expect(view.totals.principalKrw).toBe(750_000);
  });
});

describe("buildCashFlowLedger", () => {
  const fxRateAt = () => 1300;

  it("입금·출금을 시간순으로 누적해 전/후 잔액을 매긴다", () => {
    const cashflows: CashFlow[] = [
      { id: "cf1", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 1000, currency: "KRW" },
      { id: "cf2", at: "2024-02-01", accountId: "acc1", type: "withdraw", amount: 300, currency: "KRW" },
    ];
    const [first, second] = buildCashFlowLedger([account], cashflows, fxRateAt);
    expect(first.balanceBefore).toBe(0);
    expect(first.balanceAfter).toBe(1000);
    expect(second.balanceBefore).toBe(1000);
    expect(second.balanceAfter).toBe(700);
  });

  it("순서가 뒤섞여 들어와도 날짜순으로 정렬해 누적한다", () => {
    const cashflows: CashFlow[] = [
      { id: "cf2", at: "2024-02-01", accountId: "acc1", type: "deposit", amount: 500, currency: "KRW" },
      { id: "cf1", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 1000, currency: "KRW" },
    ];
    const ledger = buildCashFlowLedger([account], cashflows, fxRateAt);
    expect(ledger.map((e) => e.id)).toEqual(["cf1", "cf2"]);
    expect(ledger[1].balanceAfter).toBe(1500);
  });

  it("달러 계좌에 원화로 입금하면 그 시점 환율로 환산돼 달러 잔액에 쌓인다", () => {
    const usdAccount: Account = { id: "acc2", name: "달러계좌", kind: "위탁", currency: "USD" };
    const cashflows: CashFlow[] = [
      { id: "cf1", at: "2024-01-01", accountId: "acc2", type: "deposit", amount: 130_000, currency: "KRW" },
    ];
    const [entry] = buildCashFlowLedger([usdAccount], cashflows, () => 1300);
    expect(entry.bucketCurrency).toBe("USD");
    expect(entry.balanceAfter).toBeCloseTo(100);
  });

  it("계좌와 통화가 다르면 별도로 누적된다", () => {
    const cashflows: CashFlow[] = [
      { id: "cf1", at: "2024-01-01", accountId: "acc1", type: "deposit", amount: 1000, currency: "KRW" },
      { id: "cf2", at: "2024-01-02", accountId: "acc1", type: "deposit", amount: 50, currency: "USD" },
    ];
    const ledger = buildCashFlowLedger([account], cashflows, fxRateAt);
    // KRW 계좌인데 달러로 입금하면 달러 버킷이 따로 생긴다 — KRW 잔액과 섞이지 않는다.
    expect(ledger[1].bucketCurrency).toBe("USD");
    expect(ledger[1].balanceBefore).toBe(0);
    expect(ledger[1].balanceAfter).toBe(50);
  });
});

describe("같은 시각 거래의 재생 순서", () => {
  const day1 = "2026-11-01T10:00:00+09:00";
  const day2 = "2026-12-08T10:17:52+09:00";

  it("보유로 감당되는 같은 시각 매도는 재매수보다 먼저 처리한다(손실 확정 후 재매수)", () => {
    const transactions = [
      tx({ id: "1", at: day1, side: "buy", shares: 10, price: 200 }),
      // 증권사 정산 배치라 같은 시각 — 재매수가 먼저 접히면 평단이 내려가 손실이 줄어 보인다.
      tx({ id: "3", at: day2, side: "buy", shares: 10, price: 150 }),
      tx({ id: "2", at: day2, side: "sell", shares: 10, price: 150 }),
    ];
    const sell = annotateTradesWithRealized(transactions).find((a) => a.id === "2")!;
    expect(sell.realized).toBeCloseTo((150 - 200) * 10);
    const [position] = buildPositions(transactions);
    expect(position.shares).toBe(10);
    expect(position.averagePrice).toBeCloseTo(150);
  });

  it("보유가 모자라면 같은 시각 매수를 먼저 처리한다(당일 매수·매도)", () => {
    const transactions = [
      tx({ id: "1", at: day1, side: "buy", shares: 2, price: 100 }),
      tx({ id: "3", at: day2, side: "sell", shares: 5, price: 130 }),
      tx({ id: "2", at: day2, side: "buy", shares: 3, price: 120 }),
    ];
    const sell = annotateTradesWithRealized(transactions).find((a) => a.id === "3")!;
    // 평단 (200+360)/5 = 112 → (130-112)*5 = 90. 매도를 먼저 접으면 2주만 팔려 원가가 잘린다.
    expect(sell.realized).toBeCloseTo(90);
    expect(buildPositions(transactions)[0].shares).toBeCloseTo(0);
  });
});

describe("원화 실현손익(매수일 환율 원가)", () => {
  const rates: Record<string, number> = { "2026-07-01": 1500, "2026-08-01": 1400, "2026-12-01": 1300 };
  const rateFor = (t: Transaction) => rates[t.at.slice(0, 10)];

  it("취득가는 매수일 환율, 양도가는 매도일 환율로 환산한다", () => {
    const transactions = [
      tx({ id: "1", at: "2026-07-01T10:00:00+09:00", side: "buy", shares: 10, price: 100 }),
      tx({ id: "2", at: "2026-12-01T10:00:00+09:00", side: "sell", shares: 10, price: 100 }),
    ];
    const sell = annotateTradesWithRealized(transactions, rateFor).find((a) => a.id === "2")!;
    expect(sell.realized).toBeCloseTo(0); // 달러로는 본전
    expect(sell.realizedKrw).toBeCloseTo(1000 * 1300 - 1000 * 1500); // 환율 하락만큼 원화 손실
  });

  it("일부 매도는 원화 원가를 판 수량 비율만큼 덜어낸다", () => {
    const transactions = [
      tx({ id: "1", at: "2026-07-01T10:00:00+09:00", side: "buy", shares: 10, price: 100 }), // 1,500,000원
      tx({ id: "2", at: "2026-08-01T10:00:00+09:00", side: "buy", shares: 10, price: 100 }), // 1,400,000원
      tx({ id: "3", at: "2026-12-01T10:00:00+09:00", side: "sell", shares: 5, price: 120 }),
    ];
    const sell = annotateTradesWithRealized(transactions, rateFor).find((a) => a.id === "3")!;
    // 양도가 600$×1300 = 780,000 / 취득가 2,900,000 × 5/20 = 725,000
    expect(sell.realizedKrw).toBeCloseTo(55_000);
  });

  it("환율을 넘기지 않으면 realizedKrw를 채우지 않는다", () => {
    const [buy] = annotateTradesWithRealized([tx({ id: "1", side: "buy" })]);
    expect(buy.realizedKrw).toBeUndefined();
  });
});

describe("annotateTradesWithRealized", () => {
  it("매수 거래는 실현손익이 항상 0이다", () => {
    const [result] = annotateTradesWithRealized([tx({ id: "1", side: "buy", shares: 10, price: 100 })]);
    expect(result).toMatchObject({ side: "buy", shares: 10, price: 100, realized: 0 });
  });

  it("매도 거래는 buildPositions와 똑같은 실현손익을 낸다", () => {
    const transactions = [
      tx({ id: "1", side: "buy", shares: 10, price: 100 }),
      tx({ id: "2", side: "sell", shares: 10, price: 150 }),
    ];
    const [position] = buildPositions(transactions);
    const annotated = annotateTradesWithRealized(transactions);
    const sell = annotated.find((a) => a.id === "2")!;
    expect(sell.realized).toBeCloseTo(position.realized); // (150-100)*10 = 500
    expect(sell.realized).toBeCloseTo(500);
  });

  it("수수료는 실현손익에서 뺀다", () => {
    const transactions = [
      tx({ id: "1", side: "buy", shares: 10, price: 100, fee: 10 }),
      tx({ id: "2", side: "sell", shares: 10, price: 100, fee: 5 }),
    ];
    const annotated = annotateTradesWithRealized(transactions);
    // 매수원가 1010, 매도대금 1000 -> 원가차감 1010, 수수료 5 => 실현손익 -15 (portfolio.test.ts 위쪽 buildPositions 케이스와 동일)
    expect(annotated.find((a) => a.id === "2")!.realized).toBeCloseTo(-15);
  });

  it("여러 번 나눠 산 뒤 매도하면 그 시점 이동평균 기준으로 계산한다", () => {
    const transactions = [
      tx({ id: "1", side: "buy", shares: 10, price: 100 }),
      tx({ id: "2", side: "buy", shares: 10, price: 200 }), // 평단 150
      tx({ id: "3", side: "sell", shares: 5, price: 180 }),
    ];
    const annotated = annotateTradesWithRealized(transactions);
    // (180-150)*5 = 150
    expect(annotated.find((a) => a.id === "3")!.realized).toBeCloseTo(150);
  });

  it("이체와 액면분할은 결과에 안 나온다(화면에 매매 타점으로 안 보여줄 거래)", () => {
    const transactions = [
      tx({ id: "1", side: "buy", shares: 10, price: 100 }),
      tx({ id: "2", action: "transfer", side: "sell", shares: 4, price: 150 }),
      tx({ id: "3", action: "split", splitRatio: 2, shares: 12, price: 0 }),
    ];
    const annotated = annotateTradesWithRealized(transactions);
    expect(annotated.map((a) => a.id)).toEqual(["1"]);
  });

  it("계좌·종목이 다르면 서로 실현손익 계산이 섞이지 않는다", () => {
    const otherSymbol = "TQQQ";
    const transactions = [
      tx({ id: "1", side: "buy", shares: 10, price: 100 }),
      tx({ id: "2", symbolId: otherSymbol, side: "buy", shares: 5, price: 50 }),
      tx({ id: "3", side: "sell", shares: 10, price: 120 }), // QLD만: (120-100)*10=200
      tx({ id: "4", symbolId: otherSymbol, side: "sell", shares: 5, price: 40 }), // TQQQ만: (40-50)*5=-50
    ];
    const annotated = annotateTradesWithRealized(transactions);
    expect(annotated.find((a) => a.id === "3")!.realized).toBeCloseTo(200);
    expect(annotated.find((a) => a.id === "4")!.realized).toBeCloseTo(-50);
  });
});

describe("buildHoldingStart", () => {
  const key = "acc1::QLD";

  it("처음 산 날을 보유 시작일로 잡는다", () => {
    const start = buildHoldingStart([
      tx({ id: "a", at: "2025-03-04T09:30:00+09:00", side: "buy", shares: 3, price: 10 }),
      tx({ id: "b", at: "2025-06-01T09:30:00+09:00", side: "buy", shares: 2, price: 12 }),
    ]);
    expect(start.get(key)).toBe("2025-03-04T09:30:00+09:00");
  });

  it("일부만 팔면 기준일이 그대로다", () => {
    const start = buildHoldingStart([
      tx({ id: "a", at: "2025-03-04T09:30:00+09:00", side: "buy", shares: 5, price: 10 }),
      tx({ id: "b", at: "2025-06-01T09:30:00+09:00", side: "sell", shares: 2, price: 12 }),
    ]);
    expect(start.get(key)).toBe("2025-03-04T09:30:00+09:00");
  });

  it("전량 판 뒤 다시 사면 다시 산 날이 기준이다", () => {
    // 몇 년 전에 한 번 샀다는 이유로 보유기간이 부풀면 안 된다.
    const start = buildHoldingStart([
      tx({ id: "a", at: "2023-01-02T09:30:00+09:00", side: "buy", shares: 5, price: 10 }),
      tx({ id: "b", at: "2024-05-02T09:30:00+09:00", side: "sell", shares: 5, price: 12 }),
      tx({ id: "c", at: "2026-02-10T09:30:00+09:00", side: "buy", shares: 1, price: 20 }),
    ]);
    expect(start.get(key)).toBe("2026-02-10T09:30:00+09:00");
  });

  it("전량 팔고 그대로면 기준일이 없다", () => {
    const start = buildHoldingStart([
      tx({ id: "a", at: "2025-03-04T09:30:00+09:00", side: "buy", shares: 5, price: 10 }),
      tx({ id: "b", at: "2025-06-01T09:30:00+09:00", side: "sell", shares: 5, price: 12 }),
    ]);
    expect(start.has(key)).toBe(false);
  });

  it("이체입고도 취득으로 본다 — 그날부터 들고 있는 것이다", () => {
    const start = buildHoldingStart([
      tx({ id: "a", at: "2025-04-01T09:30:00+09:00", side: "buy", action: "transfer", shares: 4, price: 10 }),
    ]);
    expect(start.get(key)).toBe("2025-04-01T09:30:00+09:00");
  });

  it("전량 매도+재매수 두 줄로 저장된 액면분할도 기준일을 리셋하지 않는다", () => {
    // 지금 저장된 원장이 이 모양이다 — action 없이 적요로만 분할임을 밝힌다.
    // 그대로 접으면 수량이 한 번 0이 되어 분할한 날이 취득일이 돼 버린다.
    const start = buildHoldingStart([
      tx({ id: "a", at: "2023-05-02T09:30:00+09:00", side: "buy", shares: 5, price: 100 }),
      tx({ id: "b", at: "2025-11-20T00:00:00+09:00", side: "sell", shares: 5, price: 143, note: "2:1 액면분할 - 공시된 분할 전 수량(실제 매도 아님)" }),
      tx({ id: "c", at: "2025-11-20T00:00:01+09:00", side: "buy", shares: 10, price: 71, note: "2:1 액면분할 - 공시된 분할 후 수량(실제 매수 아님)" }),
      tx({ id: "d", at: "2026-01-05T09:30:00+09:00", side: "sell", shares: 4, price: 80 }),
    ]);
    expect(start.get(key)).toBe("2023-05-02T09:30:00+09:00");
  });

  it("액면분할은 수량만 바꾸고 기준일은 건드리지 않는다", () => {
    const start = buildHoldingStart([
      tx({ id: "a", at: "2025-03-04T09:30:00+09:00", side: "buy", shares: 5, price: 100 }),
      tx({ id: "b", at: "2025-11-20T09:30:00+09:00", side: "buy", action: "split", shares: 10, price: 0, splitRatio: 2 }),
    ]);
    expect(start.get(key)).toBe("2025-03-04T09:30:00+09:00");
  });

  it("기록 순서가 뒤섞여 들어와도 시간순으로 본다", () => {
    const start = buildHoldingStart([
      tx({ id: "b", at: "2025-06-01T09:30:00+09:00", side: "buy", shares: 2, price: 12 }),
      tx({ id: "a", at: "2025-03-04T09:30:00+09:00", side: "buy", shares: 3, price: 10 }),
    ]);
    expect(start.get(key)).toBe("2025-03-04T09:30:00+09:00");
  });
});
