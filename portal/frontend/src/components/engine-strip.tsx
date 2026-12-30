'use client';

import type { EngineNetworkDto, EngineStatusDto } from '@dcc/contracts';
import { ErrorBox } from '@/components/error-box';
import { Fact } from '@/components/kit/parts';
import { SectionPanel } from '@/components/section-panel';
import { StatusChip } from '@/components/status-chip';
import { useApiData } from '@/lib/use-api';
import { useWorkspace } from '@/lib/workspace';
import { provenShort } from '@/lib/engine-proof';

const TEXT = {
  title: 'Publishing engine',
  subtitle: 'What carries out the posts DCC has approved, and how ready each network is.',
  open: 'Open Publishing engine →',
  engine: 'Engine',
  proven: 'Checked on a real network',
  provenYes: 'Yes',
  provenNo: 'Not yet',
  networks: 'Networks ready to connect',
  needApp: 'Networks needing a developer app',
  channels: 'Channels connected',
  unlinked: 'Accounts not linked',
  notReported: 'This engine does not report developer apps (practice or stock engine).',
  needsAppHint: (names: string) => `Developer app still to set up in the engine for: ${names}.`,
  live: 'Live',
  practice: 'Practice engine',
};

/**
 * The engine on the home screen: `GET /engine/status` and `GET /engine/networks` (account.read). Shows that the engine is there, what it is, how many
 * networks are ready, which still need a developer app, and how many registered accounts have no channel. The detail is the Publishing engine screen.
 */
export function EngineStrip() {
  const { go } = useWorkspace();
  const status = useApiData<EngineStatusDto>('/engine/status');
  const networks = useApiData<EngineNetworkDto[]>('/engine/networks');
  const list = networks.data ?? [];
  const ready = list.filter((n) => n.readiness === 'ready').length;
  const needsApp = list.filter((n) => n.readiness === 'needs_app');
  const reported = list.some((n) => n.readiness !== 'not_reported');
  const channels = list.reduce((sum, n) => sum + n.channels, 0);
  const unlinked = list.reduce((sum, n) => sum + (n.registeredAccounts - n.linkedAccounts), 0);

  return (
    <SectionPanel
      title={TEXT.title}
      subtitle={TEXT.subtitle}
      action={
        <button className="text-link" onClick={() => go('engine')}>
          {TEXT.open}
        </button>
      }
    >
      <ErrorBox error={status.error ?? networks.error} loading />
      {status.data && networks.data && (
        <>
          <div className="kit-facts">
            <Fact label={TEXT.engine} value={status.data.provider} />
            <Fact
              label={TEXT.proven}
              value={
                status.data.verification === 'verified'
                  ? TEXT.provenYes
                  : (provenShort(status.data) ?? TEXT.provenNo)
              }
            />
            <Fact
              label={TEXT.networks}
              value={reported ? `${ready} of ${list.length}` : `${list.length}`}
            />
            <Fact label={TEXT.channels} value={channels} />
            <Fact label={TEXT.unlinked} value={unlinked} />
          </div>
          {needsApp.length > 0 && (
            <p className="hint" style={{ marginTop: 10 }}>
              <StatusChip label={TEXT.needApp} tone="amber" />{' '}
              {TEXT.needsAppHint(needsApp.map((n) => n.label).join(', '))}
            </p>
          )}
          {!reported && <p className="hint">{TEXT.notReported}</p>}
        </>
      )}
    </SectionPanel>
  );
}
