import { useTranslation } from 'react-i18next';
import type { TrafficAccountingSummary } from '@/types';
import { formatTraffic } from '@/utils/formatTraffic';
import { uiLocale } from '@/utils/uiLocale';
import { buildManagedTrafficRows } from '../dashboard/trafficView';

interface Props {
  subscription: TrafficAccountingSummary;
  refreshed?: TrafficAccountingSummary | null;
  className?: string;
}

/**
 * Копия апстримной `src/components/subscription/ManagedTrafficSummary.tsx`
 * (задача #84): сводка managed-трафика — «всего осталось», «из них по тарифу»,
 * «обновление трафика тарифа».
 *
 * ⚠️ Копия, а не импорт: `src/components/subscription/**` за границей режимов,
 * импорт валит `npm run check:modes` — так задумано (канон, «Границы ломают
 * сборку»). Оригинал остаётся экспертному режиму нетронутым.
 *
 * Что изменено относительно апстрима и почему:
 *
 *   - построение строк вынесено в чистый модуль `../dashboard/trafficView` —
 *     там оно проверяется тестом (`trafficView.test.ts`), а разметка только
 *     печатает выдачу; в апстриме то же правило живёт в теле компонента и
 *     тестом не достётся;
 *   - прочерк при неизвестном остатке печатается так же, как в апстриме
 *     (`value === null` → «—»).
 *
 * ⚠️ Подписи читаются из апстримного словаря (`subscription.accounting.*`), а
 * НЕ дублируются в `src/simple/locales/`: это унаследованные, а не НАШИ
 * строки; идентичные апстримные ключи в наш неймспейс не переезжают (канон,
 * «Локали»; сторож расхождения — `src/simple/upstreamLocalesDrift.test.ts`).
 *
 * ⚠️ В legacy-режиме компонент не рисует ничего — ровно как апстримный
 * оригинал: поведение прежних карточек это не меняет.
 */
export default function ManagedTrafficSummary({ subscription, refreshed, className = '' }: Props) {
  const { t } = useTranslation();
  const rows = buildManagedTrafficRows(subscription, refreshed);
  if (rows.length === 0) return null;

  return (
    <dl
      className={`mt-4 space-y-2 text-sm ${className}`}
      aria-label={t('subscription.accounting.label')}
    >
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
        >
          <dt className="min-w-0 text-dark-300">{t(`subscription.accounting.${row.key}`)}</dt>
          <dd
            className={`min-w-0 break-words text-end tabular-nums text-dark-50 ${row.prominent ? 'font-semibold' : ''}`}
          >
            {row.key === 'nextRefresh'
              ? new Date(String(row.value)).toLocaleDateString(uiLocale(), {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })
              : row.value === null
                ? '—'
                : formatTraffic(Number(row.value))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
