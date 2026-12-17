import Link from "next/link";
import { Fragment } from "react";

import type { RealizedSale } from "@/lib/domain/realized-tax";
import { percentSigned, price, shares as sharesLabel } from "@/lib/format";

const krw = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0, signDisplay: "exceptZero" });
const rate = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });

/** 원화 부호 금액(단위 생략 — 열 머리에 "원"을 적는다) */
function won(value: number) {
  return krw.format(Math.round(value));
}

function tone(value: number) {
  return value > 0 ? "text-up" : value < 0 ? "text-down" : "text-muted";
}

/** "키움 일반(메인)" → "메인", "키움 일반(2)" → "2" — 좁은 열에 맞춘 계좌 표기 */
function accountShort(name: string) {
  return name.match(/\(([^)]+)\)\s*$/)?.[1] ?? name;
}

type Group = { key: string; label: string; sub?: string; totalKrw: number; sales: RealizedSale[] };

function groupSales(sales: RealizedSale[], by: "date" | "symbol"): Group[] {
  const groups = new Map<string, Group>();
  for (const sale of sales) {
    const key = by === "date" ? sale.date : sale.symbolId;
    const group = groups.get(key) ?? {
      key,
      label: key,
      sub: by === "symbol" ? sale.name : undefined,
      totalKrw: 0,
      sales: [],
    };
    group.totalKrw += sale.realizedKrw;
    group.sales.push(sale);
    groups.set(key, group);
  }
  const list = [...groups.values()];
  // 날짜는 최신순, 종목은 손실이 큰 것부터(왜 깎였는지 먼저 본다).
  return by === "date" ? list.sort((a, b) => b.key.localeCompare(a.key)) : list.sort((a, b) => a.totalKrw - b.totalKrw);
}

const th = "px-3 py-2 text-right font-medium whitespace-nowrap";
const td = "px-3 py-2 text-right whitespace-nowrap";

/**
 * 매도 한 건씩 표로. 날짜별 또는 종목별로 묶어 소계 줄을 달고, 각 건에
 * 수량·매도가·평단·수익률·환율(매수평균→매도)·가격/환율 손익·원화 손익을 둔다.
 */
export function SalesList({
  sales,
  groupBy,
  baseHref,
}: {
  sales: RealizedSale[];
  groupBy: "date" | "symbol";
  /** 묶음 전환 링크(연도·종목 필터를 유지) */
  baseHref: (groupBy: "date" | "symbol") => string;
}) {
  const groups = groupSales(sales, groupBy);
  const firstCol = groupBy === "date" ? "종목" : "날짜";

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

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="tnum w-full min-w-[920px] border-collapse text-[13px]">
          <thead className="border-b border-line text-[11px] text-faint">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{firstCol}</th>
              <th className="px-3 py-2 text-left font-medium">계좌</th>
              <th className={th}>수량</th>
              <th className={th}>매도가</th>
              <th className={th}>평단</th>
              <th className={th}>수익률</th>
              <th className={th}>환율 매수→매도</th>
              <th className={th}>가격 손익</th>
              <th className={th}>환율 손익</th>
              <th className={`${th} text-text`}>실현손익(원)</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <Fragment key={group.key}>
                <tr className="border-t border-line bg-surface-hover">
                  <td colSpan={9} className="px-3 py-2 text-[12px]">
                    <span className="font-bold">{group.label}</span>
                    {group.sub ? <span className="ml-2 text-faint">{group.sub}</span> : null}
                    <span className="ml-2 text-faint">{group.sales.length}건</span>
                  </td>
                  <td className={`${td} text-[12px] font-bold ${tone(group.totalKrw)}`}>{won(group.totalKrw)}</td>
                </tr>
                {group.sales.map((sale) => {
                  const isUsd = sale.currency === "USD";
                  return (
                    <tr key={sale.id} className="border-t border-line/60 hover:bg-surface-hover/50">
                      <td className="px-3 py-2 text-left whitespace-nowrap">
                        {groupBy === "date" ? (
                          <Link href={`/symbols/${encodeURIComponent(sale.symbolId)}`} className="font-semibold hover:underline">
                            {sale.symbolId}
                            <span className="ml-1.5 font-normal text-faint">{sale.name}</span>
                          </Link>
                        ) : (
                          <span className="text-muted">{sale.date}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-left whitespace-nowrap text-faint" title={sale.accountName}>
                        {accountShort(sale.accountName)}
                      </td>
                      <td className={td}>{sharesLabel(Number(sale.shares.toFixed(4)))}</td>
                      <td className={td}>{price(sale.sellPrice, sale.currency)}</td>
                      <td className={`${td} text-muted`}>{price(sale.averageCost, sale.currency)}</td>
                      <td className={`${td} ${tone(sale.returnPercent)}`}>{percentSigned(sale.returnPercent, 1)}</td>
                      <td className={`${td} text-muted`}>
                        {isUsd ? `${rate.format(sale.buyRate)} → ${rate.format(sale.sellRate)}` : "—"}
                      </td>
                      <td className={`${td} ${tone(sale.priceEffectKrw)}`}>{won(sale.priceEffectKrw)}</td>
                      <td className={`${td} ${isUsd ? tone(sale.fxEffectKrw) : "text-faint"}`}>
                        {isUsd ? won(sale.fxEffectKrw) : "—"}
                      </td>
                      <td className={`${td} font-semibold ${tone(sale.realizedKrw)}`}>{won(sale.realizedKrw)}</td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
