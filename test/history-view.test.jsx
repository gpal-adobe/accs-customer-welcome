// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ fetchHistory: vi.fn(), close: vi.fn(), ims: { imsToken: 'test-token', imsOrgId: 'test-org' } }));
vi.mock('@adobe/aio-commerce-lib-admin-ui/web', () => ({
  useIms: () => ({ data: mocks.ims }),
  useHostConnection: () => ({ actions: { close: mocks.close } }),
}));
vi.mock('../src/commerce-backend-ui-2/web-src/src/config.json', () => ({
  default: { 'welcome-admin/delivery-history': 'https://runtime.example.test/history' },
}));
vi.mock('../src/commerce-backend-ui-2/web-src/src/history-client.js', async importOriginal => ({
  ...await importOriginal(), fetchHistory: mocks.fetchHistory,
}));
import { HistoryView } from '../src/commerce-backend-ui-2/web-src/src/history-view.jsx';

function find(id = '12') {
  fireEvent.change(screen.getByLabelText('Customer entity ID'), { target: { value: id } });
  fireEvent.click(screen.getByText('Find attempts'));
}
const attempt = {
  attemptId: 'a'.repeat(64), eventAt: '2026-12-18T10:00:00.000Z',
  status: 'delivered', completedAt: '2026-12-18T10:00:01.000Z', captureId: 'capture-test',
};

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('protected history view', () => {
  it('rejects invalid IDs without a request', () => {
    render(<HistoryView />);
    find('01');
    expect(screen.getByRole('alert').textContent).toContain('positive customer entity ID');
    expect(mocks.fetchHistory).not.toHaveBeenCalled();
  });
  it('distinguishes empty from unavailable and clears stale results', async () => {
    mocks.fetchHistory.mockResolvedValueOnce({ attempts: [], nextCursor: null });
    render(<HistoryView />);
    find();
    await screen.findByText('No attempts yet.');
    mocks.fetchHistory.mockRejectedValueOnce(new Error('unavailable'));
    find('13');
    await screen.findByRole('alert');
    expect(screen.queryByText('No attempts yet.')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('unavailable');
  });
  it('preserves server ordering, pages with the cursor, and closes through the host', async () => {
    mocks.fetchHistory.mockResolvedValueOnce({ attempts: [attempt], nextCursor: 'signed-cursor' })
      .mockResolvedValueOnce({ attempts: [], nextCursor: null });
    render(<HistoryView />);
    find();
    await screen.findByText('capture-test');
    expect(mocks.fetchHistory).toHaveBeenLastCalledWith(expect.anything(), mocks.ims, '12', undefined, expect.any(AbortSignal));
    fireEvent.click(screen.getByText('Older attempts'));
    await screen.findByText('No attempts yet.');
    expect(mocks.fetchHistory).toHaveBeenLastCalledWith(expect.anything(), mocks.ims, '12', 'signed-cursor', expect.any(AbortSignal));
    fireEvent.click(screen.getByText('Close'));
    await waitFor(() => expect(mocks.close).toHaveBeenCalledOnce());
  });
  it('does not display a late result after the customer changes', async () => {
    let resolve;
    mocks.fetchHistory.mockReturnValue(new Promise(done => { resolve = done; }));
    render(<HistoryView />);
    find();
    const signal = mocks.fetchHistory.mock.calls[0][4];
    fireEvent.change(screen.getByLabelText('Customer entity ID'), { target: { value: '13' } });
    expect(signal.aborted).toBe(true);
    resolve({ attempts: [attempt], nextCursor: null });
    await waitFor(() => expect(screen.queryByText('Loading delivery history...')).toBeNull());
    expect(screen.queryByText('capture-test')).toBeNull();
  });
  it('reports a host close failure explicitly', async () => {
    mocks.close.mockRejectedValue(new Error('host unavailable'));
    render(<HistoryView />);
    fireEvent.click(screen.getByText('Close'));
    expect((await screen.findByRole('alert')).textContent).toContain('host could not close');
  });
});
