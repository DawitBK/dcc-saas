'use client';

import {
  NETWORK_PROOFS,
  type EngineAllowanceDto,
  type EngineNetworkDto,
  type NetworkFeatures,
} from '@dcc/contracts';
import { ErrorBox } from '@/components/error-box';
import { DataGrid, type GridColumn, type GridFilter } from '@/components/kit/data-grid';
import { StatusChip } from '@/components/status-chip';
import { EmptyBlock, Skeletons } from '@/components/work/parts';
import { formatDay } from '@/lib/format';
import { useApiData } from '@/lib/use-api';

const TEXT = {
  heading: 'Networks DCC can publish to',
  body: 'Every network DCC knows, whether its developer app is set up in the engine, how many channels are connected, and what DCC can do for it afterwards. When a developer app arrives, its values go into the engine settings; the network then shows as ready here and can be connected in the engine.',
  loadError: 'The networks could not be loaded',
  caption: 'Networks, their developer apps and what DCC can do for each',
  columns: {
    network: 'Network',
    app: 'Developer app',
    channels: 'Channels',
    linked: 'Accounts linked',
    proven: 'DCC may publish',
    can: 'What DCC can do',
  },
  filters: { app: 'Developer app' },
  ready: 'Ready to connect',
  needsApp: 'Developer app needed',
  notReported: 'Not reported by this engine',
  readyHint: 'The app is set up in the engine. Connect the network there.',
  notReportedHint:
    'This engine does not say whether the app is set up. Connect the network in the engine to find out.',
  missing: 'Still to set in the engine',
  redirect: 'Tell the network to send people back to',
  linkedOf: (linked: number, registered: number) => `${linked} of ${registered}`,
  noRegistered: 'No account registered',
  provenYes: (day: string) => `Yes, proven ${day}`,
  provenOff: 'Proven, not switched on here',
  provenNo: 'Not yet proven',
  provenNone: 'Practice only',
  yes: 'Yes',
  no: 'No',
  empty: 'No networks',
  details: 'Details',
  reportedHeading: 'As the engine reports it for a connected channel',
};

const FEATURES: { key: keyof NetworkFeatures; label: string }[] = [
  { key: 'schedule', label: 'Schedule' },
  { key: 'comments', label: 'Read comments' },
  { key: 'directMessages', label: 'Read messages' },
  { key: 'hideComment', label: 'Hide a comment' },
  { key: 'deleteComment', label: 'Delete a comment' },
  { key: 'blockPerson', label: 'Block a person' },
  { key: 'removePost', label: 'Take a post down' },
  { key: 'analytics', label: 'Analytics' },
];

const REPORTED: { key: keyof NonNullable<EngineNetworkDto['reported']>; label: string }[] = [
  { key: 'comments', label: 'Comments' },
  { key: 'directMessages', label: 'Direct messages' },
  { key: 'hideComment', label: 'Hide a comment' },
  { key: 'deleteComment', label: 'Delete a comment' },
  { key: 'blockAuthor', label: 'Block a person' },
  { key: 'removePost', label: 'Take a post down' },
];

const allowanceText = (a: EngineAllowanceDto) =>
  a.supported ? (a.note ? `${TEXT.yes}. ${a.note}` : TEXT.yes) : `${TEXT.no}. ${a.reason}`;

const READINESS = {
  ready: { label: TEXT.ready, tone: 'green' as const },
  needs_app: { label: TEXT.needsApp, tone: 'amber' as const },
  not_reported: { label: TEXT.notReported, tone: 'gray' as const },
};

/** The server's own list (DCC_ENGINE_PROVEN_NETWORKS): a network that is not on it is refused, whatever the engine can do. */
const provenState = (row: EngineNetworkDto): { label: string; tone: 'green' | 'amber' | 'gray' } =>
  row.proven === null
    ? { label: TEXT.provenNone, tone: 'gray' }
    : row.proven
      ? {
          label: TEXT.provenYes(formatDay(NETWORK_PROOFS[row.platform]?.provenOn)),
          tone: 'green',
        }
      : NETWORK_PROOFS[row.platform]
        ? { label: TEXT.provenOff, tone: 'amber' }
        : { label: TEXT.provenNo, tone: 'amber' };

/**
 * `GET /engine/networks`: the plug-in page for developer apps. Everything the registry says DCC can do per network, next to whether the engine
 * has that network's developer app and what it reports the network allows. Nothing here is a secret: only names of what is missing.
 */
export function EngineNetworks({ consoleUrl }: { consoleUrl: string | null }) {
  const networks = useApiData<EngineNetworkDto[]>('/engine/networks');
  const rows = networks.data ?? [];

  const columns: GridColumn<EngineNetworkDto>[] = [
    {
      id: 'network',
      header: TEXT.columns.network,
      sortValue: (row) => row.label,
      cell: (row) => <strong>{row.label}</strong>,
    },
    {
      id: 'app',
      header: TEXT.columns.app,
      sortValue: (row) => row.readiness,
      exportValue: (row) => READINESS[row.readiness].label,
      cell: (row) => {
        const state = READINESS[row.readiness];
        const missing = [...new Set(row.providers.flatMap((p) => p.missing))];
        return (
          <>
            <StatusChip label={state.label} tone={state.tone} />
            {row.readiness === 'needs_app' && (
              <small className="hint" style={{ display: 'block' }}>
                {TEXT.missing}: {missing.join(', ')}
              </small>
            )}
          </>
        );
      },
    },
    {
      id: 'proven',
      header: TEXT.columns.proven,
      sortValue: (row) => (row.proven ? 0 : 1),
      exportValue: (row) => provenState(row).label,
      cell: (row) => <StatusChip {...provenState(row)} />,
    },
    {
      id: 'channels',
      header: TEXT.columns.channels,
      sortValue: (row) => row.channels,
      cell: (row) => row.channels,
    },
    {
      id: 'linked',
      header: TEXT.columns.linked,
      sortValue: (row) => row.linkedAccounts,
      exportValue: (row) => TEXT.linkedOf(row.linkedAccounts, row.registeredAccounts),
      cell: (row) =>
        row.registeredAccounts === 0 ? (
          <small className="hint">{TEXT.noRegistered}</small>
        ) : (
          TEXT.linkedOf(row.linkedAccounts, row.registeredAccounts)
        ),
    },
    {
      id: 'can',
      header: TEXT.columns.can,
      sortValue: (row) => FEATURES.filter((f) => row.features[f.key]).length,
      exportValue: (row) =>
        FEATURES.filter((f) => row.features[f.key])
          .map((f) => f.label)
          .join(', '),
      cell: (row) => (
        <details>
          <summary>
            {FEATURES.filter((f) => row.features[f.key])
              .map((f) => f.label)
              .join(', ') || TEXT.no}
          </summary>
          <ul className="plain-list">
            {FEATURES.map((f) => (
              <li key={f.key}>
                {f.label}: {row.features[f.key] ? TEXT.yes : TEXT.no}
              </li>
            ))}
          </ul>
          {row.readiness === 'ready' && <p className="hint">{TEXT.readyHint}</p>}
          {row.readiness === 'not_reported' && <p className="hint">{TEXT.notReportedHint}</p>}
          {row.providers.map((p) => (
            <p key={p.identifier} className="hint">
              <strong>{p.label}.</strong> {TEXT.redirect}{' '}
              <code>{`${consoleUrl ?? ''}${p.redirectPath}`}</code>
              {p.note ? ` ${p.note}` : ''}
            </p>
          ))}
          {row.reported && (
            <>
              <p className="hint">
                <strong>{TEXT.reportedHeading}</strong>
              </p>
              <ul className="plain-list">
                {REPORTED.map((item) => (
                  <li key={item.key}>
                    {item.label}: {allowanceText(row.reported![item.key])}
                  </li>
                ))}
              </ul>
            </>
          )}
        </details>
      ),
    },
  ];

  const filters: GridFilter<EngineNetworkDto>[] = [
    {
      id: 'app',
      label: TEXT.filters.app,
      options: (Object.keys(READINESS) as (keyof typeof READINESS)[]).map((value) => ({
        value,
        label: READINESS[value].label,
      })),
      test: (row, value) => row.readiness === value,
    },
  ];

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>{TEXT.heading}</h2>
          <p>{TEXT.body}</p>
        </div>
      </div>
      <ErrorBox error={networks.error} title={TEXT.loadError} loading />
      {networks.loading && !networks.data ? (
        <Skeletons />
      ) : (
        <DataGrid
          caption={TEXT.caption}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.platform}
          searchText={(row) => `${row.label} ${row.platform}`}
          filters={filters}
          exportName="engine-networks"
          defaultSort={{ id: 'network', direction: 'asc' }}
          empty={<EmptyBlock title={TEXT.empty} />}
        />
      )}
    </section>
  );
}
