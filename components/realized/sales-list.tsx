import Link from "next/link";

import type { RealizedSale } from "@/lib/domain/realized-tax";
import { moneySigned, percentSigned, price, shares as sharesLabel } from "@/lib/format";

/** 달러 부호 금액: "-$4,775.12" */
function usdSigned(value: number) {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${price(Math.abs(value), "USD")}`;
}

function rateLabel(value: number) {
  return new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
}

function tone(value: number) {
  return value > 0 ? "text-up" : value < 0 ? "text-down" : "text-muted";
}

type Group = { key: string; label: string; href?: string; sub?: string; totalKrw: number; sales: RealizedSale[] };

function groupSales(sales: RealizedSale[], by: "date" | "symbol"): Group[] {
  const groups = new Map<string, Group>();
  for (const sale of sales) {
    const key = by === "date" ? sale.date : sale.symbolId;
    const group = groups.get(key) ?? {
      key,
      label: by === "date" ? sale.date : sale.symbolId,
      sub: by === "symbol" ? sale.name : undefined,
      totalKrw: 0,
      sales: [],
    };
    group.totalKrw += sale.realizedKrw;
    group.sales.push(sale);
    groups.set(key, group);
  }
  const list = [...groups.values()];
  // 날짜는 최신순, 종목은 손익이 큰 손실부터 보이게(왜 깎였는지 먼저 본다).
  return by === "date" ? list.sort((a, b) => b.key.localeCompare(a.key)) : list.sort((a, b) => a.totalKrw - b.totalKrw);
}

function SaleRow({ sale, showDate, showSymbol }: { sale: RealizedSale; showDate: boolean; showSymbol: boolean }) {
  const isUsd = sale.currency === "USD";
  return (
    <li className="px-4 py-3 text-[13px]">
      <div className="flex items-baseline gap-2">
        {showDate ? <span className="tnum shrink-0 text-faint">{sale.date}</span> : null}
        {showSymbol ? (
          <>
            <Link href={`/symbols/${encodeURIComponent(sale.symbolId)}`} className="shrink-0 font-bold tracking-tight hover:underline">
              {sale.symbolId}
            </Link>
            <span className="min-w-0 truncate text-faint">{sale.name}</span>
          </>
        ) : null}
        <span className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] text-faint">{sale.accountName}</span>
        <span className={`tnum ml-auto shrink-0 font-semibold ${tone(sale.realizedKrw)}`}>{moneySigned(sale.realizedKrw)}</span>
      </div>

      <div className="tnum mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-muted">
        <span>
          {sharesLabel(sale.shares)}주 × 매도 {price(sale.sellPrice, sale.currency)}
        </span>
        <span>평단 {price(sale.averageCost, sale.currency)}</span>
        <span className={tone(sale.realized)}>
          {isUsd ? usdSigned(sale.realized) : moneySigned(sale.realized)} ({percentSigned(sale.returnPercent)})
        </span>
        {sale.fee > 0 ? <span className="text-faint">수수료 {price(sale.fee, sale.currency)}</span> : null}
      </div>

      {isUsd ? (
        <div className="tnum mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-faint">
          <span>
            환율 매수평균 {rateLabel(sale.buyRate)} → 매도 {rateLabel(sale.sellRate)}
          </span>
          <span>
            가격 손익 <span className={tone(sale.priceEffectKrw)}>{moneySigned(sale.priceEffectKrw)}</span>
          </span>
          <span>
            환율 손익 <span className={tone(sale.fxEffectKrw)}>{moneySigned(sale.fxEffectKrw)}</span>
          </span>
        </div>
      ) : null}
    </li>
  );
}

/**
 * 매도 한 건씩. 날짜별 또는 종목별로 묶어 소계를 달고, 각 건에 수량·매도가·
 * 평단·달러 손익·환율(매수평균→매도)·가격/환율 손익을 보여준다.
 */
export function SalesList({
  sales,
  groupBy,
  baseHref,
}: {
  sales: RealizedSale[];
  groupBy: "date" | "symbol";
  /** 묶음 전환 링크에 붙일 쿼리(연도·종목 필터를 유지) */
  baseHref: (groupBy: "date" | "symbol") => string;
}) {
  const groups = groupSales(sales, groupBy);

  return (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {(["date", "symbol"] as const).map((mode) => (
          <Link
            key={mode}
            href={baseHref(mode)}
            scroll={false}
            aria-current={mode === groupBy ? "page" : undefined}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
              mode === groupBy ? "bg-accent text-white" : "border border-line text-muted hover:border-line-strong hover:text-text"
            }`}
          >
            {mode === "date" ? "날짜별" : "종목별"}
          </Link>
        ))}
      </div>

      {groups.map((group) => (
        <section key={group.key} className="overflow-hidden rounded-2xl border border-line bg-surface">
          <header className="flex items-baseline gap-2 border-b border-line bg-surface-hover px-4 py-2 text-[12px]">
            <span className="tnum font-bold">{group.label}</span>
            {group.sub ? <span className="min-w-0 truncate text-faint">{group.sub}</span> : null}
            <span className="text-faint">{group.sales.length}건</span>
            <span className={`tnum ml-auto font-semibold ${tone(group.totalKrw)}`}>{moneySigned(group.totalKrw)}</span>
          </header>
          <ul className="divide-y divide-line">
            {group.sales.map((sale) => (
              <SaleRow key={sale.id} sale={sale} showDate={groupBy === "symbol"} showSymbol={groupBy === "date"} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
