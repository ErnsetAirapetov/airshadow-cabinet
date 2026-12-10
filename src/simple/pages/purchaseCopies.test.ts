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
 * Две категории, и каждый фрагмент обязан находиться в нормализованном
 * апстриме РОВНО ОДИН раз:
 *
 *  1. правки #71 — владелец: подпись срока по общему правилу
 *     (`formatPeriodLabel`) и своя сетка сроков, заменённая общим
 *     `PeriodOptionList`;
 *  2. отложенные блоки переработки покупки v1.81–v1.83: выбор устройств и
 *     серверный котир `previewTariffPurchase` (задача #83) и новые способы/
 *     поля оплаты — cashera/hot/cispay, регулярные покупки, managed-трафик
 *     (задача #84). Границы #81 переносить их в простой режим НЕ разрешают;
 *     когда #83/#84 их портируют, соответствующие записи уезжают из списка.
 *
 * ⚠️ Сравнение остаётся ПОЛНЫМ: любое другое расхождение копии — или правка
 * апстрима внутри перечисленного — краснеет. Прежний список правок #71
 * апстрим при переработке формы перестал содержать буквальными фрагментами,
 * поэтому перечень пересобран построчно от текста v1.83.0 и помечен по задачам.
 * Неразрывный пробел в цене (#71-наследник v1.83: `\u00A0` в `formatPrice`)
 * унаследован копией напрямую, правкой не числится.
 */
const FORM_EDITS: { name: string; from: string; to: string }[] = [
  {
    name: 'отложено #84: импорты новых кнопок оплаты (HOT, CisPay)',
    from: `import { PayHotPurchaseButton } from '<PayHotPurchaseButton>'; import { CisPayPurchaseButton } from '<CisPayPurchaseButton>'; import { tariffTrafficLabel } from '<tariffTrafficLabel>';`,
    to: '',
  },
  {
    name: 'отложено #83: импорты реакт-квери для серверного котира устройств (useQueries, useQuery)',
    from: `useQueries, useQuery, useQueryClient } from '<react-query>'; import { useAuthStore } from '<auth>'; import { Skeleton, SkeletonGroup } from '<skeleton>'; import { TariffDeviceSelector } from '<TariffDeviceSelector>';`,
    to: `useQueryClient } from '<react-query>';`,
  },
  {
    name: 'отложено #83/#84: импорты котировки дня и пользовательских дней, traffic-лейблов, бейджа выгодности, скелетонов цены',
    from: `dailyPriceQuote } from '<dailyPrice>'; import { customDaysPrice } from '<customDaysPrice>'; import { usePlatform } from '<platform>'; import { openPaymentUrl } from '<openPaymentUrl>'; import { getMonthlyPriceKopeks } from '<pricing>'; import { pickBestValue } from '<bestValue>'; import InsufficientBalancePrompt from '<InsufficientBalancePrompt>'; import type { Tariff, TariffPeriod } from '<types>'; import { BestValueBadge, bestValueFrame } from '<BestValueBadge>'; function PurchasePrice({ loading, children }: { loading: boolean; children: string }) { return ( <span className="relative inline-grid shrink-0 whitespace-nowrap tabular-nums align-middle"> <span aria-hidden={loading || undefined} className={loading ? 'invisible' : undefined}> {children} </span> {loading && children.trim() && <Skeleton className="absolute inset-0 h-full w-full" />} </span> ); }`,
    to: `usePlatform } from '<platform>'; import { openPaymentUrl } from '<openPaymentUrl>'; import InsufficientBalancePrompt from '<InsufficientBalancePrompt>'; import { PeriodOptionList } from '<PeriodOptionList>'; import { formatPeriodLabel } from '<periodLabel>'; import type { Tariff, TariffPeriod } from '<types>';`,
  },
  {
    name: 'отложено #84: новые пропсы способов оплаты (cashera/payhot/cispay и их id)',
    from: `casheraPurchaseEnabled?: boolean; payhotPurchaseEnabled?: boolean; payhotMethods?: ('card' | 'sbp')[]; payhotSubscriptionId?: number; cispayPurchaseEnabled?: boolean; cispaySubscriptionId?: number;`,
    to: '',
  },
  {
    name: 'отложено #84: деструктуризация новых пропсов',
    from: `casheraPurchaseEnabled = false, payhotPurchaseEnabled = false, payhotMethods = [], payhotSubscriptionId = subscriptionId, cispayPurchaseEnabled = false, cispaySubscriptionId = subscriptionId,`,
    to: '',
  },
  {
    name: 'отложено #83: хелперы котировки дня и цены пользовательских дней в начале тела компонента',
    from: `dailyQuote = dailyPriceQuote(tariff, applyPromoDiscount); const customDayUnitPrice = tariff.custom_days_pricing?.price_per_day_kopeks ?? tariff.price_per_day_kopeks ?? 0; const { openLink, platform } = usePlatform(); const ref = useRef<HTMLDivElement>(null); const checkoutAttempt = useRef<{ signature: string; id: string; devices?: { selected_device_limit: number; quote_id: string }; } | null>(null); const [uncertainCheckout, setUncertainCheckout] = useState(false); const checkoutRequestSent = useRef(false);`,
    to: `{ openLink, platform } = usePlatform(); const ref = useRef<HTMLDivElement>(null);`,
  },
  {
    name: '#71 (помощник подписи срока рядом с помощником цены) + отложено #83: предвыбор выгодного периода `pickBestValue` не переносим',
    from: `[selectedTariffPeriod, setSelectedTariffPeriod] = useState<TariffPeriod | null>( pickBestValue(tariff.periods) ||`,
    to: `periodLabel = (days: number) => formatPeriodLabel(days, (key, params) => t(key, params)); const [selectedTariffPeriod, setSelectedTariffPeriod] = useState<TariffPeriod | null>(`,
  },
  {
    name: 'отложено #83: состояние выбора устройств, серверный котир и привязка попытки чекаута',
    from: `[selectedDevices, setSelectedDevices] = useState<number | undefined>(); const [deviceInputValid, setDeviceInputValid] = useState(true); const quoteUserId = useAuthStore((state) => state.user?.id); const isDaily = Boolean(tariff.is_daily || tariff.daily_price_kopeks); const quoteDays = isDaily ? 1 : useCustomDays ? customDays : (selectedTariffPeriod?.days ?? 30); const quoteTraffic = useCustomTraffic && tariff.custom_traffic_enabled ? customTrafficGb : undefined; const devicePreviewEnabled = Boolean(tariff.purchase_device_selection_supported); const deviceQuoteQuery = useQuery({ queryKey: [ 'tariff-device-quote', quoteUserId, tariff.id, subscriptionId, quoteDays, quoteTraffic, selectedDevices, ], queryFn: () => subscriptionApi.previewTariffPurchase({ tariff_id: tariff.id, period_days: quoteDays, traffic_gb: quoteTraffic, subscription_id: subscriptionId, selected_device_limit: selectedDevices, }), enabled: devicePreviewEnabled, retry: false, staleTime: 0, gcTime: 0, placeholderData: (previous, query) => query?.queryKey[1] === quoteUserId && query?.queryKey[2] === tariff.id && query?.queryKey[3] === subscriptionId ? previous : undefined, }); const deviceQuote = devicePreviewEnabled ? deviceQuoteQuery.data : undefined; useEffect(() => { if ( deviceQuote?.device_selection.selectable && selectedDevices === undefined && !deviceQuoteQuery.isPlaceholderData ) { setSelectedDevices(deviceQuote.device_selection.effective_limit); } }, [deviceQuote, deviceQuoteQuery.isPlaceholderData, selectedDevices]); const quoteBlocked = devicePreviewEnabled && (deviceQuoteQuery.isFetching || deviceQuoteQuery.isPlaceholderData || !deviceQuote || deviceQuoteQuery.isError || (deviceQuote.device_selection.selectable && selectedDevices === undefined)); const dailyPriceChanges = deviceQuote?.next_daily_charge_kopeks != null && deviceQuote.next_daily_charge_kopeks !== deviceQuote.total_kopeks; const retryUncertainCheckout = uncertainCheckout && checkoutAttempt.current?.signature === JSON.stringify([tariff.id, quoteDays, quoteTraffic, subscriptionId, selectedDevices]); const purchaseMutation = useMutation({ mutationFn: async () => { checkoutRequestSent.current = false; if (retryUncertainCheckout && checkoutAttempt.current && deviceInputValid) { checkoutRequestSent.current = true; return subscriptionApi.purchaseTariff( tariff.id, quoteDays, quoteTraffic, subscriptionId, checkoutAttempt.current.id, checkoutAttempt.current.devices, ); } if (quoteBlocked || !deviceInputValid) throw new Error(t('subscription.purchaseDevices.waitForPrice')); if (deviceQuote && Date.parse(deviceQuote.expires_at) <= Date.now()) { await deviceQuoteQuery.refetch(); throw new Error(t('subscription.purchaseDevices.reviewPrice')); }`,
    to: `purchaseMutation = useMutation({ mutationFn: () => {`,
  },
  {
    name: 'отложено #83: мутация покупки с котиром, идемпотентностью попытки и неопределённым исходом',
    from: `if (isDailyTariff && !devicePreviewEnabled) { checkoutRequestSent.current = true; return subscriptionApi.purchaseTariff(tariff.id, days, trafficGb, subscriptionId); } const signature = JSON.stringify([ tariff.id, days, trafficGb, subscriptionId, selectedDevices, ]); if (checkoutAttempt.current?.signature !== signature) { const bytes = crypto.getRandomValues(new Uint8Array(16)); bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80; const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''); const id = \`\${hex.slice(0, 8)}-\${hex.slice(8, 12)}-\${hex.slice(12, 16)}-\${hex.slice(16, 20)}-\${hex.slice(20)}\`; checkoutAttempt.current = { signature, id }; } checkoutAttempt.current.devices = selectedDevices !== undefined && deviceQuote ? { selected_device_limit: selectedDevices, quote_id: deviceQuote.quote_id } : undefined; checkoutRequestSent.current = true; return subscriptionApi.purchaseTariff( tariff.id, days, trafficGb, subscriptionId, checkoutAttempt.current.id, checkoutAttempt.current.devices, ); }, onError: (error) => { const status = (error as { response?: { status?: number } }).response?.status; setUncertainCheckout(checkoutRequestSent.current && (status === undefined || status >= 500)); if (devicePreviewEnabled && status !== undefined && status < 500) deviceQuoteQuery.refetch(); }, onSuccess: () => { setUncertainCheckout(false);`,
    to: `return subscriptionApi.purchaseTariff( tariff.id, days, trafficGb, subscriptionId ?? undefined, ); }, onSuccess: () => {`,
  },
  {
    name: 'отложено #84: регулярные покупки cashera (панель и состояние)',
    from: `recurrentSelectionEnabled = devicePreviewEnabled && Boolean(deviceQuote?.device_selection.selectable || deviceQuote?.recurrent_checkout_pending) && deviceQuote?.purchase_kind !== 'trial_conversion'; const recurrentDeviceLimit = selectedDevices ?? deviceQuote?.device_selection.effective_limit; const recurrentProviders = ['platega', 'lava', 'cashera'] as const; const recurrentQuotes = useQueries({ queries: recurrentProviders.map((provider, index) => ({ queryKey: [ 'tariff-recurrent-quote', quoteUserId, provider, tariff.id, subscriptionId, recurrentDeviceLimit, ], queryFn: () => subscriptionApi.previewRecurrentPurchase( provider, tariff.id, subscriptionId, recurrentDeviceLimit, ), enabled: recurrentSelectionEnabled && !quoteBlocked && [sbpPurchaseEnabled, lavaPurchaseEnabled, casheraPurchaseEnabled][index], retry: false, staleTime: 0, gcTime: 0, })), }); const recurrentAttempts = useRef< Record< number, { signature: string; amount_kopeks: number; charge_days: number; selection: { selected_device_limit: number; quote_id: string; checkout_id: string }; } > >( ); const uncertainRecurrent = useRef<Record<number, boolean>>( ); const recurrentSignature = JSON.stringify([tariff.id, subscriptionId, recurrentDeviceLimit]); const canRetryRecurrent = (index: number) => deviceInputValid && uncertainRecurrent.current[index] && recurrentAttempts.current[index]?.signature === recurrentSignature; const recurrentError = (index: number, error: unknown) => { const status = (error as { response?: { status?: number } }).response?.status; uncertainRecurrent.current[index] = status === undefined || status >= 500; if (!uncertainRecurrent.current[index]) { delete recurrentAttempts.current[index]; recurrentQuotes[index].refetch(); } }; const recurrentBlocked = (index: number) => !canRetryRecurrent(index) && ((devicePreviewEnabled && quoteBlocked) || (recurrentSelectionEnabled && (quoteBlocked || !deviceInputValid || recurrentQuotes[index].isFetching || !recurrentQuotes[index].data || recurrentQuotes[index].isError))); const recurrentSelection = async (index: number) => { if (canRetryRecurrent(index) && deviceInputValid) return recurrentAttempts.current[index].selection; if (!recurrentSelectionEnabled) return undefined; if (recurrentBlocked(index)) throw new Error(t('subscription.purchaseDevices.waitForPrice')); const quote = recurrentQuotes[index].data; if (!quote) throw new Error(t('subscription.purchaseDevices.waitForPrice')); if (Date.parse(quote.expires_at) <= Date.now()) { await recurrentQuotes[index].refetch(); throw new Error(t('subscription.purchaseDevices.reviewPrice')); } const signature = recurrentSignature; if (recurrentAttempts.current[index]?.signature !== signature) recurrentAttempts.current[index] = { signature, amount_kopeks: quote.amount_kopeks, charge_days: quote.charge_days, selection: { selected_device_limit: quote.selected_device_limit, quote_id: quote.quote_id, checkout_id: quote.checkout_id ?? crypto.randomUUID(), }, }; return recurrentAttempts.current[index].selection; }; const recurrentPrice = (index: number) => recurrentSelectionEnabled && ( <div className="mt-1.5 flex min-h-10 items-center justify-center text-center text-xs text-dark-400" aria-live="polite" > {canRetryRecurrent(index) ? ( t('subscription.purchaseDevices.recurringPrice', { price: formatPrice(recurrentAttempts.current[index].amount_kopeks), days: recurrentAttempts.current[index].charge_days, }) ) : recurrentQuotes[index].isError ? ( <button className="btn-ghost" onClick={() => recurrentQuotes[index].refetch()}> {t('subscription.purchaseDevices.priceUnavailable')} · {t('common.retry')} </button> ) : recurrentBlocked(index) ? ( t('subscription.purchaseDevices.waitForPrice') ) : ( t('subscription.purchaseDevices.recurringPrice', { price: formatPrice(recurrentQuotes[index].data?.amount_kopeks ?? 0), days: recurrentQuotes[index].data?.charge_days, }) )} </div> ); const sbpPurchaseMutation = useMutation({ mutationFn: async () => { const selection = await recurrentSelection(0); return selection ? subscriptionApi.purchaseWithSbpRecurring(tariff.id, subscriptionId, selection) : subscriptionApi.purchaseWithSbpRecurring(tariff.id, subscriptionId); }, onError: (error) => recurrentError(0, error),`,
    to: `sbpPurchaseMutation = useMutation({ mutationFn: () => subscriptionApi.purchaseWithSbpRecurring(tariff.id),`,
  },
  {
    name: 'отложено #84: кнопка cashera',
    from: `deviceQuote?.purchase_kind !== 'trial_conversion' && ( <> <button onClick={() => sbpPurchaseMutation.mutate()} disabled={ sbpPurchaseMutation.isPending || purchaseMutation.isPending || recurrentBlocked(0) }`,
    to: `( <> <button onClick={() => sbpPurchaseMutation.mutate()} disabled={sbpPurchaseMutation.isPending || purchaseMutation.isPending}`,
  },
  {
    name: 'отложена #84: подпись регулярной цены',
    from: `{recurrentPrice(0)}`,
    to: '',
  },
  {
    name: 'отложено #84: колбэк выбора регулярного продления',
    from: `async () => { const selection = await recurrentSelection(1); return selection ? subscriptionApi.purchaseWithLavaRecurring(tariff.id, subscriptionId, selection) : subscriptionApi.purchaseWithLavaRecurring(tariff.id, subscriptionId); }, onError: (error) => recurrentError(1, error),`,
    to: `() => subscriptionApi.purchaseWithLavaRecurring(tariff.id),`,
  },
  {
    name: 'отложено #84: кнопка lava под новым условием котира',
    from: `deviceQuote?.purchase_kind !== 'trial_conversion' && ( <> <button onClick={() => lavaPurchaseMutation.mutate()} disabled={ lavaPurchaseMutation.isPending || purchaseMutation.isPending || recurrentBlocked(1) }`,
    to: `( <> <button onClick={() => lavaPurchaseMutation.mutate()} disabled={lavaPurchaseMutation.isPending || purchaseMutation.isPending}`,
  },
  {
    name: 'отложено #84: хвост блока регулярных покупок',
    from: `{recurrentPrice(1)} </div> {lavaPurchaseMutation.isError && ( <div className="mt-2 text-center text-sm text-error-400"> {getErrorMessage(lavaPurchaseMutation.error)} </div> )} </> ); const casheraPurchaseMutation = useMutation({ mutationFn: async () => { const selection = await recurrentSelection(2); return selection ? subscriptionApi.purchaseWithCasheraRecurring(tariff.id, subscriptionId, selection) : subscriptionApi.purchaseWithCasheraRecurring(tariff.id, subscriptionId); }, onError: (error) => recurrentError(2, error), onSuccess: (data) => { if (data.redirect_url) { openPaymentUrl(data.redirect_url, platform, openLink); } queryClient.invalidateQueries({ queryKey: ['subscription'] }); queryClient.invalidateQueries({ queryKey: ['purchase-options'] }); queryClient.invalidateQueries({ queryKey: ['subscriptions-list'] }); queryClient.invalidateQueries({ queryKey: ['cashera-recurring', data.subscription_id] }); navigate('/subscriptions', { replace: true }); }, }); const casheraPurchaseButton = casheraPurchaseEnabled && deviceQuote?.purchase_kind !== 'trial_conversion' && ( <> <button onClick={() => casheraPurchaseMutation.mutate()} disabled={ casheraPurchaseMutation.isPending || purchaseMutation.isPending || recurrentBlocked(2) } className="mt-2 w-full rounded-xl border border-accent-500/40 bg-accent-500/10 py-3 text-sm font-medium text-accent-400 transition-colors hover:bg-accent-500/20 disabled:opacity-50" > {casheraPurchaseMutation.isPending ? ( <span className="flex items-center justify-center gap-2"> <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> {t('common.loading')} </span> ) : ( t('subscription.casheraRecurring.purchaseButton') )} </button> <div className="mt-1.5 text-center text-[11px] text-dark-500"> {t('subscription.casheraRecurring.purchaseHint')} {recurrentPrice(2)} </div> {casheraPurchaseMutation.isError && ( <div className="mt-2 text-center text-sm text-error-400"> {getErrorMessage(casheraPurchaseMutation.error)}`,
    to: `</div> {lavaPurchaseMutation.isError && ( <div className="mt-2 text-center text-sm text-error-400"> {getErrorMessage(lavaPurchaseMutation.error)}`,
  },
  {
    name: 'отложено #84: отображение managed-трафика в ряду тарифа вместо обычного лейбла',
    from: `text-dark-200"> {tariffTrafficLabel(tariff.traffic_limit_gb, t)} </span> </div> <div> <span className="text-dark-500">{t('subscription.devices')}:</span> <span className="ml-2 text-dark-200"> {(selectedDevices ?? deviceQuote?.device_selection.effective_limit ?? tariff.device_limit) === 0 ? '∞' : (selectedDevices ?? deviceQuote?.device_selection.effective_limit ?? tariff.device_limit)} {!deviceQuote && tariff.extra_devices_count > 0 && ( <span className="ml-1 text-xs text-accent-400"> (+{tariff.extra_devices_count}) </span> )} </span> </div> </div> </div> {devicePreviewEnabled && !deviceQuote && !deviceQuoteQuery.isError && ( <SkeletonGroup className="rounded-xl border border-dark-700/50 bg-dark-800/30 p-4"> <span className="mb-3 block text-sm font-medium text-dark-100"> {t('subscription.purchaseDevices.title')} </span> <Skeleton className="h-11 w-full rounded-xl" /> <div className="mt-3 space-y-1 text-xs leading-5 text-dark-400"> <p> {(tariff.base_device_limit ?? tariff.device_limit) === 0 ? t('subscription.purchaseDevices.unlimitedReason') : t('subscription.purchaseDevices.includedReason', { count: tariff.base_device_limit ?? tariff.device_limit, })} </p> <p>{t('subscription.purchaseDevices.loadingLimits')}</p> </div> </SkeletonGroup> )} {deviceQuote?.device_selection.selectable && ( <TariffDeviceSelector value={selectedDevices ?? deviceQuote.device_selection.effective_limit} min={ deviceQuote.device_selection.min_limit ?? deviceQuote.device_selection.included_limit } max={ deviceQuote.device_selection.max_limit ?? deviceQuote.device_selection.effective_limit } included={deviceQuote.device_selection.included_limit} disabled={purchaseMutation.isPending} onChange={setSelectedDevices} onValidityChange={setDeviceInputValid} /> )} {deviceQuote && !deviceQuote.device_selection.selectable && ( <div className="rounded-xl border border-dark-700/50 bg-dark-800/30 p-4"> <div className="flex min-h-11 flex-wrap items-center justify-between gap-3"> <span className="text-sm font-medium text-dark-100"> {t('subscription.purchaseDevices.title')} </span> <span className="text-lg font-medium tabular-nums text-dark-100"> {deviceQuote.device_selection.effective_limit === 0 ? t('subscription.purchaseDevices.unlimitedLabel') : deviceQuote.device_selection.effective_limit} </span> </div> <p className="mt-3 text-xs leading-5 text-dark-400"> {t( \`subscription.purchaseDevices.\${deviceQuote.device_selection.reason === 'unlimited_devices' ? 'unlimitedReason' : deviceQuote.device_selection.reason === 'existing_paid_subscription' ? 'renewalReason' : 'fixedReason'}\`, { count: deviceQuote.device_selection.included_limit }, )} </p> </div> )} {deviceQuoteQuery.isError && devicePreviewEnabled && ( <div role="alert" className="text-sm text-error-400"> {t('subscription.purchaseDevices.priceUnavailable')}{' '} <button type="button" className="btn-ghost" onClick={() => deviceQuoteQuery.refetch()}> {t('common.retry')} </button> </div> )}`,
    to: `text-dark-200">{tariff.traffic_limit_label}</span> </div> <div> <span className="text-dark-500">{t('subscription.devices')}:</span> <span className="ml-2 text-dark-200"> {tariff.device_limit === 0 ? '∞' : tariff.device_limit} {tariff.extra_devices_count > 0 && ( <span className="ml-1 text-xs text-accent-400"> (+{tariff.extra_devices_count}) </span> )} </span> </div> </div> </div>`,
  },
  {
    name: 'отложено #83/#84: блок суточного тарифа с первым/следующим списанием',
    from: `{t( dailyPriceChanges ? 'subscription.dailyPurchase.firstCharge' : 'subscription.dailyPurchase.costPerDay', )} </div> <div className="text-3xl font-bold text-accent-400"> <PurchasePrice loading={quoteBlocked}> {formatPrice(deviceQuote?.total_kopeks ?? dailyQuote?.price ?? 0)} </PurchasePrice> </div> {devicePreviewEnabled && ( <div className="mt-2 min-h-5 text-sm leading-5 text-dark-400" aria-live="polite"> <span role="status" className="sr-only"> {quoteBlocked ? t('common.loading') : null} </span> <PurchasePrice loading={quoteBlocked}> {dailyPriceChanges && deviceQuote?.next_daily_charge_kopeks != null ? t('subscription.dailyPurchase.nextCharge', { price: formatPrice(deviceQuote.next_daily_charge_kopeks), }) : '\\u00a0'} </PurchasePrice> </div> )} {!devicePreviewEnabled && dailyQuote?.original && dailyQuote.original > dailyQuote.price && ( <div className="mt-1 flex items-center justify-center gap-2 text-sm"> <span className="text-dark-500 line-through"> {formatPrice(dailyQuote.original)} </span> {dailyQuote.percent != null && dailyQuote.percent > 0 && ( <span className={\`rounded px-1.5 py-0.5 text-xs \${ dailyQuote.isPromoGroup ? 'bg-success-500/20 text-success-400' : 'bg-warning-500/20 text-warning-400' }\`} > -{dailyQuote.percent}% </span> )} </div> )}`,
    to: `{t('subscription.dailyPurchase.costPerDay')} </div> <div className="text-3xl font-bold text-accent-400"> {formatPrice(tariff.daily_price_kopeks || 0)} </div>`,
  },
  {
    name: 'отложено #83: цена суточного тарифа из котира',
    from: `deviceQuote?.total_kopeks ?? dailyQuote?.price ?? 0; const`,
    to: `tariff.daily_price_kopeks || 0; const`,
  },
  {
    name: 'отложено #83: блокировка кнопки суточного тарифа на время котира',
    from: `disabled={ purchaseMutation.isPending || (quoteBlocked && !retryUncertainCheckout) || !deviceInputValid } className="btn-primary w-full py-3" > {purchaseMutation.isPending ? ( <span className="flex items-center justify-center gap-2"> <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> {t('common.loading')} </span> ) : ( t('subscription.dailyPurchase.activate', {`,
    to: `disabled={purchaseMutation.isPending} className="btn-primary w-full py-3" > {purchaseMutation.isPending ? ( <span className="flex items-center justify-center gap-2"> <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> {t('common.loading')} </span> ) : ( t('subscription.dailyPurchase.activate', {`,
  },
  {
    name: 'отложено #84: кнопки cashera/hot в суточном блоке',
    from: `{casheraPurchaseButton} {payhotPurchaseEnabled && !useCustomTraffic && ( <PayHotPurchaseButton tariffId={tariff.id} subscriptionId={payhotSubscriptionId} methods={payhotMethods} periodDays={ isDaily ? 1 : useCustomDays ? customDays : selectedTariffPeriod?.days } deviceLimit={recurrentDeviceLimit} disabled={purchaseMutation.isPending || quoteBlocked || !deviceInputValid} /> )} {cispayPurchaseEnabled && !tariff.is_daily && !useCustomTraffic && ( <CisPayPurchaseButton tariffId={tariff.id} subscriptionId={cispaySubscriptionId} periodDays={useCustomDays ? customDays : selectedTariffPeriod?.days} deviceLimit={recurrentDeviceLimit} disabled={purchaseMutation.isPending || quoteBlocked} /> )}`,
    to: '',
  },
  {
    name: '#71: своя сетка сроков заменена общим компонентом PeriodOptionList',
    from: `className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3"> {tariff.periods.map((period) => { const promoPeriod = applyPromoDiscount( period.price_kopeks, period.original_price_kopeks, ); const displayDiscount = promoPeriod.percent; const displayOriginal = promoPeriod.original; const displayPrice = promoPeriod.price; const displayPerMonth = getMonthlyPriceKopeks(displayPrice, period.days); const isSelectedPeriod = selectedTariffPeriod?.days === period.days && !useCustomDays; return ( <button key={period.days} onClick={() => { setSelectedTariffPeriod(period); setUseCustomDays(false); }} className={\`relative rounded-xl p-4 text-left transition-all \${ period.is_highlighted ? \`\${bestValueFrame(isSelectedPeriod)} \${isSelectedPeriod ? 'bg-accent-500/10' : 'bg-dark-800/50'}\` : isSelectedPeriod ? 'border border-accent-500 bg-accent-500/10' : 'border border-dark-700/50 bg-dark-800/50 hover:border-dark-600' }\`} > {period.is_highlighted && <BestValueBadge className="mb-2" />} {displayDiscount != null && displayDiscount > 0 && ( <div className={\`absolute -right-2 -top-2 rounded-full px-2 py-0.5 text-xs font-medium text-white \${ promoPeriod.isPromoGroup ? 'bg-success-500' : 'bg-warning-500' }\`} > -{displayDiscount}% </div> )} <div className="text-lg font-semibold text-dark-100">{period.label}</div> <div className="flex flex-wrap items-center gap-x-2"> <span className="whitespace-nowrap font-medium text-accent-400"> {formatPrice(displayPrice)} </span> {displayOriginal && displayOriginal > displayPrice && ( <span className="whitespace-nowrap text-sm text-dark-500 line-through"> {formatPrice(displayOriginal)} </span> )} </div> {displayPerMonth !== null && ( <div className="mt-1 text-xs text-dark-500"> {formatPrice(displayPerMonth)}/{t('subscription.month')} </div> )} </button> ); })} </div> )} {tariff.periods.length === 0 && !useCustomDays && !(tariff.custom_days_enabled && customDayUnitPrice`,
    to: `className="mb-4"> <PeriodOptionList options={tariff.periods.map((period) => { const promoPeriod = applyPromoDiscount( period.price_kopeks, period.original_price_kopeks, ); return { days: period.days, priceKopeks: promoPeriod.price, originalPriceKopeks: promoPeriod.original, discountPercent: promoPeriod.percent ?? 0, missingKopeks: null, }; })} selectedDays={useCustomDays ? null : (selectedTariffPeriod?.days ?? null)} onSelect={(days) => { const picked = tariff.periods.find((period) => period.days === days); if (picked) setSelectedTariffPeriod(picked); setUseCustomDays(false); }} /> </div> )} {tariff.periods.length === 0 && !useCustomDays && !(tariff.custom_days_enabled && (tariff.price_per_day_kopeks ?? 0)`,
  },
  {
    name: 'отложено #83: поле цены пользовательских дней',
    from: `customDayUnitPrice > 0 && (`,
    to: `(tariff.price_per_day_kopeks ?? 0) > 0 && (`,
  },
  {
    name: 'отложено #83: разметка слайдера пользовательских дней',
    from: `className="min-w-0 flex-1 accent-accent-500" /> <input type="number"`,
    to: `className="flex-1 accent-accent-500" /> <input type="number"`,
  },
  {
    name: 'отложено #83: разметка поля и суммы пользовательских дней',
    from: `bg-dark-900/50 px-3 py-2 text-center tabular-nums text-dark-100 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20" /> </div> {(() => { const { price: basePrice, original: existingOriginal } = customDaysPrice( tariff, customDays, ); const promoCustom = applyPromoDiscount(basePrice, existingOriginal); return ( <div className="flex flex-wrap justify-between gap-x-3 text-sm"> <span className="text-dark-400"> {t('subscription.days', { count: customDays })} ×{' '} <span className="whitespace-nowrap"> {formatPrice(customDayUnitPrice)} {t('subscription.customDays.perDay')} </span> {tariff.extra_devices_count > 0 && ( <span className="block"> + {t('subscription.extraDevices')} ({tariff.extra_devices_count}) </span> )} </span> <div className="flex items-center gap-2 whitespace-nowrap">`,
    to: `bg-dark-700 px-3 py-2 text-center text-dark-100" /> </div> {(() => { const basePrice = customDays * (tariff.price_per_day_kopeks ?? 0); const existingOriginal = tariff.original_price_per_day_kopeks && tariff.original_price_per_day_kopeks > (tariff.price_per_day_kopeks ?? 0) ? customDays * tariff.original_price_per_day_kopeks : undefined; const promoCustom = applyPromoDiscount(basePrice, existingOriginal); return ( <div className="flex justify-between text-sm"> <span className="text-dark-400"> {t('subscription.days', { count: customDays })} ×{' '} {formatPrice(tariff.price_per_day_kopeks ?? 0)}/ {t('subscription.customDays.perDay')} </span> <div className="flex items-center gap-2">`,
  },
  {
    name: 'отложено #84: managed-трафик в подписи объёма',
    from: `tariffTrafficLabel(tariff.traffic_limit_gb, t), })} </div> )} {useCustomTraffic && ( <div className="space-y-3"> <div className="flex items-center gap-3"> <input type="range" min={tariff.min_traffic_gb ?? 1} max={tariff.max_traffic_gb ?? 1000} value={customTrafficGb} onChange={(e) => setCustomTrafficGb(parseInt(e.target.value))} className="min-w-0 flex-1 accent-accent-500" /> <div className="flex shrink-0`,
    to: `tariff.traffic_limit_label, })} </div> )} {useCustomTraffic && ( <div className="space-y-3"> <div className="flex items-center gap-4"> <input type="range" min={tariff.min_traffic_gb ?? 1} max={tariff.max_traffic_gb ?? 1000} value={customTrafficGb} onChange={(e) => setCustomTrafficGb(parseInt(e.target.value))} className="flex-1 accent-accent-500" /> <div className="flex`,
  },
  {
    name: 'отложено #84: разметка поля трафика',
    from: `bg-dark-900/50 px-3 py-2 text-center tabular-nums text-dark-100 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20" /> <span className="text-dark-400">{t('common.units.gb')}</span> </div> </div> <div className="flex flex-wrap justify-between gap-x-3 text-sm"> <span className="text-dark-400"> {customTrafficGb} {t('common.units.gb')} ×{' '} <span className="whitespace-nowrap"> {formatPrice(tariff.traffic_price_per_gb_kopeks ?? 0)}/ {t('common.units.gb')} </span> </span> <span className="whitespace-nowrap font-medium`,
    to: `bg-dark-700 px-3 py-2 text-center text-dark-100" /> <span className="text-dark-400">{t('common.units.gb')}</span> </div> </div> <div className="flex justify-between text-sm"> <span className="text-dark-400"> {customTrafficGb} {t('common.units.gb')} ×{' '} {formatPrice(tariff.traffic_price_per_gb_kopeks ?? 0)}/ {t('common.units.gb')} </span> <span className="font-medium`,
  },
  {
    name: 'отложено #83: серверный котир для цены дня и пользовательских дней',
    from: `customQuote = customDaysPrice(tariff, customDays); const basePeriodPrice = useCustomDays ? customQuote.price : selectedTariffPeriod?.price_kopeks || 0; const existingPeriodOriginal = useCustomDays ? customQuote.original`,
    to: `basePeriodPrice = useCustomDays ? customDays * (tariff.price_per_day_kopeks ?? 0) : selectedTariffPeriod?.price_kopeks || 0; const existingPeriodOriginal = useCustomDays ? tariff.original_price_per_day_kopeks && tariff.original_price_per_day_kopeks > (tariff.price_per_day_kopeks ?? 0) ? customDays * tariff.original_price_per_day_kopeks : undefined`,
  },
  {
    name: 'отложено #83: сумма и старая цена из котира',
    from: `deviceQuote?.total_kopeks ?? promoPeriod.price + trafficPrice; const originalTotal = deviceQuote ? deviceQuote.discount_kopeks > 0 ? deviceQuote.total_kopeks + deviceQuote.discount_kopeks : null : promoPeriod.original ? promoPeriod.original + trafficPrice : null; return ( <> {devicePreviewEnabled ? ( <div data-testid="tariff-price-breakdown" className="mb-4 space-y-2 text-sm text-dark-300" aria-busy={quoteBlocked} > <div className="flex justify-between gap-3"> <span>{t('subscription.baseTariff')}</span> <span> <PurchasePrice loading={quoteBlocked}> {formatPrice(deviceQuote?.tariff_cost_kopeks ?? basePeriodPrice)} </PurchasePrice> </span> </div> {(tariff.device_price_kopeks != null || deviceQuote?.device_selection.selectable) && ( <div className="flex justify-between gap-3"> <span> {t('subscription.extraDevices')} ( {deviceQuote ? deviceQuote.device_selection.effective_limit - deviceQuote.device_selection.included_limit : 0} ) </span> <span> <PurchasePrice loading={quoteBlocked} >{\`+\${formatPrice(deviceQuote?.devices_cost_kopeks ?? 0)}\`}</PurchasePrice> </span> </div> )} {tariff.custom_traffic_enabled && ( <div className="flex justify-between gap-3"> <span>{t('subscription.traffic')}</span> <span> <PurchasePrice loading={quoteBlocked} >{\`+\${formatPrice(deviceQuote?.traffic_cost_kopeks ?? 0)}\`}</PurchasePrice> </span> </div> )} </div> ) : ( <div className="mb-4 space-y-2"> {useCustomDays ? ( <div className="flex flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.stepPeriod')}:{' '} {t('subscription.days', { count: customDays })} </span> <div className="flex items-center gap-2 whitespace-nowrap">`,
    to: `promoPeriod.price + trafficPrice; const originalTotal = promoPeriod.original ? promoPeriod.original + trafficPrice : null; return ( <> <div className="mb-4 space-y-2"> {useCustomDays ? ( <div className="flex justify-between text-sm text-dark-300"> <span> {t('subscription.stepPeriod')}:{' '} {t('subscription.days', { count: customDays })} </span> <div className="flex items-center gap-2">`,
  },
  {
    name: 'отложено #83: строка срока в сводке',
    from: `flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.baseTariff')}: {selectedTariffPeriod.label} </span> <span> {formatPrice(selectedTariffPeriod.base_tariff_price_kopeks)} </span> </div> <div className="flex flex-wrap justify-between gap-x-3`,
    to: `justify-between text-sm text-dark-300"> <span> {t('subscription.baseTariff')}:{' '} {periodLabel(selectedTariffPeriod.days)} </span> <span> {formatPrice(selectedTariffPeriod.base_tariff_price_kopeks)} </span> </div> <div className="flex justify-between`,
  },
  {
    name: 'отложено #83: строка устройств в сводке',
    from: `flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.summary.period', { label: selectedTariffPeriod.label, })} </span> <div className="flex items-center gap-2 whitespace-nowrap">`,
    to: `justify-between text-sm text-dark-300"> <span> {t('subscription.summary.period', { label: periodLabel(selectedTariffPeriod.days), })} </span> <div className="flex items-center gap-2">`,
  },
  {
    name: 'отложено #84: строка трафика в сводке',
    from: `flex-wrap justify-between gap-x-3 text-sm text-dark-300"> <span> {t('subscription.summary.traffic', { gb: customTrafficGb })} </span> <span>+{formatPrice(trafficPrice)}</span> </div> )} </div> )} {!devicePreviewEnabled && promoPeriod.percent`,
    to: `justify-between text-sm text-dark-300"> <span>{t('subscription.summary.traffic', { gb: customTrafficGb })}</span> <span>+{formatPrice(trafficPrice)}</span> </div> )} </div> {promoPeriod.percent`,
  },
  {
    name: 'отложено #83: итог с дисконтом из котира',
    from: `border-t border-dark-700/50 pt-3"> <div className="flex items-center justify-between gap-3"> <span className="font-medium text-dark-100">{t('subscription.total')}</span> <span data-testid="tariff-purchase-total" aria-busy={quoteBlocked} className="inline-block whitespace-nowrap text-2xl font-bold tabular-nums text-accent-400" > <PurchasePrice loading={quoteBlocked}> {formatPrice(totalPrice)} </PurchasePrice> </span> </div> <div className="flex min-h-5 items-center justify-between gap-3 text-xs leading-5 text-dark-400"> <span role="status" className="sr-only"> {quoteBlocked ? t('common.loading') : null} </span> <span className="ms-auto line-through"> {originalTotal ? ( <PurchasePrice loading={quoteBlocked}> {formatPrice(originalTotal)} </PurchasePrice> ) : null} </span> </div> </div> <button onClick={() => purchaseMutation.mutate()} disabled={ purchaseMutation.isPending || (quoteBlocked && !retryUncertainCheckout) || !deviceInputValid }`,
    to: `flex items-center justify-between border-t border-dark-700/50 pt-2"> <span className="font-medium text-dark-100">{t('subscription.total')}</span> <div className="text-right"> <span className="text-2xl font-bold text-accent-400"> {formatPrice(totalPrice)} </span> {originalTotal && ( <div className="text-sm text-dark-500 line-through"> {formatPrice(originalTotal)} </div> )} </div> </div> <button onClick={() => purchaseMutation.mutate()} disabled={purchaseMutation.isPending}`,
  },
  {
    name: 'отложено #84: кнопки cashera/hot в панели покупки',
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

describe('форма покупки — апстрим v1.83.0 ровно с перечисленными расхождениями (#71 + отсрочки #83/#84)', () => {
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
