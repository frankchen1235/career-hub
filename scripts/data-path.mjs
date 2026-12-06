import {resolveRuntimePaths} from '../local/runtime-paths.mjs';
try {console.log(JSON.stringify(resolveRuntimePaths(), null, 2));}
catch (e) {console.error(e.message); process.exitCode = 1;}
