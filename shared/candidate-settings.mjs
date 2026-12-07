const fail = message => {throw Object.assign(new Error(message), {status: 400});};
import {JOB_CATEGORIES} from './job-categories.mjs';
export const ROLE_CATEGORIES = JOB_CATEGORIES;
export const WORK_ARRANGEMENTS = ['Remote', 'Hybrid', 'On-site'];
export const EXPERIENCE_LEVELS = ['Internship', 'New graduate', 'Entry level', 'Mid level', 'Senior'];
function text(value, name, max = 300) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) fail(`${name} is too long or contains invalid characters.`);
  return value.trim() || null;
}
function list(value, name, choices) {
  if (!Array.isArray(value) || value.length > 30) fail(`${name} must contain at most 30 values.`);
  const values = value.map(v => text(v, name, 200));
  if (values.some(v => !v || choices && !choices.includes(v)) || new Set(values).size !== values.length) fail(`Choose valid, unique ${name.toLowerCase()}.`);
  return values;
}
function tri(value, name) {if (![true, false, null].includes(value)) fail(`Choose yes, no or not specified for ${name}.`); return value;}
function number(value, name, max) {
  if (value === null || value === '') return null;
  if (!Number.isInteger(value) || value < 0 || value > max) fail(`${name} must be a whole number between 0 and ${max}.`);
  return value;
}
export function validateProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Enter your profile details.');
  const allowed = ['fullName', 'email', 'phone', 'location', 'links', 'country', 'authorizationStatus', 'requiresSponsorship', 'earliestStartDate'];
  if (Object.keys(value).some(k => !allowed.includes(k))) fail('Unsupported profile field.');
  const result = Object.fromEntries(['fullName', 'email', 'phone', 'location', 'country', 'authorizationStatus', 'earliestStartDate'].map(k => [k, text(value[k], k)]));
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) fail('Enter a valid email address.');
  result.links = list(value.links, 'Profile links').map(link => {
    let url; try {url = new URL(link);} catch {fail('Profile links must be complete HTTPS or HTTP URLs.');}
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) fail('Profile links must use HTTPS or HTTP without embedded credentials.');
    return link;
  });
  result.requiresSponsorship = tri(value.requiresSponsorship, 'sponsorship');
  if (result.earliestStartDate && (!/^\d{4}-\d{2}-\d{2}$/.test(result.earliestStartDate) || !Number.isFinite(Date.parse(result.earliestStartDate)) || new Date(result.earliestStartDate).toISOString().slice(0, 10) !== result.earliestStartDate)) fail('Choose a valid earliest start date.');
  return result;
}
export function profileFields(profile) {
  const c = profile.candidate || {}, w = profile.workAuthorization || {};
  return {fullName: c.fullName || '', email: c.email || '', phone: c.phone || '', location: c.location || '', links: c.links || [], country: w.country || '', authorizationStatus: w.status || '', requiresSponsorship: w.requiresSponsorship ?? null, earliestStartDate: profile.availability?.earliestStartDate || ''};
}
export function validatePreferences(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Enter your search preferences.');
  const allowed = ['roleCategories', 'jobTitles', 'locations', 'experienceLevels', 'workArrangements', 'maxPostingAgeHours', 'willingToRelocate', 'travelPercentLimit', 'salaryExpectation'];
  if (Object.keys(value).some(k => !allowed.includes(k))) fail('Unsupported search preference.');
  return {roleCategories: list(value.roleCategories, 'Role categories', ROLE_CATEGORIES), jobTitles: list(value.jobTitles, 'Job titles'), locations: list(value.locations, 'Locations'), experienceLevels: list(value.experienceLevels, 'Experience levels', EXPERIENCE_LEVELS), workArrangements: list(value.workArrangements, 'Work arrangements', WORK_ARRANGEMENTS), maxPostingAgeHours: number(value.maxPostingAgeHours, 'Posting age in hours', 8760), willingToRelocate: tri(value.willingToRelocate, 'relocation'), travelPercentLimit: number(value.travelPercentLimit, 'Travel percentage', 100), salaryExpectation: text(value.salaryExpectation, 'Salary expectation')};
}
