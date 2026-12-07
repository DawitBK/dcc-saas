'use client';

import type { IncidentCategoryDto, IncidentContactDto } from '@dcc/contracts';
import { queryString } from '@/lib/browser-api';
import { useApiData } from '@/lib/use-api';

const TEXT = {
  categoryTitle: 'Category and playbook',
  noCategory: 'This incident has no category.',
  noPlaybook: 'This category has no playbook yet. The Group enters them.',
  archivedNote: 'This category is archived. It stays on incidents that already have it.',
  playbookSteps: (title: string) => `Playbook: ${title}`,
  contactsTitle: 'Who to call',
  contactsSubtitle: "The company's recovery contacts, in order. They need no DCC account.",
  noContacts: 'No recovery contact has been entered for this company yet.',
  contactsCaption: 'Recovery contacts',
  noCategoryOption: 'No category',
  archivedSuffix: ' (archived)',
  groupDefault: 'Group default',
  loadingCategories: 'Loading categories…',
};

/** A way to reach a person: an email address or a phone number becomes a link, anything else stays text. */
export function ContactValue({ contact }: { contact: IncidentContactDto }) {
  if (contact.channel === 'email')
    return (
      <a className="text-link" href={`mailto:${contact.value}`}>
        {contact.value}
      </a>
    );
  if (contact.channel === 'phone')
    return (
      <a className="text-link" href={`tel:${contact.value.replace(/[^0-9+]/g, '')}`}>
        {contact.value}
      </a>
    );
  return <>{contact.value}</>;
}

/**
 * `GET /api/incident-categories?companyId=`: the company's own categories plus its group's defaults.
 * Archived ones are left out unless `keepId` (the category an incident already has) is among them.
 */
export function useCategoryOptions(companyId: string | null, keepId?: string | null) {
  const result = useApiData<IncidentCategoryDto[]>(
    companyId ? `/incident-categories${queryString({ companyId })}` : null,
  );
  const options = (result.data ?? []).filter(
    (category) => category.status === 'active' || category.id === keepId,
  );
  return { ...result, options };
}

/** The label of a category in a list: its name, and where it comes from or that it is archived. */
export function categoryOptionLabel(category: IncidentCategoryDto): string {
  return `${category.name}${category.companyId === null ? ` · ${TEXT.groupDefault}` : ''}${
    category.status === 'archived' ? TEXT.archivedSuffix : ''
  }`;
}
