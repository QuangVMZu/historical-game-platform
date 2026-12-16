import js from '@eslint/js'
import ts from 'typescript-eslint'
export default ts.config({files:['**/*.{ts,tsx}'],extends:[js.configs.recommended,...ts.configs.recommended]}, {files:['**/*.mjs'],rules:{'no-unused-vars':'error','no-unreachable':'error','no-constant-condition':'error'}})
