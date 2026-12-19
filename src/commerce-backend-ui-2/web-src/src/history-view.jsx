import React, { useEffect, useRef, useState } from 'react';
import { useHostConnection, useIms } from '@adobe/aio-commerce-lib-admin-ui/web';
import actionUrls from './config.json';
import { fetchHistory, validateCustomerId } from './history-client.js';
import './style.css';

export function HistoryView() {
  const { data: ims } = useIms();
  const { actions } = useHostConnection();
  const [id, setId] = useState('');
  const [queryId, setQueryId] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const request = useRef(null);
  const generation = useRef(0);
  useEffect(() => () => request.current?.abort(), []);

  function invalidate() {
    generation.current += 1;
    request.current?.abort();
    setResult(null);
    setLoading(false);
    setError('');
  }

  async function load(cursor) {
    invalidate();
    if (!validateCustomerId(id)) {
      setError('Enter a positive customer entity ID.');
      return;
    }
    const current = generation.current;
    const controller = new AbortController();
    request.current = controller;
    setQueryId(id);
    setLoading(true);
    try {
      const data = await fetchHistory(actionUrls['welcome-admin/delivery-history'], ims, id, cursor, controller.signal);
      if (current === generation.current) setResult(data);
    } catch {
      if (!controller.signal.aborted && current === generation.current) setError('Delivery history is unavailable. Try again or contact an administrator.');
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }

  async function close() {
    invalidate();
    try {
      if (!actions) throw new Error('host_unavailable');
      await actions.close();
    } catch {
      setError('The host could not close this view. Use the Commerce Admin navigation.');
    }
  }

  return <main>
    <h1>Welcome delivery history</h1>
    <p>Read-only synthetic lab delivery attempts. No customer details are displayed.</p>
    <form onSubmit={event => { event.preventDefault(); void load(); }}>
      <label htmlFor="customer-id">Customer entity ID</label>
      <input id="customer-id" inputMode="numeric" autoComplete="off" value={id}
        onChange={event => { invalidate(); setId(event.target.value); }} />
      <button type="submit" disabled={loading || !ims}>Find attempts</button>
    </form>
    <button type="button" onClick={() => void close()}>Close</button>
    {!ims && <p role="alert">Open this view inside Commerce Admin to authenticate.</p>}
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">Loading delivery history...</p>}
    {result && result.attempts.length === 0 && <p role="status">No attempts yet.</p>}
    {result && result.attempts.length > 0 && <div className="table-scroll"><table>
      <caption>Delivery attempts, newest first</caption>
      <thead><tr><th>Event time</th><th>Status</th><th>Completion</th><th>Capture ID</th></tr></thead>
      <tbody>{result.attempts.map(attempt => <tr key={attempt.attemptId}>
        <td>{attempt.eventAt}</td><td>{attempt.status}</td>
        <td>{attempt.completedAt ?? 'Awaiting reconciliation'}</td><td>{attempt.captureId ?? '-'}</td>
      </tr>)}</tbody>
    </table></div>}
    {result?.nextCursor && <button type="button" disabled={loading || id !== queryId}
      onClick={() => void load(result.nextCursor)}>Older attempts</button>}
  </main>;
}
