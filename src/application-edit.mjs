import {workspaceDay} from '../shared/workspace-settings.mjs';

export function updateApplicationDraft(previous, key, value, {now = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone} = {}) {
  const next = {...previous, [key]: value};
  if (key === 'submissionState' && value !== previous.submissionState) {
    next.confirmedSubmitted = false;
    if (value === 'submitted' && !next.appliedAt) next.appliedAt = workspaceDay(now, timeZone);
  }
  return next;
}

export function submissionFormError(form, initial) {
  if (form.submissionState !== 'submitted' || initial.submissionState === 'submitted') return '';
  if (!form.appliedAt) return 'Enter the actual application date before confirming submission.';
  if (!form.confirmedSubmitted) return 'Confirm that you actually submitted, then click Confirm submitted & save.';
  return '';
}

// A calendar application date is primary. Updates only break ties within a day.
export function compareRecentApplications(a, b) {
  const updated = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
  return (b.appliedAt || '').localeCompare(a.appliedAt || '') ||
    updated(b.updatedAt) - updated(a.updatedAt) ||
    ((b.sourceRow ?? 0) - (a.sourceRow ?? 0));
}
