import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Сторожа копий блоков покупки (задача #29).
 *
 * ⚠️ Файлы читаются ТЕКСТОМ, а не импортируются. Компонентных тестов в проекте
 * не бывает: `vitest.config.ts` задаёт `environment: 'node'`, jsdom и
 * testing-library в репе нет, а alias `@/` в тестах не разрешается — импорт
 * компонента потянул бы весь граф приложения. Тот же приём, что в
 * `topUpMethodSelectPage.test.ts`; цена та же — разбор видит только литералы,
 * поэтому у каждого блока есть парная проверка «разбор удался».
 *
 * Что охраняется. Спека владельца от 18.08.2026 разрешает на экране покупки
 * ровно ОДНО изменение — убрать виджет промо-группы из витрины тарифов. Всё
 * остальное скопировано из апстрима как есть. Копия без сторожа расходится
 * молча в обе стороны:
 *
 *   - апстрим правит оригинал (он это делает каждый синк), копия остаётся
 *     вчерашней, и простой режим тихо теряет починенный баг;
 *   - кто-нибудь «немного упрощает» копию, и экран перестаёт быть тем, что
 *     владелец принял на стенде.
 *
 * Поэтому сравнение здесь не по списку известных строк, а ПОЛНОЕ: копия обязана
 * совпасть с оригиналом после нормализации путей импорта, вырезания комментариев
 * и схлопывания пробелов. У витрины тарифов из оригинала вычитается ровно блок
 * промо-группы — и результат обязан совпасть с копией. Любая другая правка с
 * любой стороны краснеет.
 */

const COPIES: { copy: string; upstream: string }[] = [
  {
    copy: 'src/simple/components/subscription/purchase/ClassicPurchaseWizard.tsx',
    upstream: 'src/components/subscription/purchase/ClassicPurchaseWizard.tsx',
  },
  {
    // Копия селектора устройств (#83): своих строк не заведена, обязана идти
    // байт-в-байт с апстримом (кроме шапки-комментария копии).
    copy: 'src/simple/components/subscription/purchase/TariffDeviceSelector.tsx',
    upstream: 'src/components/subscription/purchase/TariffDeviceSelector.tsx',
  },
  {
    copy: 'src/simple/components/subscription/sheets/SwitchTariffSheet.tsx',
    upstream: 'src/components/subscription/sheets/SwitchTariffSheet.tsx',
  },
  {
    copy: 'src/simple/components/InsufficientBalancePrompt.tsx',
    upstream: 'src/components/InsufficientBalancePrompt.tsx',
  },
  {
    copy: 'src/simple/components/WebBackButton.tsx',
    upstream: 'src/components/WebBackButton.tsx',
  },
];

const PICKER_COPY = 'src/simple/components/subscription/purchase/TariffPickerGrid.tsx';
const PICKER_UPSTREAM = 'src/components/subscription/purchase/TariffPickerGrid.tsx';

const FORM_COPY = 'src/simple/components/subscription/purchase/TariffPurchaseForm.tsx';
const FORM_UPSTREAM = 'src/components/subscription/purchase/TariffPurchaseForm.tsx';

/**
 * Расхождения копии формы покупки с апстримом v1.83.0 — закрытый перечень.
 *
 * Каждый фрагмент обязан находиться в нормализованном апстриме РОВНО ОДНУ РАЗ.
 *
 *  1. правки #71 — владелец: подпись срока по общему правилу
 *     (`formatPeriodLabel`) и своя сетка сроков, заменённая общим
 *     `PeriodOptionList`;
 *  2. вне #81/#84: новые кнопки оплаты (Cashera, PayHot, CisPay) и их
 *     регулярные котировки/пропсы, managed-лейблы трафика (#84 в форму
 *     покупки не входит; Cashera — новая кнопка, не эта задача);
 *  3. выбор устройств и серверный котир (`previewTariffPurchase`,
 *     `TariffDeviceSelector`, регулярные котировки Platega/Lava с selection)
 *     ПОРТИРОВаны задачей #83 — расхождением больше не являются;
 *  4. доработка #83 после ревью Astra (раунд 1): усиление котировок в копии —
 *     refetch регулярной котировки на 4xx только когда она применима,
 *     запрет отправки при несовпадении лимита устройств в котировке и при
 *     непарсящемся `expires_at` (в т.ч. суточная/балансовая ветка).
 *
 * ⚠️ Сравнение полное: любое иное расхождение копии — или правка апстрима
 * внутри перечисленного — краснеет.
 */
const FORM_EDITS: { name: string; from: string; to: string }[] = [
  {
    name: 'вне #81/#84: импорты новых кнопок покупки и managed-подписей',
    from: `import { PayHotPurchaseButton } from '<PayHotPurchaseButton>'; import { CisPayPurchaseButton } from '<CisPayPurchaseButton>'; import { tariffTrafficLabel } from '<tariffTrafficLabel>';`,
    to: '',
  },
  {
    name: '#71: импорты общего списка сроков; вне #81/#84: помесячная цена и плашка выгоды копии не нужны',
    from: `{ getMonthlyPriceKopeks } from '<pricing>'; import { pickBestValue } from '<bestValue>'; import InsufficientBalancePrompt from '<InsufficientBalancePrompt>'; import type { Tariff, TariffPeriod } from '<types>'; import { BestValueBadge, bestValueFrame } from '<BestValueBadge>';`,
    to: `{ pickBestValue } from '<bestValue>'; import InsufficientBalancePrompt from '<InsufficientBalancePrompt>'; import { PeriodOptionList } from '<PeriodOptionList>'; import { formatPeriodLabel } from '<periodLabel>'; import type { Tariff, TariffPeriod } from '<types>';`,
  },
  {
    name: 'вне #81/#84: новые пропсы покупки (cashera/payhot/cispay и их id)',
    from: `casheraPurchaseEnabled?: boolean; payhotPurchaseEnabled?: boolean; payhotMethods?: ('card' | 'sbp')[]; payhotSubscriptionId?: number; cispayPurchaseEnabled?: boolean; cispaySubscriptionId?: number;`,
    to: '',
  },
  {
    name: 'вне #81/#84: деструктуризация новых пропсов покупки',
    from: `casheraPurchaseEnabled = false, payhotPurchaseEnabled = false, payhotMethods = [], payhotSubscriptionId = subscriptionId, cispayPurchaseEnabled = false, cispaySubscriptionId = subscriptionId,`,
    to: '',
  },
  {
    name: '#71: помощник подписи срока рядом с помощником цены',
    from: `const [selectedTariffPeriod, setSelectedTariffPeriod]`,
    to: `const periodLabel = (days: number) => formatPeriodLabel(days, (key, params) => t(key, params)); const [selectedTariffPeriod, setSelectedTariffPeriod]`,
  },
  {
    name: 'вне #81/#84: регулярные котировки только Platega/Lava (Cashera не заведена)',
    from: `const recurrentProviders = ['platega', 'lava', 'cashera'] as const;`,
    to: `const recurrentProviders = ['platega', 'lava'] as const;`,
  },
  {
    name: 'вне #81/#84: включение регулярных котировок без Cashera',
    from: `[sbpPurchaseEnabled, lavaPurchaseEnabled, casheraPurchaseEnabled][index],`,
    to: `[sbpPurchaseEnabled, lavaPurchaseEnabled][index],`,
  },
  {
    name: 'вне #81/#84: мутация и кнопка покупки Cashera',
    from: `const casheraPurchaseMutation = useMutation({ mutationFn: async () => { const selection = await recurrentSelection(2); return selection ? subscriptionApi.purchaseWithCasheraRecurring(tariff.id, subscriptionId, selection) : subscriptionApi.purchaseWithCasheraRecurring(tariff.id, subscriptionId); }, onError: (error) => recurrentError(2, error), onSuccess: (data) => { if (data.redirect_url) { openPaymentUrl(data.redirect_url, platform, openLink); } queryClient.invalidateQueries({ queryKey: ['subscription'] }); queryClient.invalidateQueries({ queryKey: ['purchase-options'] }); queryClient.invalidateQueries({ queryKey: ['subscriptions-list'] }); queryClient.invalidateQueries({ queryKey: ['cashera-recurring', data.subscription_id] }); navigate('/subscriptions', { replace: true }); }, }); const casheraPurchaseButton = casheraPurchaseEnabled && deviceQuote?.purchase_kind !== 'trial_conversion' && ( <> <button onClick={() => casheraPurchaseMutation.mutate()} disabled={ casheraPurchaseMutation.isPending || purchaseMutation.isPending || recurrentBlocked(2) } className="mt-2 w-full rounded-xl border border-accent-500/40 bg-accent-500/10 py-3 text-sm font-medium text-accent-400 transition-colors hover:bg-accent-500/20 disabled:opacity-50" > {casheraPurchaseMutation.isPending ? ( <span className="flex items-center justify-center gap-2"> <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> {t('common.loading')} </span> ) : ( t('subscription.casheraRecurring.purchaseButton') )} </button> <div className="mt-1.5 text-center text-[11px] text-dark-500"> {t('subscription.casheraRecurring.purchaseHint')} {recurrentPrice(2)} </div> {casheraPurchaseMutation.isError && ( <div className="mt-2 text-center text-sm text-error-400"> {getErrorMessage(casheraPurchaseMutation.error)} </div> )} </> );`,
    to: '',
  },
  {
    name: 'вне #81/#84: managed-лейбл трафика в information-блоке формы',
    from: `text-dark-200"> {tariffTrafficLabel(tariff.traffic_limit_gb, t)} </span>`,
    to: `text-dark-200">{tariff.traffic_limit_label}</span>`,
  },
  {
    name: 'вне #81/#84: managed-лейбл дефолтного объёма в форме покупки',
    from: `tariffTrafficLabel(tariff.traffic_limit_gb, t),`,
    to: `tariff.traffic_limit_label,`,
  },
  {
    name: '#71: своя сетка сроков заменена общим компонентом PeriodOptionList',
    from: `className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3"> {tariff.periods.map((period) => { const promoPeriod = applyPromoDiscount( period.price_kopeks, period.original_price_kopeks, ); const displayDiscount = promoPeriod.percent; const displayOriginal = promoPeriod.original; const displayPrice = promoPeriod.price; const displayPerMonth = getMonthlyPriceKopeks(displayPrice, period.days); const isSelectedPeriod = selectedTariffPeriod?.days === period.days && !useCustomDays; return ( <button key={period.days} onClick={() => { setSelectedTariffPeriod(period); setUseCustomDays(false); }} className={\`relative rounded-xl p-4 text-left transition-all \${ period.is_highlighted ? \`\${bestValueFrame(isSelectedPeriod)} \${isSelectedPeriod ? 'bg-accent-500/10' : 'bg-dark-800/50'}\` : isSelectedPeriod ? 'border border-accent-500 bg-accent-500/10' : 'border border-dark-700/50 bg-dark-800/50 hover:border-dark-600' }\`} > {period.is_highlighted && <BestValueBadge className="mb-2" />} {displayDiscount != null && displayDiscount > 0 && ( <div className={\`absolute -right-2 -top-2 rounded-full px-2 py-0.5 text-xs font-medium text-white \${ promoPeriod.isPromoGroup ? 'bg-success-500' : 'bg-warning-500' }\`} > -{displayDiscount}% </div> )} <div className="text-lg font-semibold text-dark-100">{period.label}</div> <div className="flex flex-wrap items-center gap-x-2"> <span className="whitespace-nowrap font-medium text-accent-400"> {formatPrice(displayPrice)} </span> {displayOriginal && displayOriginal > displayPrice && ( <span className="whitespace-nowrap text-sm text-dark-500 line-through"> {formatPrice(displayOriginal)} </span> )} </div> {displayPerMonth !== null && ( <div className="mt-1 text-xs text-dark-500"> {formatPrice(displayPerMonth)}/{t('subscription.month')} </div> )} </button> ); })} </div> )} {tariff.periods.length === 0 && !useCustomDays && !(tariff.custom_days_enabled && customDayUnitPrice`,
    to: `className="mb-4"> <PeriodOptionList options={tariff.periods.map((period) => { const promoPeriod = applyPromoDiscount( period.price_kopeks, period.original_price_kopeks, ); return { days: period.days, priceKopeks: promoPeriod.price, originalPriceKopeks: promoPeriod.original, discountPercent: promoPeriod.percent ?? 0, missingKopeks: null, }; })} selectedDays={useCustomDays ? null : (selectedTariffPeriod?.days ?? null)} onSelect={(days) => { const picked = tariff.periods.find((period) => period.days === days); if (picked) setSelectedTariffPeriod(picked); setUseCustomDays(false); }} /> </div> )} {tariff.periods.length === 0 && !useCustomDays && !(tariff.custom_days_enabled && customDayUnitPrice`,
  },
  {
    name: '#71: разметка строки произвольного срока в сводке без котировки',
    from: `useCustomDays ? ( <div className="flex flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.stepPeriod')}:{' '} {t('subscription.days', { count: customDays })} </span> <div className="flex items-center gap-2 whitespace-nowrap">`,
    to: `useCustomDays ? ( <div className="flex justify-between text-sm text-dark-300"> <span> {t('subscription.stepPeriod')}:{' '} {t('subscription.days', { count: customDays })} </span> <div className="flex items-center gap-2">`,
  },
  {
    name: '#71: подпись срока в строке базы сводки без котировки',
    from: `flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.baseTariff')}: {selectedTariffPeriod.label} </span> <span> {formatPrice(selectedTariffPeriod.base_tariff_price_kopeks)} </span> </div> <div className="flex flex-wrap justify-between gap-x-3`,
    to: `justify-between text-sm text-dark-300"> <span> {t('subscription.baseTariff')}:{' '} {periodLabel(selectedTariffPeriod.days)} </span> <span> {formatPrice(selectedTariffPeriod.base_tariff_price_kopeks)} </span> </div> <div className="flex justify-between`,
  },
  {
    name: '#71: подпись периода и разметка его цены в сводке без котировки',
    from: `flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.summary.period', { label: selectedTariffPeriod.label, })} </span> <div className="flex items-center gap-2 whitespace-nowrap">`,
    to: `justify-between text-sm text-dark-300"> <span> {t('subscription.summary.period', { label: periodLabel(selectedTariffPeriod.days), })} </span> <div className="flex items-center gap-2">`,
  },
  {
    name: '#71: строка трафика в сводке без котировки',
    from: `className="flex flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.summary.traffic', { gb: customTrafficGb })} </span> <span>+{formatPrice(trafficPrice)}</span>`,
    to: `className="flex justify-between text-sm text-dark-300"> <span> {t('subscription.summary.traffic', { gb: customTrafficGb })} </span> <span>+{formatPrice(trafficPrice)}</span>`,
  },
  {
    name: 'доработка #83 (ревью Astra, раунд 1): refetch регулярной котировки на 4xx — только когда котировка применима',
    from: `if (!uncertainRecurrent.current[index]) { delete recurrentAttempts.current[index]; recurrentQuotes[index].refetch(); } };`,
    to: `if (!uncertainRecurrent.current[index]) { delete recurrentAttempts.current[index]; if (recurrentSelectionEnabled) recurrentQuotes[index].refetch(); } };`,
  },
  {
    name: 'доработка #83 (ревью Astra, раунд 1): невалидна котировка с чужим лимитом устройств — блокировка первой отправки',
    from: `recurrentQuotes[index].isFetching || !recurrentQuotes[index].data || recurrentQuotes[index].isError)));`,
    to: `recurrentQuotes[index].isFetching || !recurrentQuotes[index].data || recurrentQuotes[index].isError || recurrentQuotes[index].data?.selected_device_limit !== recurrentDeviceLimit)));`,
  },
  {
    name: 'доработка #83 (ревью Astra, раунд 1): регулярная котировка — запрет при непарсящемся expires_at и при несовпадении лимита',
    from: `if (!quote) throw new Error(t('subscription.purchaseDevices.waitForPrice')); if (Date.parse(quote.expires_at) <= Date.now()) { await recurrentQuotes[index].refetch(); throw new Error(t('subscription.purchaseDevices.reviewPrice')); } const signature = recurrentSignature;`,
    to: `if (!quote) throw new Error(t('subscription.purchaseDevices.waitForPrice')); const quoteExpiry = Date.parse(quote.expires_at); if (!Number.isFinite(quoteExpiry)) throw new Error(t('subscription.purchaseDevices.waitForPrice')); if (quoteExpiry <= Date.now()) { await recurrentQuotes[index].refetch(); throw new Error(t('subscription.purchaseDevices.reviewPrice')); } if (quote.selected_device_limit !== recurrentDeviceLimit) throw new Error(t('subscription.purchaseDevices.waitForPrice')); const signature = recurrentSignature;`,
  },
  {
    name: 'доработка #83 (ревью Astra, раунд 1): котир покупки — непарсящийся expires_at не допускает новую покупку',
    from: `if (quoteBlocked || !deviceInputValid) throw new Error(t('subscription.purchaseDevices.waitForPrice')); if (deviceQuote && Date.parse(deviceQuote.expires_at) <= Date.now()) {`,
    to: `if (quoteBlocked || !deviceInputValid) throw new Error(t('subscription.purchaseDevices.waitForPrice')); if (deviceQuote && !Number.isFinite(Date.parse(deviceQuote.expires_at))) throw new Error(t('subscription.purchaseDevices.waitForPrice')); if (deviceQuote && Date.parse(deviceQuote.expires_at) <= Date.now()) {`,
  },
  {
    name: 'вне #81/#84: кнопки Cashera/PayHot/CisPay в суточном блоке покупки',
    from: `{casheraPurchaseButton} {payhotPurchaseEnabled && !useCustomTraffic && ( <PayHotPurchaseButton tariffId={tariff.id} subscriptionId={payhotSubscriptionId} methods={payhotMethods} periodDays={ isDaily ? 1 : useCustomDays ? customDays : selectedTariffPeriod?.days } deviceLimit={recurrentDeviceLimit} disabled={purchaseMutation.isPending || quoteBlocked || !deviceInputValid} /> )} {cispayPurchaseEnabled && !tariff.is_daily && !useCustomTraffic && ( <CisPayPurchaseButton tariffId={tariff.id} subscriptionId={cispaySubscriptionId} periodDays={useCustomDays ? customDays : selectedTariffPeriod?.days} deviceLimit={recurrentDeviceLimit} disabled={purchaseMutation.isPending || quoteBlocked} /> )}`,
    to: '',
  },
  {
    name: 'вне #81/#84: кнопки Cashera/PayHot/CisPay в панели покупки',
    from: `{casheraPurchaseButton} {payhotPurchaseEnabled && !useCustomTraffic && ( <PayHotPurchaseButton tariffId={tariff.id} subscriptionId={payhotSubscriptionId} methods={payhotMethods} periodDays={ tariff.is_daily ? 1 : useCustomDays ? customDays : selectedTariffPeriod?.days } deviceLimit={recurrentDeviceLimit} disabled={purchaseMutation.isPending || quoteBlocked || !deviceInputValid} /> )} {cispayPurchaseEnabled && !tariff.is_daily && !useCustomTraffic && ( <CisPayPurchaseButton tariffId={tariff.id} subscriptionId={cispaySubscriptionId} periodDays={useCustomDays ? customDays : selectedTariffPeriod?.days} deviceLimit={recurrentDeviceLimit} disabled={purchaseMutation.isPending || quoteBlocked} /> )}`,
    to: '',
  },
];

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

/** Сколько раз в тексте встречается подстрока. */
function countOf(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

/** Комментарии вырезаны — разбор смотрит только на код. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/**
 * Приводит файл к виду, в котором копия и оригинал обязаны совпасть.
 *
 * Три нормализации, и каждая закрывает свою законную разницу:
 *
 *   1. путь импорта → имя модуля. Копия ходит через alias `@/`, оригинал —
 *      относительными путями; модуль при этом один и тот же;
 *   2. комментарии вырезаны. Копия несёт свой заголовок «это копия, задача #29»,
 *      и требовать его отсутствия было бы вредно;
 *   3. `{}` (то, что осталось от JSX-комментариев) и пробелы схлопнуты —
 *      иначе сторож ловил бы переносы строк вместо кода.
 */
function normalize(source: string): string {
  return stripComments(source)
    .replace(/from '[^']*\/([^'/]+)'/g, "from '<$1>'")
    .replace(/\{\s*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('разбор копий удался (задача #29)', () => {
  it('нормализация схлопывает законные различия и НЕ схлопывает код', () => {
    // Пара «разбор удался» для самой нормализации: без неё сравнения ниже могли
    // бы проходить на пустых строках или на схлопнутом в ничто тексте.
    expect(normalize("import { X } from '../../../hooks/useCurrency';")).toBe(
      normalize("import { X } from '@/hooks/useCurrency';"),
    );
    expect(normalize('/* заголовок копии */ const a = 1;')).toBe('const a = 1;');
    expect(normalize('const a = 1;')).not.toBe(normalize('const a = 2;'));
    expect(normalize('')).toBe('');
  });

  it('все файлы на месте и непусты', () => {
    for (const { copy, upstream } of [
      ...COPIES,
      { copy: PICKER_COPY, upstream: PICKER_UPSTREAM },
    ]) {
      expect(normalize(read(copy)).length, copy).toBeGreaterThan(500);
      expect(normalize(read(upstream)).length, upstream).toBeGreaterThan(500);
    }
  });
});

describe('копии блоков покупки совпадают с апстримом (задача #29)', () => {
  for (const { copy, upstream } of COPIES) {
    it(`${copy} — байт в байт после нормализации`, () => {
      // ⚠️ Полное сравнение, а не выборка строк. «Немного упростить» копию спека
      // не разрешает: владелец принял на стенде именно апстримный экран.
      expect(normalize(read(copy))).toBe(normalize(read(upstream)));
    });
  }
});

describe('форма покупки — апстрим v1.83.0 ровно с перечисленными расхождениями', () => {
  const copy = normalize(read(FORM_COPY));
  const upstream = normalize(read(FORM_UPSTREAM));

  it('оба файла на месте и опознаны', () => {
    // Пара «разбор удался»: без неё сверка ниже проходила бы на пустых строках.
    expect(copy.length).toBeGreaterThan(500);
    expect(upstream.length).toBeGreaterThan(500);
    expect(copy).toContain('export function TariffPurchaseForm(');
    expect(upstream).toContain('export function TariffPurchaseForm(');
  });

  for (const edit of FORM_EDITS) {
    it(`правка разобрана: ${edit.name}`, () => {
      // ⚠️ Каждая правка обязана находиться в оригинале РОВНО ОДИН раз.
      // Иначе вычитание ниже било бы не туда, а сторож остался бы зелёным —
      // ровно та молчаливая поломка, от которой этот файл и заведён.
      expect(normalize(edit.from)).not.toBe('');
      expect(countOf(upstream, normalize(edit.from))).toBe(1);
    });
  }

  it('копия — это апстрим ровно с перечисленными правками и ничем больше', () => {
    // ⚠️ Сердце сторожа. Полное сравнение, а не выборка строк: «немного
    // упростить» форму задача не разрешает — там живут оформление по СБП с
    // привязкой, произвольное число дней и промо-логика, и владелец сказал
    // прямо «главное чтобы работало». Тронь их — красное здесь.
    let expected = upstream;
    for (const edit of FORM_EDITS) {
      expected = expected.replace(normalize(edit.from), normalize(edit.to));
    }
    // Целоблочные удаления оставляют соседние пробелы — схемаем их: сравнивается
    // код, а не ширина промежутков (тот же принцип, что в `normalize`).
    expected = expected.replace(/\s+/g, ' ').trim();

    expect(copy).toBe(expected);
  });

  it('в апстриме своя сетка сроков ОСТАЛАСЬ — экспертный режим не тронут', () => {
    // Границы задачи: `src/components/**` не правим. Заодно парная проверка к
    // вычитанию: правки выше сняты с копии, а не с оригинала.
    expect(upstream).toContain('sm:grid-cols-3');
    expect(upstream).toContain('{period.label}');
    expect(upstream).toContain('getMonthlyPriceKopeks(displayPrice, period.days)');
  });
});

describe('витрина тарифов — копия минус виджет промо-группы (задача #29)', () => {
  const copy = normalize(read(PICKER_COPY));
  const upstream = normalize(read(PICKER_UPSTREAM));

  /** Границы апстримного блока промо-группы в нормализованном тексте. */
  const bannerStart = upstream.indexOf('{tariffs.some((tariff) => tariff.promo_group_name) && (');
  const bannerEnd = upstream.indexOf('{isMultiTariff &&', bannerStart);

  it('блок промо-группы в апстриме найден — иначе вычитание было бы пустым', () => {
    // ⚠️ Парная проверка. Переименуй апстрим поле или перепиши условие — и
    // вычитание ниже стало бы бессмысленным, а сторож зелёным.
    expect(bannerStart).toBeGreaterThan(-1);
    expect(bannerEnd).toBeGreaterThan(bannerStart);
    expect(upstream).toContain("t('subscription.promoGroup.yourGroup'");
    expect(upstream).toContain("t('subscription.promoGroup.personalDiscountsApplied')");
  });

  it('копия — это апстрим ровно без блока промо-группы', () => {
    // Сердце сторожа: вычитаем из оригинала только баннер и требуем полного
    // совпадения. Любая ДРУГАЯ правка копии — или правка оригинала апстримом —
    // краснеет здесь.
    const withoutBanner = upstream.slice(0, bannerStart) + upstream.slice(bannerEnd);

    // С v1.83 баннер рисуется апстримной `GiftIcon`; с баннером уезжает и импорт —
    // `noUnusedLocals` не оставляет выбора. Вычитание перечислено явно, «разбор
    // удался» ниже не даёт ему промахнуться.
    const giftImport = 'import { ArrowDownIcon, DevicesIcon, GiftIcon, RestartIcon }';
    expect(withoutBanner.split(giftImport).length - 1).toBe(1);
    expect(copy).toBe(
      withoutBanner.replace(giftImport, 'import { ArrowDownIcon, DevicesIcon, RestartIcon }'),
    );
  });

  it('в копии не осталось следов виджета', () => {
    expect(copy).not.toContain('promo_group_name');
    expect(copy).not.toContain('promoGroup.yourGroup');
    expect(copy).not.toContain('personalDiscountsApplied');
  });

  it('скидки промо-группы в ценах остались — убран баннер, а не скидка', () => {
    // ⚠️ Легко потерять вместе с баннером. Спека требует «убрать виджет», а не
    // «перестать считать персональные скидки»: человек должен видеть свою цену.
    expect(copy).toContain('usePromoDiscount');
    expect(copy).toContain('applyPromoDiscount(');
    expect(copy).toContain('isPromoGroup');
  });

  it('сортировка «текущий тариф вперёд» и ветки кнопок сохранены', () => {
    expect(copy).toContain('aIsCurrent');
    expect(copy).toContain("t('subscription.currentTariff')");
    // Ветки кнопок с v1.83 считает `tariffAction()`, а подписи берёт из
    // `TARIFF_ACTION_LABEL` — прежний литерал `subscription.tariff.selectForRenewal`
    // апстрим заменил на `subscription.extend`. Сторож перечисляет новое место:
    // ветки на месте, а расхождение с оригиналом по-прежнему красное.
    expect(copy).toContain('tariffAction({');
    expect(copy).toContain("extend: 'subscription.extend'");
    expect(copy).toContain("purchase: 'subscription.purchase'");
    expect(copy).toContain("'subscription.switchTariff.switch'");
  });
});

describe('экспертный режим не тронут (задача #29)', () => {
  it('апстримная витрина по-прежнему показывает виджет промо-группы', () => {
    // Границы задачи: `src/components/**` не правим. Оригинал обязан остаться
    // с баннером — иначе изъятие уехало не в ту сторону.
    expect(read(PICKER_UPSTREAM)).toContain('promo_group_name');
    expect(read(PICKER_UPSTREAM)).toContain("t('subscription.promoGroup.yourGroup'");
  });
});
