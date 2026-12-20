import type { ChainStatus } from '../../core/types';
import { hostOf } from '../format';

const LABELS: Record<ChainStatus['state'], string> = {
  unknown: 'not checked',
  connecting: 'checking',
  online: 'connected',
  degraded: 'fallback',
  offline: 'unreachable',
};

export function ConnectionBadge({ status }: { status?: ChainStatus }) {
  const state = status?.state ?? 'unknown';
  const active = status?.activeEndpoint;
  return (
    <div className={`conn conn-${state}`} title={status?.endpoints.map((e) => `${e.url}: ${e.state}${e.error ? ` (${e.error})` : ''}`).join('\n')}>
      <span className="dot" aria-hidden />
      <span className="conn-label">{LABELS[state]}</span>
      {active ? <span className="conn-host">{hostOf(active)}</span> : null}
      {status?.chainCheck === 'mismatch' ? <span className="conn-warn">wrong chain</span> : null}
    </div>
  );
}
