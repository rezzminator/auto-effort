import { defineConfig } from 'vitest/config';

// No test may fail because the machine is slow: a hang is caught by each CI job's `timeout-minutes`, not by a test clock.
export default defineConfig({ test: { testTimeout: 0, hookTimeout: 0 } });
