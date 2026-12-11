import {workspaceDay} from '../shared/workspace-settings.mjs';

export const removalReasons = {
  filled: 'Position filled',
  closed: 'Posting closed or canceled',
  skipped: 'No longer pursuing',
};
const removedPrefix = 'Manual queue removed (';

export function queueRemovalNote(application) {
  return (application.notes || application.context?.notes || '').split('\n').find(line => line.startsWith(removedPrefix)) || '';
}

export function removedManualApplications(applications) {
  return applications.filter(a => a.submissionState === 'not_submitted' && queueRemovalNote(a));
}

export function manualQueueRequest(application, {restore = false, reason = 'closed', note = '', requestId, now = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone} = {}) {
  if (application.submissionState !== (restore ? 'not_submitted' : 'needs_manual')) throw Error('This application changed. Refresh the queue before trying again.');
  if (restore && !queueRemovalNote(application)) throw Error('This application was not removed from the manual queue.');
  if (!restore && !Object.hasOwn(removalReasons, reason)) throw Error('Choose a removal reason.');
  const day = workspaceDay(now, timeZone);
  const entry = restore ? `Manual queue restored (${day}).` : `${removedPrefix}${day}): ${removalReasons[reason]}${note.trim() ? ' — ' + note.trim() : ''}`;
  const previous = application.notes || application.context?.notes || '';
  const notes = [entry, previous].filter(Boolean).join('\n');
  if (notes.length > 20000) throw Error('The notes are too long to add a queue update. Shorten them in Local record first.');
  return {requestId, applicationId: application.id, expectedVersion: application._version,
    submissionState: restore ? 'needs_manual' : 'not_submitted', notes};
}
