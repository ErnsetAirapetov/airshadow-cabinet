import { uiLocale } from '@/utils/uiLocale';
import { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { subscriptionApi } from '@/api/subscription';
import { useAuthStore } from '@/store/auth';
import { useSubscriptionMirror } from '@/hooks/useSubscriptionMirror';
import { DEVICE_ALIAS_MAX_LENGTH } from '@/constants/devices';
import { WebBackButton } from '../components/WebBackButton';
import { useDestructiveConfirm } from '@/platform/hooks/useNativeDialog';
import TrafficProgressBar from '../components/dashboard/TrafficProgressBar';
import { resolveTrafficValueKind } from '../components/dashboard/trafficView';
import { hasUnknownManagedTraffic } from '@/utils/trafficAccounting';
import ManagedTrafficSummary from '../components/subscription/ManagedTrafficSummary';
import { useTrafficZone } from '@/hooks/useTrafficZone';
import { formatTraffic } from '@/utils/formatTraffic';
import { getGlassColors } from '@/utils/glassTheme';
import { copyToClipboard } from '@/utils/clipboard';
import { useTheme } from '@/hooks/useTheme';
import InsufficientBalancePrompt from '../components/InsufficientBalancePrompt';
import { useCurrency } from '@/hooks/useCurrency';
import { useCloseOnSuccessNotification } from '@/store/successNotification';
import PurchaseCTAButton from '../components/subscription/PurchaseCTAButton';
import {
  CopyIcon,
  CheckIcon,
  PauseIcon,
  CalendarIcon,
  RefreshIcon,
  DownloadIcon,
  TrashIcon,
  ClockIcon,
  ArrowPathIcon,
  PhoneIcon,
  XIcon,
  PencilIcon,
  WarningIcon,
} from '@/components/icons';
import { useHaptic, usePlatform } from '@/platform';
import { resolveConnectionUrlForUi } from '@/utils/connectionLink';
import { getErrorMessage, getInsufficientBalanceError } from '@/utils/subscriptionHelpers';
import { safeLocal } from '@/utils/safeStorage';
import { openPaymentUrl } from '@/utils/openPaymentUrl';
import { useToast } from '@/components/Toast';
import {
  isSbpFeatureDisabledError,
  sbpIntervalLabelKey,
  sbpUiState,
  type SbpUiState,
} from '@/utils/sbpRecurring';
import {
  isLavaFeatureDisabledError,
  lavaPeriodLabelKey,
  lavaUiState,
  type LavaUiState,
} from '@/utils/lavaRecurring';
import {
  isCountdownUrgent,
  resolveAdditionalOptions,
  resolveCountdownDisplay,
  resolveCountdownTickMs,
  resolveSubscriptionCardActions,
  resolveSubscriptionInfoRowLayout,
} from './subscriptionState';
import { ConnectDeviceButton } from '../components/subscription/ConnectDeviceButton';
import { MirrorSelector } from '../components/subscription/MirrorSelector';
import { ExpiredSubscriptionAction } from '../components/subscription/ExpiredSubscriptionAction';
import { PAGE_RENEW_LABEL_KEY } from '../components/subscription/expiredAction';
import { TariffChangeOption } from '../components/subscription/TariffChangeOption';
import { DeviceTopupSheet } from '../components/subscription/sheets/DeviceTopupSheet';
import { DeviceReductionSheet } from '../components/subscription/sheets/DeviceReductionSheet';
import { TrafficTopupSheet } from '../components/subscription/sheets/TrafficTopupSheet';
import { ServerManagementSheet } from '../components/subscription/sheets/ServerManagementSheet';

/**
 * Изолированный счётчик — тик не перерисовывает страницу целиком.
 *
 * ⚠️ Единицы и период тика решает `subscriptionState`, здесь только разметка
 * (задача #59). Правило владельца: остаток НЕ МЕНЬШЕ суток — печатаем ТОЛЬКО дни
 * (ровно 24 часа — это уже «1 дн.»), и посекундного тика в этом состоянии нет
 * вовсе. Формулировка «больше суток» здесь неверна и границу сдвигает: сама
 * граница живёт в `resolveCountdownDisplay`, а описание рядом с ней — прямое
 * приглашение «починить» правильный код.
 */
const CountdownTimer = memo(function CountdownTimer({
  endDate,
  isActive,
  glassColors: g,
  className,
}: {
  endDate: string;
  isActive: boolean;
  glassColors: ReturnType<typeof getGlassColors>;
  className?: string;
}) {
  const { t } = useTranslation();
  const [remainingMs, setRemainingMs] = useState(() =>
    Math.max(0, new Date(endDate).getTime() - Date.now()),
  );

  const tickMs = resolveCountdownTickMs({ remainingMs, isActive });

  useEffect(() => {
    const endTime = new Date(endDate).getTime();
    const read = () => Math.max(0, endTime - Date.now());

    setRemainingMs(read());
    if (tickMs === null) return;

    // ⚠️ `tickMs` в зависимостях не случаен: пока остаток не меньше суток, период
    // минутный, а при переходе на последние сутки эффект перезапускается уже с
    // секундным. Без него открытая с вечера страница так и тикала бы раз в
    // минуту на финальных часах.
    const id = setInterval(() => setRemainingMs(read()), tickMs);
    return () => clearInterval(id);
  }, [endDate, tickMs]);

  const display = resolveCountdownDisplay({ remainingMs, isActive });
  const isExpired = display.kind === 'expired';
  const isUrgent = isCountdownUrgent(remainingMs);

  const formattedDate = new Date(endDate).toLocaleDateString(uiLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return (
    <div
      className={`h-full min-w-0 overflow-hidden rounded-[14px] p-3.5 ${className ?? ''}`}
      style={{
        background: isExpired
          ? 'rgba(255,59,92,0.06)'
          : isUrgent
            ? 'rgba(255,184,0,0.06)'
            : g.innerBg,
        border: isExpired
          ? '1px solid rgba(255,59,92,0.15)'
          : isUrgent
            ? '1px solid rgba(255,184,0,0.15)'
            : `1px solid ${g.innerBorder}`,
      }}
    >
      <div className="mb-2 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-dark-400">
        <div
          className="flex h-6 w-6 items-center justify-center rounded-[7px]"
          style={{
            background: isExpired
              ? 'rgba(255,59,92,0.1)'
              : isUrgent
                ? 'rgba(255,184,0,0.1)'
                : g.hoverBg,
          }}
        >
          <span
            style={{
              color: isExpired
                ? 'rgb(var(--color-critical-500))'
                : isUrgent
                  ? 'rgb(var(--color-urgent-400))'
                  : g.textSecondary,
            }}
          >
            <CalendarIcon className="h-[13px] w-[13px]" />
          </span>
        </div>
        {t('dashboard.remaining')}
      </div>
      {isExpired ? (
        <div
          className="text-[18px] font-bold tracking-tight"
          style={{ color: 'rgb(var(--color-critical-500))' }}
        >
          {t('subscription.expired')}
        </div>
      ) : (
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <div className="flex items-baseline gap-1 font-mono tabular-nums">
            {display.kind === 'days' ? (
              <>
                <span
                  className="text-[20px] font-bold tracking-tight"
                  style={{ color: isUrgent ? 'rgb(var(--color-urgent-400))' : g.text }}
                >
                  {display.days}
                </span>
                <span className="text-[10px] font-medium text-dark-400">
                  {t('subscription.daysShort')}
                </span>
              </>
            ) : (
              <>
                <span
                  className="text-[20px] font-bold tracking-tight"
                  style={{ color: isUrgent ? 'rgb(var(--color-urgent-400))' : g.text }}
                >
                  {String(display.hours).padStart(2, '0')}
                </span>
                <span
                  className="mx-[-1px] text-[16px] font-bold opacity-30"
                  style={{ color: isUrgent ? 'rgb(var(--color-urgent-400))' : g.text }}
                >
                  :
                </span>
                <span
                  className="text-[20px] font-bold tracking-tight"
                  style={{ color: isUrgent ? 'rgb(var(--color-urgent-400))' : g.text }}
                >
                  {String(display.minutes).padStart(2, '0')}
                </span>
                <span
                  className="mx-[-1px] text-[16px] font-bold opacity-30"
                  style={{ color: isUrgent ? 'rgb(var(--color-urgent-400))' : g.text }}
                >
                  :
                </span>
                <span
                  className="text-[20px] font-bold tracking-tight"
                  style={{ color: isUrgent ? 'rgb(var(--color-urgent-400))' : g.text }}
                >
                  {String(display.seconds).padStart(2, '0')}
                </span>
              </>
            )}
          </div>
          <div className="text-[10px] font-medium text-dark-400">
            {t('subscription.expiresAt')}: {formattedDate}
          </div>
        </div>
      )}
    </div>
  );
});

/**
 * Страница подписки простого режима.
 *
 * ⚠️ Это КОПИЯ апстримной `src/pages/Subscription.tsx` (#28), а не новый экран.
 * Задача #28 только разделяла страницы: апстримный файл вернулся к
 * `upstream/main` побайтово, а всё, что форк успел в нём накопить, — ровно две
 * правки: убранный индикатор зоны расхода (обоснование при самом месте ниже) и
 * `PurchaseCTAButton` без пропа `isMultiTariff`. Здесь они и живут.
 *
 * Ту самую «отдельную задачу» на упрощение владелец продиктовал в #59, и с тех
 * пор экран НЕ обязан совпадать с дореформенным. Что изменено по спеке владельца
 * и переделке не подлежит:
 *
 * 1. счётчик печатает только дни, пока остаток не меньше суток (ровно 24 часа —
 *    это уже «1 дн.»); часы-минуты-секунды — последние сутки, и посекундный тик
 *    живёт только там;
 * 2. счётчик и автопродление делят строку пополам на десктопе;
 * 3. блок локаций удалён целиком — имена сквадов рядовому пользователю ничего
 *    не говорят;
 * 4. кнопка подключения — сильный акцент инлайн-стилем, работающий в обеих
 *    темах, без привязки к зоне расхода трафика;
 * 5. кнопка продления (`PurchaseCTAButton`) переехала внутрь карточки, под
 *    кнопку подключения; блок ссылки уехал под пару кнопок;
 * 6. селектор зеркал подписки (#82) — копия `MirrorSelector` в
 *    `components/subscription/`, выбор и адрес ссылки через общий
 *    `@/hooks/useSubscriptionMirror`, ключи запросов подписки и ссылки
 *    доскоплены `userId` (тот же контракт, что в апстримном файле от v1.81+).
 *
 * Всё остальное на странице осталось как было — упрощать сверх спеки нельзя.
 *
 * Ветвящаяся логика (единицы счётчика, период тика, число колонок ряда, состав
 * акцента) живёт в `./subscriptionState`; разметка её только читает.
 *
 * Блоки, которые страница рендерит, лежат копиями в `src/simple/components/**`
 * по тому же правилу канона: апстримные оригиналы остаются экспертному режиму
 * нетронутыми, копии упрощаются свободно (docs/architecture/two-modes.md).
 *
 * Отличия от апстримного файла, кроме двух правок выше, — механические:
 * переписанные пути импортов и имя экспорта (`SimpleSubscription` вместо
 * `default`, как у остальных простых страниц).
 */
export function SimpleSubscription() {
  const userId = useAuthStore((state) => state.user?.id);
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { formatAmount, currencySymbol } = useCurrency();
  const navigate = useNavigate();
  const { subscriptionId: subIdParam } = useParams<{ subscriptionId?: string }>();
  const subscriptionId = subIdParam ? parseInt(subIdParam, 10) : undefined;
  const { isDark } = useTheme();
  const g = getGlassColors(isDark);
  const haptic = useHaptic();
  const { openLink, platform } = usePlatform();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const destructiveConfirm = useDestructiveConfirm();

  // Helper to format price from kopeks
  const formatPrice = (kopeks: number) =>
    kopeks === 0
      ? t('subscription.free', 'Бесплатно')
      : `${formatAmount(kopeks / 100)}\u00A0${currencySymbol}`;

  // Device/traffic topup state
  const [showDeviceTopup, setShowDeviceTopup] = useState(false);
  const [devicesToAdd, setDevicesToAdd] = useState(1);
  const [showDeviceReduction, setShowDeviceReduction] = useState(false);
  const [targetDeviceLimit, setTargetDeviceLimit] = useState<number>(1);
  const [showTrafficTopup, setShowTrafficTopup] = useState(false);
  const [selectedTrafficPackage, setSelectedTrafficPackage] = useState<number | null>(null);
  const [showServerManagement, setShowServerManagement] = useState(false);
  const [selectedServersToUpdate, setSelectedServersToUpdate] = useState<string[]>([]);

  // Traffic refresh state
  const [trafficRefreshCooldown, setTrafficRefreshCooldown] = useState(0);

  // Revoke (reissue) cooldown state
  const [revokeCooldown, setRevokeCooldown] = useState(0);
  const [trafficData, setTrafficData] = useState<{
    traffic_used_gb: number;
    traffic_used_percent: number;
    is_unlimited: boolean;
    // Поля managed-учёта v1.81+ (#84) — признак unknown и сводка остатка.
    traffic_accounting_mode?: 'legacy' | 'managed';
    traffic_remaining_gb?: number | null;
    base_traffic_remaining_gb?: number | null;
    next_traffic_refresh_at?: string | null;
  } | null>(null);

  // ⚠️ Запроса `subscriptions-list` здесь БОЛЬШЕ НЕТ, и возвращать его не надо
  // (задача #60). Он определял мультитариф, а от мультитарифных ветвлений
  // простой режим отказался целиком: «одна подписка — одна карточка», данные
  // берём из `/cabinet/subscription`, а не из списка (канон, «Состав простого
  // режима»). С этой страницей на адресе `/subscriptions` список стал ещё и
  // лишним запросом на первом экране пункта меню «Подписка».
  //
  // Что ушло вместе с ним: редирект «мультитариф без идентификатора → список»
  // (он стал бы петлёй на самого себя), тариф в заголовке вместо названия
  // страницы, возврат назад в список и удаление истёкшей подписки. Все четыре
  // ветки при одном тарифе и так никогда не срабатывали.
  const { data: subscriptionResponse, isLoading } = useQuery({
    queryKey: ['subscription', subscriptionId, userId],
    queryFn: () => subscriptionApi.getSubscription(subscriptionId),
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const { data: connectionLink, isLoading: isConnectionLinkLoading } = useQuery({
    queryKey: ['connection-link', subscriptionId, userId],
    queryFn: () => subscriptionApi.getConnectionLink(subscriptionId),
    retry: false,
    staleTime: 0,
  });

  // Extract subscription from response (null if no subscription)
  const subscription = subscriptionResponse?.subscription ?? null;
  const canonicalConnectionUrl = useMemo(
    () =>
      resolveConnectionUrlForUi({
        mode: connectionLink?.connect_mode,
        happSchemeLink: connectionLink?.happ_scheme_link,
        displayLink: connectionLink?.display_link,
        subscriptionUrl: connectionLink?.subscription_url,
        happCryptLink: connectionLink?.happ_cryptolink,
        happCryptoLink: connectionLink?.happ_crypto_link,
        happLink: connectionLink?.happ_link,
        fallbackUrl: isConnectionLinkLoading ? null : (subscription?.subscription_url ?? null),
      }),
    [
      connectionLink?.connect_mode,
      connectionLink?.display_link,
      connectionLink?.happ_cryptolink,
      connectionLink?.happ_crypto_link,
      connectionLink?.happ_link,
      connectionLink?.happ_scheme_link,
      connectionLink?.subscription_url,
      isConnectionLinkLoading,
      subscription?.subscription_url,
    ],
  );
  const shouldHideConnectionLink =
    subscription?.hide_subscription_link || connectionLink?.hide_link;

  // Зеркала подписки (#82): выбор живёт в общем хуке `@/hooks/useSubscriptionMirror`
  // (ключи `subscription-mirror:<userId>:<subscriptionId>`, только opaque ID в
  // хранилище), отображаемая ссылка — основная или выбранное зеркало. Без зеркал
  // `url` отдаёт каноническую ссылку — прежнее поведение страницы один в один.
  // Скрытая ссылка не показывается: блок ниже по-прежнему под
  // `displayedConnectionUrl && !shouldHideConnectionLink`, а при
  // `hide_subscription_link` хуку передаётся `hidden` и список зеркал пуст.
  const mirrorSelection = useSubscriptionMirror(
    connectionLink,
    canonicalConnectionUrl,
    Boolean(subscription?.hide_subscription_link),
  );
  const displayedConnectionUrl = mirrorSelection.url;

  // Traffic zone (theme-aware) — called unconditionally at top level
  const usedPercent = trafficData?.traffic_used_percent ?? subscription?.traffic_used_percent ?? 0;
  const zone = useTrafficZone(usedPercent);

  // Purchase options (needed for balance_kopeks in device/traffic/server management)
  const { data: purchaseOptions } = useQuery({
    queryKey: ['purchase-options', subscriptionId],
    queryFn: () => subscriptionApi.getPurchaseOptions(subscriptionId),
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const isTariffsMode = purchaseOptions?.sales_mode === 'tariffs';
  // Состав блока «Дополнительные опции» — чистая функция (#61). Условий в JSX
  // нет: с ними «Сменить тариф» разъехалась бы с правилом из `purchaseCta`.
  const additionalOptions = resolveAdditionalOptions(subscription ?? null, isTariffsMode);
  // ⚠️ Действия карточки — тоже чистая функция (#65): при истёкшей платной
  // подписке «Подключить устройство» не рисуется, а единственным действием
  // становится продление или пополнение. Ветка в разметке проверялась бы только
  // глазами, а спека владельца именно про видимость.
  const cardActions = resolveSubscriptionCardActions(subscription ?? null);

  // SBP (Platega) recurring auto-payment status. Polls every 8s while a
  // payment is PENDING (waiting for bank-app confirmation) so the UI flips
  // to 'active'/'past_due' without a manual refresh; stops polling otherwise.
  const sbpQuery = useQuery({
    queryKey: ['sbp-recurring', subscriptionId],
    queryFn: () => subscriptionApi.getSbpRecurring(subscriptionId),
    enabled: !!subscription && !subscription.is_trial,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === 'PENDING' ? 8000 : false),
  });
  const sbpInfo = sbpQuery.data;
  // 403 with a specific detail means the feature itself is disabled on the
  // backend — distinct from "not resolved yet" or "other error", both of
  // which must fail quiet (render nothing) rather than flash the 'off' state.
  const sbpFeatureDisabled = isSbpFeatureDisabledError(sbpQuery.error);
  const sbpUiStateValue: SbpUiState =
    sbpInfo !== undefined || sbpFeatureDisabled
      ? sbpUiState(sbpInfo, sbpFeatureDisabled)
      : 'hidden';

  const enableSbpMutation = useMutation({
    mutationFn: () => subscriptionApi.enableSbpRecurring(subscriptionId),
    onSuccess: (data) => {
      if (data.redirect_url) {
        openPaymentUrl(data.redirect_url, platform, openLink);
      }
      queryClient.invalidateQueries({ queryKey: ['sbp-recurring', subscriptionId] });
      // Backend flips autopay_enabled off when SBP auto-pay is enabled.
      queryClient.invalidateQueries({ queryKey: ['subscription', subscriptionId] });
    },
    onError: (error: unknown) => {
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data
        ?.detail;
      showToast({
        type: 'error',
        title: typeof detail === 'string' ? detail : t('subscription.sbpRecurring.enableError'),
        message: '',
        duration: 3000,
      });
    },
  });

  const cancelSbpMutation = useMutation({
    mutationFn: () => subscriptionApi.cancelSbpRecurring(subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sbp-recurring', subscriptionId] });
      queryClient.invalidateQueries({ queryKey: ['subscription', subscriptionId] });
      showToast({
        type: 'success',
        title: t('subscription.sbpRecurring.cancelled'),
        message: '',
        duration: 3000,
      });
    },
    onError: (error: unknown) => {
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data
        ?.detail;
      showToast({
        type: 'error',
        title: typeof detail === 'string' ? detail : t('subscription.sbpRecurring.cancelError'),
        message: '',
        duration: 3000,
      });
    },
  });

  const handleCancelSbp = async () => {
    const confirmed = await destructiveConfirm(
      t('subscription.sbpRecurring.confirmCancel'),
      t('subscription.sbpRecurring.cancel'),
    );
    if (!confirmed) return;
    cancelSbpMutation.mutate();
  };

  // Автопродление Lava — независимый от Platega движок с той же семантикой
  // состояний. Поллинг раз в 8с, пока привязка PENDING (ждём оплату первого
  // счёта), чтобы UI сам перешёл в active/past_due.
  const lavaQuery = useQuery({
    queryKey: ['lava-recurring', subscriptionId],
    queryFn: () => subscriptionApi.getLavaRecurring(subscriptionId),
    enabled: !!subscription && !subscription.is_trial,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === 'PENDING' ? 8000 : false),
  });
  const lavaInfo = lavaQuery.data;
  const lavaFeatureDisabled = isLavaFeatureDisabledError(lavaQuery.error);
  const lavaUiStateValue: LavaUiState =
    lavaInfo !== undefined || lavaFeatureDisabled
      ? lavaUiState(lavaInfo, lavaFeatureDisabled)
      : 'hidden';

  const enableLavaMutation = useMutation({
    mutationFn: () => subscriptionApi.enableLavaRecurring(subscriptionId),
    onSuccess: (data) => {
      if (data.redirect_url) {
        openPaymentUrl(data.redirect_url, platform, openLink);
      }
      queryClient.invalidateQueries({ queryKey: ['lava-recurring', subscriptionId] });
      // Бэкенд снимает autopay_enabled при включении рекуррента провайдера.
      queryClient.invalidateQueries({ queryKey: ['subscription', subscriptionId] });
    },
    onError: (error: unknown) => {
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data
        ?.detail;
      showToast({
        type: 'error',
        title: typeof detail === 'string' ? detail : t('subscription.lavaRecurring.enableError'),
        message: '',
        duration: 3000,
      });
    },
  });

  const cancelLavaMutation = useMutation({
    mutationFn: () => subscriptionApi.cancelLavaRecurring(subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lava-recurring', subscriptionId] });
      queryClient.invalidateQueries({ queryKey: ['subscription', subscriptionId] });
      showToast({
        type: 'success',
        title: t('subscription.lavaRecurring.cancelled'),
        message: '',
        duration: 3000,
      });
    },
    onError: (error: unknown) => {
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data
        ?.detail;
      showToast({
        type: 'error',
        title: typeof detail === 'string' ? detail : t('subscription.lavaRecurring.cancelError'),
        message: '',
        duration: 3000,
      });
    },
  });

  const handleCancelLava = async () => {
    const confirmed = await destructiveConfirm(
      t('subscription.lavaRecurring.confirmCancel'),
      t('subscription.lavaRecurring.cancel'),
    );
    if (!confirmed) return;
    cancelLavaMutation.mutate();
  };

  const autopayMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      subscriptionApi.updateAutopay(enabled, undefined, subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscription', subscriptionId] });
      queryClient.invalidateQueries({ queryKey: ['subscriptions-list'] });
      // Enabling balance-autopay cancels SBP auto-pay server-side — refresh so
      // the SBP block doesn't keep showing a now-stale 'active'/'pending' state.
      queryClient.invalidateQueries({ queryKey: ['sbp-recurring', subscriptionId] });
    },
  });

  // Devices query
  const { data: devicesData, isLoading: devicesLoading } = useQuery({
    queryKey: ['devices', subscriptionId],
    queryFn: () => subscriptionApi.getDevices(subscriptionId),
    enabled: !!subscription,
  });

  // Delete device mutation
  const deleteDeviceMutation = useMutation({
    mutationFn: (hwid: string) => subscriptionApi.deleteDevice(hwid, subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices', subscriptionId] });
    },
  });

  // Delete all devices mutation
  const deleteAllDevicesMutation = useMutation({
    mutationFn: () => subscriptionApi.deleteAllDevices(subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices', subscriptionId] });
    },
  });

  // Local device alias (rename) state. Only one device can be in edit-mode
  // at a time — `editingDeviceHwid` doubles as both the toggle and the
  // identifier of the row being edited.
  const [editingDeviceHwid, setEditingDeviceHwid] = useState<string | null>(null);
  const [editingDeviceName, setEditingDeviceName] = useState('');

  const renameDeviceMutation = useMutation({
    mutationFn: ({ hwid, name }: { hwid: string; name: string | null }) =>
      subscriptionApi.renameDevice(hwid, name, subscriptionId),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['devices', subscriptionId] });
      // Soft success-tap, like other mutations on this page.
      haptic.notification('success');
      // Не сбрасываем edit-state, если пользователь уже перешёл на другой
      // девайс пока шёл запрос — иначе теряем его новый input. Имя не чистим
      // безусловно: оно либо принадлежит уже другому девайсу (нужно сохранить),
      // либо инпут уже закрылся (значение не отображается).
      setEditingDeviceHwid((current) => (current === variables.hwid ? null : current));
    },
    onError: () => {
      haptic.notification('error');
    },
  });

  // Pause subscription mutation
  const pauseMutation = useMutation({
    mutationFn: () => subscriptionApi.togglePause(subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscription', subscriptionId] });
      queryClient.invalidateQueries({ queryKey: ['subscriptions-list'] });
      queryClient.invalidateQueries({ queryKey: ['balance'] });
    },
  });

  // Auto-close all modals/forms when success notification appears
  const handleCloseAllModals = useCallback(() => {
    setShowDeviceTopup(false);
    setShowDeviceReduction(false);
    setShowTrafficTopup(false);
    setShowServerManagement(false);
  }, []);
  useCloseOnSuccessNotification(handleCloseAllModals);

  // (device price + purchase moved into <DeviceTopupSheet>)
  // (device reduction info + mutation moved into <DeviceReductionSheet>)

  // (traffic packages + purchase moved into <TrafficTopupSheet>)
  // (countries query + update mutation moved into <ServerManagementSheet>)

  // Traffic refresh mutation
  const refreshTrafficMutation = useMutation({
    mutationFn: () => subscriptionApi.refreshTraffic(subscriptionId),
    onSuccess: (data) => {
      setTrafficData({
        traffic_used_gb: data.traffic_used_gb,
        traffic_used_percent: data.traffic_used_percent,
        is_unlimited: data.is_unlimited,
        traffic_accounting_mode: data.traffic_accounting_mode,
        traffic_remaining_gb: data.traffic_remaining_gb,
        base_traffic_remaining_gb: data.base_traffic_remaining_gb,
        next_traffic_refresh_at: data.next_traffic_refresh_at,
      });
      safeLocal.setItem(`traffic_refresh_ts_${subscriptionId ?? 'default'}`, Date.now().toString());
      if (data.rate_limited && data.retry_after_seconds) {
        setTrafficRefreshCooldown(data.retry_after_seconds);
      } else {
        setTrafficRefreshCooldown(30);
      }
      queryClient.invalidateQueries({ queryKey: ['subscription', subscriptionId] });
    },
    onError: (error: {
      response?: { status?: number; headers?: { get?: (key: string) => string } };
    }) => {
      if (error.response?.status === 429) {
        const retryAfter = error.response.headers?.get?.('Retry-After');
        setTrafficRefreshCooldown(retryAfter ? parseInt(retryAfter, 10) : 30);
      }
    },
  });

  // Track if we've already triggered auto-refresh this session
  const hasAutoRefreshed = useRef(false);

  // Cooldown timer for traffic refresh
  useEffect(() => {
    if (trafficRefreshCooldown <= 0) return;
    const timer = setInterval(() => {
      setTrafficRefreshCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [trafficRefreshCooldown]);

  // Initialize revoke cooldown from storage on mount
  useEffect(() => {
    const ts = safeLocal.getItem(`revoke_ts_${subscriptionId ?? 'default'}`);
    if (ts) {
      const elapsed = Math.floor((Date.now() - parseInt(ts, 10)) / 1000);
      const remaining = Math.max(0, 900 - elapsed);
      setRevokeCooldown(remaining);
    }
  }, [subscriptionId]);

  // Countdown timer for revoke cooldown
  useEffect(() => {
    if (revokeCooldown <= 0) return;
    const timer = setInterval(() => {
      setRevokeCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [revokeCooldown]);

  // Revoke (reissue) subscription mutation
  const revokeMutation = useMutation({
    mutationFn: () => subscriptionApi.revokeSubscription(subscriptionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscription'] });
      queryClient.invalidateQueries({ queryKey: ['connection-link', subscriptionId] });
      queryClient.invalidateQueries({ queryKey: ['subscriptions-list'] });
      // Remnawave resets device HWIDs on revoke — make sure the cabinet
      // re-reads the now-empty device list instead of showing the stale cache.
      queryClient.invalidateQueries({ queryKey: ['devices', subscriptionId] });
      haptic.notification('success');
      safeLocal.setItem(`revoke_ts_${subscriptionId ?? 'default'}`, Date.now().toString());
      setRevokeCooldown(900);
    },
    onError: () => {
      haptic.notification('error');
    },
  });

  // Auto-refresh traffic on mount (with 30s caching)
  useEffect(() => {
    if (!subscription) return;
    if (hasAutoRefreshed.current) return;
    hasAutoRefreshed.current = true;

    const lastRefresh = safeLocal.getItem(`traffic_refresh_ts_${subscriptionId ?? 'default'}`);
    const now = Date.now();
    const cacheMs = 30 * 1000;

    if (lastRefresh && now - parseInt(lastRefresh, 10) < cacheMs) {
      const elapsed = now - parseInt(lastRefresh, 10);
      const remaining = Math.ceil((cacheMs - elapsed) / 1000);
      if (remaining > 0) {
        setTrafficRefreshCooldown(remaining);
      }
      return;
    }

    refreshTrafficMutation.mutate();
  }, [subscription, refreshTrafficMutation, subscriptionId]);

  const copyUrl = () => {
    if (displayedConnectionUrl) {
      void copyToClipboard(displayedConnectionUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleRevoke = async () => {
    const confirmed = await destructiveConfirm(
      t('subscription.revoke.warning'),
      t('subscription.revoke.confirmBtn'),
      t('subscription.revoke.title'),
    );
    if (!confirmed) return;
    revokeMutation.mutate();
  };

  // ⚠️ Редиректа «нет идентификатора → уйти на /subscriptions» здесь БОЛЬШЕ НЕТ,
  // и заводить его заново нельзя (задача #60): страница зарегистрирована на этом
  // самом адресе, так что шов вернул бы её же — и так до бесконечности. Без
  // идентификатора показываем текущую подписку: `getSubscription(undefined)`
  // отдаёт её. Сторож петли — в `src/simple/routes.test.tsx`.
  if (isLoading) {
    return (
      <div className="flex min-h-64 items-center justify-center">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-accent-500 border-t-transparent" />
      </div>
    );
  }

  if (!subscription && subscriptionId) {
    return (
      <div className="mx-auto max-w-lg p-4 text-center">
        <div className="mb-4 text-4xl">😕</div>
        <h2 className="mb-2 text-xl font-bold text-dark-50">
          {t('subscription.notFound', 'Подписка не найдена')}
        </h2>
        <p className="mb-4 text-sm text-dark-50/60">
          {t('subscription.notFoundDesc', 'Возможно, подписка была удалена или не существует')}
        </p>
        {/* ⚠️ Петли здесь нет, хотя адрес тот же (проверено по задаче #60): эта
            ветка требует идентификатор в адресе, а `/subscriptions` рисует ту же
            страницу БЕЗ него — то есть текущую подписку, и «не найдена» второй раз
            не возникает. */}
        <button
          onClick={() => navigate('/subscriptions')}
          className="rounded-xl bg-accent-500 px-6 py-2.5 text-sm font-medium text-on-accent"
        >
          {t('subscription.backToList', 'Мои подписки')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page title */}
      <div className="flex items-center gap-3">
        {/* ⚠️ Назад — всегда на главную. Мультитарифная ветка «назад в список»
            вела бы на `/subscriptions`, где теперь стоит эта же страница: кнопка
            возврата с неё же на неё (задача #60). */}
        <WebBackButton to="/" />
        <h1 className="text-2xl font-bold text-dark-50 sm:text-3xl">{t('subscription.title')}</h1>
      </div>

      {/* Current Subscription */}
      {subscription ? (
        (() => {
          const usedGb = trafficData?.traffic_used_gb ?? subscription.traffic_used_gb;
          const isUnlimited =
            (trafficData?.is_unlimited ?? false) || subscription.traffic_limit_gb === 0;
          // ⚠️ Unknown managed (#84): признак — из общей `hasUnknownManagedTraffic`,
          // своей копии правила нет. Legacy ему не бывает (режим не `managed`),
          // поэтому прежние ветки страницы не меняются.
          const unknownTraffic = hasUnknownManagedTraffic(subscription, trafficData);
          const trafficValueKind = resolveTrafficValueKind({ unknownTraffic, isUnlimited });
          const connectedDevices = devicesData?.total ?? 0;
          return (
            <div
              className="relative overflow-hidden rounded-3xl lg:backdrop-blur-xl"
              style={{
                background: g.cardBg,
                border: subscription.is_trial
                  ? '1px solid rgba(var(--color-accent-400), 0.15)'
                  : isDark
                    ? `1px solid ${g.cardBorder}`
                    : `1px solid ${zone.mainHex}25`,
                boxShadow: isDark
                  ? g.shadow
                  : `0 2px 16px ${zone.mainHex}12, 0 0 0 1px ${zone.mainHex}08`,
                padding: '28px 28px 24px',
              }}
            >
              {/* Decorative ambient radial + trial shimmer border were
                  removed: they carried no information, leaked zone/accent
                  hue into pure decoration (violates DESIGN.md
                  Tunable-but-Scarce + Status-Hue Lockout rules), and the
                  same chrome was distilled out of SubscriptionCardActive
                  earlier in this branch. Trial state is conveyed by the
                  header badge. */}

              {/* ─── Header ─── */}
              <div className="mb-6 flex items-start justify-between">
                <div>
                  {/* Индикатор зоны расхода убран целиком — и слово, и точка.
                      Слово («Норма» / «Умеренный» / «Высокий» / «Критический», плюс
                      «Безлимит») было третьим способом сказать то же, что «X / Y ГБ»
                      с полосой ниже, причём самым бедным: ведро без шкалы. Точка без
                      подписи не объясняет, что означает её цвет, а зона и без неё
                      красит всю карточку — рамку, полосу, точки устройств, спарклайн. */}

                  {/* Plan name */}
                  <h2 className="text-lg font-bold tracking-tight text-dark-50">
                    {subscription.tariff_name || t('subscription.currentPlan')}
                  </h2>
                </div>

                {/* Status badge */}
                <span
                  className="max-w-[55%] shrink-0 rounded-full px-3 py-1 text-center font-mono text-[10px] font-semibold uppercase tracking-wider"
                  style={{
                    background: subscription.is_active
                      ? `${zone.mainHex}15`
                      : subscription.is_limited
                        ? 'rgba(255,184,0,0.12)'
                        : 'rgba(255,59,92,0.12)',
                    border: subscription.is_active
                      ? `1px solid ${zone.mainHex}30`
                      : subscription.is_limited
                        ? '1px solid rgba(255,184,0,0.25)'
                        : '1px solid rgba(255,59,92,0.25)',
                    color: subscription.is_active
                      ? zone.mainHex
                      : subscription.is_limited
                        ? 'rgb(var(--color-urgent-400))'
                        : 'rgb(var(--color-critical-500))',
                  }}
                >
                  {subscription.is_active
                    ? subscription.is_trial
                      ? t('subscription.trialStatus')
                      : t('subscription.active')
                    : subscription.is_limited
                      ? t('subscription.trafficLimited')
                      : subscription.status === 'disabled'
                        ? t('subscription.pause.suspended')
                        : t('subscription.expired')}
                </span>
              </div>

              {/* ─── Traffic Limited Banner ─── */}
              {subscription.is_limited && (
                <div
                  className="mb-6 rounded-[14px] p-4"
                  style={{
                    background:
                      'linear-gradient(135deg, rgba(255,184,0,0.08), rgba(255,184,0,0.03))',
                    border: '1px solid rgba(255,184,0,0.2)',
                  }}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[10px]"
                      style={{ background: 'rgba(255,184,0,0.12)' }}
                    >
                      <WarningIcon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-sm font-semibold"
                        style={{ color: 'rgb(var(--color-urgent-400))' }}
                      >
                        {t('subscription.trafficLimitedTitle')}
                      </p>
                      <p className="mt-1 text-xs text-dark-400">
                        {t('subscription.trafficLimitedDescription')}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* ─── Trial Info Banner ─── */}
              {subscription.is_trial && subscription.is_active && (
                <div
                  className="mb-6 rounded-[14px] p-4"
                  style={{
                    background:
                      'linear-gradient(135deg, rgba(var(--color-accent-400), 0.08), rgba(var(--color-accent-400), 0.03))',
                    border: '1px solid rgba(var(--color-accent-400), 0.12)',
                  }}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[10px]"
                      style={{ background: 'rgba(var(--color-accent-400), 0.12)' }}
                    >
                      <ClockIcon className="h-4 w-4" />
                    </div>
                    <div className="flex-1">
                      <div
                        className="text-sm font-semibold"
                        style={{ color: 'rgb(var(--color-accent-400))' }}
                      >
                        {t('subscription.trialInfo.title')}
                      </div>
                      <div className="mt-1 text-[12px] text-dark-400">
                        {t('subscription.trialInfo.description')}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-4">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="font-mono text-[12px] font-semibold"
                            style={{ color: 'rgb(var(--color-accent-400))' }}
                          >
                            {subscription.days_left > 0
                              ? t('subscription.days', { count: subscription.days_left })
                              : `${subscription.hours_left}${t('subscription.hours')} ${subscription.minutes_left}${t('subscription.minutes')}`}
                          </span>
                          <span className="text-[11px] text-dark-400">
                            {t('subscription.trialInfo.remaining')}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="font-mono text-[12px] font-semibold"
                            style={{ color: 'rgb(var(--color-accent-400))' }}
                          >
                            {subscription.traffic_limit_gb || '∞'} {t('common.units.gb')}
                          </span>
                          <span className="text-[11px] text-dark-400">
                            {t('subscription.traffic')}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="font-mono text-[12px] font-semibold"
                            style={{ color: 'rgb(var(--color-accent-400))' }}
                          >
                            {subscription.device_limit === 0 ? '∞' : subscription.device_limit}
                          </span>
                          <span className="text-[11px] text-dark-400">
                            {t('subscription.devices')}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ─── Traffic Progress ─── */}
              <div className="mb-6">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-dark-400">
                    {t('subscription.traffic')}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-dark-400">
                      {/* Прочерк для unknown managed проверяется первым (#84):
                          иначе «без данных» выглядело бы безлимитом. */}
                      {trafficValueKind === 'unknown'
                        ? '—'
                        : trafficValueKind === 'unlimited'
                          ? formatTraffic(usedGb)
                          : `${formatTraffic(usedGb)} / ${formatTraffic(subscription.traffic_limit_gb)}`}
                    </span>
                    <button
                      onClick={() => refreshTrafficMutation.mutate()}
                      disabled={refreshTrafficMutation.isPending || trafficRefreshCooldown > 0}
                      className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium text-dark-400 transition-colors hover:bg-dark-50/[0.05] hover:text-dark-50/50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshIcon
                        className="h-3 w-3"
                        spinning={refreshTrafficMutation.isPending}
                      />
                      {trafficRefreshCooldown > 0
                        ? `${trafficRefreshCooldown}s`
                        : t('common.refresh')}
                    </button>
                  </div>
                </div>
                {subscription.traffic_reset_mode &&
                  subscription.traffic_reset_mode !== 'NO_RESET' && (
                    <div className="mb-2 text-[10px] text-dark-400">
                      {t(`subscription.trafficReset.${subscription.traffic_reset_mode}`)}
                    </div>
                  )}
                <TrafficProgressBar
                  usedGb={usedGb}
                  limitGb={subscription.traffic_limit_gb}
                  percent={usedPercent}
                  isUnlimited={isUnlimited}
                  unknownTraffic={unknownTraffic}
                  compact
                />
                {/* Сводка managed-трафика (#84): у legacy не рисует ничего. */}
                <ManagedTrafficSummary subscription={subscription} refreshed={trafficData} />
              </div>

              {/* ─── Connect Device Button ───
                   Главное действие экрана. Общий компонент с карточкой на
                   главной (#61): до него копий было две, и после #59 они
                   разошлись — акцент достался только этой. Различия мест вызова
                   пропами: здесь это внешний отступ, атрибута онбординга нет.

                   ⚠️ При истёкшей подписке кнопки нет вовсе (#65): подключаться
                   к мёртвой подписке бессмысленно, а после #61 это самая громкая
                   кнопка экрана. Условие считает `resolveSubscriptionCardActions`,
                   разметка его только читает. */}
              {cardActions.connectDevice && (
                <ConnectDeviceButton
                  subscription={subscription}
                  connectedDevices={connectedDevices}
                  className="mb-3"
                />
              )}

              {/* ─── Действие истёкшей подписки ───
                   ⚠️ Единственная кнопка экрана в этом состоянии: «Продлить
                   подписку», если денег хватает, «Пополнить баланс», если нет
                   (спека владельца #65 — «так уже есть на главной, механизм и
                   кнопки можно взять оттуда»). Блок ОБЩИЙ с карточкой главной,
                   второй копии нет: копии расходятся молча, со сборкой зелёной
                   (урок #61). `PurchaseCTAButton` ниже в этом состоянии не
                   рисует ничего — набор действий у истёкшей пуст. */}
              {cardActions.expiredAction && (
                <ExpiredSubscriptionAction
                  subscription={subscription}
                  renewLabelKey={PAGE_RENEW_LABEL_KEY}
                  className="mb-5"
                />
              )}

              {/* ─── Renewal CTA ───
                   Пара к кнопке подключения: сначала подключить, под ней продлить
                   (спека владельца #59). Компонент сам решает, что рисовать:
                   акцентное продление плюс второстепенную «Сменить тариф». Раньше
                   он стоял СНАРУЖИ карточки, под ней.

                   ⚠️ Отступ — пропом, а не обёрткой (#65): у истёкшей подписки
                   действий нет, компонент возвращает `null`, и обёртка осталась
                   бы пустой дырой на экране. */}
              <PurchaseCTAButton subscription={subscription} className="mb-5" />

              {/* ─── Subscription URL ─── */}
              {displayedConnectionUrl && !shouldHideConnectionLink && (
                <div className="mb-5 flex flex-wrap gap-2">
                  <MirrorSelector selection={mirrorSelection} />
                  <code
                    className="block min-w-0 flex-1 truncate whitespace-nowrap rounded-[10px] px-3 py-2 font-mono text-[11px] text-dark-400"
                    style={{
                      background: g.codeBg,
                      border: `1px solid ${g.codeBorder}`,
                    }}
                    title={displayedConnectionUrl}
                  >
                    {displayedConnectionUrl}
                  </code>
                  <button
                    onClick={copyUrl}
                    className="flex h-auto items-center rounded-[10px] px-3 transition-colors duration-300"
                    style={{
                      background: copied ? 'rgba(var(--color-accent-400), 0.12)' : g.innerBorder,
                      border: copied
                        ? '1px solid rgba(var(--color-accent-400), 0.2)'
                        : `1px solid ${g.trackBg}`,
                      color: copied ? 'rgb(var(--color-accent-400))' : g.textMuted,
                    }}
                    aria-label={t('subscription.copyLink')}
                    title={t('subscription.copyLink')}
                  >
                    {copied ? <CheckIcon /> : <CopyIcon />}
                  </button>
                </div>
              )}

              {/* ─── Countdown + Autopay row ───
                   Пополам на десктопе, две строки на мобилке (спека владельца #59).

                   ⚠️ Блок автопродления УСЛОВНЫЙ: его нет у триальной и у суточной
                   подписки. Поэтому число колонок считает
                   `resolveSubscriptionInfoRowLayout`, а не литерал в разметке — с
                   безусловным `lg:grid-cols-2` правая половина строки осталась бы
                   пустой дырой ровно в этих двух состояниях.

                   ⚠️ Блок локаций отсюда удалён целиком, вместе с заголовком:
                   имена сквадов (`Default-Squad`) рядовому пользователю ничего не
                   говорят (решение владельца #59). Вместе с ним ушли импорты
                   `getFlagEmoji` и `Twemoji` — других потребителей на странице нет. */}
              {(() => {
                const hasAutopay = !subscription.is_trial && !subscription.is_daily;
                const infoRow = resolveSubscriptionInfoRowLayout(hasAutopay);

                return (
                  <div className={`mb-5 ${infoRow.row}`}>
                    <CountdownTimer
                      endDate={subscription.end_date}
                      isActive={subscription.is_active || subscription.is_limited}
                      glassColors={g}
                      className={infoRow.countdown}
                    />

                    {infoRow.autopay !== null && (
                      <div
                        className={`flex h-full items-center justify-between rounded-[14px] p-3.5 ${infoRow.autopay}`}
                        style={{
                          background: g.innerBg,
                          border: `1px solid ${g.innerBorder}`,
                        }}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-dark-50">
                            {t('subscription.autoRenewal')}
                          </div>
                          <div className="mt-0.5 text-[11px] text-dark-400">
                            {t('subscription.daysBeforeExpiry', {
                              count: subscription.autopay_days_before,
                            })}
                          </div>
                        </div>
                        <button
                          onClick={() => autopayMutation.mutate(!subscription.autopay_enabled)}
                          disabled={autopayMutation.isPending}
                          role="switch"
                          aria-checked={subscription.autopay_enabled}
                          aria-label={t('subscription.autopay', 'Auto-payment')}
                          className="relative h-7 w-[52px] shrink-0 rounded-full transition-colors duration-300"
                          style={{
                            background: subscription.autopay_enabled ? zone.mainHex : g.textGhost,
                          }}
                        >
                          {/* translateX (compositor) instead of left (layout-thrash).
                              Resting position pinned at left:3px; on toggles a 23px
                              slide on the GPU. */}
                          <span
                            className="absolute left-[3px] top-[3px] h-[22px] w-[22px] rounded-full bg-white transition-transform duration-300"
                            style={{
                              transform: subscription.autopay_enabled
                                ? 'translateX(23px)'
                                : 'translateX(0)',
                              boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                            }}
                          />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* ─── Purchased Traffic Packages ─── */}
              {subscription.traffic_purchases && subscription.traffic_purchases.length > 0 && (
                <div className="mb-5">
                  <div className="mb-2 text-[10px] font-medium uppercase tracking-wider text-dark-400">
                    {t('subscription.purchasedTraffic')}
                  </div>
                  <div className="space-y-2">
                    {subscription.traffic_purchases.map((purchase) => (
                      <div
                        key={purchase.id}
                        className="rounded-[12px] p-3"
                        style={{
                          background: g.innerBg,
                          border: `1px solid ${g.innerBorder}`,
                        }}
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div
                              className="flex h-7 w-7 items-center justify-center rounded-[8px]"
                              style={{ background: `${zone.mainHex}12`, color: zone.mainHex }}
                            >
                              <DownloadIcon className="h-3.5 w-3.5" />
                            </div>
                            <span className="text-sm font-semibold text-dark-50">
                              {purchase.traffic_gb} {t('common.units.gb')}
                            </span>
                          </div>
                          <div className="text-right">
                            <div
                              className="text-[11px] font-medium"
                              style={{
                                color: purchase.days_remaining === 0 ? '#FF6B35' : g.textSecondary,
                              }}
                            >
                              {purchase.days_remaining === 0
                                ? t('subscription.expired')
                                : t('subscription.days', { count: purchase.days_remaining })}
                            </div>
                            <div className="mt-0.5 font-mono text-[9px] text-dark-400">
                              {t('subscription.accounting.packageExpires')}:{' '}
                              {new Date(purchase.expires_at).toLocaleDateString(uiLocale(), {
                                day: '2-digit',
                                month: '2-digit',
                                year: 'numeric',
                              })}
                            </div>
                          </div>
                        </div>
                        {/* Остаток пакета по managed-контракту v1.81+ (#84): строка
                            печатается только в managed и только когда остаток —
                            конечное число >= 0; «нет данных» не рисуется ни
                            нулём, ни прочерком. То же gating-правило — в
                            апстримном `Subscription.tsx` (сторож:
                            `trafficView.test.ts`). */}
                        {subscription.traffic_accounting_mode === 'managed' &&
                          typeof purchase.remaining_gb === 'number' &&
                          Number.isFinite(purchase.remaining_gb) &&
                          purchase.remaining_gb >= 0 && (
                            <p className="mb-2 text-sm tabular-nums text-dark-300">
                              {t('subscription.accounting.packageRemaining', {
                                amount: formatTraffic(purchase.remaining_gb),
                              })}
                            </p>
                          )}
                        <div
                          className="relative h-1.5 overflow-hidden rounded-full"
                          style={{ background: g.trackBg }}
                        >
                          <div
                            className="absolute inset-0 origin-left rounded-full bg-accent-500 transition-transform duration-500"
                            style={{
                              transform: `scaleX(${purchase.progress_percent / 100})`,
                            }}
                          />
                        </div>
                        <div className="mt-1 flex justify-between font-mono text-[9px] text-dark-400">
                          <span>
                            {new Date(purchase.created_at).toLocaleDateString(uiLocale())}
                          </span>
                          <span>
                            {new Date(purchase.expires_at).toLocaleDateString(uiLocale())}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ─── SBP Recurring Auto-payment ───
                   Sibling of the autopay toggle above, guarded ONLY by
                   is_trial + uiState — daily-tariff subscriptions must see
                   this block too (backend supports a day-interval charge). */}
              {!subscription.is_trial && sbpUiStateValue !== 'hidden' && (
                <div
                  className="mt-3 rounded-[14px] p-3.5"
                  style={{
                    background: g.innerBg,
                    border: `1px solid ${g.innerBorder}`,
                  }}
                >
                  {/* Заголовок и статус слева, компактное действие справа —
                      зеркально соседнему тогглу «Автопродление». На мобиле
                      кнопка падает вниз на всю ширину (w-full sm:w-auto). */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-dark-50">
                        {t('subscription.sbpRecurring.title')}
                      </div>

                      {sbpUiStateValue === 'off' && (
                        <div className="mt-0.5 text-[11px] text-dark-400">
                          {t('subscription.sbpRecurring.autopayHint')}
                        </div>
                      )}
                      {sbpUiStateValue === 'pending' && (
                        <div className="mt-0.5 text-[11px] text-dark-400">
                          {t('subscription.sbpRecurring.statusPending')}
                        </div>
                      )}
                      {sbpUiStateValue === 'active' && sbpInfo && (
                        <>
                          <div className="mt-0.5 text-[11px] text-dark-400">
                            {t('subscription.sbpRecurring.amountPerInterval', {
                              amount: formatAmount((sbpInfo.amount_kopeks ?? 0) / 100),
                              interval: t(sbpIntervalLabelKey(sbpInfo.interval)),
                            })}
                          </div>
                          {sbpInfo.next_charge_at && (
                            <div className="mt-0.5 text-[11px] text-dark-400">
                              {t('subscription.sbpRecurring.nextCharge', {
                                date: new Date(sbpInfo.next_charge_at).toLocaleDateString(
                                  uiLocale(),
                                  {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                  },
                                ),
                              })}
                            </div>
                          )}
                        </>
                      )}
                      {sbpUiStateValue === 'past_due' && (
                        <div className="mt-0.5 text-[11px] font-medium text-warning-400">
                          {t('subscription.sbpRecurring.statusPastDue')}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                      {sbpUiStateValue === 'off' && (
                        <button
                          onClick={() => enableSbpMutation.mutate()}
                          disabled={enableSbpMutation.isPending}
                          className="w-full whitespace-nowrap rounded-xl bg-accent-500 px-5 py-2.5 text-sm font-medium text-on-accent transition-opacity disabled:opacity-50 sm:w-auto"
                        >
                          {enableSbpMutation.isPending ? (
                            <span className="mx-auto block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                          ) : (
                            t('subscription.sbpRecurring.connect')
                          )}
                        </button>
                      )}

                      {sbpUiStateValue === 'pending' && (
                        <>
                          {sbpInfo?.redirect_url && (
                            <button
                              onClick={() => {
                                if (sbpInfo.redirect_url) {
                                  openPaymentUrl(sbpInfo.redirect_url, platform, openLink);
                                }
                              }}
                              className="w-full whitespace-nowrap rounded-xl bg-accent-500 px-5 py-2.5 text-sm font-medium text-on-accent transition-opacity sm:w-auto"
                            >
                              {t('subscription.sbpRecurring.confirmInBank')}
                            </button>
                          )}
                          <button
                            onClick={handleCancelSbp}
                            disabled={cancelSbpMutation.isPending}
                            className="text-[11px] font-medium transition-colors disabled:opacity-50 sm:text-right"
                            style={{ color: 'rgb(var(--color-critical-500))' }}
                          >
                            {t('subscription.sbpRecurring.cancel')}
                          </button>
                        </>
                      )}

                      {(sbpUiStateValue === 'active' || sbpUiStateValue === 'past_due') && (
                        <button
                          onClick={handleCancelSbp}
                          disabled={cancelSbpMutation.isPending}
                          className="w-full whitespace-nowrap rounded-xl border border-error-500/30 bg-error-500/10 px-5 py-2.5 text-sm font-medium text-error-400 transition-colors hover:bg-error-500/20 disabled:opacity-50 sm:w-auto"
                        >
                          {t('subscription.sbpRecurring.cancel')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ─── Автопродление Lava ───
                   Независимый от Platega движок: сиблинг того же тоггла, те же
                   состояния. Период задан продуктом в кабинете Lava и приезжает
                   числом дней, поэтому подпись строится из charge_days. */}
              {!subscription.is_trial && lavaUiStateValue !== 'hidden' && (
                <div
                  className="mt-3 rounded-[14px] p-3.5"
                  style={{
                    background: g.innerBg,
                    border: `1px solid ${g.innerBorder}`,
                  }}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-dark-50">
                        {t('subscription.lavaRecurring.title')}
                      </div>

                      {lavaUiStateValue === 'off' && (
                        <div className="mt-0.5 text-[11px] text-dark-400">
                          {t('subscription.lavaRecurring.autopayHint')}
                        </div>
                      )}
                      {lavaUiStateValue === 'pending' && (
                        <div className="mt-0.5 text-[11px] text-dark-400">
                          {t('subscription.lavaRecurring.statusPending')}
                        </div>
                      )}
                      {lavaUiStateValue === 'active' && lavaInfo && (
                        <>
                          <div className="mt-0.5 text-[11px] text-dark-400">
                            {(() => {
                              const periodKey = lavaPeriodLabelKey(lavaInfo.charge_days);
                              const amount = formatAmount((lavaInfo.amount_kopeks ?? 0) / 100);
                              return periodKey
                                ? t('subscription.lavaRecurring.amountPerPeriod', {
                                    amount,
                                    period: t(periodKey),
                                  })
                                : t('subscription.lavaRecurring.amountPerDays', {
                                    amount,
                                    days: lavaInfo.charge_days ?? 0,
                                  });
                            })()}
                          </div>
                          {lavaInfo.next_charge_at && (
                            <div className="mt-0.5 text-[11px] text-dark-400">
                              {t('subscription.lavaRecurring.nextCharge', {
                                date: new Date(lavaInfo.next_charge_at).toLocaleDateString(
                                  uiLocale(),
                                  {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                  },
                                ),
                              })}
                            </div>
                          )}
                        </>
                      )}
                      {lavaUiStateValue === 'past_due' && (
                        <div className="mt-0.5 text-[11px] font-medium text-warning-400">
                          {t('subscription.lavaRecurring.statusPastDue')}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                      {lavaUiStateValue === 'off' && (
                        <button
                          onClick={() => enableLavaMutation.mutate()}
                          disabled={enableLavaMutation.isPending}
                          className="w-full whitespace-nowrap rounded-xl bg-accent-500 px-5 py-2.5 text-sm font-medium text-on-accent transition-opacity disabled:opacity-50 sm:w-auto"
                        >
                          {enableLavaMutation.isPending ? (
                            <span className="mx-auto block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                          ) : (
                            t('subscription.lavaRecurring.connect')
                          )}
                        </button>
                      )}

                      {lavaUiStateValue === 'pending' && (
                        <>
                          {lavaInfo?.redirect_url && (
                            <button
                              onClick={() => {
                                if (lavaInfo.redirect_url) {
                                  openPaymentUrl(lavaInfo.redirect_url, platform, openLink);
                                }
                              }}
                              className="w-full whitespace-nowrap rounded-xl bg-accent-500 px-5 py-2.5 text-sm font-medium text-on-accent transition-opacity sm:w-auto"
                            >
                              {t('subscription.lavaRecurring.payFirst')}
                            </button>
                          )}
                          <button
                            onClick={handleCancelLava}
                            disabled={cancelLavaMutation.isPending}
                            className="text-[11px] font-medium transition-colors disabled:opacity-50 sm:text-right"
                            style={{ color: 'rgb(var(--color-critical-500))' }}
                          >
                            {t('subscription.lavaRecurring.cancel')}
                          </button>
                        </>
                      )}

                      {(lavaUiStateValue === 'active' || lavaUiStateValue === 'past_due') && (
                        <button
                          onClick={handleCancelLava}
                          disabled={cancelLavaMutation.isPending}
                          className="w-full whitespace-nowrap rounded-xl border border-error-500/30 bg-error-500/10 px-5 py-2.5 text-sm font-medium text-error-400 transition-colors hover:bg-error-500/20 disabled:opacity-50 sm:w-auto"
                        >
                          {t('subscription.lavaRecurring.cancel')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()
      ) : (
        <div
          className="relative overflow-hidden rounded-3xl py-12 text-center"
          style={{
            background: g.cardBg,
            border: `1px solid ${g.cardBorder}`,
            boxShadow: g.shadow,
          }}
        >
          <div
            className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl"
            style={{ background: g.hoverBg, color: g.textFaint }}
          >
            <TrashIcon className="h-8 w-8" />
          </div>
          <div className="text-sm text-dark-400">{t('subscription.noSubscription')}</div>
        </div>
      )}

      {/* Daily Subscription Pause */}
      {/* ⚠️ Блок не рисуется при истёкшей подписке (решение владельца от
          19.08.2026, #65). Условие считает `resolveSubscriptionCardActions`,
          разметка его только читает — как у двух кнопок выше.

          Довод владельца не про лишнюю кнопку рядом с продлением, а про ложь:
          строка состояния этого блока у истёкшей подписки печатает «Списания
          активны». «Возобновить» при этом не потерялось — приостановленному
          суточному тарифу его даёт общий блок действия веткой `resumeDaily`,
          тем же вызовом `togglePause`. */}
      {subscription && cardActions.dailyPause && (
        <div
          className="relative overflow-hidden rounded-3xl"
          style={{
            background: g.cardBg,
            border: `1px solid ${g.cardBorder}`,
            boxShadow: g.shadow,
            padding: '24px 28px',
          }}
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold tracking-tight text-dark-50">
                {t('subscription.pause.title')}
              </h2>
              <div className="mt-1 text-[12px] text-dark-400">
                {subscription.is_limited
                  ? t('subscription.trafficLimited')
                  : subscription.status === 'disabled'
                    ? t('subscription.pause.suspended')
                    : subscription.is_daily_paused
                      ? t('subscription.pause.paused')
                      : t('subscription.pause.active')}
              </div>
            </div>
            <button
              onClick={() => pauseMutation.mutate()}
              disabled={pauseMutation.isPending}
              className="rounded-[10px] px-4 py-2 text-sm font-semibold transition-colors duration-300"
              style={{
                background:
                  subscription.is_daily_paused || subscription.status === 'disabled'
                    ? 'rgba(var(--color-accent-400), 0.12)'
                    : 'rgba(255,184,0,0.12)',
                border:
                  subscription.is_daily_paused || subscription.status === 'disabled'
                    ? '1px solid rgba(var(--color-accent-400), 0.2)'
                    : '1px solid rgba(255,184,0,0.2)',
                color:
                  subscription.is_daily_paused || subscription.status === 'disabled'
                    ? 'rgb(var(--color-accent-400))'
                    : 'rgb(var(--color-urgent-400))',
              }}
            >
              {pauseMutation.isPending ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                </span>
              ) : subscription.is_daily_paused || subscription.status === 'disabled' ? (
                t('subscription.pause.resumeBtn')
              ) : (
                t('subscription.pause.pauseBtn')
              )}
            </button>
          </div>

          {/* Pause mutation error */}
          {pauseMutation.isError &&
            (() => {
              const balanceError = getInsufficientBalanceError(pauseMutation.error);
              if (balanceError) {
                const missingAmount = balanceError.required - balanceError.balance;
                return (
                  <div className="mt-4">
                    <InsufficientBalancePrompt
                      missingAmountKopeks={missingAmount}
                      message={t('subscription.pause.insufficientBalance')}
                      compact
                    />
                  </div>
                );
              }
              return (
                <div
                  className="mt-4 rounded-[10px] p-3 text-center text-sm"
                  style={{
                    background: 'rgba(255,59,92,0.08)',
                    border: '1px solid rgba(255,59,92,0.15)',
                    color: 'rgb(var(--color-critical-500))',
                  }}
                >
                  {getErrorMessage(pauseMutation.error)}
                </div>
              );
            })()}

          {/* Paused info or Next charge progress bar */}
          {subscription.is_daily_paused ? (
            <div
              className="mt-4 rounded-[12px] p-4"
              style={{
                background: 'rgba(255,184,0,0.06)',
                border: '1px solid rgba(255,184,0,0.12)',
              }}
            >
              <div className="flex items-start gap-3">
                <PauseIcon
                  className="h-5 w-5 shrink-0"
                  style={{ color: 'rgb(var(--color-urgent-400))' }}
                />
                <div>
                  <div
                    className="text-sm font-semibold"
                    style={{ color: 'rgb(var(--color-urgent-400))' }}
                  >
                    {t('subscription.pause.pausedInfo')}
                  </div>
                  <div className="mt-1 text-[12px] text-dark-400">
                    {t('subscription.pause.pausedDescription')}{' '}
                    {new Date(subscription.end_date).toLocaleDateString(uiLocale())} (
                    {t('subscription.pause.days', { count: subscription.days_left })})
                  </div>
                </div>
              </div>
            </div>
          ) : (
            subscription.next_daily_charge_at &&
            (() => {
              const now = new Date();
              const nextChargeStr = subscription.next_daily_charge_at.endsWith('Z')
                ? subscription.next_daily_charge_at
                : subscription.next_daily_charge_at + 'Z';
              const nextCharge = new Date(nextChargeStr);
              const totalMs = 24 * 60 * 60 * 1000;
              const remainingMs = Math.max(0, nextCharge.getTime() - now.getTime());
              const elapsedMs = totalMs - remainingMs;
              const progress = Math.min(100, (elapsedMs / totalMs) * 100);

              const hours = Math.floor(remainingMs / (1000 * 60 * 60));
              const minutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));

              return (
                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-dark-400">
                      {t('subscription.pause.nextCharge')}
                    </span>
                    <span className="font-mono text-[12px] font-semibold text-dark-50">
                      {hours > 0
                        ? `${hours}${t('subscription.pause.hours')} ${minutes}${t('subscription.pause.minutes')}`
                        : `${minutes}${t('subscription.pause.minutes')}`}
                    </span>
                  </div>
                  <div
                    className="relative h-2 overflow-hidden rounded-full"
                    style={{ background: g.trackBg }}
                  >
                    <div
                      className="absolute inset-0 origin-left rounded-full transition-transform duration-500"
                      style={{
                        transform: `scaleX(${progress / 100})`,
                        background:
                          'linear-gradient(90deg, rgb(var(--color-accent-500)), rgb(var(--color-accent-400)))',
                      }}
                    />
                  </div>
                  {subscription.daily_price_kopeks && (
                    <div className="mt-2 text-center text-[11px] text-dark-400">
                      {t('subscription.pause.willBeCharged')}:{' '}
                      {formatPrice(subscription.daily_price_kopeks)}
                    </div>
                  )}
                </div>
              );
            })()
          )}
        </div>
      )}

      {/* ⚠️ Кнопка продления переехала ВНУТРЬ карточки, под кнопку подключения
          (спека владельца #59): действия стоят парой, и продление больше не
          отрывается от подписки блоком ссылки и счётчиком.

          Здесь остался ровно один случай — подписки НЕТ. Карточки в этом
          состоянии тоже нет (вместо неё пустое состояние выше), а
          `resolveSubscriptionCta(null)` отдаёт единственное действие экрана,
          «Оформить подписку». Переезд внутрь карточки этот случай не касается,
          и лишать экран без подписки единственной кнопки он не должен. */}
      {!subscription && <PurchaseCTAButton subscription={null} />}

      {/* ⚠️ Удаление истёкшей подписки убрано вместе с мультитарифом (#60), а не
          потеряно при правке. Блок целиком стоял под `isMultiTariff`, то есть при
          одном тарифе не рисовался никогда, а его `onDeleted` уводил на
          `/subscriptions` — адрес этой же страницы. Понадобится удаление в
          простом режиме — это отдельная спека владельца, а не восстановление
          мультитарифной ветки. */}

      {/* ─── Дополнительные опции ───
           ⚠️ Условие блока переехало в `resolveAdditionalOptions` (#61). Прежнее
           «...и ненулевой лимит устройств» стало ловушкой, когда сюда переехала
           смена тарифа: `device_limit === 0` — это БЕЗЛИМИТ по устройствам, и
           такому пользователю блок не показывали вовсе. Теперь лимит устройств
           спрашивают сами устройство-зависимые пункты, а блок появляется, когда
           в нём есть хоть один пункт. Видимость прежних пунктов при этом не
           изменилась ни для кого — перебор состояний в
           `tariffChangeAccess.test.ts`. */}
      {subscription && additionalOptions.visible && (
        <div
          className="relative overflow-hidden rounded-3xl"
          style={{
            background: g.cardBg,
            border: `1px solid ${g.cardBorder}`,
            boxShadow: g.shadow,
            padding: '24px 28px',
          }}
        >
          <h2 className="mb-4 text-base font-bold tracking-tight text-dark-50">
            {t('subscription.additionalOptions.title')}
          </h2>

          {/* ⚠️ Отступы между пунктами задаёт контейнер, а не сами пункты:
                при `mt-4` на каждом кроме первого блок с единственным пунктом
                (безлимит по устройствам) получил бы лишний отступ под
                заголовком, а какой пункт окажется первым — теперь переменная. */}
          <div className="space-y-4">
            {/* Buy Devices */}
            {additionalOptions.deviceTopup && (
              <DeviceTopupSheet
                open={showDeviceTopup}
                onOpen={() => setShowDeviceTopup(true)}
                onClose={() => setShowDeviceTopup(false)}
                subscription={subscription}
                subscriptionId={subscriptionId}
                devicesToAdd={devicesToAdd}
                onDevicesToAddChange={setDevicesToAdd}
                purchaseOptions={purchaseOptions}
                isDark={isDark}
              />
            )}

            {/* Reduce Devices */}
            {additionalOptions.deviceReduction && (
              <DeviceReductionSheet
                open={showDeviceReduction}
                onOpen={() => setShowDeviceReduction(true)}
                onClose={() => setShowDeviceReduction(false)}
                subscriptionPresent={!!subscription}
                subscriptionId={subscriptionId}
                targetDeviceLimit={targetDeviceLimit}
                onTargetDeviceLimitChange={setTargetDeviceLimit}
                isDark={isDark}
              />
            )}

            {/* Buy Traffic */}
            {additionalOptions.trafficTopup && (
              <TrafficTopupSheet
                open={showTrafficTopup}
                onOpen={() => setShowTrafficTopup(true)}
                onClose={() => setShowTrafficTopup(false)}
                subscription={subscription}
                subscriptionId={subscriptionId}
                selectedTrafficPackage={selectedTrafficPackage}
                onSelectedTrafficPackageChange={setSelectedTrafficPackage}
                purchaseOptions={purchaseOptions}
                isDark={isDark}
              />
            )}

            {/* Server Management - only in classic mode */}
            {additionalOptions.serverManagement && (
              <ServerManagementSheet
                open={showServerManagement}
                onOpen={() => setShowServerManagement(true)}
                onClose={() => setShowServerManagement(false)}
                subscription={subscription}
                subscriptionId={subscriptionId}
                selectedServers={selectedServersToUpdate}
                onSelectedServersChange={setSelectedServersToUpdate}
                purchaseOptions={purchaseOptions}
                isDark={isDark}
              />
            )}

            {/* ⚠️ Сменить тариф — переехала сюда из второстепенной кнопки под
                  продлением (#61). Не шторка: ведёт на витрину тарифов, адрес
                  приходит готовым из `purchaseCta`. */}
            {additionalOptions.tariffChange && (
              <TariffChangeOption action={additionalOptions.tariffChange} isDark={isDark} />
            )}
          </div>
        </div>
      )}

      {/* Reissue Subscription — standalone block, not dependent on device_limit */}
      {subscription &&
        (subscription.is_active || subscription.is_limited) &&
        !subscription.is_trial && (
          <div
            className="relative overflow-hidden rounded-3xl"
            style={{
              background: g.cardBg,
              border: `1px solid ${g.cardBorder}`,
              boxShadow: g.shadow,
              padding: '16px 20px',
            }}
          >
            <button
              onClick={handleRevoke}
              disabled={revokeMutation.isPending || revokeCooldown > 0}
              className="w-full rounded-xl border border-warning-500/30 bg-warning-500/10 p-4 text-left transition-colors hover:bg-warning-500/20 disabled:opacity-50"
            >
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium text-warning-400">
                    {t('subscription.revoke.button')}
                  </div>
                  <div className="mt-1 text-sm text-dark-400">
                    {revokeCooldown > 0
                      ? t('subscription.revoke.cooldown', {
                          minutes: Math.floor(revokeCooldown / 60),
                          seconds: revokeCooldown % 60,
                        })
                      : t('subscription.revoke.description')}
                  </div>
                </div>
                <div className="text-warning-400">
                  {revokeMutation.isPending ? (
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-warning-400/30 border-t-amber-400" />
                  ) : (
                    <ArrowPathIcon className="h-5 w-5" />
                  )}
                </div>
              </div>
            </button>
            {revokeMutation.error && (
              <p className="mt-2 text-sm text-error-400">{getErrorMessage(revokeMutation.error)}</p>
            )}
          </div>
        )}

      {/* My Devices Section */}
      {subscription && (
        <div
          className="relative overflow-hidden rounded-3xl"
          style={{
            background: g.cardBg,
            border: `1px solid ${g.cardBorder}`,
            boxShadow: g.shadow,
            padding: '24px 28px',
          }}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold tracking-tight text-dark-50">
              {t('subscription.myDevices')}
            </h2>
            {devicesData && devicesData.devices.length > 0 && (
              <button
                onClick={async () => {
                  // Platform-aware destructive confirm: Telegram native popup
                  // in Mini App, inline panel on web. Replaces the bare
                  // browser confirm() which broke premium frame + lost
                  // haptic / theming inside Telegram.
                  const confirmed = await destructiveConfirm(
                    t('subscription.confirmDeleteAllDevices'),
                    t('subscription.deleteAllDevices'),
                    t('subscription.deleteAllDevices'),
                  );
                  if (confirmed) deleteAllDevicesMutation.mutate();
                }}
                disabled={deleteAllDevicesMutation.isPending}
                className="text-[11px] font-medium transition-colors"
                style={{ color: 'rgb(var(--color-critical-500))' }}
              >
                {t('subscription.deleteAllDevices')}
              </button>
            )}
          </div>

          {devicesLoading ? (
            <div className="flex items-center justify-center py-8">
              <div
                className="h-8 w-8 animate-spin rounded-full border-2 border-t-transparent"
                style={{
                  borderColor: 'rgb(var(--color-accent-500))',
                  borderTopColor: 'transparent',
                }}
              />
            </div>
          ) : devicesData && devicesData.devices.length > 0 ? (
            <div className="space-y-2">
              <div className="mb-2 font-mono text-[11px] text-dark-400">
                {devicesData.device_limit === 0
                  ? `${devicesData.total} · ∞`
                  : `${devicesData.total} / ${t('subscription.devices', { count: devicesData.device_limit })}`}
              </div>
              {devicesData.devices.map((device) => {
                const isEditing = editingDeviceHwid === device.hwid;
                // Display priority: user alias → device model → platform.
                const displayName =
                  (device.local_name && device.local_name.trim()) ||
                  device.device_model ||
                  device.platform;

                return (
                  <div
                    key={device.hwid}
                    className="flex items-center justify-between rounded-[12px] p-3.5"
                    style={{
                      background: g.innerBg,
                      border: `1px solid ${g.innerBorder}`,
                    }}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div
                        className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[10px]"
                        style={{ background: g.trackBg }}
                      >
                        <PhoneIcon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingDeviceName}
                            maxLength={DEVICE_ALIAS_MAX_LENGTH}
                            placeholder={device.device_model || device.platform}
                            onChange={(e) => setEditingDeviceName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const trimmed = editingDeviceName.trim();
                                renameDeviceMutation.mutate({
                                  hwid: device.hwid,
                                  name: trimmed || null,
                                });
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingDeviceHwid(null);
                                setEditingDeviceName('');
                              }
                            }}
                            className="w-full rounded-md border-none bg-transparent px-2 py-1 text-sm font-semibold text-dark-50 outline-none focus:ring-1"
                            style={{
                              background: g.trackBg,
                              boxShadow: `inset 0 0 0 1px ${g.innerBorder}`,
                            }}
                          />
                        ) : (
                          <div className="truncate text-sm font-semibold text-dark-50">
                            {displayName}
                          </div>
                        )}
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-dark-400">
                          <span className="truncate">{device.platform}</span>
                          <span className="font-mono text-dark-400">
                            {device.hwid.slice(0, 8).toUpperCase()}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-shrink-0 items-center gap-1">
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const trimmed = editingDeviceName.trim();
                              renameDeviceMutation.mutate({
                                hwid: device.hwid,
                                name: trimmed || null,
                              });
                            }}
                            disabled={renameDeviceMutation.isPending}
                            className="p-2 transition-colors"
                            style={{ color: g.textSecondary }}
                            title={t('subscription.renameDeviceSave', 'Сохранить')}
                            aria-label={t('subscription.renameDeviceSave', 'Сохранить')}
                          >
                            <CheckIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDeviceHwid(null);
                              setEditingDeviceName('');
                            }}
                            disabled={renameDeviceMutation.isPending}
                            className="p-2 transition-colors"
                            style={{ color: g.textFaint }}
                            title={t('subscription.renameDeviceCancel', 'Отмена')}
                            aria-label={t('subscription.renameDeviceCancel', 'Отмена')}
                          >
                            <XIcon className="h-4 w-4" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDeviceHwid(device.hwid);
                              setEditingDeviceName(device.local_name || '');
                            }}
                            className="p-2 transition-colors"
                            style={{ color: g.textFaint }}
                            title={t('subscription.renameDevice', 'Переименовать')}
                            aria-label={t('subscription.renameDevice', 'Переименовать')}
                          >
                            <PencilIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const confirmed = await destructiveConfirm(
                                t('subscription.confirmDeleteDevice'),
                                t('subscription.deleteDevice'),
                                t('subscription.deleteDevice'),
                              );
                              if (confirmed) deleteDeviceMutation.mutate(device.hwid);
                            }}
                            disabled={deleteDeviceMutation.isPending}
                            className="p-2 transition-colors"
                            style={{ color: g.textFaint }}
                            title={t('subscription.deleteDevice')}
                            aria-label={t('subscription.deleteDevice')}
                          >
                            <TrashIcon className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-8 text-center text-[12px] text-dark-400">
              {t('subscription.noDevices')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
