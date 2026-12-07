// One taxonomy for job records, analytics, search preferences and resume tags.
export const JOB_CATEGORY_LABELS = Object.freeze({
  AI: 'AI / LLM / Forward deployed',
  MLE: 'Machine learning',
  DS: 'Data science',
  DE: 'Data engineering',
  DA: 'Data / Business analytics',
  SDE: 'Software engineering',
  UNKNOWN: 'Other / unclassified'
});
export const JOB_CATEGORIES = Object.freeze(Object.keys(JOB_CATEGORY_LABELS));
export const categoryLabel = code => JOB_CATEGORY_LABELS[code] || code;
export const categoryFromLabel = label => JOB_CATEGORIES.find(code => JOB_CATEGORY_LABELS[code] === label);
export function inferJobCategory(a) {
  const s = (a.role || a.label || '').toLowerCase();
  if (/data\s*engineer|analytics engineer|\betl\b|data pipeline/.test(s)) return 'DE';
  if (/machine learning|\bmle\b|\bml engineer|deep learning|computer vision/.test(s)) return 'MLE';
  if (/data scien|data scienetist|\bds\b|scientist.*(?:data|recommendation)|statistical/.test(s)) return 'DS';
  if (/forward.?deployed|\bfde\b|\bai\b|artificial intelligence|\bllm\b|generative|prompt engineer|automation/.test(s)) return 'AI';
  if (/analyst|analytics|business intelligence|\bbi\b/.test(s)) return 'DA';
  if (/software|\bswe\b|full.?stack|front.?end|back.?end|developer|web engineer/.test(s)) return 'SDE';
  return 'UNKNOWN';
}
export function applicationCategory(a) {
  return categoryFromLabel(a.classification?.roleCategory) || (JOB_CATEGORIES.includes(a.category) ? a.category : inferJobCategory(a));
}
export const RESUME_DIRECTION_NOTE = 'Choose one or more directions. These are your labels, not an automatic assessment of the PDF or your qualifications.';
export const RESUME_MATCHING_GUIDANCE = 'Resume directions are user-defined organizational labels, separate from a job category. Compare the actual resume content, confirmed experience and job requirements before recommending or selecting a resume. Do not accept or reject a match solely because labels agree or differ. Select active resumes for new work. Archived or recently deleted versions are retained for historical records and previously confirmed submissions. Use the exact registered resumeId and ask about missing facts.';
export function resumeDirections(resume) {
  if (Array.isArray(resume.directions)) return resume.directions.filter(code => JOB_CATEGORIES.includes(code));
  return JOB_CATEGORIES.includes(resume.category) ? [resume.category] : [];
}
export const resumeDirectionLabel = resume => resumeDirections(resume).map(categoryLabel).join(' · ') || 'Not specified';
export const isActiveResume = resume => !['deleted', 'archived'].includes(resume.status);
export function validateResumeDirections(value) {
  if (!Array.isArray(value) || !value.length || value.length > JOB_CATEGORIES.length || new Set(value).size !== value.length || value.some(code => !JOB_CATEGORIES.includes(code))) {
    throw Object.assign(Error('Choose at least one valid, unique resume direction.'), {status: 400});
  }
  return JOB_CATEGORIES.filter(code => value.includes(code));
}
