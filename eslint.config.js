import ts from 'typescript-eslint';
export default ts.config({ignores:['site/legacy-worknot.js','dist/**','node_modules/**','.wrangler/**','**/evidence/**']},...ts.configs.recommended,{rules:{'@typescript-eslint/no-explicit-any':'off','@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_',varsIgnorePattern:'^_'}]}});
