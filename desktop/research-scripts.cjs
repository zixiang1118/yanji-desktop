'use strict';
const path=require('node:path');
const engines=new Map([['.py','python'],['.r','Rscript'],['.js','node'],['.mjs','node'],['.cjs','node']]);
function researchScriptEngine(filename){return engines.get(path.extname(filename).toLowerCase());}
function researchLogFile(filename){return /\.(?:jsonl?|log)$/iu.test(filename);}
module.exports={researchScriptEngine,researchLogFile};
