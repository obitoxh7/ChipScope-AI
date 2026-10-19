/** Existing source evidence does not establish a compatible loaded tool state.
 * No executable script is generated from an unvalidated profile. */
export const diagnosticTcl = Object.freeze({
  state: 'BLOCKED_COMPATIBILITY_VALIDATION',
  enabled: false,
  reason: 'Tool version and command/options, loaded design and timing context, and exact source-path target resolution have not been independently verified. Executable TCL export is unavailable.',
} as const);
