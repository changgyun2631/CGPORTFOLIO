import type { CalendarEvent } from "@/lib/domain/types";
import { calendarSourceKey, formatCalendarValue, type CalendarMetric, type CalendarResult } from "@/lib/domain/calendar-results";

const statusLabel: Record<CalendarResult["status"], string> = {
  pending: "발표 대기", available: "결과 확인", partial: "일부 결과 확인",
  unavailable: "결과 수집 대기", error: "수집 지연",
};

/** 증가는 위쪽 색, 감소는 아래쪽 색. 0이면 중립. */
const toneOf = (value: number) => (value > 0 ? "text-up" : value < 0 ? "text-down" : "text-muted");

const signed = (value: number, text: string) => (value > 0 ? `+${text}` : text);

/** 비교 대상 막대 하나. 라벨·값·막대 길이(0~1). */
type Bar = { label: string; value: number; ratio: number; current: boolean };

function barsOf(row: CalendarMetric, previousLabel: string): Bar[] {
  const items: { label: string; value: number | null; current: boolean }[] = [
    { label: "전년 동기", value: row.yearAgo, current: false },
    { label: previousLabel, value: row.previous, current: false },
    { label: "이번", value: row.actual, current: true },
  ];
  const present = items.filter((item): item is { label: string; value: number; current: boolean } => item.value !== null && Number.isFinite(item.value));
  const max = Math.max(...present.map((item) => Math.abs(item.value)), 0);
  return present.map((item) => ({ ...item, ratio: max > 0 ? Math.abs(item.value) / max : 0 }));
}

function MetricBlock({ row, previousLabel }: { row: CalendarMetric; previousLabel: string }) {
  const percentUnit = row.unit === "%";
  const diff = row.actual !== null && row.previous !== null ? row.actual - row.previous : null;
  // %는 퍼센트포인트 차이, 그 밖은 변화율을 같이 보여 준다.
  const diffRate = !percentUnit && diff !== null && row.previous ? (diff / Math.abs(row.previous)) * 100 : null;
  const yoyRate =
    row.actual !== null && row.yearAgo ? ((row.actual - row.yearAgo) / Math.abs(row.yearAgo)) * 100 : null;
  const bars = barsOf(row, previousLabel);

  return (
    <div className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm font-semibold">{row.label}</p>
        <p title={row.actual === null ? undefined : `${row.actual.toLocaleString("ko-KR")} ${row.unit}`} className="tnum text-base font-bold">
          {formatCalendarValue(row.actual, row.unit)}
        </p>
      </div>

      <p className="mt-1 flex flex-wrap gap-x-3 text-xs">
        {diff !== null ? (
          <span className={toneOf(diff)}>
            {previousLabel} 대비 {signed(diff, formatCalendarValue(diff, percentUnit ? "%p" : row.unit))}
            {diffRate !== null ? ` (${signed(diffRate, `${diffRate.toFixed(1)}%`)})` : ""}
          </span>
        ) : null}
        {yoyRate !== null ? <span className={toneOf(yoyRate)}>전년 대비 {signed(yoyRate, `${yoyRate.toFixed(1)}%`)}</span> : null}
      </p>

      {bars.length > 1 ? (
        <ul className="mt-2.5 space-y-1.5" aria-label={`${row.label} 비교`}>
          {bars.map((bar) => (
            <li key={bar.label} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 text-xs">
              <span className={bar.current ? "font-semibold text-text" : "text-muted"}>{bar.label}</span>
              <span className="h-2.5 overflow-hidden rounded-full bg-surface">
                <span
                  className={`block h-full rounded-full ${bar.current ? (bar.value < 0 ? "bg-down" : "bg-accent") : "bg-line-strong"}`}
                  style={{ width: `${Math.max(bar.ratio * 100, bar.value === 0 ? 0 : 2)}%` }}
                />
              </span>
              <span className={`tnum text-right ${bar.current ? "font-semibold text-text" : "text-muted"}`}>{formatCalendarValue(bar.value, row.unit)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function EventResults({ event, result, nowMs }: { event: CalendarEvent; result?: CalendarResult; nowMs: number }) {
  if (!event.resultSource) {
    return event.kind === "earnings" ? <p className="mt-2 text-xs text-muted">자동 수집 대상 기업·분기 설정이 필요합니다.</p> : null;
  }
  if (!result || result.sourceKey !== calendarSourceKey(event.resultSource)) {
    return <p className="mt-3 text-sm text-muted">공식 데이터 첫 수집 대기 · 대상 {event.resultSource.period}</p>;
  }
  const stale = result.lastSuccessAt && nowMs - Date.parse(result.lastSuccessAt) > 12 * 60 * 60 * 1000;
  const previousLabel = result.provider === "bls" ? "전월" : "직전 분기";
  const needsNotice = result.status !== "available" || stale;

  return (
    <div className="mt-3 rounded-xl border border-line-strong bg-bg p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-text">
          {statusLabel[result.status]} · {result.period}
        </span>
        <a href={result.sourceUrl} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-4">
          {result.provider === "bls" ? "BLS 원문" : "SEC 공시"} ↗
        </a>
      </div>
      <div className="mt-3 space-y-3">
        {result.metrics.map((row) => (
          <MetricBlock key={row.id} row={row} previousLabel={previousLabel} />
        ))}
      </div>
      {needsNotice ? (
        <p className="mt-3 text-xs leading-5 text-muted">
          {stale ? "갱신 지연: 이전 자료입니다. " : ""}
          {result.status !== "available" ? result.message : ""}
        </p>
      ) : null}
    </div>
  );
}
