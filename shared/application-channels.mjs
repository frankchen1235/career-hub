// Discovery/submission channel is independent of an ATS vendor or who submitted.
export const APPLICATION_CHANNELS=[['linkedin','LinkedIn'],['handshake','Handshake'],['indeed','Indeed'],['glassdoor','Glassdoor'],['wellfound','Wellfound'],['ziprecruiter','ZipRecruiter'],['company','Company website'],['referral','Referral'],['recruiter','Recruiter'],['other','Other'],['unknown','Unknown']];
export const channelLabel=key=>APPLICATION_CHANNELS.find(([id])=>id===key)?.[1]||'Unknown';
export function channelFromSource(value=''){
  const s=String(value).normalize('NFKC').trim().toLowerCase();
  if(!s||/^(?:manual|agent|ai|ats|unknown|not recorded|n\/a|imported|excel)$/.test(s))return 'unknown';
  const aliases=[['linkedin',/\blinked\s*in\b/],['handshake',/\bhandshake\b|joinhandshake\.com/],['indeed',/\bindeed\b/],['glassdoor',/\bglassdoor\b/],['wellfound',/\bwellfound\b|\bangellist\b/],['ziprecruiter',/\bzip\s*recruiter\b/],['company',/^(?:company (?:website|careers?(?: page)?)|employer (?:website|careers?(?: page)?)|direct(?: application)?|官网|公司官网)$/],['referral',/\breferral\b|内推/],['recruiter',/^(?:recruiter|headhunter|猎头)$/]];
  const matches=aliases.filter(([,pattern])=>pattern.test(s));
  return matches.length>1?'other':matches[0]?.[0]||(/^(?:greenhouse|lever|workday|ashby|icims|smartrecruiters)$/.test(s)?'unknown':'other');
}
export function applicationChannel(a={}){return APPLICATION_CHANNELS.some(([key])=>key===a.channel)?a.channel:channelFromSource(a.source);}
export const applicationChannelLabel=a=>channelLabel(applicationChannel(a));
