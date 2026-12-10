import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Копия апстримного `src/components/PaymentPhoneInput.tsx` (задача #84).
 *
 * ⚠️ Копия, а не импорт: `src/components/**` вне открытых каталогов за
 * границей режимов, импорт валит `npm run check:modes`. Оригинал остаётся
 * экспертному режиму нетронутым; расхождение копии сторожит
 * `paymentPhoneInputCopy.test.ts` — он читает апстримный файл текстом.
 *
 * Подсказки и подпись читаются из апстримного словаря (`balance.paymentPhone*`)
 * — это унаследованные строки, в `src/simple/locales/` они не дублируются.
 */

/**
 * Какому способу и опции нужен телефон SberPay.
 *
 * ⚠️ Правило платёжного контракта v1.83 (`616b7001`): только `payhot` +
 * опция `sberpay`. Держится в одном месте и здесь, и в апстриме; расхождение
 * ловит сторож.
 */
export function requiresPaymentPhone(method?: string | null, option?: string | null) {
  return method === 'payhot' && option === 'sberpay';
}

export function isValidPaymentPhone(phone: string) {
  return /^\+7\d{10}$/.test(phone.trim());
}

export default function PaymentPhoneInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const invalid = value.length > 0 && !isValidPaymentPhone(value);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium text-dark-400">
        {t('balance.paymentPhone')}
      </label>
      <input
        id={id}
        data-payment-phone="true"
        pattern={'\\+7[0-9]{10}'}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        required
        maxLength={32}
        dir="ltr"
        placeholder="+7XXXXXXXXXX"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid}
        aria-describedby={`${id}-help`}
        className="input w-full"
      />
      <p id={`${id}-help`} className={`text-sm ${invalid ? 'text-error-400' : 'text-dark-400'}`}>
        {t(invalid ? 'balance.paymentPhoneInvalid' : 'balance.paymentPhoneHelp')}
      </p>
    </div>
  );
}
