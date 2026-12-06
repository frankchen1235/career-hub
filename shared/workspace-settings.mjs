// Shared by the local backend and React UI. Campaign labels are metadata, never paths.
export const LEGACY_CAMPAIGN = '2026 fall';
export const LEGACY_TIME_ZONE = 'America/Los_Angeles';
export const ALL_CAMPAIGNS = '__all__';
const invalid = message => {throw Object.assign(new Error(message), {status: 400});};
const keys = ['workspaceName', 'timeZone', 'region', 'campaigns', 'activeCampaign'];
function label(value, name, max, allowEmpty = false) {
  if (typeof value !== 'string' || value !== value.trim() || value.length > max || (!allowEmpty && !value) || /[\u0000-\u001f\u007f]/u.test(value)) invalid(`${name} must be ${allowEmpty ? 'at most' : '1–'}${max} characters without control characters or surrounding spaces.`);
  return value;
}
export function campaignLabel(value) {
  label(value, 'Campaign', 80);
  if (value === ALL_CAMPAIGNS) invalid('This campaign name is reserved.');
  return value;
}
export function validateSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) invalid('Pass workspaceName, timeZone, region, campaigns and activeCampaign only.');
  const workspaceName = label(value.workspaceName, 'Workspace name', 100);
  const region = label(value.region, 'Region', 120, true);
  const timeZone = label(value.timeZone, 'Time zone', 100);
  if (/^[+-]/.test(timeZone)) invalid('Choose an IANA time zone, such as Europe/London.');
  try {new Intl.DateTimeFormat('en', {timeZone}).format();} catch {invalid('Choose a valid IANA time zone, such as Europe/London.');}
  if (!Array.isArray(value.campaigns) || !value.campaigns.length || value.campaigns.length > 50) invalid('Register 1–50 campaigns.');
  const campaigns = value.campaigns.map(campaignLabel);
  if (new Set(campaigns.map(c => c.normalize('NFKC').toLowerCase())).size !== campaigns.length) invalid('Campaign names must be unique.');
  const activeCampaign = campaignLabel(value.activeCampaign);
  if (!campaigns.includes(activeCampaign)) invalid('The default campaign must be registered.');
  return {workspaceName, timeZone, region, campaigns, activeCampaign};
}
export function workspaceSettings(snapshot = {}, {fresh = false, timeZone} = {}) {
  const saved = snapshot.workspaceSettings;
  if (saved) {
    if (saved.schemaVersion !== 1 || !Number.isInteger(saved._version) || saved._version < 0) invalid('Unsupported workspace settings format. Existing data has been retained.');
    const {schemaVersion, _version, updatedAt, ...fields} = saved;
    return {schemaVersion, _version, ...validateSettings(fields), ...(updatedAt ? {updatedAt} : {})};
  }
  const campaigns = [...new Set((snapshot.applications || []).map(a => a.sheet).filter(Boolean))];
  if (!campaigns.length) campaigns.push(fresh ? 'Job search' : LEGACY_CAMPAIGN);
  const fields = validateSettings({workspaceName: 'My workspace', timeZone: timeZone || (fresh ? Intl.DateTimeFormat().resolvedOptions().timeZone : LEGACY_TIME_ZONE), region: '', campaigns, activeCampaign: campaigns[0]});
  return {schemaVersion: 1, _version: 0, ...fields};
}
export function resolveCampaign(snapshot, value) {
  const settings = workspaceSettings(snapshot), campaign = value === undefined ? settings.activeCampaign : campaignLabel(value);
  if (!settings.campaigns.includes(campaign)) invalid('Register this campaign in Settings before saving or importing records.');
  return campaign;
}
export function formatWorkspaceDate(value, timeZone, {long = false, time = false} = {}) {
  if (!value) return 'Not recorded';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const d = new Date(dateOnly ? value + 'T12:00:00Z' : value);
  if (!Number.isFinite(d.getTime()) || (dateOnly && d.toISOString().slice(0, 10) !== value)) return 'Not recorded';
  // A calendar date has no timezone; moving it across a date boundary is incorrect.
  return new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', ...(long ? {year: 'numeric'} : {}), ...(time && !dateOnly ? {hour: 'numeric', minute: '2-digit'} : {}), timeZone: dateOnly ? 'UTC' : timeZone}).format(d);
}
export function workspaceDay(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(new Date(value));
  return ['year', 'month', 'day'].map(k => parts.find(p => p.type === k).value).join('-');
}
export function activityWeeks(applications, timeZone, now = Date.now()) {
  const today = new Date(workspaceDay(now, timeZone) + 'T12:00:00Z');
  today.setUTCDate(today.getUTCDate() - today.getUTCDay() - 49);
  return Array.from({length: 8}, (_, i) => {
    const start = new Date(today); start.setUTCDate(start.getUTCDate() + i * 7);
    const end = new Date(start); end.setUTCDate(end.getUTCDate() + 7);
    const from = start.toISOString().slice(0, 10), to = end.toISOString().slice(0, 10);
    return {label: formatWorkspaceDate(from, timeZone), n: applications.filter(a => a.appliedAt && a.appliedAt >= from && a.appliedAt < to).length};
  });
}
