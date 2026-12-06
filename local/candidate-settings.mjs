import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {digest, problem} from './json-store.mjs';
import {validateProfile, validatePreferences} from '../shared/candidate-settings.mjs';
import {workspaceSettings, validateSettings} from '../shared/workspace-settings.mjs';

const assets = new URL('../skills/career-hub-agent/assets/', import.meta.url);
async function privateDocument(store, name, template) {
  const file = await store.safePath('agent/' + name + '.json');
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid document.');
    return {value, exists: true};
  } catch (e) {
    if (e.code !== 'ENOENT') throw problem('The saved ' + name + ' file could not be read. It has not been overwritten.', 409);
    return {value: template ? JSON.parse(await readFile(new URL(template + '.template.json', assets), 'utf8')) : {}, exists: false};
  }
}
async function documents(store) {
  const profile = await privateDocument(store, 'application-profile', 'application-profile');
  const preferences = await privateDocument(store, 'preferences', 'preferences');
  return {profile, preferences, fingerprint: digest({profile, preferences})};
}
export async function candidateSettings(store) {
  // Use the same lock as saves, so a multi-file transaction is never read halfway.
  return store.lock(async () => {
    const s = await store.readUnlocked(), docs = await documents(store);
    return {version: s.applications.candidateSettingsVersion || 0, fingerprint: docs.fingerprint, profile: docs.profile.value, preferences: docs.preferences.value, onboarding: s.applications.onboarding || null};
  });
}
export async function saveCandidateSettings(store, p, {origin} = {}) {
  if (p.completeOnboarding !== undefined && typeof p.completeOnboarding !== 'boolean') throw problem('Choose whether to complete setup.');
  // Validate before acquiring the mutation lock or creating any extra files.
  const profile = p.profile === undefined ? undefined : validateProfile(p.profile);
  const preferences = p.preferences === undefined ? undefined : validatePreferences(p.preferences);
  const fields = p.settings === undefined ? undefined : validateSettings(p.settings);
  if (!profile && !preferences && !fields && !p.completeOnboarding) throw problem('No settings were provided.');
  return store.mutate({...p, operation: 'candidate_settings'}, async (s, extras) => {
    const docs = await documents(store), version = s.applications.candidateSettingsVersion || 0;
    if (p.expectedVersion !== version || p.expectedFingerprint !== docs.fingerprint) throw problem('Your profile or preferences changed elsewhere. Reload the saved details before saving again.', 409);
    const oldSettings = workspaceSettings(s.applications);
    if (fields) {
      if (p.expectedSettingsVersion !== oldSettings._version) throw problem('Workspace settings changed. Reload before saving.', 409);
      if (oldSettings.campaigns.some(c => !fields.campaigns.includes(c))) throw problem('Existing campaigns must remain registered.');
      s.applications.workspaceSettings = {schemaVersion: 1, _version: oldSettings._version + 1, ...fields, updatedAt: new Date().toISOString()};
    }
    const settings = workspaceSettings(s.applications), savedProfile = structuredClone(docs.profile.value), savedPreferences = structuredClone(docs.preferences.value);
    if (profile) {
      const {country, authorizationStatus, requiresSponsorship, earliestStartDate, ...candidate} = profile;
      savedProfile.candidate = {...savedProfile.candidate, ...candidate};
      savedProfile.workAuthorization = {...savedProfile.workAuthorization, country, status: authorizationStatus, requiresSponsorship};
      savedProfile.availability = {...savedProfile.availability, earliestStartDate};
    }
    if (preferences) savedPreferences.search = {...savedPreferences.search, ...preferences};
    if (preferences || fields || p.completeOnboarding) {savedPreferences.timeZone = settings.timeZone; savedPreferences.campaign = settings.activeCampaign;}
    // Preserve education, experience, confirmed answers and any host-owned fields.
    const encode = v => JSON.stringify(v, null, 2) + '\n';
    extras['backups/candidate-' + digest(p.requestId).slice(0, 24) + '.json'] = encode({schemaVersion: 1, createdAt: new Date().toISOString(), profile: docs.profile.exists ? docs.profile.value : null, preferences: docs.preferences.exists ? docs.preferences.value : null});
    extras['agent/application-profile.json'] = encode(savedProfile);
    extras['agent/preferences.json'] = encode(savedPreferences);
    const answers = await privateDocument(store, 'confirmed-answers', 'confirmed-answers');
    if (!answers.exists) extras['agent/confirmed-answers.json'] = encode(answers.value);
    const connection = await privateDocument(store, 'connection');
    if (!connection.exists) extras['agent/connection.json'] = encode({schemaVersion: 1, appDirectory: fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, ''), userDataDirectory: store.root, origin, agentCommand: 'node scripts/agent-local.mjs', mcpCommand: 'node scripts/mcp-local.mjs'});
    s.applications.candidateSettingsVersion = version + 1;
    if (p.completeOnboarding) s.applications.onboarding = {...s.applications.onboarding, completedAt: new Date().toISOString()};
    else if (!s.applications.onboarding?.completedAt) s.applications.onboarding = {...s.applications.onboarding, startedAt: s.applications.onboarding?.startedAt || new Date().toISOString()};
    s.applications._version++;
    store.event(s, 'candidate_settings_saved', null, {settingsVersion: version + 1, onboardingCompleted: !!p.completeOnboarding});
    return {version: version + 1, revision: s.applications._version, completed: !!s.applications.onboarding?.completedAt};
  });
}
