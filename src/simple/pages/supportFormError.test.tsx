// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * formError простой поддержки не переезжает между формами (задача #81, блокер
 * ревью #1: 409 создания тикета показывался в форме ответа).
 *
 * Механизм унаследован у апстрима v1.82 (`src/pages/Support.tsx:368,426,467,
 * 568,643`): ОДНО состояние ошибки на обе формы и его сброс при открытии
 * формы создания, выборе тикета, отправке и отмене. Тест проходит сценарии
 * кликами и проверяет DOM, а не пересказ кода.
 */

const ticketsApi = vi.hoisted(() => ({
  getTickets: vi.fn(),
  getTicket: vi.fn(),
  createTicket: vi.fn(),
  addMessage: vi.fn(),
  uploadMedia: vi.fn(),
}));
vi.mock('@/api/tickets', () => ({ ticketsApi }));
vi.mock('@/api/info', () => ({
  infoApi: { getSupportConfig: vi.fn(() => Promise.resolve({ tickets_enabled: true })) },
}));
vi.mock('@/utils/rateLimit', () => ({
  checkRateLimit: () => true,
  getRateLimitResetTime: () => 0,
  RATE_LIMIT_KEYS: { TICKET_CREATE: 'c', TICKET_REPLY: 'r' },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'ru', changeLanguage: () => Promise.resolve() },
  }),
  Trans: ({ children }: { children?: unknown }) => children ?? null,
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

import { PlatformProvider } from '@/platform/PlatformProvider';
import { SimpleSupport } from './Support';

const axios409 = Object.assign(new Error('conflict'), {
  isAxiosError: true,
  response: { status: 409, data: { detail: 'You already have an open ticket' } },
});
const axios500 = Object.assign(new Error('boom'), {
  isAxiosError: true,
  response: { status: 500, data: {} },
});

function showSupport() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <PlatformProvider>
        <MemoryRouter>
          <SimpleSupport />
        </MemoryRouter>
      </PlatformProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  ticketsApi.getTickets.mockResolvedValue({
    items: [
      {
        id: 1,
        title: 'Тикет1',
        status: 'open',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ],
    total: 1,
    page: 1,
    per_page: 20,
    total_pages: 1,
  });
  ticketsApi.getTicket.mockResolvedValue({
    id: 1,
    title: 'Тикет1',
    status: 'open',
    messages: [
      {
        id: 11,
        is_from_admin: false,
        created_at: '2026-12-01T00:00:00Z',
        message_text: 'привет',
      },
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('formError не переезжает между формами (#81)', () => {
  it('409 создания виден в форме создания', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios409);
    fireEvent.click(await screen.findByText('support.newTicket'));
    fireEvent.change(screen.getByLabelText('support.subject'), { target: { value: 'Тема' } });
    fireEvent.change(screen.getByLabelText('support.message'), { target: { value: 'Тело' } });
    fireEvent.click(screen.getByText('support.send'));
    expect(await screen.findByText('support.errors.alreadyOpenTicket')).toBeTruthy();
  });

  it('выбор тикета сбрасывает ошибку создания — в форме ответа её нет', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios409);
    fireEvent.click(await screen.findByText('support.newTicket'));
    fireEvent.change(screen.getByLabelText('support.subject'), { target: { value: 'Тема' } });
    fireEvent.change(screen.getByLabelText('support.message'), { target: { value: 'Тело' } });
    fireEvent.click(screen.getByText('support.send'));
    await screen.findByText('support.errors.alreadyOpenTicket');
    fireEvent.click(screen.getByText('Тикет1'));
    await waitFor(() => expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull());
    // форма ответа открыта (есть textarea) — ошибки создания в DOM нет
    fireEvent.change(screen.getByPlaceholderText('support.replyPlaceholder'), {
      target: { value: 'ответ' },
    });
    expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull();
    expect(screen.queryByText('support.errors.createFailed')).toBeNull();
  });

  it('повторная отправка очищает прошлую ошибку до ответа бэка', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios500);
    fireEvent.click(await screen.findByText('support.newTicket'));
    fireEvent.change(screen.getByLabelText('support.subject'), { target: { value: 'Тема' } });
    fireEvent.change(screen.getByLabelText('support.message'), { target: { value: 'Тело' } });
    fireEvent.click(screen.getByText('support.send'));
    await screen.findByText('support.errors.createFailed');
    // submit сбрасывает formError до ответа — на время второго запроса чисто
    fireEvent.click(screen.getByText('support.send'));
    expect(screen.queryByText('support.errors.createFailed')).toBeNull();
  });

  it('отмена формы убирает и форму, и ошибку', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios409);
    fireEvent.click(await screen.findByText('support.newTicket'));
    fireEvent.change(screen.getByLabelText('support.subject'), { target: { value: 'Тема' } });
    fireEvent.change(screen.getByLabelText('support.message'), { target: { value: 'Тело' } });
    fireEvent.click(screen.getByText('support.send'));
    await screen.findByText('support.errors.alreadyOpenTicket');
    fireEvent.click(screen.getByText('common.cancel'));
    expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull();
    expect(screen.queryByText('support.createTicket')).toBeNull();
  });
});
