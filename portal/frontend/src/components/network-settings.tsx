'use client';

import { useId } from 'react';
import {
  NETWORKS,
  checkPostForNetwork,
  defaultNetworkSettings,
  normalizeNetworkSettings,
  networkTextLength,
  type ContentMediaDto,
  type NetworkSettingField,
  type NetworkSettingValue,
  type SocialAccountDto,
} from '@dcc/contracts';

export type SettingsByAccount = Record<string, Record<string, NetworkSettingValue>>;
/** null = the account gets the post's text. */
export type OverridesByAccount = Record<string, string | null>;

const TEXT = {
  title: 'Settings for each network',
  intro:
    'Each network asks for things of its own. The starting values are safe choices; change what this post needs. An account can also have a shorter or different text.',
  ownText: 'Use a text of its own for this account',
  ownTextHint: (limit: number) => `Up to ${limit} characters. Leave it off to use the post’s text.`,
  problems: 'To fix before it can be sent for review',
  ok: 'Nothing found that this network would refuse.',
  notes: 'Good to know',
};

/**
 * What each chosen network asks for besides the text, drawn from the one registry of networks (`@dcc/contracts`), so the fields, the
 * limits and the sentences are exactly what the server checks. The server decides; this only helps a person get it right the first time.
 */
export function NetworkSettings({
  accounts,
  body,
  media,
  settings,
  overrides,
  onSettings,
  onOverrides,
}: {
  accounts: readonly SocialAccountDto[];
  body: string;
  media: readonly ContentMediaDto[];
  settings: SettingsByAccount;
  overrides: OverridesByAccount;
  onSettings: (next: SettingsByAccount) => void;
  onOverrides: (next: OverridesByAccount) => void;
}) {
  if (accounts.length === 0) return null;
  return (
    <section className="network-settings" aria-label={TEXT.title}>
      <h3>{TEXT.title}</h3>
      <p className="hint">{TEXT.intro}</p>
      {accounts.map((account) => (
        <AccountSettings
          key={account.id}
          account={account}
          body={body}
          media={media}
          values={settings[account.id] ?? defaultNetworkSettings(account.platform)}
          override={overrides[account.id] ?? null}
          onValues={(values) => onSettings({ ...settings, [account.id]: values })}
          onOverride={(value) => onOverrides({ ...overrides, [account.id]: value })}
        />
      ))}
    </section>
  );
}

function AccountSettings({
  account,
  body,
  media,
  values,
  override,
  onValues,
  onOverride,
}: {
  account: SocialAccountDto;
  body: string;
  media: readonly ContentMediaDto[];
  values: Record<string, NetworkSettingValue>;
  override: string | null;
  onValues: (values: Record<string, NetworkSettingValue>) => void;
  onOverride: (value: string | null) => void;
}) {
  const spec = NETWORKS[account.platform];
  const id = useId();
  const text = override ?? body;
  const problems = [
    ...checkPostForNetwork(account.platform, text, media),
    ...normalizeNetworkSettings(account.platform, values).problems,
  ];
  const visible = spec.settings.filter(
    (field) => !field.showWhen || values[field.showWhen.key] === field.showWhen.equals,
  );
  const set = (key: string, value: NetworkSettingValue) => onValues({ ...values, [key]: value });

  return (
    <details className="network-card" open={problems.length > 0}>
      <summary>
        <span className="network-name">
          {account.displayName} <span className="subline">{spec.label}</span>
        </span>
        <span className={problems.length ? 'status status-amber' : 'status status-green'}>
          {problems.length ? `${problems.length} to fix` : 'Ready'}
        </span>
      </summary>
      <div className="network-fields">
        {visible.map((field) => (
          <SettingField
            key={field.key}
            field={field}
            value={values[field.key]}
            idPrefix={`${id}-${field.key}`}
            onChange={(value) => set(field.key, value)}
          />
        ))}
        <div className="field">
          <label className="check-line">
            <input
              type="checkbox"
              checked={override !== null}
              onChange={(event) => onOverride(event.target.checked ? body : null)}
            />
            <span>{TEXT.ownText}</span>
          </label>
          {override !== null && (
            <>
              <textarea
                className="textarea-field"
                aria-label={`${TEXT.ownText}: ${account.displayName}`}
                value={override}
                onChange={(event) => onOverride(event.target.value)}
              />
              <small className="hint">
                {TEXT.ownTextHint(spec.textLimit)} {networkTextLength(spec.platform, override)} /{' '}
                {spec.textLimit}
              </small>
            </>
          )}
        </div>
        {problems.length > 0 ? (
          <div className="callout callout-warn" role="status">
            <strong>{TEXT.problems}</strong>
            <ul>
              {problems.map((problem) => (
                <li key={problem.code + (problem.field ?? '')}>{problem.message}</li>
              ))}
            </ul>
          </div>
        ) : (
          <small className="hint">{TEXT.ok}</small>
        )}
        {spec.notes.length > 0 && (
          <small className="hint">
            <strong>{TEXT.notes}:</strong> {spec.notes.join(' ')}
          </small>
        )}
      </div>
    </details>
  );
}

function SettingField({
  field,
  value,
  idPrefix,
  onChange,
}: {
  field: NetworkSettingField;
  value: NetworkSettingValue | undefined;
  idPrefix: string;
  onChange: (value: NetworkSettingValue) => void;
}) {
  const label = (
    <label htmlFor={idPrefix} className="label">
      {field.label}
      {field.required ? ' *' : ''}
    </label>
  );
  if (field.kind === 'toggle')
    return (
      <div className="field">
        <label className="check-line">
          <input
            id={idPrefix}
            type="checkbox"
            checked={value === true}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span>{field.label}</span>
        </label>
        {field.help && <small className="hint">{field.help}</small>}
      </div>
    );
  if (field.kind === 'select')
    return (
      <div className="field">
        {label}
        <select
          id={idPrefix}
          className="select-field"
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        >
          {!field.required && <option value="">Not set</option>}
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {field.help && <small className="hint">{field.help}</small>}
      </div>
    );
  const text = Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : '';
  return (
    <div className="field">
      {label}
      <input
        id={idPrefix}
        className="field-input"
        type="text"
        value={text}
        maxLength={field.maxLength ?? field.maxTotalLength}
        onChange={(event) =>
          onChange(field.kind === 'tags' ? event.target.value.split(',') : event.target.value)
        }
      />
      {field.help && <small className="hint">{field.help}</small>}
    </div>
  );
}
