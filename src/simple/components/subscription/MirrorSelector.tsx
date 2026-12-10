import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/primitives/Popover';
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandEmpty,
} from '@/components/primitives/Command';
import { ChevronIcon, CheckIcon } from '@/components/icons';
import type { SubscriptionMirrorSelection } from '@/hooks/useSubscriptionMirror';

/**
 * Селектор зеркал подписки для простого режима (задача #82).
 *
 * ⚠️ Это КОПИЯ апстримного `src/components/connection/MirrorSelector.tsx`
 * (задача #82), а не новый компонент: апстримный оригинал остаётся
 * экспертному режиму нетронутым, а простой слой не может импортировать
 * `src/components/**` вне открытых каталогов — `connection/` открытым не
 * является, а расширять гейт границ ради него запрещено распоряжением.
 *
 * ⚠️ Строки читаются из апстримного неймспейса `translation` через `t()`, как в
 * оригинале, и это не oversight, а требование канона («Локали»,
 * upstreamLocalesDrift.test.ts): `subscription.mirrors.*` — апстримные строки
 * v1.81+, они уже лежат в `src/locales/{ru,en,fa,zh}.json`. Переноса нашей
 * правки здесь нет (тексты экранов не менялись), а дубль той же строки в
 * `src/simple/locales/` канон запрещает: одноимённые ключи заводятся ровно ради
 * РАЗНЫХ текстов, и сторож покраснит совпадение. Так же, как остальной простой
 * слой, страница читает унаследованные строки через `t('subscription.…')`.
 *
 * Разметка, классы и поведение совпадают с оригиналом дословно: дизайн менять
 * нельзя. Сторож расхождения — `mirrorSelectorCopy.test.ts`: он читает
 * апстримный файл текстом и требует, чтобы несущие ветки (гейт пустого списка,
 * состав `options`, `select(option.id || null)`, порог поиска, галка) остались
 * и в копии — апстрим может поправить оригинал молча, со сборкой зелёной.
 */
export function MirrorSelector({ selection }: { selection: SubscriptionMirrorSelection }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!selection.mirrors.length) return null;
  const options = [{ id: '', label: t('subscription.mirrors.primary') }, ...selection.mirrors];
  const label = options.find((option) => option.id === (selection.selectedId ?? ''))?.label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="btn-ghost inline-flex max-w-full items-center gap-1 px-2 py-1 text-xs text-dark-400"
          aria-label={t('subscription.mirrors.choose', { label })}
        >
          <span className="truncate">{label}</span>
          <ChevronIcon className="h-3 w-3 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-[calc(100vw-2rem)] p-1">
        <Command label={t('subscription.mirrors.title')}>
          {options.length > 8 && (
            <CommandInput
              placeholder={t('subscription.mirrors.search')}
              aria-label={t('subscription.mirrors.search')}
            />
          )}
          <CommandList>
            <CommandEmpty>{t('subscription.mirrors.empty')}</CommandEmpty>
            {options.map((option) => (
              <CommandItem
                tabIndex={0}
                key={option.id}
                value={option.id || 'primary'}
                keywords={[option.label]}
                onSelect={() => {
                  selection.select(option.id || null);
                  setOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.id === (selection.selectedId ?? '') && <CheckIcon className="h-4 w-4" />}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
