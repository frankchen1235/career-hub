import React from 'react';
import {JOB_CATEGORIES, categoryLabel, RESUME_DIRECTION_NOTE} from '../shared/job-categories.mjs';

export function ResumeDirections({value, onChange, disabled = false, label = 'Resume directions', note = true}) {
  return <fieldset className="setup-choices" disabled={disabled}>
    <legend>{label}</legend>
    {note && <p className="quiet">{RESUME_DIRECTION_NOTE}</p>}
    <div>{JOB_CATEGORIES.map(code => <label key={code} className={value.includes(code) ? 'setup-choice chosen' : 'setup-choice'}>
      <input type="checkbox" checked={value.includes(code)} onChange={e => onChange(e.target.checked ? [...value, code] : value.filter(v => v !== code))}/>
      {categoryLabel(code)}
    </label>)}</div>
  </fieldset>;
}
