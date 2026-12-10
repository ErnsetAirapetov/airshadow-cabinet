import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Сторож копии `PaymentPhoneInput` (задача #84).
 *
 * Копия живёт в `src/simple/components/` потому, что `src/components/**` за
 * границей режимов (канон, «Границы ломают сборку»), а до переезда файла к нам
 * апстрим может менять оригинал молча: сборка зелёная, а поле телефона в
 * простом режиме ловит другой формат. Поэтому разбор ТЕКСТОМ, как у всех
 * сторожей простого режима (образец — `dashboardState.test.ts`).
 */

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

const upstream = read('src/components/PaymentPhoneInput.tsx');
const ours = read('src/simple/components/PaymentPhoneInput.tsx');

describe('разбор удался — иначе сторож сверял бы пустоту', () => {
  it('оба файла прочитаны и опознаны', () => {
    expect(upstream.length).toBeGreaterThan(500);
    expect(upstream).toContain('export default function PaymentPhoneInput(');
    expect(ours.length).toBeGreaterThan(500);
    expect(ours).toContain('export default function PaymentPhoneInput(');
  });
});

describe('копия не разошлась с апстримом (#84)', () => {
  it('формат телефона тот же', () => {
    // Разбор удался: в обоих файлах литерал есть.
    const upstreamPattern =
      /isValidPaymentPhone\(phone: string\) \{\s*return (\/[^/]+\/)\.test\(/.exec(upstream)?.[1];
    const ourPattern = /isValidPaymentPhone\(phone: string\) \{\s*return (\/[^/]+\/)\.test\(/.exec(
      ours,
    )?.[1];

    expect(upstreamPattern, 'регулярка формата в апстриме не найдена').toBeTruthy();
    expect(ourPattern, 'регулярка формата в копии не найдена').toBeTruthy();
    expect(ourPattern).toBe(upstreamPattern);
    expect(upstreamPattern).toBe('/^\\+7\\d{10}$/');
  });

  it('условие требования телефона то же (payhot + sberpay)', () => {
    expect(upstream).toContain("method === 'payhot' && option === 'sberpay'");
    expect(ours).toContain("method === 'payhot' && option === 'sberpay'");
  });

  it('атрибуты поля перенесены, а не переизобретены', () => {
    for (const literal of [
      'data-payment-phone="true"',
      "pattern={'\\\\+7[0-9]{10}'}",
      'maxLength={32}',
      'dir="ltr"',
      'placeholder="+7XXXXXXXXXX"',
    ]) {
      expect(ours, `в копии нет: ${literal}`).toContain(literal);
    }
  });

  it('подписи читаются из апстримного словаря, а не дублируются в наш (#84)', () => {
    // Канон «Локали»: унаследованные строки остаются в `src/locales/`.
    expect(ours).toContain("t('balance.paymentPhone')");
    expect(ours).toContain("'balance.paymentPhoneInvalid'");
    expect(ours).toContain("'balance.paymentPhoneHelp'");

    const simpleRu = JSON.parse(read('src/simple/locales/ru.json'));
    expect(simpleRu.balance.paymentPhone).toBeUndefined();

    // Ключи при этом живы в апстримных локалях обоих языков — иначе на экране
    // печатался бы сырой ключ.
    for (const locale of ['ru', 'en']) {
      const dict = JSON.parse(read(`src/locales/${locale}.json`));
      for (const key of ['paymentPhone', 'paymentPhoneHelp', 'paymentPhoneInvalid']) {
        expect(dict.balance[key], `${locale}: balance.${key}`).toBeTruthy();
      }
    }
  });
});
