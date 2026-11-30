// GitHub Actions 用：npm test
import test from 'node:test';
import { tests } from './logic.js';

for (const [name, fn] of tests) test(name, fn);
