'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  CONTENT_ITEM_EXPIRED,
  checkPostForAccounts,
  defaultNetworkSettings,
  CreateContentItemRequest,
  EditContentItemRequest,
  type ApprovalRequestFullDto,
  type BrandDto,
  type ContentCategoryDto,
  type ContentItemDto,
  type ContentItemWithVersionDto,
  type ContentMediaDto,
  type ContentVersionDto,
  type NetworkSettingValue,
  type SocialAccountDto,
} from '@dcc/contracts';
import { EmptyState, LoadingState } from '@/components/empty-state';
import { ErrorBox } from '@/components/error-box';
import { FormField } from '@/components/form-field';
import { MediaPicker } from '@/components/media-picker';
import {
  NetworkSettings,
  type OverridesByAccount,
  type SettingsByAccount,
} from '@/components/network-settings';
import { PageTitle } from '@/components/page-title';
import { PostPreviews } from '@/components/previews/post-previews';
import { SectionPanel } from '@/components/section-panel';
import { StatusChip } from '@/components/status-chip';
import { useToast } from '@/components/toast';
import { apiSend } from '@/lib/browser-api';
import { byNewest, currentVersionOf, useContentVersions } from '@/lib/content';
import {
  blankToUndefined,
  fieldErrorsFromApi,
  maxLengthOf,
  validate,
  type FieldErrors,
} from '@/lib/forms';
import { excerpt, formatDateTime } from '@/lib/format';
import {
  ACCOUNT_STATUS,
  APPROVAL_DECISION,
  APPROVAL_REQUEST_STATUS,
  CONTENT_STATUS,
  PLATFORM_LABELS,
} from '@/lib/labels';
import { useAction, useApiData } from '@/lib/use-api';
import { useWorkspace } from '@/lib/workspace';

const TEXT = {
  title: 'Create content',
  description: 'Write a post, choose the accounts it is for, and send it for review.',
  approvalRequired: 'Approval required before publishing',
  newPost: 'New post',
  editing: (version: number) => `Editing · version ${version}`,
  detailsNew: 'A new draft',
  detailsEdit: 'Saving makes a new version. A new version needs a new approval.',
  startNew: '＋ New post',
  company: 'Company workspace',
  category: 'Kind of content',
  categoryHint: 'It decides which approval rule applies. Without one, the company default applies.',
  noCategory: 'No category (company default)',
  brand: 'Brand',
  noBrand: 'No brand',
  fixedAfterCreate: 'Chosen when the post was created; it cannot be changed afterwards.',
  targets: 'Publish to',
  targetsHint: 'The accounts of this company. Choose at least one.',
  noAccounts: 'This company has no registered social accounts yet.',
  body: 'Text of the post',
  bodyPlaceholder: 'Write a clear message…',
  counter: (used: number, max: number | undefined) =>
    max ? `${used} / ${max} characters` : `${used} characters`,
  save: 'Save draft',
  saveVersion: 'Save as new version',
  submit: 'Submit for review',
  working: 'Working…',
  duty: 'Whoever wrote any version of a post cannot review, approve or reject it.',
  saved: 'Saved. The post was read again from DCC.',
  submitted: 'Sent for review.',
  previewTitle: 'Preview',
  previewSubtitle: 'How the post would look on each chosen account.',
  historyTitle: (count: number) => `All versions (${count})`,
  version: (number: number) => `Version ${number}`,
  currentVersion: 'current',
  writtenBy: (name: string, when: string) => `written by ${name} · ${when}`,
  files: (count: number) => (count === 1 ? '1 file attached' : `${count} files attached`),
  restore: 'Put this version in the editor',
  restored: 'The earlier version is in the editor. Save to make it the newest version.',
  reviewTitle: 'Review of this version',
  notSubmitted: 'This version has not been sent for review.',
  progress: (done: number, needed: number) => `${done} of ${needed} approvals`,
  listTitle: 'Content in this scope',
  listSubtitle: 'Choose a post to open it',
  listEmpty: 'No content yet',
  listEmptyBody: 'Posts appear here after the first draft is saved.',
  noText: '(text not loaded)',
  noCompany: 'You cannot create content in the chosen company',
  noCompanyBody: 'Choose a company where you hold a content role.',
  opening: 'Opening the post…',
  missingTitle: 'That post could not be opened',
  missingBody:
    'It may have been removed, or it belongs to a company where you cannot write posts. You can start a new post instead.',
  notReadyTitle: 'Not ready to send for review. Fix this first:',
  notReadyHint: 'Save draft is still possible: a draft may be unfinished.',
  conflictTitle: 'Someone else saved this post while you were editing',
  conflictBody:
    'Nothing of yours or theirs was lost. Your text is still in the editor. Load the newest version to see what they changed, then make your change on top of it.',
  conflictLoad: 'Load the newest version (replaces what is in the editor)',
  versionsError: 'The versions of this post could not be loaded',
};

function applyVersionState(
  version: ContentVersionDto,
  setters: {
    setForm: React.Dispatch<
      React.SetStateAction<{ companyId: string; categoryId: string; brandId: string; body: string }>
    >;
    setTargets: React.Dispatch<React.SetStateAction<string[]>>;
    setMedia: React.Dispatch<React.SetStateAction<ContentMediaDto[]>>;
    setNetSettings: React.Dispatch<React.SetStateAction<SettingsByAccount>>;
    setOverrides: React.Dispatch<React.SetStateAction<OverridesByAccount>>;
  },
) {
  setters.setForm((value) => ({ ...value, body: version.body }));
  setters.setTargets(version.targetAccountIds);
  setters.setMedia(version.media ?? []);
  setters.setNetSettings(
    Object.fromEntries(version.targets.map((target) => [target.socialAccountId, target.settings])),
  );
  setters.setOverrides(
    Object.fromEntries(
      version.targets.map((target) => [target.socialAccountId, target.bodyOverride]),
    ),
  );
}

/**
 * `GET /api/content-items`, `GET /:id/versions`, `GET /:id/approval`, `POST /api/content-items`,
 * `PATCH /:id` (a new version), `POST /:id/submit`, plus `GET /api/social-accounts`,
 * `GET /api/content-categories` and the company's brands for the pickers.
 */
export function ComposerScreen() {
  const { companyId, companiesWhere, companyName, can, personName, refreshNotifications } =
    useWorkspace();
  const showToast = useToast();
  const action = useAction();
  const companies = companiesWhere('content.create');
  const items = useApiData<ContentItemDto[]>('/content-items');
  const accounts = useApiData<SocialAccountDto[]>('/social-accounts');
  const categories = useApiData<ContentCategoryDto[]>('/content-categories');

  // "Edit in the composer" on a post's page opens this screen at ?item=<post id>: that post is the one being edited (round 1, finding 1).
  const itemInAddress = useSearchParams().get('item');
  const [editingId, setEditingId] = useState<string | null>(itemInAddress);
  const [seenAddress, setSeenAddress] = useState(itemInAddress);
  if (itemInAddress !== seenAddress) {
    // Another post was opened from its page while this screen was already showing.
    setSeenAddress(itemInAddress);
    setEditingId(itemInAddress);
  }
  const [conflict, setConflict] = useState(false);
  const [form, setForm] = useState({
    companyId: companies[0]?.id ?? '',
    categoryId: '',
    brandId: '',
    body: '',
  });
  const [targets, setTargets] = useState<string[]>([]);
  const [media, setMedia] = useState<ContentMediaDto[]>([]);
  const [netSettings, setNetSettings] = useState<SettingsByAccount>({});
  const [overrides, setOverrides] = useState<OverridesByAccount>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [listKey, setListKey] = useState(0);

  const editing = (items.data ?? []).find((item) => item.id === editingId) ?? null;
  // The post named in the address is still being fetched, or is not one this person can open.
  const openingFromAddress = Boolean(itemInAddress) && editingId === itemInAddress && !editing;
  const versions = useApiData<ContentVersionDto[]>(
    editingId ? `/content-items/${editingId}/versions` : null,
  );
  const approval = useApiData<ApprovalRequestFullDto | null>(
    editingId ? `/content-items/${editingId}/approval` : null,
  );
  const current = editing ? currentVersionOf(editing, versions.data ?? undefined) : undefined;
  // The post is known but its newest version is not in yet (still loading or failed to load): the editor would lack
  // `expectedVersionId` (no protection against a second editor) and act on un-loaded state. Nothing can be saved without it.
  const versionPending = Boolean(editing) && !current;
  // The company list can arrive after this screen opened, so the form may still hold no company while the list
  // already shows the first one. Fall back to that one, so what the person sees is what is used and saved.
  const formCompany = editing?.companyId ?? (form.companyId || (companies[0]?.id ?? ''));
  const brands = useApiData<BrandDto[]>(formCompany ? `/companies/${formCompany}/brands` : null);

  // Opening a post (or the API confirming a new version) puts that version's text, accounts, files and network settings in the form.
  const currentId = current?.id;
  useEffect(() => {
    if (!current) return;
    applyVersionState(current, {
      setForm,
      setTargets,
      setMedia,
      setNetSettings,
      setOverrides,
    });
    // Only when a different version arrives; typing must not be overwritten.
  }, [currentId]);

  const companyAccounts = (accounts.data ?? []).filter((item) => item.companyId === formCompany);
  const visibleItems = byNewest(
    (items.data ?? []).filter((item) => !companyId || item.companyId === companyId),
  ).slice(0, 30);
  const { versionsByItem } = useContentVersions(visibleItems, listKey);
  const mediaIds = media.map((item) => item.id);
  const chosenAccounts = companyAccounts.filter((account) => targets.includes(account.id));
  /** What would be saved for the chosen accounts: the settings with their defaults, and the own text if there is one. */
  const effective = (account: SocialAccountDto) => ({
    settings: netSettings[account.id] ?? defaultNetworkSettings(account.platform),
    bodyOverride: overrides[account.id] ?? null,
  });
  const targetsKey = (
    list: {
      id: string;
      settings: Record<string, NetworkSettingValue>;
      bodyOverride: string | null;
    }[],
  ) =>
    JSON.stringify(
      [...list]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((item) => [
          item.id,
          Object.entries(item.settings).sort(([a], [b]) => a.localeCompare(b)),
          item.bodyOverride,
        ]),
    );
  const formTargetsKey = targetsKey(
    chosenAccounts.map((account) => ({ id: account.id, ...effective(account) })),
  );
  const currentTargetsKey = current
    ? targetsKey(
        current.targets.map((target) => ({
          id: target.socialAccountId,
          settings: target.settings,
          bodyOverride: target.bodyOverride,
        })),
      )
    : '';
  /** What would stop this post going to review, per account: the very list the server refuses at submit (round 1, finding 2). */
  const notReady = checkPostForAccounts(chosenAccounts, form.body, media, netSettings, overrides);
  const bodyMax = maxLengthOf(CreateContentItemRequest.shape.body);
  const changed =
    !current ||
    current.body !== form.body.trim() ||
    [...current.targetAccountIds].sort().join() !== [...targets].sort().join() ||
    // The order of the files is part of the post, so it is compared as it stands.
    (current.media ?? []).map((item) => item.id).join() !== mediaIds.join() ||
    currentTargetsKey !== formTargetsKey;

  const startNew = () => {
    setEditingId(null);
    setForm({ companyId: companies[0]?.id ?? '', categoryId: '', brandId: '', body: '' });
    setTargets([]);
    setMedia([]);
    setNetSettings({});
    setOverrides({});
    setErrors({});
    setConflict(false);
    action.clear();
  };
  const reread = () => {
    items.reload();
    versions.reload();
    approval.reload();
    setListKey((value) => value + 1);
  };

  /** The settings and own texts of the chosen accounts, in the shape the API takes. */
  const networkPayload = () => ({
    networkSettings: Object.fromEntries(
      chosenAccounts.map((account) => [account.id, effective(account).settings]),
    ),
    bodyOverrides: Object.fromEntries(
      chosenAccounts.map((account) => [account.id, effective(account).bodyOverride]),
    ),
  });

  /** Create, or save a new version. Gives back the item id, or null when it was refused (`conflicted`: somebody saved a newer version first). */
  const save = async (): Promise<{ id: string | null; conflicted: boolean }> => {
    if (versionPending) return { id: null, conflicted: false };
    const checked = editing
      ? validate(EditContentItemRequest, {
          // The version this editor started from: if somebody saved a newer one meanwhile, the server refuses instead of stacking.
          expectedVersionId: current?.id,
          body: form.body,
          targetAccountIds: targets,
          mediaIds,
          ...networkPayload(),
        })
      : validate(
          CreateContentItemRequest,
          blankToUndefined({
            ...form,
            companyId: formCompany,
            targetAccountIds: targets,
            mediaIds,
            ...networkPayload(),
          }),
        );
    if (!checked.ok) {
      setErrors(checked.errors);
      return { id: null, conflicted: false };
    }
    setErrors({});
    let saved: ContentItemWithVersionDto | undefined;
    const failure = await action.run(async () => {
      saved = editing
        ? await apiSend<ContentItemWithVersionDto>(
            'PATCH',
            `/content-items/${editing.id}`,
            checked.data,
          )
        : await apiSend<ContentItemWithVersionDto>('POST', '/content-items', checked.data);
    });
    if (failure || !saved) {
      if (failure) setErrors(fieldErrorsFromApi(failure));
      const conflicted = failure?.status === 409 && Boolean(editing);
      if (conflicted) setConflict(true);
      return { id: null, conflicted };
    }
    setConflict(false);
    setEditingId(saved.id);
    return { id: saved.id, conflicted: false };
  };

  const onSave = async () => {
    const { id, conflicted } = await save();
    // After a conflict the editor keeps what the person typed: re-reading would put the other person's version over it.
    if (conflicted) return;
    reread();
    if (id) showToast(TEXT.saved);
  };
  const onSubmit = async () => {
    // Nothing is saved as a side effect of a refused submit: the problems are shown, and the button is shut, before this runs.
    if (notReady.length > 0 || versionPending) return;
    const saved = changed ? await save() : { id: editingId, conflicted: false };
    const id = saved.id;
    if (!id) {
      if (!saved.conflicted) reread();
      return;
    }
    const failure = await action.run(() => apiSend('POST', `/content-items/${id}/submit`));
    reread();
    if (!failure) {
      showToast(TEXT.submitted);
      refreshNotifications();
    }
  };

  if (openingFromAddress) {
    // Do not show an empty "New post" while the post that was asked for is on its way (that is what the first round found).
    return (
      <>
        <PageTitle title={TEXT.title} description={TEXT.description} />
        {items.data || items.error ? (
          <EmptyState title={TEXT.missingTitle}>{TEXT.missingBody}</EmptyState>
        ) : (
          <LoadingState label={TEXT.opening} />
        )}
        {items.data && (
          <div className="heading-actions" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-outline" onClick={startNew}>
              {TEXT.startNew}
            </button>
          </div>
        )}
      </>
    );
  }

  if (companies.length === 0 && !editing) {
    return (
      <>
        <PageTitle title={TEXT.title} description={TEXT.description} />
        <EmptyState title={TEXT.noCompany}>{TEXT.noCompanyBody}</EmptyState>
      </>
    );
  }

  const editingStatus: string | undefined = editing?.status;
  const maySubmit =
    can('content.submit', formCompany) &&
    (!editing ||
      editingStatus === 'draft' ||
      editingStatus === 'rejected' ||
      editingStatus === CONTENT_ITEM_EXPIRED ||
      changed);

  return (
    <>
      <PageTitle
        title={TEXT.title}
        description={TEXT.description}
        action={<span className="status status-blue">{TEXT.approvalRequired}</span>}
      />
      <ErrorBox error={items.error} loading />
      <ErrorBox error={accounts.error} loading />
      <div className="composer-layout">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>
                {editing
                  ? current
                    ? TEXT.editing(current.versionNumber)
                    : versions.error
                      ? TEXT.versionsError
                      : TEXT.opening
                  : TEXT.newPost}
              </h2>
              <p>{editing ? TEXT.detailsEdit : TEXT.detailsNew}</p>
            </div>
            {editing ? (
              <StatusChip status={CONTENT_STATUS[editing.status]} />
            ) : (
              <StatusChip status={CONTENT_STATUS.draft} />
            )}
          </div>
          <ErrorBox error={versions.error} title={TEXT.versionsError} loading />
          {conflict ? (
            <div className="panel" role="alert" style={{ marginBottom: 12 }}>
              <strong>{TEXT.conflictTitle}</strong>
              <p style={{ margin: '6px 0' }}>{TEXT.conflictBody}</p>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  // The newest version replaces the editor's text on purpose, and only when the person asks for it: the effect
                  // above fills the editor when the newer version arrives.
                  setConflict(false);
                  action.clear();
                  reread();
                }}
              >
                {TEXT.conflictLoad}
              </button>
            </div>
          ) : (
            <ErrorBox error={action.error} />
          )}
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void onSave();
            }}
          >
            <div className="grid grid-2">
              <FormField label={TEXT.company} error={errors.companyId} required>
                {(control) => (
                  <select
                    className="select-field"
                    {...control}
                    disabled={Boolean(editing)}
                    value={formCompany}
                    onChange={(event) => {
                      setForm((value) => ({
                        ...value,
                        companyId: event.target.value,
                        brandId: '',
                      }));
                      setTargets([]);
                      // A file belongs to the company it was uploaded for.
                      setMedia([]);
                    }}
                  >
                    {editing && !companies.some((item) => item.id === editing.companyId) && (
                      <option value={editing.companyId}>{companyName(editing.companyId)}</option>
                    )}
                    {companies.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
              <FormField
                label={TEXT.category}
                hint={editing ? TEXT.fixedAfterCreate : TEXT.categoryHint}
                error={errors.categoryId}
              >
                {(control) => (
                  <select
                    className="select-field"
                    {...control}
                    disabled={Boolean(editing)}
                    value={editing ? (editing.categoryId ?? '') : form.categoryId}
                    onChange={(event) =>
                      setForm((value) => ({ ...value, categoryId: event.target.value }))
                    }
                  >
                    <option value="">{TEXT.noCategory}</option>
                    {(categories.data ?? [])
                      .filter((item) => item.status === 'active' || item.id === editing?.categoryId)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </select>
                )}
              </FormField>
            </div>
            <FormField
              label={TEXT.brand}
              hint={editing ? TEXT.fixedAfterCreate : undefined}
              error={errors.brandId}
            >
              {(control) => (
                <select
                  className="select-field"
                  {...control}
                  disabled={Boolean(editing)}
                  value={editing ? (editing.brandId ?? '') : form.brandId}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, brandId: event.target.value }))
                  }
                >
                  <option value="">{TEXT.noBrand}</option>
                  {(brands.data ?? []).map((brand) => (
                    <option key={brand.id} value={brand.id}>
                      {brand.name}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
            <fieldset className="field-group" style={{ border: 0, padding: 0, minWidth: 0 }}>
              <legend className="label">{TEXT.targets} *</legend>
              {companyAccounts.length === 0 ? (
                <small className="hint">{TEXT.noAccounts}</small>
              ) : (
                <div className="platform-list">
                  {companyAccounts.map((account) => (
                    <label className="platform-option" key={account.id}>
                      <input
                        type="checkbox"
                        checked={targets.includes(account.id)}
                        onChange={() =>
                          setTargets((value) =>
                            value.includes(account.id)
                              ? value.filter((id) => id !== account.id)
                              : [...value, account.id],
                          )
                        }
                      />
                      <span>
                        {account.displayName}
                        <span className="subline">
                          {PLATFORM_LABELS[account.platform]} ·{' '}
                          {ACCOUNT_STATUS[account.status].label}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <small className="hint">{TEXT.targetsHint}</small>
              {errors.targetAccountIds && (
                <small className="field-error" role="alert">
                  {errors.targetAccountIds}
                </small>
              )}
            </fieldset>
            <FormField
              label={TEXT.body}
              hint={TEXT.counter(form.body.length, bodyMax)}
              error={errors.body}
              required
            >
              {(control) => (
                <textarea
                  className="textarea-field"
                  {...control}
                  value={form.body}
                  maxLength={bodyMax}
                  placeholder={TEXT.bodyPlaceholder}
                  onChange={(event) => setForm((value) => ({ ...value, body: event.target.value }))}
                />
              )}
            </FormField>
            <MediaPicker
              companyId={formCompany}
              media={media}
              onChange={setMedia}
              disabled={action.busy}
              error={errors.mediaIds}
            />
            <NetworkSettings
              accounts={chosenAccounts}
              body={form.body}
              media={media}
              settings={netSettings}
              overrides={overrides}
              onSettings={setNetSettings}
              onOverrides={setOverrides}
            />
            <div className="heading-actions">
              {editing && (
                <button type="button" className="btn btn-outline" onClick={startNew}>
                  {TEXT.startNew}
                </button>
              )}
              <button
                type="submit"
                className="btn btn-outline"
                disabled={action.busy || versionPending || (Boolean(editing) && !changed)}
              >
                {action.busy ? TEXT.working : editing ? TEXT.saveVersion : TEXT.save}
              </button>
              {maySubmit && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={action.busy || versionPending || notReady.length > 0}
                  aria-describedby={notReady.length > 0 ? 'composer-not-ready' : undefined}
                  title={notReady.length > 0 ? TEXT.notReadyTitle : undefined}
                  onClick={() => void onSubmit()}
                >
                  {TEXT.submit}
                </button>
              )}
            </div>
            {maySubmit && notReady.length > 0 && (
              <div
                id="composer-not-ready"
                className="panel"
                role="status"
                style={{ marginTop: 12 }}
              >
                <strong>{TEXT.notReadyTitle}</strong>
                <ul className="plain-list">
                  {notReady.map((entry) => (
                    <li key={entry.accountId}>
                      <strong>{entry.accountName}</strong> ({PLATFORM_LABELS[entry.platform]}):{' '}
                      {entry.problems.map((problem) => problem.message).join(' ')}
                    </li>
                  ))}
                </ul>
                <small className="hint">{TEXT.notReadyHint}</small>
              </div>
            )}
          </form>
          <small className="hint" style={{ marginTop: 12 }}>
            {TEXT.duty}
          </small>
        </section>
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>{TEXT.previewTitle}</h2>
              <p>{TEXT.previewSubtitle}</p>
            </div>
          </div>
          <PostPreviews
            accounts={companyAccounts.filter((account) => targets.includes(account.id))}
            body={form.body}
            media={media}
            overrides={overrides}
            settings={netSettings}
          />
          {editing && (
            <div className="panel" style={{ marginTop: 15, background: '#f8fbfc' }}>
              <strong style={{ fontSize: 12 }}>{TEXT.reviewTitle}</strong>
              <ErrorBox error={approval.error} loading />
              {approval.data ? (
                <>
                  <p style={{ margin: '6px 0' }}>
                    <StatusChip status={APPROVAL_REQUEST_STATUS[approval.data.status]} />{' '}
                    <span className="subline">
                      {TEXT.progress(approval.data.approvals, approval.data.requiredApprovals)}
                    </span>
                  </p>
                  <ul className="plain-list">
                    {approval.data.decisions.map((decision) => (
                      <li key={decision.id}>
                        <strong>{APPROVAL_DECISION[decision.decision].label}</strong> ·{' '}
                        {personName(decision.decidedBy)} · {formatDateTime(decision.decidedAt)}
                        {decision.comment && <span className="subline">{decision.comment}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p style={{ margin: '6px 0 0', color: '#718091', fontSize: 11 }}>
                  {TEXT.notSubmitted}
                </p>
              )}
            </div>
          )}
          {editing && versions.data && versions.data.length > 1 && (
            <details style={{ marginTop: 15 }}>
              <summary className="label" style={{ cursor: 'pointer' }}>
                {TEXT.historyTitle(versions.data.length)}
              </summary>
              <ul className="plain-list">
                {[...versions.data]
                  .sort((a, b) => b.versionNumber - a.versionNumber)
                  .map((entry) => (
                    <li key={entry.id}>
                      <strong>{TEXT.version(entry.versionNumber)}</strong>
                      {entry.id === current?.id ? ` (${TEXT.currentVersion})` : ''} ·{' '}
                      {TEXT.writtenBy(personName(entry.createdBy), formatDateTime(entry.createdAt))}
                      {(entry.media ?? []).length > 0 && ` · ${TEXT.files(entry.media.length)}`}
                      <span className="subline" style={{ whiteSpace: 'pre-wrap' }}>
                        {entry.body}
                      </span>
                      {entry.id !== current?.id && (
                        <button
                          type="button"
                          className="text-link"
                          onClick={() => {
                            applyVersionState(entry, {
                              setForm,
                              setTargets,
                              setMedia,
                              setNetSettings,
                              setOverrides,
                            });
                            showToast(TEXT.restored);
                          }}
                        >
                          {TEXT.restore}
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </section>
      </div>
      <div style={{ marginTop: 18 }}>
        <SectionPanel title={TEXT.listTitle} subtitle={TEXT.listSubtitle}>
          {!items.data && items.loading && <LoadingState />}
          {items.data && visibleItems.length === 0 && (
            <EmptyState title={TEXT.listEmpty}>{TEXT.listEmptyBody}</EmptyState>
          )}
          <div className="activity-list">
            {visibleItems.map((item) => {
              const version = currentVersionOf(item, versionsByItem[item.id]);
              return (
                <button
                  key={item.id}
                  className="activity-row queue-row"
                  aria-pressed={editingId === item.id}
                  onClick={() => {
                    setErrors({});
                    action.clear();
                    setEditingId(item.id);
                  }}
                >
                  <span className="activity-dot" aria-hidden="true" />
                  <span className="activity-copy" style={{ flex: 1 }}>
                    <strong>{version ? excerpt(version.body) : TEXT.noText}</strong>
                    <small>
                      {companyName(item.companyId)} · {personName(item.createdBy)} ·{' '}
                      {formatDateTime(item.updatedAt)}
                    </small>
                  </span>
                  <StatusChip status={CONTENT_STATUS[item.status]} />
                </button>
              );
            })}
          </div>
        </SectionPanel>
      </div>
    </>
  );
}
